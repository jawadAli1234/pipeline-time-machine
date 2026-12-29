/**
 * The history itself: no Dynamics and no drawing in here, so it can be tested on its own.
 * It starts from today's deals and undoes the recorded changes, newest first.
 */

export const DAY = 864e5;
export const OPEN = 0;
export const WON = 1;
export const LOST = 2;

export interface State {
  value: number;
  stage: string;
  close: string;
  owner: string;
  status: number;
}
export type Field = keyof State;

export interface Deal {
  id: string;
  name: string;
  created: number;
  now: State;
}

export interface Change {
  id: string;
  t: number;
  /** "created" has no old and new value. */
  field: Field | "created";
  from: string | number;
  to: string | number;
  who: string;
}

export type Snapshot = Map<string, State>;

export class History {
  public readonly log: Change[];
  private readonly touched = new Map<string, number[]>();

  constructor(public readonly deals: Map<string, Deal>, changes: Change[], public readonly start: number, public readonly end: number) {
    this.log = changes.filter((c) => c.t > start && deals.has(c.id)).sort((a, b) => a.t - b.t);
    this.log.forEach((c) => {
      const list = this.touched.get(c.id);
      if (list) list.push(c.t);
      else this.touched.set(c.id, [c.t]);
    });
  }

  public at(t: number): Snapshot {
    const s: Snapshot = new Map();
    this.deals.forEach((d, id) => s.set(id, { ...d.now }));
    for (let i = this.log.length - 1; i >= 0 && this.log[i].t > t; i--) {
      const c = this.log[i];
      if (c.field === "created") s.delete(c.id);
      else {
        const state = s.get(c.id);
        if (state) (state as unknown as Record<string, string | number>)[c.field] = c.from;
      }
    }
    return s;
  }

  /** The last change up to t, or null when nothing changed since the start. */
  public lastChange(id: string, t: number): number | null {
    let last: number | null = null;
    for (const x of this.touched.get(id) ?? []) {
      if (x > t) break;
      last = x;
    }
    return last;
  }

  public of(id: string): Change[] {
    return this.log.filter((c) => c.id === id);
  }
}

export const isOpen = (s: State | undefined): s is State => s !== undefined && s.status === OPEN;
export const openTotal = (s: Snapshot): number => Array.from(s.values()).reduce((n, x) => n + (isOpen(x) ? x.value : 0), 0);

export type Group = "won" | "lost" | "smaller" | "bigger" | "fresh";
export const GROUPS: Group[] = ["won", "lost", "smaller", "bigger", "fresh"];
export interface Part {
  id: string;
  amount: number;
}
export interface Explanation {
  start: number;
  end: number;
  parts: Record<Group, Part[]>;
  total: Record<Group, number>;
}

/** Explains the way from the open total in a to the open total in b. The parts always add up. */
export function explain(a: Snapshot, b: Snapshot): Explanation {
  const parts: Record<Group, Part[]> = { won: [], lost: [], smaller: [], bigger: [], fresh: [] };
  a.forEach((was, id) => {
    if (!isOpen(was)) return;
    const is = b.get(id);
    if (!is || is.status === LOST) parts.lost.push({ id, amount: was.value });
    else if (is.status === WON) parts.won.push({ id, amount: was.value });
    else if (is.value < was.value) parts.smaller.push({ id, amount: was.value - is.value });
    else if (is.value > was.value) parts.bigger.push({ id, amount: is.value - was.value });
  });
  b.forEach((is, id) => {
    if (isOpen(is) && !isOpen(a.get(id))) parts.fresh.push({ id, amount: is.value });
  });
  const total = {} as Record<Group, number>;
  GROUPS.forEach((g) => {
    parts[g].sort((x, y) => y.amount - x.amount);
    total[g] = parts[g].reduce((n, p) => n + p.amount, 0);
  });
  return { start: openTotal(a), end: openTotal(b), parts, total };
}

/** How much a change matters, to choose the one that a caption mentions. */
export function weight(c: Change, value: number): number {
  if (c.field === "status") return 1e15 + value;
  if (c.field === "value") return Math.abs(Number(c.to) - Number(c.from));
  if (c.field === "created") return value;
  return c.field === "stage" ? 1 : 0;
}

const MAX_SCENES = 80;

/** Moments where the film stops. Every change gets its own scene, unless that would take too long. */
export function scenes(h: History): number[] {
  const times = Array.from(new Set(h.log.map((c) => c.t)));
  if (times.length <= MAX_SCENES) return times.concat(h.end);
  const width = (h.end - h.start) / MAX_SCENES;
  const last = new Map<number, number>();
  times.forEach((t) => last.set(Math.floor((t - h.start) / width), t));
  return Array.from(last.values()).concat(h.end);
}

// ---------- change history of one record, as Dataverse returns it ----------

export interface AuditDetail {
  "@odata.type"?: string;
  AuditRecord: { createdon: string; operation: number; action?: number; _userid_value?: string };
  OldValue?: Record<string, unknown>;
  NewValue?: Record<string, unknown>;
}

const COLUMNS: [Field, string][] = [
  ["value", "estimatedvalue"],
  ["stage", "stepname"],
  ["close", "estimatedclosedate"],
  ["owner", "_ownerid_value"],
  ["status", "statecode"],
];
const UPDATE = 2;
const CREATE = 1;

/** Dynamics writes these into every record's history: auditing was switched on for the table or the environment. */
const SWITCHED_ON = [105, 107];

/**
 * From when on the change history can be trusted. Old entries prove nothing, because
 * auditing may have been off in between. Infinity means that nothing is recorded.
 */
export function recordedFrom(histories: { created: number; details: AuditDetail[] }[]): number {
  let first = Infinity;
  let known = -Infinity;
  histories.forEach(({ created, details }) => {
    details.forEach((d) => {
      const t = Date.parse(d.AuditRecord.createdon);
      first = Math.min(first, t);
      if (SWITCHED_ON.includes(d.AuditRecord.action ?? 0)) known = Math.max(known, t);
    });
  });
  if (first === Infinity) return Infinity;
  if (known > -Infinity) return known;
  // The switch itself can be too old to be kept. A deal that was created without
  // leaving a trace shows that recording started later.
  const missed = histories.filter((h) => h.created > first && !h.details.some((d) => d.AuditRecord.operation === CREATE)).reduce((n, h) => Math.max(n, h.created), -Infinity);
  if (missed === -Infinity) return first;
  const later = histories.reduce<number[]>((l, h) => l.concat(h.details.map((d) => Date.parse(d.AuditRecord.createdon)).filter((t) => t > missed)), []);
  return later.length > 0 ? Math.min(...later) : Infinity;
}

export function toState(row: Record<string, unknown>, rate: number): State {
  const get = (field: Field) => clean(field, row[COLUMNS.find((c) => c[0] === field)![1]], rate);
  return { value: get("value") as number, stage: get("stage") as string, close: get("close") as string, owner: get("owner") as string, status: get("status") as number };
}

function clean(field: Field, raw: unknown, rate: number): string | number {
  if (field === "value") return typeof raw === "number" ? raw / rate : 0;
  if (field === "status") return typeof raw === "number" ? raw : OPEN;
  const text = typeof raw === "string" ? raw : "";
  return field === "close" ? text.slice(0, 10) : text;
}

export function readChanges(id: string, details: AuditDetail[], rate: number): Change[] {
  const out: Change[] = [];
  // Dataverse sends the newest entry first. Oldest first keeps changes with the same time in order.
  details.slice().reverse().forEach((d) => {
    if (d.AuditRecord.operation !== UPDATE) return;
    const was = d.OldValue ?? {};
    const is = d.NewValue ?? {};
    COLUMNS.forEach(([field, column]) => {
      // A column that is missing on one side was empty there.
      if (!(column in was) && !(column in is)) return;
      const from = clean(field, was[column], rate);
      const to = clean(field, is[column], rate);
      if (from !== to) out.push({ id, t: Date.parse(d.AuditRecord.createdon), field, from, to, who: d.AuditRecord._userid_value ?? "" });
    });
  });
  return out;
}

const FIRST_STAGE_MS = 2 * 60 * 1000;

/** Dynamics always knows when a deal was created and closed, even without a change history. */
export function withKnownDates(deal: Deal, closed: string, changes: Change[]): Change[] {
  // Dynamics fills in the first stage a few seconds after a deal is created. That's part of creating it.
  const real = changes.filter((c) => !(c.field === "stage" && c.from === "" && c.t - deal.created < FIRST_STAGE_MS));
  const out = real.concat({ id: deal.id, t: deal.created, field: "created", from: "", to: "", who: "" });
  if (deal.now.status !== OPEN && closed !== "" && !changes.some((c) => c.field === "status")) {
    const [y, m, d] = closed.slice(0, 10).split("-").map(Number);
    const t = Math.max(new Date(y, m - 1, d, 12).getTime(), deal.created + 1);
    out.push({ id: deal.id, t, field: "status", from: OPEN, to: deal.now.status, who: "" });
  }
  return out;
}

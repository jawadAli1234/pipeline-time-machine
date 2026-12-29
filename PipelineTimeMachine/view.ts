import { Loaded } from "./dataverse";
import { Change, DAY, explain, Explanation, Field, Group, GROUPS, History, isOpen, LOST, OPEN, openTotal, scenes, Snapshot, State, weight, WON } from "./history";
import { fill, Texts } from "./texts";

/** Draws everything. Names from Dynamics always go in as text, never as HTML. */

type Child = Node | string | null | false;
export function el(tag: string, className = "", ...children: Child[]): HTMLElement {
  const n = document.createElement(tag);
  if (className) n.className = className;
  children.forEach((c) => c !== null && c !== false && n.append(c));
  return n;
}
export function button(text: string, className: string, run: () => void): HTMLButtonElement {
  const b = el("button", className, text) as HTMLButtonElement;
  b.type = "button";
  b.addEventListener("click", run);
  return b;
}
function svg(tag: string, attributes: Record<string, string | number>, ...children: (Node | string)[]): SVGElement {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attributes).forEach(([k, v]) => n.setAttribute(k, String(v)));
  n.append(...children);
  return n;
}

const HEAD = 56;
const GAP = 5;
const BOARD = 470;
const MORE = 24;
const SCENE_MS = 560;
const FIRST_MS = 900;
/** At most this many cards light up at once. */
const HOT = 5;
const COLORS: Record<Group, string> = { won: "#0b6b47", lost: "#7b6a74", smaller: "#a92a0b", bigger: "#6b4bc8", fresh: "#ff5a33" };

interface Column {
  key: string;
  title: string;
  accepts: (s: State) => boolean;
  root: HTMLElement;
  sum: HTMLElement;
  more: HTMLElement;
}
interface Card {
  root: HTMLButtonElement;
  value: HTMLElement;
}

export class FilmView {
  public readonly root = el("div", "ptm-film");
  private readonly h: History;
  private t: number;
  private from: number;
  private playing = false;
  private frame = 0;
  private selected: string | null = null;
  private group: Group | null = null;
  private columns: Column[] = [];
  private readonly cards = new Map<string, Card>();
  private readonly date = el("strong", "ptm-date");
  private readonly open = el("span", "ptm-soft");
  private readonly board = el("div", "ptm-board");
  private readonly caption = el("div", "ptm-caption");
  private readonly go: HTMLButtonElement;
  private readonly range = document.createElement("input");
  private readonly line = svg("svg", { class: "ptm-line", "aria-hidden": "true" });
  private readonly money = el("section", "ptm-money");
  private readonly story = el("aside", "ptm-story");
  private readonly resize: ResizeObserver;
  private width = 0;
  private readonly single: number;

  constructor(
    private readonly data: Loaded,
    private readonly t9n: Texts,
    private readonly locale: string,
    private readonly openDeal: (id: string) => void
  ) {
    this.h = new History(data.deals, data.changes, data.start, data.end);
    this.t = data.end;
    this.from = data.start;
    this.single = Math.max(1, ...Array.from(data.deals.values()).map((d) => d.now.value), ...this.h.log.filter((c) => c.field === "value").map((c) => Number(c.from)));

    this.go = button("", "ptm-play", () => (this.playing ? this.stop() : this.play()));
    this.range.type = "range";
    this.range.min = String(data.start);
    this.range.max = String(data.end);
    this.range.step = "3600000";
    this.range.setAttribute("aria-label", t9n.timeline);
    this.range.addEventListener("input", () => {
      this.halt();
      this.t = Number(this.range.value) + 36e5 > data.end ? data.end : Number(this.range.value);
      this.draw();
    });
    this.story.hidden = true;
    this.story.setAttribute("aria-label", t9n.story);
    this.story.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      this.closeStory();
    });

    this.buildBoard();
    const track = el("div", "ptm-track", this.line, this.range);
    const ends = el("div", "ptm-ends", el("span", "", this.day(data.start)), el("span", "", t9n.today));
    this.root.append(
      el("div", "ptm-now", this.date, this.open),
      el("div", "ptm-scroll", this.board),
      this.caption,
      el("div", "ptm-controls", this.go, el("div", "", track, ends)),
      this.money,
      this.story
    );
    this.icon();
    this.resize = new ResizeObserver(() => {
      if (this.board.clientWidth === 0 || this.board.clientWidth === this.width) return;
      this.width = this.board.clientWidth;
      this.drawLine();
      this.draw();
    });
    this.resize.observe(this.board);
  }

  public destroy(): void {
    this.halt();
    this.resize.disconnect();
  }

  // ---------- words and numbers ----------

  private today(t: number): boolean {
    return t >= this.data.end;
  }
  private day(t: number, year = false): string {
    return new Intl.DateTimeFormat(this.locale, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) }).format(t);
  }
  private full(v: number): string {
    return this.format(v, { maximumFractionDigits: 0 });
  }
  private short(v: number): string {
    return this.format(v, { notation: "compact", maximumSignificantDigits: 3, minimumFractionDigits: 0 });
  }
  private format(v: number, options: Intl.NumberFormatOptions): string {
    const c = this.data.currency;
    return new Intl.NumberFormat(this.locale, { ...options, ...(/^[A-Z]{3}$/.test(c) ? { style: "currency", currency: c } : {}) }).format(v);
  }
  private stageName(raw: string): string {
    return raw === "" ? this.t9n.noStage : raw.replace(/^\d+\s*-\s*/, "");
  }
  /** Dynamics itself copies stage moves to the deal. "SYSTEM" would hide that a person did it. */
  private author(id: string): string {
    const name = this.person(id);
    return name === "SYSTEM" ? "" : name;
  }
  private person(id: string): string {
    return this.data.people.get(id) ?? "";
  }
  private shown(field: Field, v: string | number): string {
    const t = this.t9n;
    if (field === "value") return this.full(Number(v));
    if (field === "stage") return this.stageName(String(v));
    if (field === "status") return v === WON ? t.won : v === LOST ? t.lost : t.sOpen;
    if (v === "") return t.noValue;
    if (field === "owner") return this.person(String(v)) || "?";
    const [y, m, d] = String(v).split("-").map(Number);
    return this.day(new Date(y, m - 1, d).getTime(), true);
  }

  private describe(c: Change): string {
    const t = this.t9n;
    const x = this.data.deals.get(c.id)?.name ?? "";
    const a = c.field === "created" ? "" : this.shown(c.field, c.from);
    const b = c.field === "created" ? "" : this.shown(c.field, c.to);
    const text = {
      created: t.cNew,
      value: Number(c.to) > Number(c.from) ? t.cUp : t.cDown,
      stage: t.cStage,
      close: c.to === "" ? t.cNoClose : t.cClose,
      owner: t.cOwner,
      status: c.to === WON ? t.cWon : c.to === LOST ? t.cLost : t.cOpen,
    }[c.field];
    return fill(text, { x, a, b });
  }

  // ---------- board ----------

  private buildBoard(): void {
    const stages = new Set<string>();
    this.data.deals.forEach((d) => stages.add(d.now.stage));
    this.h.log.forEach((c) => {
      if (c.field === "stage") {
        stages.add(String(c.from));
        stages.add(String(c.to));
      }
    });
    const order = (s: string) => (s === "" ? -1 : Number(/^\d+/.exec(s)?.[0] ?? 999));
    const add = (key: string, title: string, accepts: (s: State) => boolean) => {
      const sum = el("span", "ptm-soft");
      const more = el("div", "ptm-more");
      const root = el("div", "ptm-lane", el("b", "", title), sum, more);
      this.board.append(root);
      this.columns.push({ key, title, accepts, root, sum, more });
    };
    const busy = (key: string) => Array.from(this.data.deals.values()).some((d) => d.now.status === OPEN && d.now.stage === key) || this.h.log.some((c) => c.field === "stage" && (c.from === key || c.to === key));
    Array.from(stages)
      .filter((s) => s !== "" || busy(s))
      .sort((a, b) => order(a) - order(b) || a.localeCompare(b))
      .forEach((s) => add(`s${s}`, this.stageName(s), (x) => x.status === OPEN && x.stage === s));
    add("won", this.t9n.won, (x) => x.status === WON);
    add("lost", this.t9n.lost, (x) => x.status === LOST);

    this.board.style.height = `${BOARD}px`;
    this.board.style.minWidth = `${this.columns.length * 128}px`;
    this.columns.forEach((c, i) => {
      c.root.style.left = `${(i / this.columns.length) * 100}%`;
      c.root.style.width = `${100 / this.columns.length}%`;
    });
    this.data.deals.forEach((d, id) => {
      const value = el("span");
      const root = button("", "ptm-card ptm-out", () => {
        this.stop();
        this.openStory(id);
      });
      root.title = d.name;
      root.append(el("b", "", d.name), value);
      this.board.append(root);
      this.cards.set(id, { root, value });
    });
  }

  private drawBoard(s: Snapshot): void {
    const w = this.width / this.columns.length;
    const value = (c: Change) => s.get(c.id)?.value ?? 0;
    const scene = this.scene().sort((a, b) => weight(b, value(b)) - weight(a, value(a)));
    const recent = new Set(scene.slice(0, HOT).map((c) => c.id));
    const chosen = this.group ? new Set(this.explanation(s).parts[this.group].map((p) => p.id)) : null;
    const lists = this.columns.map(() => [] as [string, State][]);
    s.forEach((x, id) => {
      const i = this.columns.findIndex((c) => c.accepts(x));
      if (i >= 0) lists[i].push([id, x]);
    });
    const visible = new Set<string>();
    lists.forEach((list, i) => {
      const column = this.columns[i];
      // Chosen, moving and selected deals come first, so they never hide under "more".
      const rank = (id: string) => (id === this.selected || recent.has(id) || chosen?.has(id) ? 1 : 0);
      const tall = (x: State) => 40 + (Math.max(0, x.value) / this.single) * 26;
      const dense = list.reduce((n, [, x]) => n + tall(x) + GAP, HEAD) > BOARD - 6;
      if (dense) list.sort((a, b) => rank(b[0]) - rank(a[0]) || b[1].value - a[1].value || (a[0] < b[0] ? -1 : 1));
      else list.sort((a, b) => b[1].value - a[1].value || (a[0] < b[0] ? -1 : 1));
      const height = (x: State) => (dense ? 40 : tall(x));
      let y = HEAD;
      let shown = 0;
      for (const [id, x] of list) {
        const hh = height(x);
        const last = shown === list.length - 1;
        if (y + hh > BOARD - 6 - (last ? 0 : MORE)) break;
        this.place(id, x, i * w + 6, y, w - 12, hh, recent.has(id), chosen);
        visible.add(id);
        y += hh + GAP;
        shown++;
      }
      const rest = list.slice(shown);
      const total = (l: [string, State][]) => l.reduce((n, [, x]) => n + x.value, 0);
      column.more.textContent = rest.length > 0 ? fill(this.t9n.moreCards, { n: rest.length, v: this.short(total(rest)) }) : "";
      column.sum.textContent = list.length === 0 ? this.t9n.empty : fill(list.length === 1 ? this.t9n.deal : this.t9n.deals, { n: list.length, v: this.short(total(list)) });
    });
    this.cards.forEach((c, id) => {
      const out = !visible.has(id);
      c.root.classList.toggle("ptm-out", out);
      c.root.tabIndex = out ? -1 : 0;
    });
  }

  private place(id: string, x: State, left: number, top: number, w: number, hh: number, recent: boolean, chosen: Set<string> | null): void {
    const card = this.cards.get(id)!;
    const days = Math.floor((this.t - (this.h.lastChange(id, this.t) ?? this.h.start)) / DAY);
    // Without a recorded history, silence says nothing.
    const still = x.status === OPEN && days >= 30 && this.t - days * DAY >= this.data.recordedFrom - DAY;
    card.root.className = ["ptm-card", x.status === WON && "ptm-won", x.status === LOST && "ptm-lost", still && "ptm-still", recent && "ptm-hot", chosen && !chosen.has(id) && "ptm-dim", id === this.selected && "ptm-selected"].filter(Boolean).join(" ");
    card.root.style.transform = `translate(${left}px,${top}px)`;
    card.root.style.width = `${w}px`;
    card.root.style.height = `${hh}px`;
    card.value.textContent = still ? fill(this.t9n.still, { v: this.short(x.value), n: days }) : this.full(x.value);
  }

  /** The changes that this moment is about. While playing, one scene can hold several. */
  private scene(): Change[] {
    if (this.today(this.t) && !this.playing) return [];
    const past = this.h.log.filter((c) => c.t <= this.t);
    if (past.length === 0) return [];
    const last = past[past.length - 1].t;
    const since = this.playing ? Math.min(this.sceneStart, last - 1) : last - 1;
    return past.filter((c) => c.t > since);
  }

  // ---------- one moment ----------

  private draw(): void {
    if (this.width === 0) return;
    const t = this.t9n;
    const s = this.h.at(this.t);
    this.drawBoard(s);
    const open = Array.from(s.values()).filter(isOpen);
    this.open.textContent = fill(open.length === 1 ? t.inOpen1 : t.inOpen, { v: this.full(openTotal(s)), n: open.length });
    this.drawCaption(s);
    this.drawHead();
    this.drawMoney(s);
    if (this.selected !== null) this.drawStory();
  }

  private drawHead(): void {
    this.date.textContent = this.today(this.t) ? this.t9n.today : this.day(this.t, true);
    this.range.value = String(this.t);
    this.range.setAttribute("aria-valuetext", this.day(this.t, true));
    this.line.querySelector(".ptm-head")?.setAttribute("transform", `translate(${this.x(this.t)} 0)`);
  }

  private sceneStart = 0;
  private drawCaption(s: Snapshot): void {
    if (this.today(this.t) && !this.playing) {
      this.caption.textContent = this.t9n.legend;
      return;
    }
    const group = this.scene();
    if (group.length === 0) {
      this.caption.textContent = this.t9n.begin;
      return;
    }
    const value = (c: Change) => s.get(c.id)?.value ?? 0;
    const top = group.reduce((a, b) => (weight(b, value(b)) > weight(a, value(a)) ? b : a));
    const text = this.describe(top);
    this.caption.textContent = `${this.day(top.t)}: ${group.length > 1 ? fill(group.length === 2 ? this.t9n.cMore1 : this.t9n.cMore, { c: text, n: group.length - 1 }) : text}`;
  }

  // ---------- timeline ----------

  private x(t: number): number {
    return ((t - this.h.start) / (this.h.end - this.h.start)) * this.line.clientWidth;
  }

  private drawLine(): void {
    const w = this.line.clientWidth;
    if (w === 0) return;
    this.line.setAttribute("viewBox", `0 0 ${w} 78`);
    // Exact steps while there are few changes, an even grid when there are many.
    const exact = this.h.log.length <= 300;
    const times = exact ? [this.h.start, ...this.h.log.map((c) => c.t), this.h.end] : Array.from({ length: 161 }, (_, i) => this.h.start + ((this.h.end - this.h.start) * i) / 160);
    const totals = times.map((t) => openTotal(this.h.at(t)));
    const max = Math.max(1, ...totals);
    const y = (v: number) => 56 - (v / max) * 46;
    const path = totals.map((v, i) => (i === 0 ? `M0 ${y(v)}` : exact ? `H${this.x(times[i])}V${y(v)}` : `L${this.x(times[i])} ${y(v)}`)).join("");
    const marks = new Map<number, string>();
    this.h.log.forEach((c) => {
      const at = Math.round(this.x(c.t) / 3) * 3;
      const color = c.field === "status" && c.to === WON ? COLORS.won : c.field === "status" && c.to === LOST ? COLORS.lost : "#4a4a4a";
      if (!marks.has(at) || color !== "#4a4a4a") marks.set(at, color);
    });
    const unknown = Math.min(w, Math.max(0, this.x(Math.min(this.data.recordedFrom, this.h.end))));
    this.line.replaceChildren(
      svg("defs", {}, svg("pattern", { id: "ptm-hatch", width: 8, height: 8, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, svg("rect", { width: 4, height: 8, fill: "#fff", opacity: 0.75 }))),
      svg("path", { d: `${path}V56H0Z`, fill: "#c9b8f5" }),
      svg("rect", { x: 0, y: 6, width: this.data.recordedFrom > this.h.start + DAY ? unknown : 0, height: 50, fill: "url(#ptm-hatch)" }),
      ...Array.from(marks).map(([at, fillColor]) => svg("rect", { x: at - 1, y: 61, width: 2, height: 10, fill: fillColor })),
      svg("rect", { class: "ptm-from", y: 4, width: 2, height: 68, fill: "#2b0d1e" }),
      svg("g", { class: "ptm-head" }, svg("rect", { x: -1.5, y: 8, width: 3, height: 66, fill: "#ff5a33" }), svg("circle", { cy: 9, r: 8, fill: "#ff5a33", stroke: "#2b0d1e", "stroke-width": 2 }))
    );
  }

  private icon(): void {
    this.go.setAttribute("aria-label", this.playing ? this.t9n.pause : this.t9n.play);
    this.go.replaceChildren(svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: this.playing ? "M5 3h5v18H5zM14 3h5v18h-5z" : "M6 2.5v19l16-9.5z" })));
  }

  /** Quiet weeks pass quickly. Every scene gets the same time on screen. */
  private play(): void {
    if (this.today(this.t)) this.t = this.h.start;
    this.group = null;
    this.playing = true;
    this.icon();
    const stops = scenes(this.h);
    let next = stops.findIndex((x) => x > this.t);
    let begin = this.t;
    let clock = performance.now();
    let wait = this.t === this.h.start ? FIRST_MS : 0;
    this.sceneStart = this.t;
    this.draw();
    const step = (now: number) => {
      if (!this.playing) return;
      const k = (now - clock - wait) / SCENE_MS;
      if (k >= 1) {
        this.sceneStart = begin;
        this.t = stops[next];
        begin = this.t;
        clock = now;
        wait = 0;
        next++;
        if (next >= stops.length) {
          this.stop();
          return;
        }
        this.draw();
      } else if (k > 0) {
        this.t = begin + (stops[next] - begin) * k * 0.999;
        this.drawHead();
      }
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  private halt(): void {
    this.playing = false;
    cancelAnimationFrame(this.frame);
    this.icon();
  }
  private stop(): void {
    if (!this.playing) return;
    this.halt();
    this.draw();
  }

  // ---------- where the money went ----------

  private explanation(s: Snapshot): Explanation {
    const other = this.h.at(this.from);
    return this.from <= this.t ? explain(other, s) : explain(s, other);
  }

  private fromSelect?: HTMLSelectElement;
  private fromPicker(): HTMLElement {
    if (!this.fromSelect) {
      const select = document.createElement("select");
      [this.h.start, this.h.end - 30 * DAY, this.h.end - 7 * DAY].filter((t, i) => i === 0 || t > this.h.start + 3 * DAY).forEach((t) => select.add(new Option(this.day(t, true), String(t))));
      select.addEventListener("change", () => {
        this.from = Number(select.value);
        this.group = null;
        this.draw();
      });
      this.fromSelect = select;
    }
    return el("label", "ptm-choice", el("span", "", this.t9n.compare), this.fromSelect);
  }

  private drawMoney(s: Snapshot): void {
    const t = this.t9n;
    const from = this.line.querySelector(".ptm-from");
    from?.setAttribute("x", String(Math.max(0, this.x(this.from) - 1)));
    from?.setAttribute("opacity", this.from === this.h.start ? "0" : "0.7");
    const a = Math.min(this.from, this.t);
    const b = Math.max(this.from, this.t);
    const e = this.explanation(s);
    const then = this.from <= this.t ? this.h.at(this.from) : s;
    const now = this.from <= this.t ? s : this.h.at(this.from);

    const names = { a: this.short(e.start), b: this.short(e.end), d: this.day(a), e: this.day(b), w: this.short(e.total.won), l: this.short(e.total.lost) };
    const moved = e.total.won + e.total.lost + e.total.fresh;
    const same = e.start > 0 && Math.abs(e.end - e.start) < 0.08 * e.start && moved > 0.3 * e.start;
    const title = b - a < DAY ? t.move : same ? fill(this.today(b) ? t.hSame : t.hSameOn, names) : fill(t.hMain, names);

    const max = Math.max(1, e.start, e.end, e.start - e.total.won - e.total.lost - e.total.smaller + e.total.bigger + e.total.fresh);
    const row = (label: string, left: number, size: number, color: string, amount: string, key?: Group) => {
      const bar = el("i");
      bar.style.left = `${(left / max) * 100}%`;
      bar.style.width = `${(size / max) * 100}%`;
      bar.style.background = color;
      const parts: Child[] = [el("span", "ptm-label", label), el("span", "ptm-bar", size > 0 && bar), el("span", "ptm-number", amount)];
      if (!key || size === 0) return el("div", key ? "ptm-row" : "ptm-row ptm-total", ...parts);
      const r = button("", "ptm-row", () => {
        this.halt();
        this.group = this.group === key ? null : key;
        this.draw();
        this.money.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
      });
      r.append(...(parts as Node[]));
      r.dataset.key = key;
      r.setAttribute("aria-pressed", String(this.group === key));
      return r;
    };
    const labels: Record<Group, string> = { won: t.won, lost: t.lost, smaller: t.smaller, bigger: t.bigger, fresh: t.fresh };
    let at = e.start;
    const rows = GROUPS.map((g) => {
      const v = e.total[g];
      const down = g === "won" || g === "lost" || g === "smaller";
      const r = row(labels[g], down ? at - v : at, v, COLORS[g], v === 0 ? this.short(0) : `${down ? "\u2212" : "+"}${this.short(v)}`, g);
      at += down ? -v : v;
      return r;
    });
    this.money.replaceChildren(
      el("div", "ptm-money-top", el("h3", "", title), this.fromPicker()),
      row(fill(t.openOn, { d: this.day(a) }), 0, e.start, "#2b0d1e", this.short(e.start)),
      ...rows,
      row(this.today(b) ? t.openToday : fill(t.openOn, { d: this.day(b) }), 0, e.end, "#2b0d1e", this.short(e.end)),
      this.group ? this.dealList(e, this.group) : el("p", "ptm-soft ptm-note", this.extra(then, now, a, b))
    );
  }

  private dealList(e: Explanation, g: Group): HTMLElement {
    const list = e.parts[g];
    const box = el("p", "ptm-note ptm-deals");
    list.slice(0, 30).forEach((p) => box.append(button(`${this.data.deals.get(p.id)?.name ?? ""} (${this.short(p.amount)})`, "ptm-link", () => this.openStory(p.id))));
    if (list.length > 30) box.append(el("span", "ptm-soft", fill(this.t9n.andMore, { n: list.length - 30 })));
    return box;
  }

  private extra(then: Snapshot, now: Snapshot, a: number, b: number): string {
    const t = this.t9n;
    const both = Array.from(then).filter(([id, x]) => isOpen(x) && isOpen(now.get(id)));
    const sum = (l: [string, State][]) => this.short(l.reduce((n, [id]) => n + (now.get(id)?.value ?? 0), 0));
    const slipped = both.filter(([id, x]) => x.close !== "" && now.get(id)!.close > x.close);
    const touched = new Set(this.h.log.filter((c) => c.t > a && c.t <= b).map((c) => c.id));
    const quiet = this.data.recordedFrom <= a + DAY ? both.filter(([id]) => !touched.has(id)) : [];
    return [
      slipped.length > 0 && fill(slipped.length === 1 ? t.slipped1 : t.slipped, { n: slipped.length, v: sum(slipped) }),
      quiet.length > 0 && b - a >= 7 * DAY && fill(quiet.length === 1 ? t.quiet1 : t.quiet, { n: quiet.length, v: sum(quiet) }),
      b - a >= DAY && t.click,
    ].filter(Boolean).join(" ");
  }

  // ---------- one deal ----------

  private openStory(id: string): void {
    this.selected = id;
    this.story.hidden = false;
    this.story.scrollTop = 0;
    this.draw();
    this.story.querySelector("button")?.focus();
  }

  private closeStory(): void {
    const id = this.selected;
    this.selected = null;
    this.story.hidden = true;
    this.draw();
    if (id !== null) this.cards.get(id)?.root.focus();
  }

  private drawStory(): void {
    const t = this.t9n;
    const id = this.selected!;
    const deal = this.data.deals.get(id)!;
    const mine = this.h.of(id);
    const born = mine.find((c) => c.field === "created");
    const t0 = Math.max(Math.min(this.from, this.t), born?.t ?? this.h.start);
    const t1 = Math.max(this.from, this.t, t0);
    const a = this.h.at(t0).get(id)!;
    const b = this.h.at(t1).get(id)!;
    const names: [Field, string][] = [["value", t.fValue], ["stage", t.fStage], ["close", t.fClose], ["owner", t.fOwner], ["status", t.fStatus]];

    const head = el("tr", "", el("td"), el("th", "", this.day(t0)), el("th", "", this.today(t1) ? t.today : this.day(t1)));
    const table = el("table", "", head, ...names.map(([f, n]) => el("tr", a[f] === b[f] ? "" : "ptm-changed", el("th", "", n), el("td", "", this.shown(f, a[f])), el("td", "", this.shown(f, b[f])))));

    const focused = this.story.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.k : undefined;
    const list = el("ul", "ptm-steps", ...mine.map((c, i) => {
      const name = c.field === "created" ? t.created : fill(t.change, { f: names.find((n) => n[0] === c.field)![1], a: this.shown(c.field, c.from), b: this.shown(c.field, c.to) });
      const who = this.author(c.who);
      const step = button("", c.t > this.t ? "ptm-later" : "", () => {
        this.halt();
        this.t = Math.min(this.h.end, c.t + 1000);
        this.draw();
      });
      step.dataset.k = `s${i}`;
      step.append(el("b", "", name), el("span", "ptm-soft", this.day(c.t, true) + (who === "" ? "" : `, ${who}`)));
      return el("li", "", step);
    }));
    const close = button(t.close, "ptm-button", () => this.closeStory());
    close.dataset.k = "close";
    const open = button(t.open, "ptm-link", () => this.openDeal(id));
    open.dataset.k = "open";
    const gap = !born && this.data.recordedFrom > this.h.start + DAY ? this.data.recordedFrom : null;
    this.story.replaceChildren(
      el("div", "ptm-story-top", el("h3", "", deal.name), close),
      open,
      table,
      this.chart(mine, deal.now.value, born?.t ?? this.h.start),
      mine.length > 0 ? list : el("p", "", t.nothing),
      ...(gap !== null && gap <= this.h.end ? [el("p", "ptm-soft ptm-note", fill(t.unknownBefore, { d: this.day(gap) }))] : [])
    );
    if (focused) this.story.querySelector<HTMLElement>(`[data-k="${focused}"]`)?.focus();
  }

  private chart(mine: Change[], now: number, begin: number): SVGElement {
    const w = 330;
    const steps = mine.filter((c) => c.field === "value");
    const first = steps.length > 0 ? Number(steps[0].from) : now;
    const max = Math.max(1, first, ...steps.map((c) => Number(c.to)));
    const x = (t: number) => ((t - this.h.start) / (this.h.end - this.h.start)) * w;
    const y = (v: number) => 96 - (Math.max(0, v) / max) * 72;
    const line = `M${x(begin)} ${y(first)}${steps.map((c) => `H${x(c.t)}V${y(Number(c.to))}`).join("")}H${w}`;
    // Only label steps that have room for it.
    let free = x(begin) + 52;
    const labels = [{ at: x(begin), v: first }].concat(steps.filter((c) => {
      if (x(c.t) < free || x(c.t) > w - 44) return false;
      free = x(c.t) + 52;
      return true;
    }).map((c) => ({ at: x(c.t) + 3, v: Number(c.to) })));
    return svg("svg", { class: "ptm-chart", viewBox: `0 0 ${w} 114`, role: "img", "aria-label": `${this.t9n.chart}: ${[first, ...steps.map((c) => Number(c.to))].map((v) => this.full(v)).join(", ")}` },
      svg("path", { d: `${line}V96H${x(begin)}Z`, fill: "#efe8ff" }),
      svg("path", { d: line, fill: "none", stroke: "#2b0d1e", "stroke-width": 2 }),
      svg("line", { x1: x(this.t), x2: x(this.t), y1: 8, y2: 96, stroke: "#ff5a33", "stroke-width": 2 }),
      ...labels.map((l) => svg("text", { x: Math.min(l.at, w - 48), y: y(l.v) - 6 }, this.short(l.v))),
      svg("text", { x: 0, y: 111, class: "ptm-axis" }, this.day(this.h.start)),
      svg("text", { x: w, y: 111, class: "ptm-axis", "text-anchor": "end" }, this.t9n.today));
  }
}

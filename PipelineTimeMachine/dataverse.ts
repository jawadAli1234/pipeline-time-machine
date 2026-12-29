import { AuditDetail, Change, DAY, Deal, readChanges, recordedFrom, toState, withKnownDates } from "./history";

export interface Query {
  /** 0 means the last seven days. */
  months: number;
  /** User or team id, "me", or "" for everyone. */
  owner: string;
}

export interface Loaded {
  deals: Map<string, Deal>;
  changes: Change[];
  start: number;
  end: number;
  /** From here on the change history is known to be recorded. After the end when there is none. */
  recordedFrom: number;
  tableAudited: boolean;
  notRecorded: string[];
  noRight: boolean;
  unreadable: number;
  more: boolean;
  currency: string;
  converted: boolean;
  people: Map<string, string>;
}

type Row = Record<string, unknown>;
class HttpError extends Error {
  constructor(public readonly status: number) {
    super(String(status));
  }
}

export const MAX_DEALS = 500;
const PARALLEL = 6;
const PAGE = 500;
const MAX_PAGES = 10;
const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const TRACKED = ["estimatedvalue", "stepname", "estimatedclosedate", "statecode", "ownerid"];
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function startOf(months: number, now: number): number {
  const d = new Date(now);
  const day = d.getDate();
  d.setHours(0, 0, 0, 0);
  if (months === 0) {
    d.setDate(day - 7);
    return d.getTime();
  }
  d.setDate(1);
  d.setMonth(d.getMonth() - months);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d.getTime();
}
const isoDay = (t: number): string => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export class Dataverse {
  /** Finished histories. A deal that has changed since gets a new key. */
  private readonly histories = new Map<string, AuditDetail[]>();
  private readonly names = new Map<string, string>();

  constructor(private readonly url: string, private readonly userId: string) {}

  private async get<T>(path: string, attempt = 0): Promise<T> {
    const r = await fetch(`${this.url}/api/data/v9.2/${path}`, {
      credentials: "same-origin",
      headers: { Accept: "application/json", "OData-Version": "4.0", "OData-MaxVersion": "4.0", Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' },
    });
    if ((r.status === 429 || r.status === 503) && attempt < 4) {
      await sleep(Math.min(30, Number(r.headers.get("Retry-After")) || 2 ** attempt) * 1000);
      return this.get(path, attempt + 1);
    }
    if (!r.ok) throw new HttpError(r.status);
    return (await r.json()) as T;
  }

  /** Returns null when stopped() says that nobody waits for this any more. */
  public async load(q: Query, progress: (done: number, all: number) => void, stopped: () => boolean): Promise<Loaded | null> {
    const end = Date.now();
    const start = startOf(q.months, end);
    const owner = q.owner === "me" ? this.userId : q.owner;
    const filter = `(statecode eq 0 or actualclosedate ge ${isoDay(start)})${owner === "" ? "" : ` and _ownerid_value eq ${owner}`}`;
    const [found, audited] = await Promise.all([
      this.get<{ value: Row[] }>(
        "opportunities?$select=name,createdon,modifiedon,estimatedvalue,exchangerate,_transactioncurrencyid_value,stepname,estimatedclosedate,actualclosedate,statecode,_ownerid_value" +
          `&$filter=${filter}&$orderby=estimatedvalue desc,opportunityid&$top=${MAX_DEALS + 1}`
      ),
      this.audited(),
    ]);
    if (stopped()) return null;
    const rows = found.value.slice(0, MAX_DEALS);

    const currencies = Array.from(new Set(rows.map((r) => str(r._transactioncurrencyid_value)).filter(Boolean)));
    const converted = currencies.length > 1;
    const currency = await this.currency(converted ? "" : currencies[0] ?? "");

    const deals = new Map<string, Deal>();
    const rates = new Map<string, number>();
    rows.forEach((r) => {
      const id = str(r.opportunityid);
      const rate = converted && typeof r.exchangerate === "number" && r.exchangerate > 0 ? r.exchangerate : 1;
      rates.set(id, rate);
      deals.set(id, { id, name: str(r.name), created: Date.parse(str(r.createdon)), now: toState(r, rate) });
      this.names.set(str(r._ownerid_value), str(r[`_ownerid_value${FORMATTED}`]));
    });

    // A deal that nobody has touched since the start has no changes to load.
    const queue = rows.filter((r) => Date.parse(str(r.modifiedon)) >= start);
    const quiet = rows.filter((r) => Date.parse(str(r.modifiedon)) < start);
    const total = queue.length;
    const changes = new Map<string, Change[]>();
    let done = 0;
    let unreadable = 0;
    let noRight = false;
    const histories: { created: number; details: AuditDetail[] }[] = [];
    const read = async (r: Row): Promise<void> => {
      const id = str(r.opportunityid);
      let details: AuditDetail[] = [];
      try {
        details = noRight ? [] : await this.history(id, str(r.modifiedon), start);
      } catch (e) {
        if (e instanceof HttpError && e.status === 403) noRight = true;
        else unreadable++;
      }
      histories.push({ created: deals.get(id)!.created, details });
      changes.set(id, readChanges(id, details, rates.get(id)!));
    };
    progress(0, total);
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        for (let r = queue.pop(); r && !stopped(); r = queue.pop()) {
          await read(r);
          progress(++done, total);
        }
      })
    );
    // Older deals show whether and when auditing was switched on.
    for (const r of quiet.slice(0, 5)) {
      if (noRight || stopped()) break;
      await read(r);
    }
    if (stopped()) return null;

    const all: Change[] = [];
    rows.forEach((r) => {
      const id = str(r.opportunityid);
      all.push(...withKnownDates(deals.get(id)!, str(r.actualclosedate), changes.get(id) ?? []));
    });
    await this.findNames(all);
    const known = recordedFrom(histories);
    return {
      deals, changes: all, start, end,
      recordedFrom: known === Infinity ? end + DAY : known,
      tableAudited: audited.table, notRecorded: audited.missing,
      noRight, unreadable, more: found.value.length > MAX_DEALS, currency, converted, people: this.names,
    };
  }

  private async history(id: string, version: string, start: number): Promise<AuditDetail[]> {
    const key = `${id}|${version}|${start}`;
    const known = this.histories.get(key);
    if (known) return known;
    const all: AuditDetail[] = [];
    let cookie = "";
    for (let page = 1; page <= MAX_PAGES; page++) {
      const target = encodeURIComponent(`{'@odata.id':'opportunities(${id})'}`);
      const paging = encodeURIComponent(JSON.stringify({ PageNumber: page, Count: PAGE, ReturnTotalRecordCount: false, ...(cookie ? { PagingCookie: cookie } : {}) }));
      const path = page === 1 ? `RetrieveRecordChangeHistory(Target=@t)?@t=${target}` : `RetrieveRecordChangeHistory(Target=@t,PagingInfo=@p)?@t=${target}&@p=${paging}`;
      const r = await this.get<{ AuditDetailCollection: { AuditDetails: AuditDetail[]; MoreRecords: boolean; PagingCookie?: string } }>(path);
      const list = r.AuditDetailCollection.AuditDetails;
      all.push(...list);
      cookie = r.AuditDetailCollection.PagingCookie ?? "";
      const oldest = Math.min(...list.map((d) => Date.parse(d.AuditRecord.createdon)));
      if (!r.AuditDetailCollection.MoreRecords || oldest < start) break;
    }
    this.histories.set(key, all);
    return all;
  }

  private async audited(): Promise<{ table: boolean; missing: string[] }> {
    try {
      const filter = TRACKED.map((c) => `LogicalName eq '${c}'`).join(" or ");
      const t = await this.get<{ IsAuditEnabled: { Value: boolean }; Attributes: { LogicalName: string; IsAuditEnabled: { Value: boolean }; DisplayName: { UserLocalizedLabel: { Label: string } | null } }[] }>(
        `EntityDefinitions(LogicalName='opportunity')?$select=IsAuditEnabled&$expand=Attributes($select=LogicalName,IsAuditEnabled,DisplayName;$filter=${filter})`
      );
      const org = await this.get<{ value: { isauditenabled?: boolean }[] }>("organizations?$select=isauditenabled");
      return { table: t.IsAuditEnabled.Value && org.value[0]?.isauditenabled !== false, missing: t.Attributes.filter((a) => !a.IsAuditEnabled.Value).map((a) => a.DisplayName.UserLocalizedLabel?.Label ?? a.LogicalName) };
    } catch {
      return { table: true, missing: [] }; // only used for hints
    }
  }

  private async currency(id: string): Promise<string> {
    try {
      let which = id;
      if (which === "") which = str((await this.get<{ value: Row[] }>("organizations?$select=_basecurrencyid_value")).value[0]?._basecurrencyid_value);
      return str((await this.get<Row>(`transactioncurrencies(${which})?$select=isocurrencycode`)).isocurrencycode);
    } catch {
      return "";
    }
  }

  private async findNames(changes: Change[]): Promise<void> {
    const ids = new Set<string>();
    changes.forEach((c) => [c.who, ...(c.field === "owner" ? [String(c.from), String(c.to)] : [])].forEach((id) => id !== "" && !this.names.has(id) && ids.add(id)));
    const list = Array.from(ids);
    for (let i = 0; i < list.length; i += 25) {
      const some = list.slice(i, i + 25);
      try {
        const r = await this.get<{ value: Row[] }>(`systemusers?$select=fullname&$filter=${some.map((x) => `systemuserid eq ${x}`).join(" or ")}`);
        r.value.forEach((u) => this.names.set(str(u.systemuserid), str(u.fullname)));
      } catch {
        // Names are nice to have. Without them the story leaves the person out.
      }
    }
  }
}

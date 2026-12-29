import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { Dataverse, Loaded, MAX_DEALS } from "./dataverse";
import { DAY } from "./history";
import { fill, isGerman, Texts, textsFor } from "./texts";
import { button, el, FilmView } from "./view";

interface HostInfo {
  page?: { getClientUrl?: () => string };
}
const MONTHS = [1, 3, 6, 12];

export class PipelineTimeMachine implements ComponentFramework.StandardControl<IInputs, IOutputs> {
  private context!: ComponentFramework.Context<IInputs>;
  private t!: Texts;
  private locale = "en-GB";
  private root!: HTMLElement;
  private body!: HTMLElement;
  private bar!: HTMLElement;
  private dataverse!: Dataverse;
  private film: FilmView | null = null;
  private months = 3;
  private owner = "";
  private owners = new Map<string, string>();
  private started = false;
  /** Goes up with every load, so an old answer never replaces a newer one. */
  private turn = 0;

  public init(context: ComponentFramework.Context<IInputs>, _n: () => void, _s: ComponentFramework.Dictionary, container: HTMLDivElement): void {
    this.context = context;
    const { languageId, userId } = context.userSettings;
    this.t = textsFor(languageId);
    this.locale = isGerman(languageId) ? "de-DE" : "en-GB";
    const wanted = context.parameters.months?.raw ?? 0;
    if (MONTHS.includes(wanted)) this.months = wanted;
    this.dataverse = new Dataverse((context as unknown as HostInfo).page?.getClientUrl?.() ?? window.location.origin, userId.replace(/[{}]/g, "").toLowerCase());
    this.bar = el("div", "ptm-top");
    this.body = el("div");
    this.root = el("div", "ptm", this.bar, this.body);
    container.classList.add("ptm-host");
    container.append(this.root);
  }

  public updateView(context: ComponentFramework.Context<IInputs>): void {
    this.context = context;
    if (this.started) return;
    const table = context.parameters.deals.getTargetEntityType();
    if (!table) return; // the view isn't ready yet
    this.started = true;
    if (table !== "opportunity") this.say(this.t.wrongTable);
    else void this.load();
  }

  public getOutputs(): IOutputs {
    return {};
  }

  public destroy(): void {
    this.turn++;
    this.film?.destroy();
  }

  private say(text: string, retry = false): void {
    this.film?.destroy();
    this.film = null;
    const p = el("p", "ptm-message", text);
    p.setAttribute("role", "status");
    this.body.replaceChildren(p, ...(retry ? [button(this.t.retry, "ptm-button", () => void this.load())] : []));
  }

  private async load(): Promise<void> {
    const turn = ++this.turn;
    const old = () => turn !== this.turn;
    this.drawBar();
    this.say(this.t.loading);
    try {
      const data = await this.dataverse.load(
        { months: this.months, owner: this.owner },
        (n, all) => {
          const p = this.body.querySelector(".ptm-message");
          if (!old() && p && all > 0) p.textContent = fill(this.t.progress, { n, all });
        },
        old
      );
      if (data === null || old()) return;
      data.deals.forEach((d) => {
        const name = data.people.get(d.now.owner);
        if (name) this.owners.set(d.now.owner, name);
      });
      this.drawBar();
      if (data.deals.size === 0) {
        this.say(this.t.none);
        return;
      }
      this.film?.destroy();
      this.film = new FilmView(data, this.t, this.locale, (id) => void this.context.navigation.openForm({ entityName: "opportunity", entityId: id, openInNewWindow: true }));
      const info = data.converted ? fill(this.t.converted, { c: data.currency }) : "";
      this.body.replaceChildren(...this.hints(data).map((h) => el("p", h === info ? "ptm-hint ptm-info" : "ptm-hint", h)), this.film.root);
    } catch {
      if (!old()) this.say(this.t.failed, true);
    }
  }

  /** Says plainly what the film can't know. The most important reason comes first and replaces the others. */
  private hints(d: Loaded): string[] {
    const t = this.t;
    const day = (x: number) => new Intl.DateTimeFormat(this.locale, { day: "numeric", month: "long", year: "numeric" }).format(x);
    const out: string[] = [];
    if (d.noRight) out.push(t.noRight);
    else if (!d.tableAudited) out.push(t.auditOff);
    else if (d.recordedFrom > d.end) out.push(t.noHistory);
    else if (d.recordedFrom > d.start + DAY) out.push(fill(t.partHistory, { d: day(d.recordedFrom) }));
    if (!d.noRight && d.tableAudited && d.notRecorded.length > 0) out.push(fill(t.notRecorded, { f: d.notRecorded.join(", ") }));
    if (d.unreadable > 0) out.push(fill(t.unreadable, { n: d.unreadable }));
    if (d.more) out.push(fill(t.more, { n: MAX_DEALS }));
    if (d.converted) out.push(fill(t.converted, { c: d.currency }));
    return out;
  }

  private drawBar(): void {
    const t = this.t;
    const pick = (label: string, options: [string, string][], value: string, change: (v: string) => void) => {
      const select = document.createElement("select");
      options.forEach(([v, name]) => select.add(new Option(name, v, false, v === value)));
      select.addEventListener("change", () => change(select.value));
      return el("label", "ptm-choice", el("span", "", label), select);
    };
    const people = Array.from(this.owners).sort((a, b) => a[1].localeCompare(b[1]));
    const focus = Array.from(this.bar.querySelectorAll("select")).indexOf(document.activeElement as HTMLSelectElement);
    this.bar.replaceChildren(
      pick(t.period, [["0", t.m0], ["1", t.m1], ["3", t.m3], ["6", t.m6], ["12", t.m12]], String(this.months), (v) => {
        this.months = Number(v);
        void this.load();
      }),
      pick(t.owner, [["", t.everyone], ["me", t.me], ...people], this.owner, (v) => {
        this.owner = v;
        void this.load();
      })
    );
    if (focus >= 0) this.bar.querySelectorAll("select")[focus]?.focus();
  }
}

import test from "node:test"; import assert from "node:assert/strict"; import { load } from "../load.mjs";
const H = await load("history"); const { DAY, OPEN, WON, LOST } = H; const T0 = Date.UTC(2026, 9, 1), END = T0 + 90 * DAY, at = d => T0 + d * DAY;
const st = (o = {}) => ({ value: 100, stage: "1-Qualify", close: "2026-12-01", owner: "u1", status: OPEN, ...o });
const deal = (id, now, created = T0 - 100 * DAY) => [id, { id, name: id.toUpperCase(), created, now: st(now) }];
const ch = (id, d, field, from, to) => ({ id, t: at(d), field, from, to, who: "u1" });
const hist = (deals, changes) => new H.History(new Map(deals), changes, T0, END);
const entry = (when, was, is, extra = {}) => ({ AuditRecord: { createdon: new Date(when).toISOString(), operation: 2, _userid_value: "u9", ...extra }, OldValue: was, NewValue: is });

test("at: undoes changes step by step and leaves today's deals alone", () => {
  const h = hist([deal("a", { value: 45 })], [ch("a", 38, "value", 80, 45), ch("a", 24, "value", 120, 80)]);
  assert.deepEqual([0, 23.9, 24, 30, 38, 90].map(d => h.at(at(d)).get("a").value), [120, 120, 80, 80, 45, 45]);
  h.at(T0).get("a").value = 1; assert.equal(h.deals.get("a").now.value, 45);
});
test("at: a deal doesn't exist before it was created", () => {
  const h = hist([deal("a", {}, at(10))], [{ id: "a", t: at(10), field: "created", from: "", to: "", who: "" }]);
  assert.equal(h.at(at(9)).has("a"), false); assert.equal(h.at(at(10)).has("a"), true);
});
test("history: ignores changes from before the start and of unknown deals", () => {
  const h = hist([deal("a", {})], [ch("a", -1, "value", 1, 100), ch("zz", 5, "value", 1, 2)]); assert.equal(h.log.length, 0); assert.equal(h.at(T0).get("a").value, 100);
});
test("lastChange and of", () => {
  const h = hist([deal("a", {}), deal("b", {})], [ch("a", 5, "value", 1, 2), ch("a", 20, "value", 2, 100), ch("b", 7, "stage", "x", "y")]);
  assert.equal(h.lastChange("a", at(4)), null); assert.equal(h.lastChange("a", at(19)), at(5)); assert.equal(h.lastChange("a", END), at(20)); assert.deepEqual(h.of("a").map(c => c.t), [at(5), at(20)]);
});
test("explain: every deal lands in exactly one group and the sums add up", () => {
  const a = new Map([["won", st({ value: 10 })], ["lost", st({ value: 20 })], ["less", st({ value: 50 })], ["more", st({ value: 5 })], ["same", st({ value: 7 })], ["old", st({ value: 99, status: LOST })]]);
  const b = new Map([["won", st({ value: 12, status: WON })], ["lost", st({ value: 20, status: LOST })], ["less", st({ value: 30 })], ["more", st({ value: 8 })], ["same", st({ value: 7 })], ["old", st({ value: 99 })], ["new", st({ value: 40 })]]);
  const e = H.explain(a, b); assert.deepEqual(e.total, { won: 10, lost: 20, smaller: 20, bigger: 3, fresh: 139 }); assert.equal(e.start, 92); assert.equal(e.end, 184);
  assert.equal(e.start - 10 - 20 - 20 + 3 + 139, e.end); assert.deepEqual(e.parts.fresh.map(p => p.id), ["old", "new"]);
});
test("explain: a new deal that was already closed again is in no group", () => { const e = H.explain(new Map(), new Map([["x", st({ status: WON })]])); assert.deepEqual(Object.values(e.total), [0, 0, 0, 0, 0]); });
test("explain: two empty days", () => { const e = H.explain(new Map(), new Map()); assert.equal(e.start + e.end, 0); });
test("weight: won and lost first, then money, then stage", () => {
  const w = [[ch("a", 1, "status", 0, 1), 5], [ch("a", 1, "value", 10, 90), 90], [ch("a", 1, "stage", "a", "b"), 90], [ch("a", 1, "close", "a", "b"), 90]].map(([c, v]) => H.weight(c, v)); assert.deepEqual([...w].sort((x, y) => y - x), w); assert.equal(H.weight({ field: "created" }, 33), 33);
});
test("scenes: one per change, limited when there are thousands, always ends today", () => {
  const few = hist([deal("a", {})], [ch("a", 1, "value", 1, 2), ch("a", 1, "close", "", "x"), ch("a", 3, "value", 2, 100)]); assert.deepEqual(H.scenes(few), [at(1), at(3), END]);
  const many = hist([deal("a", {})], Array.from({ length: 3000 }, (_, i) => ch("a", 0.01 + i * 0.0299, "value", i, i + 1))); const s = H.scenes(many); assert.ok(s.length <= 82, String(s.length)); assert.ok(s.every((x, i) => i === 0 || x > s[i - 1])); assert.equal(s.at(-1), END);
  assert.deepEqual(H.scenes(hist([deal("a", {})], [])), [END]);
});
test("toState: empty, text and foreign currency", () => {
  assert.deepEqual(H.toState({ estimatedvalue: 200, stepname: "2-Develop", estimatedclosedate: "2026-12-01T00:00:00Z", _ownerid_value: "u", statecode: 1 }, 2), { value: 100, stage: "2-Develop", close: "2026-12-01", owner: "u", status: 1 });
  assert.deepEqual(H.toState({ estimatedvalue: null, stepname: null, estimatedclosedate: null, _ownerid_value: null }, 1), { value: 0, stage: "", close: "", owner: "", status: 0 });
});
test("readChanges: exactly the format from the sandbox", () => {
  const c = H.readChanges("a", [entry(at(3), { "@odata.type": "#x", estimatedvalue: 1, estimatedvalue_base: 910 }, { "@odata.type": "#x", estimatedvalue: 120000, estimatedclosedate: "2027-01-29", estimatedvalue_base: 1 })], 1);
  assert.deepEqual(c.map(x => [x.field, x.from, x.to, x.who]), [["value", 1, 120000, "u9"], ["close", "", "2027-01-29", "u9"]]);
});
test("readChanges: emptied field, untracked column, markers, creation and missing parts", () => {
  assert.deepEqual(H.readChanges("a", [entry(at(3), { estimatedclosedate: "2027-01-29" }, {})], 1).map(x => [x.from, x.to]), [["2027-01-29", ""]]);
  assert.equal(H.readChanges("a", [entry(at(3), { msdyn_forecastcategory: 1 }, { msdyn_forecastcategory: 5 }), { AuditRecord: { createdon: "2026-12-29T18:43:22Z", operation: 2, action: 105 } }, entry(at(1), {}, { estimatedvalue: 5 }, { operation: 1 })], 1).length, 0);
});
test("readChanges: winning a deal", () => { const c = H.readChanges("a", [entry(at(9), { statuscode: 1, statecode: 0 }, { statuscode: 3, statecode: 1, actualvalue: 110000, actualclosedate: "2026-12-29" })], 1); assert.deepEqual(c.map(x => [x.field, x.from, x.to]), [["status", 0, 1]]); });
test("two changes in the same millisecond are undone in the right order", () => {
  // Dynamics returns the newest entry first.
  const c = H.readChanges("a", [entry(at(5), { estimatedvalue: 2 }, { estimatedvalue: 3 }), entry(at(5), { estimatedvalue: 1 }, { estimatedvalue: 2 })], 1);
  assert.equal(hist([deal("a", { value: 3 })], c).at(at(4)).get("a").value, 1);
});
test("withKnownDates: closing date fills in when the change wasn't recorded", () => {
  const [, d] = deal("a", { status: WON }, at(10)); const c = H.withKnownDates(d, "2026-11-15", []); assert.deepEqual(c.map(x => x.field), ["created", "status"]); assert.equal(new Date(c[1].t).getDate(), 15); assert.equal(c[1].to, WON);
  assert.equal(H.withKnownDates(d, "2026-11-15", [ch("a", 40, "status", 0, 1)]).filter(x => x.field === "status").length, 1);
  assert.equal(H.withKnownDates({ ...d, now: st() }, "", []).length, 1);
  const early = H.withKnownDates(d, "2026-10-01", []); assert.ok(early[1].t > early[0].t, "never closed before it was created");
});
test("recordedFrom: the switch-on marker beats older entries", () => {
  const on = t => ({ AuditRecord: { createdon: new Date(t).toISOString(), operation: 2, action: 105 } });
  assert.equal(H.recordedFrom([]), Infinity); assert.equal(H.recordedFrom([{ created: 0, details: [] }]), Infinity);
  assert.equal(H.recordedFrom([{ created: 0, details: [entry(at(-50), {}, {}), on(at(40)), entry(at(60), {}, {})] }]), at(40));
  assert.equal(H.recordedFrom([{ created: 0, details: [on(at(5)), on(at(30))] }]), at(30)); assert.equal(H.recordedFrom([{ created: 0, details: [entry(at(-9), {}, {})] }]), at(-9));
});
test("recordedFrom: a deal created without a trace shows a gap", () => {
  const old = { created: 0, details: [entry(at(-50), {}, {}), entry(at(33), {}, {})] }; assert.equal(H.recordedFrom([old, { created: at(20), details: [] }]), at(33));
  assert.equal(H.recordedFrom([{ created: 0, details: [entry(at(-50), {}, {})] }, { created: at(20), details: [] }]), Infinity);
  assert.equal(H.recordedFrom([old, { created: at(20), details: [entry(at(20), {}, {}, { operation: 1 })] }]), at(-50));
});
test("readChanges: a save that doesn't really change anything isn't a change", () => { assert.equal(H.readChanges("a", [entry(at(3), { estimatedclosedate: "2027-01-29" }, { estimatedclosedate: "2027-01-29T00:00:00Z" })], 1).length, 0); });
test("withKnownDates: the first stage belongs to creating the deal, a later one doesn't", () => {
  const [, d] = deal("a", { stage: "1-Qualify" }, at(10)); const first = s => ({ id: "a", t: at(10) + s * 1000, field: "stage", from: "", to: "1-Qualify", who: "" });
  assert.deepEqual(H.withKnownDates(d, "", [first(3)]).map(c => c.field), ["created"]); assert.equal(hist([["a", d]], H.withKnownDates(d, "", [first(3)])).at(at(10)).get("a").stage, "1-Qualify");
  assert.equal(H.withKnownDates(d, "", [first(3600)]).length, 2);
});

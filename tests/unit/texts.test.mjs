import test from "node:test"; import assert from "node:assert/strict"; import { load } from "../load.mjs";
const { textsFor, fill, isGerman } = await load("texts"); const en = textsFor(1033), de = textsFor(1031), holes = s => (s.match(/\{\w+\}/g) ?? []).sort().join();
test("German and English have the same texts with the same placeholders", () => { assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort()); for (const k in en) assert.equal(holes(de[k]), holes(en[k]), k); });
test("no text is empty", () => { for (const t of [en, de]) for (const k in t) assert.ok(t[k].trim(), k); });
test("languages: all German variants, English for the rest", () => { assert.deepEqual([1031, 2055, 3079, 1033, 1025, 0].map(isGerman), [true, true, true, false, false, false]); });
test("fill: special characters stay as they are, unknown placeholders stay visible", () => { assert.equal(fill("{x} is {y} {z}", { x: "$& <b>", y: 0 }), "$& <b> is 0 {z}"); });

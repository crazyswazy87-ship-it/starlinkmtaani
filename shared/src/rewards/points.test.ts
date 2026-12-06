import { test } from "node:test";
import assert from "node:assert/strict";
import { pointsEarned, computeSplit } from "./points.ts";
import { DEFAULT_REWARD_SETTINGS as D } from "../constants/index.ts";

const s = { ...D };

test("earning table from the brief", () => {
  const table: Array<[number, number]> = [[10,1],[20,2],[30,3],[50,5],[100,10],[200,20],[500,50],[1000,100]];
  for (const [ksh, pts] of table) assert.equal(pointsEarned(ksh, s), pts);
});
test("rounds down, never up", () => assert.equal(pointsEarned(19, s), 1));
test("points-only purchase earns nothing", () => assert.equal(pointsEarned(0, s), 0));
test("rejects non-integers and negatives", () => {
  assert.throws(() => pointsEarned(10.5, s));
  assert.throws(() => pointsEarned(-10, s));
});
test("20 points = KSh 20 credit", () => {
  const r = computeSplit(20, 20, 100, s);
  assert.ok(r.ok && r.split.creditValue === 20 && r.split.mpesaAmount === 0);
});
test("split: KSh 100, 60 points -> KSh 40 M-Pesa", () => {
  const r = computeSplit(100, 60, 60, s);
  assert.ok(r.ok && r.split.mpesaAmount === 40 && r.split.pointsUsed === 60);
});
test("insufficient balance", () => {
  const r = computeSplit(100, 60, 59, s);
  assert.deepEqual(r, { ok: false, error: "INSUFFICIENT_BALANCE" });
});
test("below minimum", () => {
  assert.deepEqual(computeSplit(100, 19, 500, s), { ok: false, error: "BELOW_MINIMUM" });
});
test("cannot overspend a package", () => {
  assert.deepEqual(computeSplit(50, 60, 500, s), { ok: false, error: "EXCEEDS_PRICE" });
});
test("zero points means full M-Pesa", () => {
  const r = computeSplit(50, 0, 0, s);
  assert.ok(r.ok && r.split.mpesaAmount === 50);
});
test("custom admin rates are respected", () => {
  assert.equal(pointsEarned(100, { ...s, earnUnitKsh: 5 }), 20);
});

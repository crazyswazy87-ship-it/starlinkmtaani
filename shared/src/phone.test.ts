import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeKenyanPhone as n } from "./phone.ts";
test("formats", () => {
  assert.equal(n("0713 112 926"), "254713112926");
  assert.equal(n("+254713112926"), "254713112926");
  assert.equal(n("713112926"), "254713112926");
  assert.equal(n("0113112926"), "254113112926");
});
test("rejects bad input", () => {
  assert.equal(n("0613112926"), null);
  assert.equal(n("07131129"), null);
  assert.equal(n("abc"), null);
});

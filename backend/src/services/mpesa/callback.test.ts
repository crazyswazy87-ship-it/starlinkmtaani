import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStkCallback } from "./callback.ts";

const ok = { Body: { stkCallback: { MerchantRequestID: "m1", CheckoutRequestID: "c1", ResultCode: 0, ResultDesc: "ok",
  CallbackMetadata: { Item: [{ Name: "Amount", Value: 20 }, { Name: "MpesaReceiptNumber", Value: "ABC123" }, { Name: "PhoneNumber", Value: 254713112926 }] } } } };

test("parses success", () => {
  assert.deepEqual(parseStkCallback(ok), { merchantRequestId: "m1", checkoutRequestId: "c1", resultCode: 0, resultDesc: "ok", amount: 20, receipt: "ABC123", phone: "254713112926" });
});
test("parses failure without metadata", () => {
  const r = parseStkCallback({ Body: { stkCallback: { MerchantRequestID: "m", CheckoutRequestID: "c", ResultCode: 1032, ResultDesc: "cancelled" } } });
  assert.equal(r?.resultCode, 1032); assert.equal(r?.receipt, null);
});
test("rejects malformed", () => {
  for (const bad of [null, {}, { Body: {} }, { Body: { stkCallback: { CheckoutRequestID: "c" } } }, { Body: { stkCallback: { MerchantRequestID: "m", CheckoutRequestID: "c", ResultCode: "0" } } }])
    assert.equal(parseStkCallback(bad), null);
});

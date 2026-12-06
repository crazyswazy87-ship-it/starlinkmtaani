export interface ParsedStkCallback {
  merchantRequestId: string;
  checkoutRequestId: string;
  resultCode: number;
  resultDesc: string;
  amount: number | null;
  receipt: string | null;
  phone: string | null;
}

interface Item { Name?: unknown; Value?: unknown }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Parses the Daraja STK callback body. Returns null for anything malformed. */
export function parseStkCallback(body: unknown): ParsedStkCallback | null {
  if (!isObj(body) || !isObj(body["Body"])) return null;
  const cb = body["Body"]["stkCallback"];
  if (!isObj(cb)) return null;
  const { MerchantRequestID, CheckoutRequestID, ResultCode, ResultDesc } = cb;
  if (typeof MerchantRequestID !== "string" || typeof CheckoutRequestID !== "string") return null;
  if (typeof ResultCode !== "number" || !Number.isInteger(ResultCode)) return null;

  const items: Item[] = isObj(cb["CallbackMetadata"]) && Array.isArray(cb["CallbackMetadata"]["Item"])
    ? (cb["CallbackMetadata"]["Item"] as Item[]) : [];
  const get = (name: string): unknown => items.find((i) => isObj(i) && i.Name === name)?.Value;
  const amt = get("Amount");
  const rcpt = get("MpesaReceiptNumber");
  const ph = get("PhoneNumber");
  return {
    merchantRequestId: MerchantRequestID,
    checkoutRequestId: CheckoutRequestID,
    resultCode: ResultCode,
    resultDesc: typeof ResultDesc === "string" ? ResultDesc : "",
    amount: typeof amt === "number" ? amt : null,
    receipt: typeof rcpt === "string" ? rcpt : null,
    phone: typeof ph === "number" || typeof ph === "string" ? String(ph) : null,
  };
}

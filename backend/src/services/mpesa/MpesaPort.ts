export type StkPushResult =
  | { ok: true; checkoutRequestId: string; merchantRequestId: string }
  | { ok: false; message: string };

export type StkQueryResult =
  | { ok: true; resultCode: number; resultDesc: string }
  /** Transaction still processing, or the query itself failed. Do not change payment state. */
  | { ok: false; message: string };

export interface MpesaPort {
  stkPush(req: { phone: string; amount: number; accountReference: string; description: string }): Promise<StkPushResult>;
  stkQuery(checkoutRequestId: string): Promise<StkQueryResult>;
}

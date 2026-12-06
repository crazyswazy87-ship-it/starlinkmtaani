import type { NotificationItem } from "@starlink/shared";
import type { Db } from "../../db/types.ts";
import type { SmsPort } from "../sms/SmsPort.ts";

export interface Notifier { notify(customerId: string | null, kind: NotificationItem["kind"], message: string): Promise<void> }
export const noopNotifier: Notifier = { async notify() { /* no-op */ } };

export const MESSAGES = {
  paymentSuccess: "Payment received! Your internet package is being activated.",
  paymentFailed: "Your payment was not completed. No internet was activated. Please try again.",
  activated: "You're connected! Enjoy your STARLINK MTAANI internet.",
  expired: "Your internet package has expired. Purchase another package to stay connected.",
  earned: (n: number) => `Congratulations! You've earned ${n} Star Points.`,
  redeemed: (pts: number, ksh: number) => `You've redeemed ${pts} Star Points worth KSh ${ksh} in internet credit.`,
} as const;

const SMS_KINDS: ReadonlySet<NotificationItem["kind"]> = new Set(["payment_success", "activated", "expired"]);

/** In-app notifications always; SMS only when enabled in settings and only for key events. Never throws. */
export class NotificationService implements Notifier {
  constructor(private readonly d: { db: Db; sms: SmsPort | null; now: () => Date; newId: () => string }) {}
  async notify(customerId: string | null, kind: NotificationItem["kind"], message: string): Promise<void> {
    if (!customerId) return;
    try {
      await this.d.db.createNotification({ id: this.d.newId(), customerId, kind, message, read: false, createdAt: this.d.now().toISOString() });
      if (this.d.sms && SMS_KINDS.has(kind) && (await this.d.db.getSettings())["notifications.smsEnabled"] === "true") {
        const u = await this.d.db.getUser(customerId);
        if (u?.phone) await this.d.sms.send(u.phone, message);
      }
    } catch { /* notifications must never break payments or sessions */ }
  }
}

import type { Db, PurchaseRecord, SessionRecord } from "../../db/types.ts";
import type { OmadaPort } from "../omada/OmadaPort.ts";
import { MESSAGES, noopNotifier, type Notifier } from "../notifications/NotificationService.ts";

export interface SessionDeps {
  db: Db;
  omada: OmadaPort;
  now: () => Date;
  newId: () => string;
  notifier?: Notifier;
  maxActivationAttempts?: number;
  expiryRetryAfterMs?: number;
}

export type SessionOpResult = { ok: true; expiryTime?: string; purchaseId?: string } | { ok: false; code: string; message: string };

export class SessionService {
  private readonly maxAttempts: number;
  private readonly retryAfter: number;
  private readonly notifier: Notifier;
  constructor(private readonly d: SessionDeps) {
    this.maxAttempts = d.maxActivationAttempts ?? 8;
    this.retryAfter = d.expiryRetryAfterMs ?? 30_000;
    this.notifier = d.notifier ?? noopNotifier;
  }

  /** Create (once) and try to activate the session for a verified purchase. */
  async activate(purchaseId: string): Promise<SessionRecord | null> {
    const { db } = this.d;
    const purchase = await db.getPurchase(purchaseId);
    if (!purchase || purchase.status !== "paid") return null; // never activate unpaid
    const ctx = await db.getContext(purchase.contextId);
    if (!ctx) return null;
    if (await db.isDeviceBlocked(ctx.clientMac)) return null; // paid but blocked: stays unactivated for admin review
    const session = await db.createSessionIfAbsent(this.newSession(purchase, ctx.clientMac));
    return this.tryAuthorize(session, purchase);
  }

  private newSession(p: PurchaseRecord, mac: string): SessionRecord {
    return {
      id: this.d.newId(), purchaseId: p.id, customerId: p.customerId, phone: p.phone, clientMac: mac, packageId: p.packageId,
      durationMinutes: p.durationMinutes, downloadSpeedMbps: p.downloadSpeedMbps, uploadSpeedMbps: p.uploadSpeedMbps, dataLimitMB: p.dataLimitMB,
      status: "payment_confirmed", authorizationStatus: "pending", attempts: 0, lastError: null, lastAttemptAt: null, startTime: null, expiryTime: null,
    };
  }

  private async tryAuthorize(session: SessionRecord, purchase: PurchaseRecord): Promise<SessionRecord | null> {
    const { db, omada } = this.d;
    // Claim: only one worker may move this session into an attempt.
    const claimed = await db.casSession(session.id, (s) => s.status === "payment_confirmed" || s.status === "activating",
      { status: "activating", attempts: session.attempts + 1, lastAttemptAt: this.d.now().toISOString() });
    if (!claimed) return db.getSession(session.id);

    const ctx = await db.getContext(purchase.contextId);
    if (!ctx) return this.fail(claimed, "Portal context expired");
    const r = await omada.authorizeClient({
      client: ctx, durationSeconds: claimed.durationMinutes * 60,
      downloadKbps: claimed.downloadSpeedMbps === null ? null : claimed.downloadSpeedMbps * 1000,
      uploadKbps: claimed.uploadSpeedMbps === null ? null : claimed.uploadSpeedMbps * 1000,
      dataLimitMB: claimed.dataLimitMB,
    });
    if (r.ok) {
      const start = this.d.now();
      const active = await db.casSession(claimed.id, (s) => s.status === "activating", {
        status: "active", authorizationStatus: "authorized", lastError: null,
        startTime: start.toISOString(), expiryTime: new Date(start.getTime() + claimed.durationMinutes * 60_000).toISOString(),
      });
      if (active) await this.notifier.notify(active.customerId, "activated", MESSAGES.activated);
      return active;
    }
    if (!r.retryable || claimed.attempts >= this.maxAttempts) return this.fail(claimed, `${r.code}: ${r.message}`);
    return db.casSession(claimed.id, (s) => s.status === "activating", { lastError: `${r.code}: ${r.message}` });
  }

  private fail(s: SessionRecord, reason: string): Promise<SessionRecord | null> {
    // Payment stays recorded. 'failed' surfaces in admin for manual retry or refund.
    return this.d.db.casSession(s.id, (x) => x.status === "activating", { status: "failed", authorizationStatus: "failed", lastError: reason });
  }

  /** Admin: put a failed session back in the queue (e.g. after fixing the controller). */
  async retryFailed(sessionId: string): Promise<SessionOpResult> {
    const s = await this.d.db.casSession(sessionId, (x) => x.status === "failed", { status: "activating", attempts: 0, authorizationStatus: "pending", lastError: null });
    if (!s) return { ok: false, code: "NOT_FAILED", message: "Session is not in a failed state" };
    const p = await this.d.db.getPurchase(s.purchaseId);
    if (p) await this.tryAuthorize(s, p);
    return { ok: true };
  }

  /** Worker: retry sessions stuck in 'activating' (e.g. controller was down). */
  async retryActivations(): Promise<number> {
    let n = 0;
    for (const s of await this.d.db.listSessionsByStatus("activating")) {
      const p = await this.d.db.getPurchase(s.purchaseId);
      if (!p) continue;
      await this.tryAuthorize(s, p); n++;
    }
    return n;
  }

  /** Worker: disconnect expired sessions. Safe to run concurrently or repeatedly. */
  async sweepExpired(): Promise<{ expired: number; retryLater: number }> {
    const nowMs = this.d.now().getTime();
    const due = [...(await this.d.db.listSessionsByStatus("active")), ...(await this.d.db.listSessionsByStatus("expiring"))]
      .filter((s) => s.expiryTime !== null && new Date(s.expiryTime).getTime() <= nowMs);
    let expired = 0, retryLater = 0;
    for (const s of due) {
      const seenAttempt = s.lastAttemptAt;
      const claimed = await this.d.db.casSession(s.id, (x) =>
        (x.status === "active") || (x.status === "expiring" && x.lastAttemptAt === seenAttempt && (seenAttempt === null || nowMs - new Date(seenAttempt).getTime() >= this.retryAfter)),
        { status: "expiring", lastAttemptAt: this.d.now().toISOString() });
      if (!claimed) continue; // another run owns it, or backoff not elapsed
      const r = await this.d.omada.disconnectClient(claimed.clientMac);
      // Opt-in: when the operator has proven on hardware that the controller ends access itself at the authorized
      // duration (OMADA_CONTROLLER_ENFORCES_EXPIRY=true), an adapter without a disconnect call may still close the session.
      const byController = !r.ok && r.code === "NOT_SUPPORTED" && this.d.omada.describe().controllerEnforcesExpiry;
      if (r.ok || byController) {
        const done = await this.d.db.casSession(claimed.id, (x) => x.status === "expiring", { status: "expired", lastError: byController ? "Ended by controller timeout (disconnect not supported by adapter)" : null });
        if (done) await this.notifier.notify(done.customerId, "expired", MESSAGES.expired);
        expired++;
      } else {
        await this.d.db.casSession(claimed.id, (x) => x.status === "expiring", { lastError: `${r.code}: ${r.message}` });
        retryLater++;
      }
    }
    return { expired, retryLater };
  }

  /**
   * Customer reconnect: moves the customer's unexpired session to the device behind `contextId`,
   * granting only the REMAINING time. Requires an authenticated customer (never MAC alone).
   */
  async reconnect(customerId: string, contextId: string): Promise<{ ok: true; purchaseId: string } | { ok: false; reason: "NO_ACTIVE_SESSION" | "ACTIVATING" | "UNAVAILABLE" }> {
    const { db, omada } = this.d;
    const ctx = await db.getContext(contextId);
    if (!ctx || (await db.isDeviceBlocked(ctx.clientMac))) return { ok: false, reason: "UNAVAILABLE" };
    const now = this.d.now().getTime();
    const mine = await db.listSessions({ customerId, statuses: ["active", "activating", "payment_confirmed"] });
    const live = mine.filter((s) => s.status === "active" && s.expiryTime && new Date(s.expiryTime).getTime() > now)
      .sort((a, b) => new Date(b.expiryTime as string).getTime() - new Date(a.expiryTime as string).getTime())[0];
    if (!live) return { ok: false, reason: mine.some((s) => s.status !== "active") ? "ACTIVATING" : "NO_ACTIVE_SESSION" };

    const remainingSeconds = Math.floor((new Date(live.expiryTime as string).getTime() - now) / 1000);
    const r = await omada.authorizeClient({ client: ctx, durationSeconds: remainingSeconds, downloadKbps: live.downloadSpeedMbps === null ? null : live.downloadSpeedMbps * 1000, uploadKbps: live.uploadSpeedMbps === null ? null : live.uploadSpeedMbps * 1000, dataLimitMB: live.dataLimitMB });
    if (!r.ok) return { ok: false, reason: "UNAVAILABLE" };
    if (live.clientMac !== ctx.clientMac) {
      await db.casSession(live.id, (x) => x.status === "active", { clientMac: ctx.clientMac });
      await omada.disconnectClient(live.clientMac); // best effort: the old device must not keep the time
    }
    return { ok: true, purchaseId: live.purchaseId };
  }

  /** Admin: end a session now. */
  async adminDisconnect(sessionId: string): Promise<SessionOpResult> {
    const s = await this.d.db.getSession(sessionId);
    if (!s) return { ok: false, code: "NOT_FOUND", message: "Session not found" };
    if (s.status !== "active" && s.status !== "expiring" && s.status !== "activating") return { ok: false, code: "NOT_ACTIVE", message: "Session is not active" };
    const r = await this.d.omada.disconnectClient(s.clientMac);
    if (!r.ok) return { ok: false, code: r.code, message: r.message };
    await this.d.db.casSession(sessionId, (x) => x.status === "active" || x.status === "expiring" || x.status === "activating", { status: "disconnected" });
    await this.notifier.notify(s.customerId, "expired", MESSAGES.expired);
    return { ok: true };
  }

  /** Admin: add time to an active session. The controller is re-authorized for the new remaining time first. */
  async extend(sessionId: string, minutes: number): Promise<SessionOpResult> {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10_080) return { ok: false, code: "BAD_MINUTES", message: "Minutes must be 1 to 10080" };
    const { db, omada } = this.d;
    const s = await db.getSession(sessionId);
    if (!s || s.status !== "active" || !s.expiryTime) return { ok: false, code: "NOT_ACTIVE", message: "Only active sessions can be extended" };
    const newExpiry = new Date(new Date(s.expiryTime).getTime() + minutes * 60_000);
    const ctxPurchase = await db.getPurchase(s.purchaseId);
    const ctx = ctxPurchase ? await db.getContext(ctxPurchase.contextId) : null;
    const client = ctx ?? { clientMac: s.clientMac, apMac: null, ssidName: null, radioId: null, site: null, raw: {} };
    const r = await omada.authorizeClient({ client: { ...client, clientMac: s.clientMac }, durationSeconds: Math.floor((newExpiry.getTime() - this.d.now().getTime()) / 1000), downloadKbps: s.downloadSpeedMbps === null ? null : s.downloadSpeedMbps * 1000, uploadKbps: s.uploadSpeedMbps === null ? null : s.uploadSpeedMbps * 1000, dataLimitMB: s.dataLimitMB });
    if (!r.ok) return { ok: false, code: r.code, message: r.message };
    const u = await db.casSession(sessionId, (x) => x.status === "active", { expiryTime: newExpiry.toISOString() });
    return u ? { ok: true, expiryTime: newExpiry.toISOString() } : { ok: false, code: "CONFLICT", message: "Session changed, try again" };
  }
}

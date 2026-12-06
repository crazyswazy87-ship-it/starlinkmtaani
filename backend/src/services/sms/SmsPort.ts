export interface SmsPort { send(phone: string, message: string): Promise<boolean> }

/** Dev only: prints messages (including OTP codes) to the server log. Refused in production by server.ts. */
export class ConsoleSms implements SmsPort {
  async send(phone: string, message: string): Promise<boolean> { console.log(JSON.stringify({ level: "info", sms: { to: phone, message } })); return true; }
}

/** Africa's Talking SMS. UNVERIFIED against a live account: confirm endpoint, sender ID and response format. */
export class AfricasTalkingSms implements SmsPort {
  constructor(private readonly cfg: { username: string; apiKey: string; senderId: string | null; sandbox: boolean },
    private readonly doFetch: (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean }>) {}
  async send(phone: string, message: string): Promise<boolean> {
    const host = this.cfg.sandbox ? "api.sandbox.africastalking.com" : "api.africastalking.com";
    const form = new URLSearchParams({ username: this.cfg.username, to: `+${phone}`, message });
    if (this.cfg.senderId) form.set("from", this.cfg.senderId);
    try {
      const r = await this.doFetch(`https://${host}/version1/messaging`, { method: "POST", headers: { apiKey: this.cfg.apiKey, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString() });
      return r.ok;
    } catch { return false; }
  }
}

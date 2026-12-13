
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  OmadaExternalPortal,
  type OmadaConfig,
  type OmadaHttpResponse,
} from "./OmadaExternalPortal.ts";

import type { PortalClientContext } from "./OmadaPort.ts";

const ctx: PortalClientContext = {
  clientMac: "AA-BB-CC-DD-EE-FF",
  apMac: "11-22-33-44-55-66",
  ssidName: "STARLINK",
  radioId: 0,
  site: "Default",
  raw: {},
};

const cfg = (over: Partial<OmadaConfig> = {}): OmadaConfig => ({
  baseUrl: "https://c:8043",
  operatorUser: "op",
  operatorPassword: "pw",
  omadacId: "auto",
  timeUnit: "microseconds",
  controllerEnforcesExpiry: false,
  disconnect: null,
  ...over,
});

const res = (
  json: unknown,
  status = 200,
  cookies: string[] = []
): OmadaHttpResponse => ({
  ok: status < 400,
  status,
  json: async () => json,
  headers: {
    get: () => null,
    getSetCookie: () => cookies,
  },
});

function fakeController(
  opts: {
    expireSessionOnce?: boolean;
    authError?: number;
  } = {}
) {
  const calls: Array<{
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
  }> = [];

  let logins = 0;
  let expire = opts.expireSessionOnce ?? false;

  const f = async (
    url: string,
    init: {
      method: string;
      headers: Record<string, string>;
      body?: string;
    }
  ) => {
    calls.push({ url, ...init });

    if (url.endsWith("/api/info")) {
      return res({
        errorCode: 0,
        result: { omadacId: "OID123" },
      });
    }

    if (url.includes("/hotspot/login")) {
      logins++;

      return res(
        {
          errorCode: 0,
          result: { token: `tok${logins}` },
        },
        200,
        [`TPOMADA_SESSIONID=sess${logins}; Path=/; HttpOnly`]
      );
    }

    if (url.includes("/extPortal/auth")) {
      if (expire) {
        expire = false;

        return res({
          errorCode: -1200,
          msg: "login required",
        });
      }

      return res({
        errorCode: opts.authError ?? 0,
      });
    }

    return res({ errorCode: 0 });
  };

  return {
    f,
    calls,
    logins: () => logins,
  };
}

test(
  "authorize: operator login, token, cookie and duration conversion",
  async () => {
    const c = fakeController();
    const o = new OmadaExternalPortal(cfg(), c.f);

    const result = await o.authorizeClient({
      client: ctx,
      durationSeconds: 3600,
      downloadKbps: null,
      uploadKbps: null,
      dataLimitMB: null,
    });

    assert.equal(result.ok, true);

    const login = c.calls.find((x) =>
      x.url.includes("/hotspot/login")
    )!;

    assert.equal(
      login.url,
      "https://c:8043/OID123/api/v2/hotspot/login"
    );

    assert.deepEqual(JSON.parse(login.body!), {
      name: "op",
      password: "pw",
    });

    const auth = c.calls.find((x) =>
      x.url.includes("/extPortal/auth")
    )!;

    assert.equal(
      auth.url,
      "https://c:8043/OID123/api/v2/hotspot/extPortal/auth?token=tok1"
    );

    assert.equal(
      auth.headers["Cookie"],
      "TPOMADA_SESSIONID=sess1"
    );

    assert.deepEqual(JSON.parse(auth.body!), {
      clientMac: "AA-BB-CC-DD-EE-FF",
      apMac: "11-22-33-44-55-66",
      ssidName: "STARLINK",
      radioId: 0,
      site: "Default",
      time: 3_600_000_000,
      authType: 4,
    });
  }
);

test(
  "session reuse and transparent re-login after expiration",
  async () => {
    const c = fakeController();
    const o = new OmadaExternalPortal(cfg(), c.f);

    await o.authorizeClient({
      client: ctx,
      durationSeconds: 60,
      downloadKbps: null,
      uploadKbps: null,
      dataLimitMB: null,
    });

    await o.authorizeClient({
      client: ctx,
      durationSeconds: 60,
      downloadKbps: null,
      uploadKbps: null,
      dataLimitMB: null,
    });

    assert.equal(c.logins(), 1);

    const c2 = fakeController({
      expireSessionOnce: true,
    });

    const o2 = new OmadaExternalPortal(cfg(), c2.f);

    const result = await o2.authorizeClient({
      client: ctx,
      durationSeconds: 60,
      downloadKbps: null,
      uploadKbps: null,
      dataLimitMB: null,
    });

    assert.equal(result.ok, true);
    assert.equal(c2.logins(), 2);
  }
);

test(
  "controller rejection is reported as retryable failure",
  async () => {
    const o = new OmadaExternalPortal(
      cfg(),
      fakeController({ authError: 7 }).f
    );

    const result = await o.authorizeClient({
      client: ctx,
      durationSeconds: 60,
      downloadKbps: null,
      uploadKbps: null,
      dataLimitMB: null,
    });

    assert.ok(
      !result.ok &&
      result.retryable &&
      result.code === "AUTHORIZE_FAILED" &&
      /errorCode 7/.test(result.message)
    );
  }
);

test("unreachable controller and bad credentials", async () => {
  const down = new OmadaExternalPortal(
    cfg(),
    async () => {
      throw new Error("ECONNREFUSED");
    }
  );

  const a = await down.authenticate();

  assert.ok(
    !a.ok &&
    a.retryable &&
    a.code === "NETWORK"
  );

  const bad = new OmadaExternalPortal(
    cfg({ omadacId: "none" }),
    async () =>
      res({
        errorCode: -30109,
        msg: "bad credentials",
      })
  );

  const b = await bad.authenticate();

  assert.ok(!b.ok && b.code === "LOGIN_FAILED");
});

test("no-prefix mode and seconds duration", async () => {
  const c = fakeController();

  const o = new OmadaExternalPortal(
    cfg({
      omadacId: "none",
      timeUnit: "seconds",
    }),
    c.f
  );

  await o.authorizeClient({
    client: ctx,
    durationSeconds: 90,
    downloadKbps: null,
    uploadKbps: null,
    dataLimitMB: null,
  });

  assert.ok(
    c.calls.some(
      (x) => x.url === "https://c:8043/api/v2/hotspot/login"
    )
  );

  const auth = c.calls.find((x) =>
    x.url.includes("/extPortal/auth")
  )!;

  assert.equal(JSON.parse(auth.body!).time, 90);
});

test(
  "disconnect and inventory are unsupported unless configured",
  async () => {
    const o = new OmadaExternalPortal(cfg(), fakeController().f);

    const disconnect = await o.disconnectClient(
      "AA-BB-CC-DD-EE-FF"
    );

    assert.ok(
      !disconnect.ok &&
      disconnect.code === "NOT_SUPPORTED" &&
      !disconnect.retryable
    );

    const results = [
      await o.getSites(),
      await o.getAccessPoints(),
      await o.getClients(),
      await o.getClientSession(),
    ];

    for (const result of results) {
      assert.ok(
        !result.ok &&
        result.code === "NOT_SUPPORTED"
      );
    }

    assert.equal(o.describe().canDisconnect, false);
    assert.equal(o.describe().configured, true);
  }
);

test(
  "configured disconnect request is substituted and authenticated",
  async () => {
    const c = fakeController();

    const o = new OmadaExternalPortal(
      cfg({
        disconnect: {
          method: "POST",
          path: "/api/v2/hotspot/clients/{mac}/unauth",
          body: { mac: "{mac}" },
        },
      }),
      c.f
    );

    const result = await o.disconnectClient(
      "AA-BB-CC-DD-EE-FF"
    );

    assert.equal(result.ok, true);

    const call = c.calls.find((x) =>
      x.url.includes("/unauth")
    )!;

    assert.equal(
      call.url,
      "https://c:8043/OID123/api/v2/hotspot/clients/AA-BB-CC-DD-EE-FF/unauth?token=tok1"
    );

    assert.deepEqual(JSON.parse(call.body!), {
      mac: "AA-BB-CC-DD-EE-FF",
    });

    assert.equal(o.describe().canDisconnect, true);
  }
);

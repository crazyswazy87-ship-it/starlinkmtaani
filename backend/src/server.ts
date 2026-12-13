
/**
 * STARLINK MTAANI
 * Main backend entry point.
 *
 * Responsibilities:
 * - Initialize environment configuration.
 * - Connect Appwrite TablesDB adapter.
 * - Initialize M-Pesa, Omada and SMS integrations.
 * - Initialize application services.
 * - Mount the framework-independent API Dispatcher.
 * - Configure security, CORS and error handling.
 * - Run background workers.
 * - Handle graceful shutdown.
 *
 * IMPORTANT:
 * Run exactly ONE backend instance when using these
 * in-process background workers.
 */

import { randomUUID } from "node:crypto";

import express, {
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import type { Server } from "node:http";

import helmet from "helmet";

import { loadEnv } from "./config/env.ts";

import { AppwriteDb } from "./db/AppwriteDb.ts";

import { MpesaService } from "./services/mpesa/MpesaService.ts";

import { NullOmada } from "./services/omada/NullOmada.ts";
import { OmadaExternalPortal } from "./services/omada/OmadaExternalPortal.ts";

import { RewardsService } from "./services/rewards/RewardsService.ts";
import { PaymentService } from "./services/payments/PaymentService.ts";
import { SessionService } from "./services/sessions/SessionService.ts";
import { NotificationService } from "./services/notifications/NotificationService.ts";

import { OtpService } from "./services/auth/OtpService.ts";
import { TokenService } from "./services/auth/TokenService.ts";

import { AdminService } from "./services/admin/AdminService.ts";

import {
  AfricasTalkingSms,
  ConsoleSms,
  type SmsPort,
} from "./services/sms/SmsPort.ts";

import { ApiHandlers } from "./api/handlers.ts";
import { AccountHandlers } from "./api/accountHandlers.ts";
import { AdminHandlers } from "./api/adminHandlers.ts";

import {
  Dispatcher,
  RateLimiter,
  buildRoutes,
} from "./api/router.ts";

// =====================================================
// 1. ENVIRONMENT
// =====================================================

const env = loadEnv();

// =====================================================
// 2. LOGGER
// =====================================================

type LogLevel = "info" | "warn" | "error";

const log = (
  level: LogLevel,
  message: string,
  extra: Record<string, unknown> = {},
): void => {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...extra,
  };

  const output = JSON.stringify(entry);

  if (level === "error") {
    console.error(output);
  } else if (level === "warn") {
    console.warn(output);
  } else {
    console.log(output);
  }
};

// =====================================================
// 3. SHARED UTILITIES
// =====================================================

const now = () => new Date();

const newId = () => randomUUID();

/**
 * Shared fetch adapter.
 *
 * Keep this compatible with the existing service ports.
 */
const httpFetch = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => fetch(url, init as RequestInit);

// =====================================================
// 4. SMS INTEGRATION
// =====================================================

let sms: SmsPort | null = null;

if (env.sms.provider === "console") {
  if (env.production) {
    throw new Error(
      "SMS_PROVIDER=console is not allowed in production.",
    );
  }

  sms = new ConsoleSms();

  log("warn", "Console SMS provider enabled. OTP codes may appear in logs.");
} else if (env.sms.provider === "africastalking") {
  sms = new AfricasTalkingSms(
    {
      username: env.sms.username,
      apiKey: env.sms.apiKey,
      senderId: env.sms.senderId,
      sandbox: env.sms.sandbox,
    },
    (url, init) => httpFetch(url, init),
  );

  log("info", "Africa's Talking SMS adapter initialized.");
} else {
  log(
    "warn",
    "No SMS provider configured. Customer OTP delivery is disabled.",
  );
}

/**
 * OTP service always receives an SMS port.
 * When SMS is disabled, sending returns false safely.
 */
const smsOrDisabled: SmsPort =
  sms ?? {
    send: async () => false,
  };

// =====================================================
// 5. DATABASE
// =====================================================

const db = new AppwriteDb(
  env.appwrite,
  env.appwrite.databaseId,
);

log("info", "Appwrite database adapter initialized.");

// =====================================================
// 6. OMADA INTEGRATION
// =====================================================

const omada = env.omada
  ? new OmadaExternalPortal(
      env.omada,
      (url, init) => fetch(url, init as RequestInit) as never,
    )
  : new NullOmada();

if (!env.omada) {
  log(
    "warn",
    "OMADA_BASE_URL is not configured. Using fail-closed NullOmada. Paid customers will not receive Wi-Fi access.",
  );
} else {
  log("info", "Omada integration initialized.");
}

// =====================================================
// 7. M-PESA INTEGRATION
// =====================================================

const mpesa = new MpesaService(
  {
    ...env.mpesa,

    callbackUrl:
      `${env.mpesa.publicApiUrl}/api/mpesa/callback/${env.mpesa.callbackSecret}`,
  },
  (url, init) => httpFetch(url, init),
);

/**
 * loadEnv validates all mandatory M-Pesa credentials.
 * This indicates configuration presence, not successful
 * Daraja authentication or transaction readiness.
 */
const mpesaConfigured = Boolean(
  env.mpesa.consumerKey &&
  env.mpesa.consumerSecret &&
  env.mpesa.shortcode &&
  env.mpesa.passkey &&
  env.mpesa.callbackSecret,
);

log("info", "M-Pesa adapter initialized.", {
  configured: mpesaConfigured,
  environment: env.mpesa.env,
});

// =====================================================
// 8. APPLICATION SERVICES
// =====================================================

const notifier = new NotificationService({
  db,
  sms,
  now,
  newId,
});

const rewards = new RewardsService(
  db,
  now,
);

const sessions = new SessionService({
  db,
  omada,
  now,
  newId,
  notifier,
});

const payments = new PaymentService({
  db,
  mpesa,
  rewards,
  now,
  newId,
  notifier,

  onPaid: async (purchaseId: string) => {
    await sessions.activate(purchaseId);
  },
});

const tokens = new TokenService(
  env.jwtSecret,
  now,
);

const otp = new OtpService({
  db,
  sms: smsOrDisabled,
  secret: env.jwtSecret,
  now,
  newId,
});

const admin = new AdminService({
  db,
  rewards,
  sessions,
  omada,
  now,
  newId,

  integrations: {
    mpesa: {
      configured: mpesaConfigured,
      env: env.mpesa.env,
    },

    sms: {
      configured: sms !== null,
    },
  },
});

// =====================================================
// 9. API HANDLERS
// =====================================================

const api = new ApiHandlers({
  db,
  payments,
  now,
  newId,
  mpesaCallbackSecret: env.mpesa.callbackSecret,
  contextTtlMs: 2 * 60 * 60 * 1000,
});

const accountHandlers = new AccountHandlers({
  db,
  otp,
  tokens,
  sessions,
  admin,
});

const adminHandlers = new AdminHandlers(
  admin,
  tokens,
);

// =====================================================
// 10. API DISPATCHER
// =====================================================

const dispatcher = new Dispatcher({
  routes: buildRoutes(
    api,
    accountHandlers,
    adminHandlers,
  ),

  tokens,

  allowedOrigins: env.allowedOrigins,

  limiter: new RateLimiter(
    () => Date.now(),
  ),

  customerActive: async (id: string) => {
    const user = await db.getUser(id);

    return user?.accountStatus === "active";
  },

  adminActive: async (id: string) => {
    const user = await db.getUser(id);

    return (
      user?.role === "admin" &&
      user.accountStatus === "active"
    );
  },

  onError: (error: unknown) => {
    log("error", "API dispatcher error", {
      error:
        error instanceof Error
          ? error.message
          : String(error),
    });
  },
});

// =====================================================
// 11. EXPRESS APPLICATION
// =====================================================

const app = express();

app.disable("x-powered-by");

// Configure this to match your actual reverse-proxy
// topology. Do not trust arbitrary client-supplied IPs.
app.set("trust proxy", 1);

// Security headers.
app.use(helmet());

// Request body size protection.
app.use(
  express.json({
    limit: "32kb",
    strict: true,
  }),
);

// =====================================================
// 12. CORS
// =====================================================

const allowedMethods = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
].join(",");

const allowedHeaders = [
  "Content-Type",
  "Authorization",
  "X-Requested-With",
].join(",");

app.use(
  (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    const origin = req.headers.origin;

    if (origin) {
      if (!env.allowedOrigins.includes(origin)) {
        res.status(403).json({
          ok: false,
          error: {
            code: "ORIGIN_NOT_ALLOWED",
            message: "This origin is not allowed.",
          },
        });

        return;
      }

      res.setHeader(
        "Access-Control-Allow-Origin",
        origin,
      );

      res.setHeader("Vary", "Origin");

      res.setHeader(
        "Access-Control-Allow-Credentials",
        "true",
      );
    }

    if (req.method === "OPTIONS") {
      res.setHeader(
        "Access-Control-Allow-Methods",
        allowedMethods,
      );

      res.setHeader(
        "Access-Control-Allow-Headers",
        allowedHeaders,
      );

      res.setHeader(
        "Access-Control-Max-Age",
        "600",
      );

      res.sendStatus(204);
      return;
    }

    next();
  },
);

// =====================================================
// 13. HEALTH CHECK
// =====================================================

app.get(
  "/healthz",
  (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      ok: true,
      service: "starlink-mtaani-api",
      status: "running",
      timestamp: now().toISOString(),
    });
  },
);

// =====================================================
// 14. API ROUTES
// =====================================================

app.use(
  "/api",
  async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const headers: Record<
        string,
        string | undefined
      > = {};

      for (const [key, value] of Object.entries(req.headers)) {
        headers[key] = Array.isArray(value)
          ? value.join(",")
          : value;
      }

      const query: Record<string, string> = {};

      for (const [key, value] of Object.entries(req.query)) {
        if (typeof value === "string") {
          query[key] = value;
        }
      }

      const output = await dispatcher.handle({
        method: req.method,
        path: req.path,
        query,
        body: req.body as unknown,
        headers,
        ip: req.ip ?? "unknown",
      });

      // Authentication cookies.
      for (const cookie of output.cookies ?? []) {
        const cookieOptions = {
          httpOnly: true,
          secure: env.production,
          sameSite: env.cookieSameSite,
          path: "/",
        } as const;

        if ("clear" in cookie) {
          res.clearCookie(
            cookie.name,
            cookieOptions,
          );
        } else {
          if (
            !Number.isFinite(cookie.maxAgeSec) ||
            cookie.maxAgeSec < 0
          ) {
            throw new Error("Invalid authentication cookie lifetime.");
          }

          res.cookie(
            cookie.name,
            cookie.value,
            {
              ...cookieOptions,
              maxAge: cookie.maxAgeSec * 1000,
            },
          );
        }
      }

      res.setHeader(
        "Cache-Control",
        "no-store",
      );

      res.status(output.status).json(output.body);
    } catch (error) {
      // Express 4 does not automatically forward
      // rejected async middleware promises.
      next(error);
    }
  },
);

// =====================================================
// 15. NOT FOUND
// =====================================================

app.use(
  (
    req: Request,
    res: Response,
  ) => {
    res.status(404).json({
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "The requested endpoint does not exist.",
      },
    });
  },
);

// =====================================================
// 16. GLOBAL ERROR HANDLER
// =====================================================

const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _req,
  res,
  next,
) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const status =
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof (error as { status?: unknown }).status === "number"
      ? (error as { status: number }).status
      : undefined;

  const validClientError =
    status === 400 ||
    status === 413 ||
    status === 415;

  const responseStatus = validClientError
    ? status
    : 500;

  log(
    responseStatus >= 500 ? "error" : "warn",
    "HTTP request error",
    {
      status: responseStatus,
      error:
        error instanceof Error
          ? error.message
          : String(error),
    },
  );

  res.status(responseStatus).json({
    ok: false,
    error: {
      code:
        responseStatus === 400
          ? "BAD_REQUEST"
          : responseStatus === 413
            ? "PAYLOAD_TOO_LARGE"
            : responseStatus === 415
              ? "UNSUPPORTED_MEDIA_TYPE"
              : "INTERNAL_SERVER_ERROR",

      message:
        responseStatus === 400
          ? "Invalid request body."
          : responseStatus === 413
            ? "Request body is too large."
            : responseStatus === 415
              ? "Unsupported request content type."
              : "An unexpected server error occurred.",
    },
  });
};

app.use(errorHandler);

// =====================================================
// 17. BACKGROUND WORKERS
// =====================================================

type Worker = {
  name: string;
  intervalMs: number;
  task: () => Promise<unknown>;
};

const workers: Worker[] = [
  {
    name: "session-expiry",
    intervalMs: 30_000,
    task: () => sessions.sweepExpired(),
  },

  {
    name: "activation-retry",
    intervalMs: 30_000,
    task: () => sessions.retryActivations(),
  },

  {
    name: "payment-reconcile",
    intervalMs: 60_000,
    task: () => payments.reconcile(
      45_000,
      5 * 60_000,
    ),
  },

  {
    name: "points-expiry",
    intervalMs: 6 * 60 * 60_000,
    task: () => rewards.expireInactive(),
  },
];

const workerTimers: ReturnType<typeof setInterval>[] = [];

const workerRunning = new Set<string>();

let workersStarted = false;

function startWorkers(): void {
  if (workersStarted) {
    throw new Error("Background workers have already been started.");
  }

  workersStarted = true;

  for (const worker of workers) {
    const timer = setInterval(() => {
      if (workerRunning.has(worker.name)) {
        log("warn", "Worker execution skipped because previous run is still active.", {
          worker: worker.name,
        });

        return;
      }

      workerRunning.add(worker.name);

      void worker.task()
        .catch((error: unknown) => {
          log("error", "Background worker failed.", {
            worker: worker.name,
            error:
              error instanceof Error
                ? error.message
                : String(error),
          });
        })
        .finally(() => {
          workerRunning.delete(worker.name);
        });
    }, worker.intervalMs);

    workerTimers.push(timer);
  }

  log("info", "Background workers started.", {
    workers: workers.map((worker) => worker.name),
  });
}

function stopWorkers(): void {
  for (const timer of workerTimers) {
    clearInterval(timer);
  }

  workerTimers.length = 0;
  workersStarted = false;

  log("info", "Background worker timers stopped.");
}

// =====================================================
// 18. SERVER STARTUP
// =====================================================

let server: Server | null = null;

let shuttingDown = false;

function startServer(): void {
  server = app.listen(
    env.port,
    () => {
      log("info", "Starlink Mtaani API started.", {
        port: env.port,
        environment: env.nodeEnv,
        omada: omada.describe().adapter,
        mpesa: env.mpesa.env,
        sms: sms !== null,
      });

      startWorkers();
    },
  );

  server.on("error", (error: NodeJS.ErrnoException) => {
    log("error", "HTTP server error.", {
      code: error.code,
      error: error.message,
    });

    process.exitCode = 1;
  });
}

// =====================================================
// 19. GRACEFUL SHUTDOWN
// =====================================================

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  log("warn", "Shutdown requested.", {
    signal,
  });

  stopWorkers();

  if (!server) {
    process.exitCode = 0;
    return;
  }

  server.close((error?: Error) => {
    if (error) {
      log("error", "Server shutdown failed.", {
        error: error.message,
      });

      process.exitCode = 1;
      return;
    }

    log("info", "HTTP server closed successfully.");

    process.exitCode = 0;
  });
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

// =====================================================
// 20. START APPLICATION
// =====================================================

try {
  startServer();
} catch (error) {
  log("error", "Application startup failed.", {
    error:
      error instanceof Error
        ? error.message
        : String(error),
  });

  process.exitCode = 1;
}

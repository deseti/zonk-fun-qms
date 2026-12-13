import { type Context, Hono } from "hono";
import { cors } from "hono/cors";
import { checkDatabaseReady, findToken, listTokens, listTokenTrades, listTrades } from "./database";
import { type ApiConfig, type Bindings, readApiConfig } from "./env";
import { ApiError, ConfigurationError, DatabaseUnavailableError } from "./errors";
import { pageInfo, parsePage } from "./pagination";
import { serializeToken, serializeTrade, validateAddress } from "./serializers";

type Variables = {
  requestId: string;
};

type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>;

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const SERVICE_NAME = "zonk-fun-qms-api";

app.use(
  "*",
  cors({
    origin: (origin, context) => {
      const bindings = context.env as Bindings | undefined;
      const allowedOrigins = bindings?.CORS_ALLOWED_ORIGINS?.split(",")
        .map((value: string) => value.trim())
        .filter(Boolean);
      return allowedOrigins?.includes(origin) ? origin : "";
    },
    allowMethods: ["GET", "OPTIONS"],
    allowHeaders: ["Content-Type"],
    maxAge: 86_400,
  }),
);

function logError(error: unknown, context: AppContext): void {
  const errorCode =
    error instanceof ApiError
      ? error.code
      : error instanceof ConfigurationError
        ? "INVALID_CONFIGURATION"
        : error instanceof DatabaseUnavailableError
          ? "DATABASE_UNAVAILABLE"
          : "INTERNAL_ERROR";
  console.error(
    JSON.stringify({
      event: "api_error",
      requestId: context.get("requestId"),
      errorCode,
    }),
  );
}

function responseContext(config: ApiConfig) {
  return {
    chainId: config.chainId,
    factoryAddress: config.factoryAddress,
  };
}

app.use("*", async (context, next) => {
  const requestId = crypto.randomUUID();
  const startedAt = performance.now();
  context.set("requestId", requestId);
  context.header("X-Request-ID", requestId);

  await next();

  console.log(
    JSON.stringify({
      event: "api_request",
      requestId,
      method: context.req.method,
      path: context.req.path,
      status: context.res.status,
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
    }),
  );
});

app.onError((error, context) => {
  logError(error, context);
  const requestId = context.get("requestId");

  if (error instanceof ApiError) {
    return context.json(
      { error: { code: error.code, message: error.publicMessage }, requestId },
      error.status,
    );
  }
  if (error instanceof ConfigurationError) {
    return context.json(
      {
        error: {
          code: "SERVICE_NOT_CONFIGURED",
          message: "API service is not configured",
        },
        requestId,
      },
      503,
    );
  }
  if (error instanceof DatabaseUnavailableError) {
    return context.json(
      {
        error: {
          code: "DATABASE_UNAVAILABLE",
          message: "Indexed data is temporarily unavailable",
        },
        requestId,
      },
      503,
    );
  }
  return context.json(
    {
      error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" },
      requestId,
    },
    500,
  );
});

app.notFound((context) => context.json({ error: "Not Found" }, 404));

app.get("/", (context) =>
  context.json({
    service: SERVICE_NAME,
    message: "Zonk.fun QMS API",
  }),
);

app.get("/health", (context) =>
  context.json({
    service: SERVICE_NAME,
    status: "ok",
  }),
);

app.get("/readyz", async (context) => {
  try {
    const config = readApiConfig(context.env);
    await checkDatabaseReady(config);
    return context.json({
      service: SERVICE_NAME,
      status: "ready",
      ...responseContext(config),
    });
  } catch (error) {
    logError(error, context);
    return context.json(
      {
        service: SERVICE_NAME,
        status: "not_ready",
        error: { code: "NOT_READY", message: "API dependencies are not ready" },
        requestId: context.get("requestId"),
      },
      503,
    );
  }
});

app.get("/v1/tokens", async (context) => {
  const config = readApiConfig(context.env);
  const page = parsePage(context.req.url);
  const rows = await listTokens(config, page);
  const hasMore = rows.length > page.limit;
  return context.json({
    ...responseContext(config),
    data: rows.slice(0, page.limit).map(serializeToken),
    pagination: pageInfo(page, hasMore),
  });
});

app.get("/v1/tokens/:address", async (context) => {
  const config = readApiConfig(context.env);
  const tokenAddress = validateAddress(context.req.param("address"));
  const row = await findToken(config, tokenAddress);
  if (!row) {
    throw new ApiError(404, "TOKEN_NOT_FOUND", "Token was not found");
  }
  return context.json({
    ...responseContext(config),
    data: serializeToken(row),
  });
});

app.get("/v1/tokens/:address/trades", async (context) => {
  const config = readApiConfig(context.env);
  const tokenAddress = validateAddress(context.req.param("address"));
  const page = parsePage(context.req.url);
  const token = await findToken(config, tokenAddress);
  if (!token) {
    throw new ApiError(404, "TOKEN_NOT_FOUND", "Token was not found");
  }

  const rows = await listTokenTrades(config, tokenAddress, page);
  const hasMore = rows.length > page.limit;
  return context.json({
    ...responseContext(config),
    tokenAddress,
    data: rows.slice(0, page.limit).map(serializeTrade),
    pagination: pageInfo(page, hasMore),
  });
});

app.get("/v1/trades", async (context) => {
  const config = readApiConfig(context.env);
  const page = parsePage(context.req.url);
  const rows = await listTrades(config, page);
  const hasMore = rows.length > page.limit;
  return context.json({
    ...responseContext(config),
    data: rows.slice(0, page.limit).map(serializeTrade),
    pagination: pageInfo(page, hasMore),
  });
});

export default app;

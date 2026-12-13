import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../src/env";
import app from "../src/index";

const FACTORY_ADDRESS = "0x11cf478f1836dc69a309977e2d2b8350ce6238fd";
const TOKEN_ADDRESS = "0x5b355f308ca6a275fbf17765cb1db73fff20c066";
const CURVE_ADDRESS = "0x2f8bac78a824f0a43f36470fa5f8a0c832d46356";
const TX_HASH = `0x${"a".repeat(64)}`;

const ENV: Bindings = {
  QMS_CHAIN_ID: "19480",
  FACTORY_ADDRESS,
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-only-service-role-key",
};

function tokenRow(overrides: Record<string, unknown> = {}) {
  return {
    token_address: TOKEN_ADDRESS,
    curve_address: CURVE_ADDRESS,
    creator_address: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    factory_address: FACTORY_ADDRESS,
    name: "Zonk Test Token",
    symbol: "ZTT",
    total_supply: "1000000000000000000000000000",
    tx_hash: TX_HASH,
    log_index: "0",
    block_number: "114967",
    created_at: "2026-12-13T00:00:00Z",
    ...overrides,
  };
}

function tradeRow(overrides: Record<string, unknown> = {}) {
  return {
    tx_hash: TX_HASH,
    log_index: "1",
    factory_address: FACTORY_ADDRESS,
    token_address: TOKEN_ADDRESS,
    curve_address: CURVE_ADDRESS,
    side: "buy",
    trader_address: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    qms_gross_amount: "1000000000000000000",
    qms_net_amount: "990000000000000000",
    qms_fee_amount: "10000000000000000",
    token_amount: "9900000000000000000000000",
    block_number: "114968",
    traded_at: "2026-12-13T00:01:00Z",
    ...overrides,
  };
}

function mockedFetch() {
  return vi.mocked(fetch);
}

describe("API routes", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => Response.json([])),
    );
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("preserves API identification from GET /", async () => {
    const response = await app.request("/");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      service: "zonk-fun-qms-api",
      message: "Zonk.fun QMS API",
    });
    expect(response.headers.get("X-Request-ID")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    const requestLog = JSON.parse(vi.mocked(console.log).mock.calls[0][0] as string);
    expect(requestLog).toMatchObject({
      event: "api_request",
      method: "GET",
      path: "/",
      status: 200,
    });
    expect(requestLog.requestId).toBe(response.headers.get("X-Request-ID"));
  });

  it("preserves health status without requiring database configuration", async () => {
    const response = await app.request("/health");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      service: "zonk-fun-qms-api",
      status: "ok",
    });
  });

  it("allows only explicitly configured browser origins", async () => {
    const env = {
      ...ENV,
      CORS_ALLOWED_ORIGINS: "https://zonk.fun,http://localhost:5173",
    };
    const allowed = await app.request("/health", { headers: { Origin: "https://zonk.fun" } }, env);
    const denied = await app.request(
      "/health",
      { headers: { Origin: "https://untrusted.example" } },
      env,
    );

    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("https://zonk.fun");
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("returns readiness only when the indexed tables are accessible", async () => {
    mockedFetch().mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([]));

    const response = await app.request("/readyz", {}, ENV);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      service: "zonk-fun-qms-api",
      status: "ready",
      chainId: 19480,
      factoryAddress: FACTORY_ADDRESS,
    });
    expect(mockedFetch()).toHaveBeenCalledTimes(2);
    expect(mockedFetch().mock.calls[0][1]?.headers).toMatchObject({
      apikey: "test-only-service-role-key",
      Authorization: "Bearer test-only-service-role-key",
    });
  });

  it("returns not-ready when configuration or Supabase access is unavailable", async () => {
    const response = await app.request("/readyz");

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      service: "zonk-fun-qms-api",
      status: "not_ready",
      error: { code: "NOT_READY" },
    });
    expect(mockedFetch()).not.toHaveBeenCalled();
  });

  it("reports not-ready when Supabase cannot read the indexed schema", async () => {
    mockedFetch().mockResolvedValueOnce(new Response("unavailable", { status: 503 }));

    const response = await app.request("/readyz", {}, ENV);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      service: "zonk-fun-qms-api",
      status: "not_ready",
      error: { code: "NOT_READY" },
    });
  });

  it("returns paginated, on-chain token records from Supabase", async () => {
    mockedFetch().mockResolvedValueOnce(
      Response.json([
        tokenRow(),
        tokenRow({
          token_address: "0xcccccccccccccccccccccccccccccccccccccccc",
          symbol: "ZTT2",
        }),
        tokenRow({
          token_address: "0xdddddddddddddddddddddddddddddddddddddddd",
          symbol: "ZTT3",
        }),
      ]),
    );

    const response = await app.request("/v1/tokens?limit=2&offset=2", {}, ENV);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      chainId: 19480,
      factoryAddress: FACTORY_ADDRESS,
      data: [
        {
          address: TOKEN_ADDRESS,
          curveAddress: CURVE_ADDRESS,
          symbol: "ZTT",
          totalSupply: "1000000000000000000000000000",
          blockNumber: "114967",
        },
        { symbol: "ZTT2" },
      ],
      pagination: { limit: 2, offset: 2, hasMore: true, nextOffset: 4 },
    });
    const url = new URL(String(mockedFetch().mock.calls[0][0]));
    expect(url.pathname).toBe("/rest/v1/tokens");
    expect(url.searchParams.get("chain_id")).toBe("eq.19480");
    expect(url.searchParams.get("factory_address")).toBe(`eq.${FACTORY_ADDRESS}`);
    expect(url.searchParams.get("limit")).toBe("3");
    expect(url.searchParams.get("offset")).toBe("2");
    expect(url.searchParams.get("order")).toBe("created_at.desc,token_address.asc");
  });

  it("rejects invalid addresses and bounded pagination parameters", async () => {
    const invalidAddress = await app.request("/v1/tokens/not-an-address", {}, ENV);
    const invalidLimit = await app.request("/v1/tokens?limit=101", {}, ENV);
    const invalidOffset = await app.request("/v1/trades?offset=10001", {}, ENV);
    const duplicateLimit = await app.request("/v1/trades?limit=2&limit=3", {}, ENV);

    expect(invalidAddress.status).toBe(400);
    await expect(invalidAddress.json()).resolves.toMatchObject({
      error: { code: "INVALID_ADDRESS" },
    });
    expect(invalidLimit.status).toBe(400);
    expect(invalidOffset.status).toBe(400);
    expect(duplicateLimit.status).toBe(400);
    expect(mockedFetch()).not.toHaveBeenCalled();
  });

  it("rejects a chain ID other than QMS Testnet", async () => {
    const response = await app.request("/v1/tokens", {}, { ...ENV, QMS_CHAIN_ID: "1" });

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "SERVICE_NOT_CONFIGURED" },
    });
    expect(mockedFetch()).not.toHaveBeenCalled();
  });

  it("returns token details and a deterministic 404 for an unknown token", async () => {
    mockedFetch().mockResolvedValueOnce(Response.json([tokenRow()]));
    const found = await app.request(`/v1/tokens/${TOKEN_ADDRESS}`, {}, ENV);

    expect(found.status).toBe(200);
    await expect(found.json()).resolves.toMatchObject({
      chainId: 19480,
      data: { address: TOKEN_ADDRESS, symbol: "ZTT" },
    });

    mockedFetch().mockResolvedValueOnce(Response.json([]));
    const missing = await app.request(
      "/v1/tokens/0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      {},
      ENV,
    );
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toMatchObject({
      error: { code: "TOKEN_NOT_FOUND" },
    });
  });

  it("returns token trades only for an indexed token", async () => {
    mockedFetch()
      .mockResolvedValueOnce(Response.json([tokenRow()]))
      .mockResolvedValueOnce(Response.json([tradeRow()]));

    const response = await app.request(`/v1/tokens/${TOKEN_ADDRESS}/trades?limit=10`, {}, ENV);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      chainId: 19480,
      tokenAddress: TOKEN_ADDRESS,
      data: [
        {
          side: "buy",
          tokenAddress: TOKEN_ADDRESS,
          qmsGrossAmount: "1000000000000000000",
          qmsFeeAmount: "10000000000000000",
        },
      ],
      pagination: { limit: 10, offset: 0, hasMore: false, nextOffset: null },
    });
    const tradesUrl = new URL(String(mockedFetch().mock.calls[1][0]));
    expect(tradesUrl.pathname).toBe("/rest/v1/trades");
    expect(tradesUrl.searchParams.get("token_address")).toBe(`eq.${TOKEN_ADDRESS}`);
    expect(tradesUrl.searchParams.get("order")).toBe("block_number.desc,log_index.desc");
  });

  it("returns paginated global trades", async () => {
    mockedFetch().mockResolvedValueOnce(
      Response.json([tradeRow(), tradeRow({ side: "sell", log_index: "2" })]),
    );

    const response = await app.request("/v1/trades", {}, ENV);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      chainId: 19480,
      data: [
        { side: "buy", transactionHash: TX_HASH },
        { side: "sell", logIndex: "2" },
      ],
      pagination: { limit: 20, offset: 0, hasMore: false, nextOffset: null },
    });
  });

  it("returns a generic database error without leaking Supabase details", async () => {
    mockedFetch().mockResolvedValueOnce(
      new Response("sensitive database diagnostic", { status: 500 }),
    );

    const response = await app.request("/v1/trades", {}, ENV);
    const body = await response.text();

    expect(response.status).toBe(503);
    expect(body).toContain("DATABASE_UNAVAILABLE");
    expect(body).not.toContain("sensitive database diagnostic");
  });

  it("returns the existing JSON 404 for unknown routes", async () => {
    const response = await app.request("/not-a-route");

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "Not Found" });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchTokenTrades, fetchTokens } from "./api";

const FACTORY_ADDRESS = "0x11cf478f1836dc69a309977e2d2b8350ce6238fd";
const TOKEN_ADDRESS = "0x5b355f308ca6a275fbf17765cb1db73fff20c066";
const CURVE_ADDRESS = "0x2f8bac78a824f0a43f36470fa5f8a0c832d46356";
const TX_HASH = `0x${"a".repeat(64)}`;

function tokenRow(overrides: Record<string, unknown> = {}) {
  return {
    address: TOKEN_ADDRESS,
    curveAddress: CURVE_ADDRESS,
    creatorAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    factoryAddress: FACTORY_ADDRESS,
    name: "Zonk Test Token",
    symbol: "ZTT",
    totalSupply: "1000000000000000000000000000",
    transactionHash: TX_HASH,
    logIndex: "0",
    blockNumber: "114967",
    createdAt: "2026-12-13T00:00:00Z",
    ...overrides,
  };
}

describe("frontend API client", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_API_BASE_URL", "https://api.example.test");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("parses indexed tokens and preserves pagination metadata", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({
        chainId: 19480,
        factoryAddress: FACTORY_ADDRESS,
        data: [tokenRow()],
        pagination: { hasMore: true },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const page = await fetchTokens(24, 12);

    expect(page).toEqual({ data: [tokenRow()], hasMore: true });
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "https://api.example.test/v1/tokens?offset=24&limit=12",
    );
  });

  it("rejects indexed rows from another Factory", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        Response.json({
          chainId: 19480,
          factoryAddress: FACTORY_ADDRESS,
          data: [tokenRow({ factoryAddress: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" })],
          pagination: { hasMore: false },
        }),
      ),
    );

    await expect(fetchTokens(0, 24)).rejects.toThrow("invalid token record");
  });

  it("rejects responses from another chain", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        Response.json({
          chainId: 1,
          data: [tokenRow()],
          pagination: { hasMore: false },
        }),
      ),
    );

    await expect(fetchTokens(0, 24)).rejects.toThrow("invalid token page");
  });

  it("rejects trade rows that do not match the requested token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        Response.json({
          chainId: 19480,
          factoryAddress: FACTORY_ADDRESS,
          tokenAddress: TOKEN_ADDRESS,
          data: [
            {
              transactionHash: TX_HASH,
              logIndex: "1",
              factoryAddress: FACTORY_ADDRESS,
              tokenAddress: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
              curveAddress: CURVE_ADDRESS,
              side: "buy",
              traderAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
              qmsGrossAmount: "1000000000000000000",
              qmsNetAmount: "990000000000000000",
              qmsFeeAmount: "10000000000000000",
              tokenAmount: "1000000000000000000",
              blockNumber: "114968",
              timestamp: "2026-12-13T00:01:00Z",
            },
          ],
        }),
      ),
    );

    await expect(fetchTokenTrades(TOKEN_ADDRESS)).rejects.toThrow("unexpected token");
  });
});

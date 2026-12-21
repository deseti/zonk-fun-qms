import { FACTORY_ADDRESS, QMS_CHAIN_ID } from "./contracts";

export interface ApiToken {
  address: `0x${string}`;
  curveAddress: `0x${string}`;
  creatorAddress: `0x${string}`;
  factoryAddress: `0x${string}`;
  name: string;
  symbol: string;
  totalSupply: string;
  transactionHash: `0x${string}`;
  logIndex: string;
  blockNumber: string;
  createdAt: string;
}

export interface ApiTrade {
  transactionHash: `0x${string}`;
  logIndex: string;
  factoryAddress: `0x${string}`;
  tokenAddress: `0x${string}`;
  curveAddress: `0x${string}`;
  side: "buy" | "sell";
  traderAddress: `0x${string}`;
  qmsGrossAmount: string;
  qmsNetAmount: string;
  qmsFeeAmount: string;
  tokenAmount: string;
  blockNumber: string;
  timestamp: string;
}

export interface TokenPage {
  data: ApiToken[];
  hasMore: boolean;
}

function apiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  if (!configured) {
    throw new Error("The public API URL is not configured.");
  }

  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error("The public API URL is invalid.");
  }

  const isLocalHttp = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if ((url.protocol !== "https:" && !isLocalHttp) || url.username || url.password) {
    throw new Error("The public API URL must use HTTPS.");
  }

  return url.toString().replace(/\/$/, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAddress(value: unknown): value is `0x${string}` {
  return typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value);
}

function isHash(value: unknown): value is `0x${string}` {
  return typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
}

function isIntegerString(value: unknown): value is string {
  return typeof value === "string" && /^\d+$/.test(value);
}

function isApiToken(value: unknown): value is ApiToken {
  if (
    !isRecord(value) ||
    !isAddress(value.address) ||
    !isAddress(value.curveAddress) ||
    !isAddress(value.creatorAddress) ||
    !isAddress(value.factoryAddress) ||
    value.factoryAddress.toLowerCase() !== FACTORY_ADDRESS.toLowerCase() ||
    typeof value.name !== "string" ||
    typeof value.symbol !== "string" ||
    !isIntegerString(value.totalSupply) ||
    !isHash(value.transactionHash) ||
    !isIntegerString(value.logIndex) ||
    !isIntegerString(value.blockNumber) ||
    typeof value.createdAt !== "string" ||
    Number.isNaN(Date.parse(value.createdAt))
  ) {
    return false;
  }
  return true;
}

function parseToken(value: unknown): ApiToken {
  if (!isApiToken(value)) {
    throw new Error("The API returned an invalid token record.");
  }
  return value;
}

function isApiTrade(value: unknown): value is ApiTrade {
  if (
    !isRecord(value) ||
    !isHash(value.transactionHash) ||
    !isIntegerString(value.logIndex) ||
    !isAddress(value.factoryAddress) ||
    value.factoryAddress.toLowerCase() !== FACTORY_ADDRESS.toLowerCase() ||
    !isAddress(value.tokenAddress) ||
    !isAddress(value.curveAddress) ||
    (value.side !== "buy" && value.side !== "sell") ||
    !isAddress(value.traderAddress) ||
    !isIntegerString(value.qmsGrossAmount) ||
    !isIntegerString(value.qmsNetAmount) ||
    !isIntegerString(value.qmsFeeAmount) ||
    !isIntegerString(value.tokenAmount) ||
    !isIntegerString(value.blockNumber) ||
    typeof value.timestamp !== "string" ||
    Number.isNaN(Date.parse(value.timestamp))
  ) {
    return false;
  }
  return true;
}

function parseTrade(value: unknown): ApiTrade {
  if (!isApiTrade(value)) {
    throw new Error("The API returned an invalid trade record.");
  }
  return value;
}

async function requestJson(path: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(new URL(path, `${apiBaseUrl()}/`), {
    headers: { Accept: "application/json" },
    signal: signal ?? AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`The API request failed with status ${response.status}.`);
  }
  return response.json();
}

export async function checkApiReady(signal?: AbortSignal): Promise<void> {
  const payload = await requestJson("readyz", signal);
  if (
    !isRecord(payload) ||
    payload.status !== "ready" ||
    payload.chainId !== QMS_CHAIN_ID ||
    !isAddress(payload.factoryAddress) ||
    payload.factoryAddress.toLowerCase() !== FACTORY_ADDRESS.toLowerCase()
  ) {
    throw new Error("The API is not ready for the configured QMS Testnet deployment.");
  }
}

export async function fetchTokens(
  offset: number,
  limit: number,
  signal?: AbortSignal,
): Promise<TokenPage> {
  const query = new URLSearchParams({ offset: String(offset), limit: String(limit) });
  const payload = await requestJson(`v1/tokens?${query}`, signal);
  if (
    !isRecord(payload) ||
    payload.chainId !== QMS_CHAIN_ID ||
    !isAddress(payload.factoryAddress) ||
    payload.factoryAddress.toLowerCase() !== FACTORY_ADDRESS.toLowerCase() ||
    !Array.isArray(payload.data) ||
    !isRecord(payload.pagination) ||
    typeof payload.pagination.hasMore !== "boolean"
  ) {
    throw new Error("The API returned an invalid token page.");
  }
  return {
    data: payload.data.map(parseToken),
    hasMore: payload.pagination.hasMore,
  };
}

export async function fetchTokenTrades(address: string, signal?: AbortSignal): Promise<ApiTrade[]> {
  const query = new URLSearchParams({ limit: "50", offset: "0" });
  const payload = await requestJson(
    `v1/tokens/${encodeURIComponent(address)}/trades?${query}`,
    signal,
  );
  if (
    !isRecord(payload) ||
    payload.chainId !== QMS_CHAIN_ID ||
    !isAddress(payload.factoryAddress) ||
    payload.factoryAddress.toLowerCase() !== FACTORY_ADDRESS.toLowerCase() ||
    typeof payload.tokenAddress !== "string" ||
    payload.tokenAddress.toLowerCase() !== address.toLowerCase() ||
    !Array.isArray(payload.data)
  ) {
    throw new Error("The API returned an invalid trade list.");
  }
  const trades = payload.data.map(parseTrade);
  if (trades.some((trade) => trade.tokenAddress.toLowerCase() !== address.toLowerCase())) {
    throw new Error("The API returned trades for an unexpected token.");
  }
  return trades;
}

export async function fetchRecentTrades(offset: number, limit: number, signal?: AbortSignal): Promise<ApiTrade[]> {
  const query = new URLSearchParams({ offset: String(offset), limit: String(limit) });
  const payload = await requestJson(`v1/trades?${query}`, signal);
  if (
    !isRecord(payload) ||
    payload.chainId !== QMS_CHAIN_ID ||
    !isAddress(payload.factoryAddress) ||
    payload.factoryAddress.toLowerCase() !== FACTORY_ADDRESS.toLowerCase() ||
    !Array.isArray(payload.data)
  ) {
    throw new Error("The API returned an invalid trade page.");
  }
  return payload.data.map(parseTrade);
}

import type { ApiConfig } from "./env";
import { DatabaseUnavailableError } from "./errors";

export type DatabaseRow = Record<string, unknown>;

const TOKEN_COLUMNS =
  "token_address,curve_address,creator_address,factory_address,name,symbol,total_supply::text,tx_hash,log_index::text,block_number::text,created_at";
const TRADE_COLUMNS =
  "tx_hash,log_index::text,factory_address,token_address,curve_address,side,trader_address,qms_gross_amount::text,qms_net_amount::text,qms_fee_amount::text,token_amount::text,block_number::text,traded_at";

function tableUrl(config: ApiConfig, table: "tokens" | "trades", select: string): URL {
  const url = new URL(`rest/v1/${table}`, `${config.supabaseUrl}/`);
  url.searchParams.set("select", select);
  url.searchParams.set("chain_id", `eq.${config.chainId}`);
  url.searchParams.set("factory_address", `eq.${config.factoryAddress}`);
  return url;
}

async function requestRows(
  config: ApiConfig,
  url: URL,
  fetcher: typeof fetch,
): Promise<DatabaseRow[]> {
  try {
    const response = await fetcher(url, {
      headers: {
        apikey: config.supabaseServiceRoleKey,
        Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new DatabaseUnavailableError();
    }

    const payload: unknown = await response.json();
    if (
      !Array.isArray(payload) ||
      !payload.every(
        (row): row is DatabaseRow => typeof row === "object" && row !== null && !Array.isArray(row),
      )
    ) {
      throw new DatabaseUnavailableError();
    }
    return payload;
  } catch {
    throw new DatabaseUnavailableError();
  }
}

export interface PageQuery {
  limit: number;
  offset: number;
}

function applyPage(url: URL, page: PageQuery): URL {
  url.searchParams.set("order", "created_at.desc,token_address.asc");
  url.searchParams.set("limit", String(page.limit + 1));
  url.searchParams.set("offset", String(page.offset));
  return url;
}

export async function listTokens(
  config: ApiConfig,
  page: PageQuery,
  fetcher: typeof fetch = fetch,
): Promise<DatabaseRow[]> {
  return requestRows(config, applyPage(tableUrl(config, "tokens", TOKEN_COLUMNS), page), fetcher);
}

export async function findToken(
  config: ApiConfig,
  address: string,
  fetcher: typeof fetch = fetch,
): Promise<DatabaseRow | null> {
  const url = tableUrl(config, "tokens", TOKEN_COLUMNS);
  url.searchParams.set("token_address", `eq.${address}`);
  url.searchParams.set("limit", "1");
  const rows = await requestRows(config, url, fetcher);
  return rows[0] ?? null;
}

export async function listTokenTrades(
  config: ApiConfig,
  address: string,
  page: PageQuery,
  fetcher: typeof fetch = fetch,
): Promise<DatabaseRow[]> {
  const url = tableUrl(config, "trades", TRADE_COLUMNS);
  url.searchParams.set("token_address", `eq.${address}`);
  url.searchParams.set("order", "block_number.desc,log_index.desc");
  url.searchParams.set("limit", String(page.limit + 1));
  url.searchParams.set("offset", String(page.offset));
  return requestRows(config, url, fetcher);
}

export async function listTrades(
  config: ApiConfig,
  page: PageQuery,
  fetcher: typeof fetch = fetch,
): Promise<DatabaseRow[]> {
  const url = tableUrl(config, "trades", TRADE_COLUMNS);
  url.searchParams.set("order", "block_number.desc,log_index.desc");
  url.searchParams.set("limit", String(page.limit + 1));
  url.searchParams.set("offset", String(page.offset));
  return requestRows(config, url, fetcher);
}

export async function checkDatabaseReady(
  config: ApiConfig,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const tokensUrl = tableUrl(config, "tokens", "token_address");
  const tradesUrl = tableUrl(config, "trades", "tx_hash");
  tokensUrl.searchParams.set("limit", "1");
  tradesUrl.searchParams.set("limit", "1");
  await Promise.all([
    requestRows(config, tokensUrl, fetcher),
    requestRows(config, tradesUrl, fetcher),
  ]);
}

import { type Address, getAddress, isAddress } from "viem";

export const QMS_TESTNET_CHAIN_ID = 19480;
export const DEFAULT_INDEXER_START_BLOCK = 114967n;

export interface Env {
  QMS_RPC_URL?: string;
  QMS_CHAIN_ID?: string;
  FACTORY_ADDRESS?: string;
  INDEXER_START_BLOCK?: string;
  INDEXER_BLOCK_RANGE?: string;
  INDEXER_MAX_BLOCKS_PER_RUN?: string;
  INDEXER_CONFIRMATION_BLOCKS?: string;
  INDEXER_REORG_LOOKBACK_BLOCKS?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export interface IndexerConfig {
  rpcUrl: string;
  chainId: number;
  factoryAddress: Address;
  startBlock: bigint;
  blockRange: bigint;
  maxBlocksPerRun: bigint;
  confirmationBlocks: bigint;
  reorgLookbackBlocks: bigint;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
}

function requiredValue(value: string | undefined, name: string): string {
  if (!value?.trim()) {
    throw new Error(`${name} is required`);
  }
  return value.trim();
}

function parseInteger(
  value: string | undefined,
  name: string,
  defaultValue: bigint,
  allowZero = false,
): bigint {
  if (value === undefined || value.trim() === "") {
    return defaultValue;
  }

  if (!/^\d+$/.test(value.trim())) {
    throw new Error(`${name} must be a non-negative integer`);
  }

  const parsed = BigInt(value.trim());
  if ((!allowZero && parsed === 0n) || parsed > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${name} is outside the supported range`);
  }
  return parsed;
}

function parseHttpsUrl(value: string, name: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid HTTPS URL`);
  }

  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
    throw new Error(`${name} must be a valid HTTPS URL without embedded credentials`);
  }
  return url.toString().replace(/\/$/, "");
}

export function readIndexerConfig(env: Env): IndexerConfig {
  const rpcUrl = parseHttpsUrl(requiredValue(env.QMS_RPC_URL, "QMS_RPC_URL"), "QMS_RPC_URL");
  const chainIdValue = requiredValue(env.QMS_CHAIN_ID, "QMS_CHAIN_ID");
  if (!/^\d+$/.test(chainIdValue)) {
    throw new Error("QMS_CHAIN_ID must be an integer");
  }
  const configuredChainId = Number(chainIdValue);
  if (!Number.isSafeInteger(configuredChainId) || configuredChainId !== QMS_TESTNET_CHAIN_ID) {
    throw new Error(`QMS_CHAIN_ID must be ${QMS_TESTNET_CHAIN_ID}`);
  }

  const configuredFactory = requiredValue(env.FACTORY_ADDRESS, "FACTORY_ADDRESS");
  if (!isAddress(configuredFactory)) {
    throw new Error("FACTORY_ADDRESS must be a valid EVM address");
  }

  const blockRange = parseInteger(env.INDEXER_BLOCK_RANGE, "INDEXER_BLOCK_RANGE", 500n);
  const maxBlocksPerRun = parseInteger(
    env.INDEXER_MAX_BLOCKS_PER_RUN,
    "INDEXER_MAX_BLOCKS_PER_RUN",
    2000n,
  );
  if (blockRange > maxBlocksPerRun || blockRange > 2000n || maxBlocksPerRun > 10000n) {
    throw new Error("Indexer block range settings exceed supported bounds");
  }
  const reorgLookbackBlocks = parseInteger(
    env.INDEXER_REORG_LOOKBACK_BLOCKS,
    "INDEXER_REORG_LOOKBACK_BLOCKS",
    500n,
  );
  if (reorgLookbackBlocks > 10000n) {
    throw new Error("INDEXER_REORG_LOOKBACK_BLOCKS exceeds the supported bound");
  }

  const supabaseUrl = parseHttpsUrl(
    requiredValue(env.SUPABASE_URL, "SUPABASE_URL"),
    "SUPABASE_URL",
  );

  return {
    rpcUrl,
    chainId: configuredChainId,
    factoryAddress: getAddress(configuredFactory),
    startBlock: parseInteger(
      env.INDEXER_START_BLOCK,
      "INDEXER_START_BLOCK",
      DEFAULT_INDEXER_START_BLOCK,
    ),
    blockRange,
    maxBlocksPerRun,
    confirmationBlocks: parseInteger(
      env.INDEXER_CONFIRMATION_BLOCKS,
      "INDEXER_CONFIRMATION_BLOCKS",
      0n,
      true,
    ),
    reorgLookbackBlocks,
    supabaseUrl,
    supabaseServiceRoleKey: requiredValue(
      env.SUPABASE_SERVICE_ROLE_KEY,
      "SUPABASE_SERVICE_ROLE_KEY",
    ),
  };
}

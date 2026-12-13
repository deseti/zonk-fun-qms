import { type Address, createPublicClient, type Hash, type Hex, http, type Transport } from "viem";
import type { Env } from "./env";
import { QMS_TESTNET_CHAIN_ID } from "./env";
import {
  CURVE_EVENTS_ABI,
  FACTORY_EVENTS_ABI,
  type RpcLog,
  TOKEN_CREATED_TOPIC,
  TOKENS_BOUGHT_TOPIC,
  TOKENS_SOLD_TOPIC,
} from "./events";

export const EXPECTED_QMS_CHAIN_ID = QMS_TESTNET_CHAIN_ID;

const RPC_TIMEOUT_MS = 10_000;
const RPC_RETRY_COUNT = 2;
const RPC_RETRY_DELAY_MS = 250;

function getRpcUrl(value: string | undefined): string {
  if (!value) {
    throw new Error("QMS_RPC_URL is required");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("QMS_RPC_URL must be a valid HTTPS URL");
  }

  if (url.protocol !== "https:" || !url.hostname) {
    throw new Error("QMS_RPC_URL must be a valid HTTPS URL");
  }

  return url.toString();
}

export function createQmsPublicClient(env: Pick<Env, "QMS_RPC_URL">, transport?: Transport) {
  const rpcUrl = getRpcUrl(env.QMS_RPC_URL);

  return createPublicClient({
    transport:
      transport ??
      http(rpcUrl, {
        timeout: RPC_TIMEOUT_MS,
        retryCount: RPC_RETRY_COUNT,
        retryDelay: RPC_RETRY_DELAY_MS,
      }),
  });
}

export async function validateQmsRpc(
  env: Pick<Env, "QMS_RPC_URL" | "QMS_CHAIN_ID">,
  transport?: Transport,
): Promise<void> {
  const chainIdValue = env.QMS_CHAIN_ID ?? "";
  if (!/^\d+$/.test(chainIdValue)) {
    throw new Error("QMS_CHAIN_ID must be an integer");
  }
  const configured = Number(chainIdValue);
  if (!Number.isSafeInteger(configured) || configured !== EXPECTED_QMS_CHAIN_ID) {
    throw new Error(`QMS_CHAIN_ID must be ${EXPECTED_QMS_CHAIN_ID}`);
  }

  const chainId = await createQmsPublicClient(env, transport).getChainId();

  if (chainId !== configured) {
    throw new Error(`QMS Testnet chain ID mismatch: expected ${configured}, received ${chainId}`);
  }
}

export interface BlockHeader {
  number: bigint;
  hash: Hash;
  parentHash: Hash;
  timestamp: bigint;
}

export interface LogFilter {
  fromBlock: bigint;
  toBlock: bigint;
  topic: Hex;
  address?: Address;
}

export interface IndexerRpcClient {
  getBlockNumber(): Promise<bigint>;
  getBlock(blockNumber: bigint): Promise<BlockHeader>;
  getLogs(filter: LogFilter): Promise<RpcLog[]>;
}

export function createIndexerRpcClient(env: Pick<Env, "QMS_RPC_URL">): IndexerRpcClient {
  const client = createQmsPublicClient(env);

  return {
    getBlockNumber: () => client.getBlockNumber(),
    async getBlock(blockNumber) {
      const block = await client.getBlock({ blockNumber });
      if (block.number === null || block.hash === null || block.parentHash === null) {
        throw new Error(`QMS RPC returned an incomplete block header at ${blockNumber}`);
      }

      return {
        number: block.number,
        hash: block.hash,
        parentHash: block.parentHash,
        timestamp: block.timestamp,
      };
    },
    async getLogs(filter) {
      let logs: Awaited<ReturnType<typeof client.getLogs>>;
      if (filter.topic === TOKEN_CREATED_TOPIC) {
        logs = await client.getLogs({
          event: FACTORY_EVENTS_ABI[0],
          address: filter.address,
          fromBlock: filter.fromBlock,
          toBlock: filter.toBlock,
        });
      } else if (filter.topic === TOKENS_BOUGHT_TOPIC) {
        logs = await client.getLogs({
          event: CURVE_EVENTS_ABI[0],
          fromBlock: filter.fromBlock,
          toBlock: filter.toBlock,
        });
      } else if (filter.topic === TOKENS_SOLD_TOPIC) {
        logs = await client.getLogs({
          event: CURVE_EVENTS_ABI[1],
          fromBlock: filter.fromBlock,
          toBlock: filter.toBlock,
        });
      } else {
        throw new Error(`Unsupported event topic: ${filter.topic}`);
      }

      return logs.map((log) => ({
        address: log.address,
        blockNumber: log.blockNumber,
        blockHash: log.blockHash,
        transactionHash: log.transactionHash,
        logIndex: log.logIndex,
        data: log.data,
        topics: log.topics,
      }));
    },
  };
}

import {
  type Address,
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  type Hash,
  type Hex,
  parseAbiParameters,
} from "viem";
import { describe, expect, it, vi } from "vitest";
import type { BlockHeader, IndexerRpcClient, LogFilter } from "../src/chain";
import type { Env } from "../src/env";
import { CURVE_EVENTS_ABI, FACTORY_EVENTS_ABI, type RpcLog } from "../src/events";
import { runIndexer } from "../src/indexer";
import type { Checkpoint, CommitBatch, IndexerStore, StoredBlock } from "../src/store";

const FACTORY = getAddress("0x1111111111111111111111111111111111111111");
const TOKEN = getAddress("0x2222222222222222222222222222222222222222");
const CURVE = getAddress("0x3333333333333333333333333333333333333333");
const CREATOR = getAddress("0x4444444444444444444444444444444444444444");
const TRADER = getAddress("0x5555555555555555555555555555555555555555");
const TX_HASH = `0x${"b".repeat(64)}` as Hash;

const env: Env = {
  QMS_RPC_URL: "https://rpc.testnet.qms.finance",
  QMS_CHAIN_ID: "19480",
  FACTORY_ADDRESS: FACTORY,
  INDEXER_START_BLOCK: "114967",
  INDEXER_BLOCK_RANGE: "2",
  INDEXER_MAX_BLOCKS_PER_RUN: "2",
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "unit-test-key",
};

function hashFor(blockNumber: bigint): Hash {
  return `0x${blockNumber.toString(16).padStart(64, "0")}` as Hash;
}

function createLog(
  address: Address,
  topics: readonly Hex[],
  data: Hex,
  logIndex: number,
  blockNumber = 114967n,
): RpcLog {
  return {
    address,
    blockNumber,
    blockHash: hashFor(blockNumber),
    transactionHash: TX_HASH,
    logIndex,
    data,
    topics,
  };
}

function tokenCreatedLog(): RpcLog {
  const topics = encodeEventTopics({
    abi: FACTORY_EVENTS_ABI,
    eventName: "TokenCreated",
    args: { token: TOKEN, curve: CURVE, creator: CREATOR },
  }).filter((topic): topic is Hex => topic !== null);
  const data = encodeAbiParameters(
    parseAbiParameters("string name, string symbol, uint256 totalSupply"),
    ["Zonk Test Token", "ZTT", 1_000_000_000n * 10n ** 18n],
  );
  return createLog(FACTORY, topics, data, 0);
}

function buyLog(logIndex = 1): RpcLog {
  const topics = encodeEventTopics({
    abi: CURVE_EVENTS_ABI,
    eventName: "TokensBought",
    args: { buyer: TRADER },
  }).filter((topic): topic is Hex => topic !== null);
  const data = encodeAbiParameters(
    parseAbiParameters("uint256 grossQmsIn, uint256 netQmsIn, uint256 fee, uint256 tokenOut"),
    [100n, 99n, 1n, 1000n],
  );
  return createLog(CURVE, topics, data, logIndex);
}

function sellLog(logIndex = 2): RpcLog {
  const topics = encodeEventTopics({
    abi: CURVE_EVENTS_ABI,
    eventName: "TokensSold",
    args: { seller: TRADER },
  }).filter((topic): topic is Hex => topic !== null);
  const data = encodeAbiParameters(
    parseAbiParameters("uint256 tokenIn, uint256 grossQmsOut, uint256 fee, uint256 netQmsOut"),
    [1000n, 90n, 0n, 90n],
  );
  return createLog(CURVE, topics, data, logIndex);
}

class FakeRpc implements IndexerRpcClient {
  readonly logQueries: LogFilter[] = [];
  readonly blockHashOverrides = new Map<bigint, Hash>();
  failNextLogRequests = 0;

  constructor(
    private readonly logs: RpcLog[],
    private readonly latestBlock: bigint,
  ) {}

  async getBlockNumber(): Promise<bigint> {
    return this.latestBlock;
  }

  async getBlock(blockNumber: bigint): Promise<BlockHeader> {
    const hash = this.blockHashOverrides.get(blockNumber) ?? hashFor(blockNumber);
    return {
      number: blockNumber,
      hash,
      parentHash: this.blockHashOverrides.get(blockNumber - 1n) ?? hashFor(blockNumber - 1n),
      timestamp: 1_800_000_000n + blockNumber,
    };
  }

  async getLogs(filter: LogFilter): Promise<RpcLog[]> {
    this.logQueries.push(filter);
    if (this.failNextLogRequests > 0) {
      this.failNextLogRequests -= 1;
      throw new Error("temporary QMS RPC failure");
    }

    return this.logs.filter((log) => {
      const inRange =
        log.blockNumber !== null &&
        log.blockNumber >= filter.fromBlock &&
        log.blockNumber <= filter.toBlock;
      const matchingAddress = !filter.address || filter.address === log.address;
      return inRange && matchingAddress && log.topics[0] === filter.topic;
    });
  }
}

class MemoryStore implements IndexerStore {
  checkpoint: Checkpoint | null = null;
  readonly blocks = new Map<string, StoredBlock>();
  readonly events = new Map<string, CommitBatch["events"][number]>();
  readonly batches: CommitBatch[] = [];
  rewindCount = 0;
  checkpointReads = 0;
  failNextCommit = false;

  async getCheckpoint(): Promise<Checkpoint | null> {
    this.checkpointReads += 1;
    return this.checkpoint;
  }

  async getStoredBlocks(
    _chainId: number,
    _factoryAddress: Address,
    fromBlock: bigint,
    toBlock: bigint,
    limit: number,
  ): Promise<StoredBlock[]> {
    return [...this.blocks.values()]
      .filter((block) => block.blockNumber >= fromBlock && block.blockNumber <= toBlock)
      .sort((left, right) => (left.blockNumber > right.blockNumber ? -1 : 1))
      .slice(0, limit);
  }

  async commitBatch(batch: CommitBatch): Promise<void> {
    if (this.failNextCommit) {
      this.failNextCommit = false;
      throw new Error("database transaction failed");
    }

    if (
      this.checkpoint?.blockNumber === batch.checkpoint.blockNumber &&
      this.checkpoint.blockHash === batch.checkpoint.blockHash
    ) {
      return;
    }

    if (
      this.checkpoint?.blockNumber !== batch.expectedCheckpoint?.blockNumber ||
      this.checkpoint?.blockHash !== batch.expectedCheckpoint?.blockHash
    ) {
      if (this.checkpoint !== null || batch.expectedCheckpoint !== null) {
        throw new Error("checkpoint changed concurrently");
      }
    }

    const nextEvents = new Map(this.events);
    for (const event of batch.events) {
      nextEvents.set(`${event.tx_hash}:${event.log_index}`, event);
    }

    for (const block of batch.blocks) {
      this.blocks.set(block.block_number, {
        blockNumber: BigInt(block.block_number),
        blockHash: block.block_hash,
      });
    }
    for (const [identity, event] of nextEvents) {
      this.events.set(identity, event);
    }
    this.checkpoint = batch.checkpoint;
    this.batches.push(batch);
  }

  async rewindCheckpoint(input: {
    chainId: number;
    factoryAddress: Address;
    expectedCheckpoint: Checkpoint;
    ancestor: Checkpoint;
  }): Promise<void> {
    if (
      this.checkpoint?.blockNumber !== input.expectedCheckpoint.blockNumber ||
      this.checkpoint.blockHash !== input.expectedCheckpoint.blockHash
    ) {
      throw new Error("checkpoint changed before rewind");
    }
    this.rewindCount += 1;
    for (const [number, block] of this.blocks) {
      if (block.blockNumber > input.ancestor.blockNumber) {
        this.blocks.delete(number);
      }
    }
    for (const [identity, event] of this.events) {
      if (BigInt(event.block_number) > input.ancestor.blockNumber) {
        this.events.delete(identity);
      }
    }
    this.checkpoint = input.ancestor;
  }
}

function dependencies(
  rpc: IndexerRpcClient,
  store: IndexerStore,
  validateChain: (value: Env) => Promise<void> = async () => {},
) {
  return {
    rpc,
    store,
    validateChain,
    sleep: async () => {},
  };
}

describe("QMS Testnet indexer", () => {
  it("indexes TokenCreated, TokensBought, and TokensSold from the configured start block", async () => {
    const rpc = new FakeRpc([tokenCreatedLog(), buyLog(), sellLog()], 114967n);
    const store = new MemoryStore();

    const result = await runIndexer(env, dependencies(rpc, store));

    expect(result.fromBlock).toBe(114967n);
    expect(result.toBlock).toBe(114967n);
    expect(store.checkpoint).toEqual({ blockNumber: 114967n, blockHash: hashFor(114967n) });
    expect(store.batches[0].events.map((event) => event.event_name)).toEqual([
      "TokenCreated",
      "TokensBought",
      "TokensSold",
    ]);
    expect(store.events.size).toBe(3);
  });

  it("deduplicates duplicate RPC logs before persistence and tolerates idempotent replay", async () => {
    const creation = tokenCreatedLog();
    const rpc = new FakeRpc([creation, creation], 114967n);
    const store = new MemoryStore();

    await runIndexer(env, dependencies(rpc, store));
    const batch = store.batches[0];
    await store.commitBatch(batch);

    expect(batch.events).toHaveLength(1);
    expect(store.events.size).toBe(1);
    expect(store.checkpoint?.blockNumber).toBe(114967n);
  });

  it("resumes from the persisted checkpoint in a new run", async () => {
    const rpc = new FakeRpc([tokenCreatedLog()], 114970n);
    const store = new MemoryStore();

    await runIndexer(env, dependencies(rpc, store));
    const firstRunCheckpoint = store.checkpoint;
    const secondRun = await runIndexer(env, dependencies(rpc, store));

    expect(firstRunCheckpoint?.blockNumber).toBe(114968n);
    expect(secondRun.fromBlock).toBe(114969n);
    expect(rpc.logQueries.some((query) => query.fromBlock === 114969n)).toBe(true);
    expect(store.checkpoint?.blockNumber).toBe(114970n);
  });

  it("rewinds to a stored canonical ancestor before indexing a reorganization", async () => {
    const store = new MemoryStore();
    await runIndexer(env, dependencies(new FakeRpc([tokenCreatedLog()], 114968n), store));

    const reorgRpc = new FakeRpc([], 114969n);
    reorgRpc.blockHashOverrides.set(114968n, `0x${"e".repeat(64)}` as Hash);
    await runIndexer(env, dependencies(reorgRpc, store));

    expect(store.rewindCount).toBe(1);
    expect(store.checkpoint?.blockNumber).toBe(114969n);
    expect(store.blocks.get("114968")?.blockHash).toBe(`0x${"e".repeat(64)}`);
    expect(store.events.size).toBe(1);
  });

  it("does not advance the checkpoint when the atomic database write fails", async () => {
    const rpc = new FakeRpc([tokenCreatedLog()], 114967n);
    const store = new MemoryStore();
    store.failNextCommit = true;

    await expect(runIndexer(env, dependencies(rpc, store))).rejects.toThrow(
      "database transaction failed",
    );
    expect(store.checkpoint).toBeNull();
    expect(store.events.size).toBe(0);

    await runIndexer(env, dependencies(rpc, store));
    expect(store.checkpoint?.blockNumber).toBe(114967n);
    expect(store.events.size).toBe(1);
  });

  it("retries a transient RPC failure without committing partial work", async () => {
    const rpc = new FakeRpc([tokenCreatedLog()], 114967n);
    rpc.failNextLogRequests = 1;
    const store = new MemoryStore();

    await runIndexer(env, dependencies(rpc, store));

    expect(rpc.logQueries.length).toBeGreaterThan(3);
    expect(store.checkpoint?.blockNumber).toBe(114967n);
  });

  it("does not read or write the database when chain validation fails", async () => {
    const rpc = new FakeRpc([tokenCreatedLog()], 114967n);
    const store = new MemoryStore();
    const validateChain = vi.fn(async () => {
      throw new Error("QMS Testnet chain ID mismatch");
    });

    await expect(runIndexer(env, dependencies(rpc, store, validateChain))).rejects.toThrow(
      "QMS Testnet chain ID mismatch",
    );

    expect(store.checkpointReads).toBe(0);
    expect(store.batches).toHaveLength(0);
    expect(rpc.logQueries).toHaveLength(0);
  });
});

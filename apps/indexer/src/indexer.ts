import { type BlockHeader, type IndexerRpcClient, validateQmsRpc } from "./chain";
import { type Env, type IndexerConfig, readIndexerConfig } from "./env";
import {
  type DecodedChainEvent,
  decodeChainLog,
  deduplicateEvents,
  serializeEvent,
  TOKEN_CREATED_TOPIC,
  TOKENS_BOUGHT_TOPIC,
  TOKENS_SOLD_TOPIC,
} from "./events";
import type { BlockRecord, Checkpoint, CommitBatch, IndexerStore } from "./store";

const RPC_ATTEMPTS = 3;
const RPC_RETRY_DELAY_MS = 200;
const BLOCK_FETCH_CONCURRENCY = 8;

export interface IndexerDependencies {
  rpc: IndexerRpcClient;
  store: IndexerStore;
  validateChain?: (env: Env) => Promise<void>;
  sleep?: (milliseconds: number) => Promise<void>;
}

export interface IndexerRunResult {
  fromBlock: bigint | null;
  toBlock: bigint | null;
  blocksScanned: bigint;
  rangesCommitted: number;
  logsDecoded: number;
}

async function retryRpc<T>(
  operation: () => Promise<T>,
  sleep: (milliseconds: number) => Promise<void>,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < RPC_ATTEMPTS; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt + 1 < RPC_ATTEMPTS) {
        await sleep(RPC_RETRY_DELAY_MS * (attempt + 1));
      }
    }
  }
  throw lastError;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  operation: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await operation(items[index]);
      }
    }),
  );
  return results;
}

function toBlockRecord(header: BlockHeader): BlockRecord {
  return {
    block_number: header.number.toString(),
    block_hash: header.hash,
    parent_hash: header.parentHash,
    block_timestamp: new Date(Number(header.timestamp) * 1000).toISOString(),
  };
}

async function getHeader(
  rpc: IndexerRpcClient,
  blockNumber: bigint,
  sleep: (milliseconds: number) => Promise<void>,
): Promise<BlockHeader> {
  const header = await retryRpc(() => rpc.getBlock(blockNumber), sleep);
  if (header.number !== blockNumber) {
    throw new Error(`QMS RPC returned the wrong block number for ${blockNumber}`);
  }
  return header;
}

async function findAndApplyRewind(
  config: IndexerConfig,
  rpc: IndexerRpcClient,
  store: IndexerStore,
  checkpoint: Checkpoint,
  sleep: (milliseconds: number) => Promise<void>,
): Promise<Checkpoint> {
  const canonical = await getHeader(rpc, checkpoint.blockNumber, sleep);
  if (canonical.hash.toLowerCase() === checkpoint.blockHash.toLowerCase()) {
    return checkpoint;
  }

  let lowerBound = checkpoint.blockNumber - config.reorgLookbackBlocks;
  if (lowerBound < config.startBlock) {
    lowerBound = config.startBlock;
  }
  const candidates = await store.getStoredBlocks(
    config.chainId,
    config.factoryAddress,
    lowerBound,
    checkpoint.blockNumber,
    Number(config.reorgLookbackBlocks) + 1,
  );

  for (const candidate of candidates) {
    const header = await getHeader(rpc, candidate.blockNumber, sleep);
    if (header.hash.toLowerCase() === candidate.blockHash.toLowerCase()) {
      const ancestor = { blockNumber: header.number, blockHash: header.hash };
      await store.rewindCheckpoint({
        chainId: config.chainId,
        factoryAddress: config.factoryAddress,
        expectedCheckpoint: checkpoint,
        ancestor,
      });
      return ancestor;
    }
  }

  throw new Error(
    `QMS reorganization exceeds the stored lookback window at block ${checkpoint.blockNumber}`,
  );
}

async function scanRange(
  config: IndexerConfig,
  rpc: IndexerRpcClient,
  expectedCheckpoint: Checkpoint | null,
  fromBlock: bigint,
  toBlock: bigint,
  sleep: (milliseconds: number) => Promise<void>,
): Promise<CommitBatch> {
  const [factoryLogs, buyLogs, sellLogs] = await Promise.all([
    retryRpc(
      () =>
        rpc.getLogs({
          fromBlock,
          toBlock,
          address: config.factoryAddress,
          topic: TOKEN_CREATED_TOPIC,
        }),
      sleep,
    ),
    retryRpc(() => rpc.getLogs({ fromBlock, toBlock, topic: TOKENS_BOUGHT_TOPIC }), sleep),
    retryRpc(() => rpc.getLogs({ fromBlock, toBlock, topic: TOKENS_SOLD_TOPIC }), sleep),
  ]);

  const events = deduplicateEvents(
    [...factoryLogs, ...buyLogs, ...sellLogs]
      .map((log) => decodeChainLog(log, config.factoryAddress))
      .filter((event): event is DecodedChainEvent => event !== null),
  );

  const requiredBlockNumbers = new Set<bigint>([fromBlock, toBlock]);
  for (const event of events) {
    if (event.blockNumber < fromBlock || event.blockNumber > toBlock) {
      throw new Error("QMS RPC returned a log outside the requested block range");
    }
    requiredBlockNumbers.add(event.blockNumber);
  }

  const blockNumbers = [...requiredBlockNumbers].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  const headers = await mapWithConcurrency(blockNumbers, BLOCK_FETCH_CONCURRENCY, (blockNumber) =>
    getHeader(rpc, blockNumber, sleep),
  );
  const headersByNumber = new Map(headers.map((header) => [header.number, header]));

  for (const event of events) {
    const header = headersByNumber.get(event.blockNumber);
    if (!header || header.hash.toLowerCase() !== event.blockHash.toLowerCase()) {
      throw new Error(`QMS RPC log block hash mismatch at block ${event.blockNumber}`);
    }
  }

  const checkpointHeader = headersByNumber.get(toBlock);
  if (!checkpointHeader) {
    throw new Error(`Missing QMS block header for checkpoint ${toBlock}`);
  }

  return {
    chainId: config.chainId,
    factoryAddress: config.factoryAddress,
    expectedCheckpoint,
    checkpoint: {
      blockNumber: toBlock,
      blockHash: checkpointHeader.hash,
    },
    blocks: headers.map(toBlockRecord),
    events: events.map((event) => {
      const header = headersByNumber.get(event.blockNumber);
      if (!header) {
        throw new Error(`Missing QMS block timestamp for event at ${event.blockNumber}`);
      }
      return serializeEvent(event, header.timestamp);
    }),
  };
}

export async function runIndexer(
  env: Env,
  dependencies: IndexerDependencies,
): Promise<IndexerRunResult> {
  const config = readIndexerConfig(env);
  const sleep =
    dependencies.sleep ??
    ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const validateChain = dependencies.validateChain ?? validateQmsRpc;
  await validateChain(env);

  const { rpc, store } = dependencies;
  let checkpoint = await store.getCheckpoint(config.chainId, config.factoryAddress);
  if (checkpoint) {
    checkpoint = await findAndApplyRewind(config, rpc, store, checkpoint, sleep);
  }

  const latestBlock = await retryRpc(() => rpc.getBlockNumber(), sleep);
  const safeHead =
    latestBlock >= config.confirmationBlocks ? latestBlock - config.confirmationBlocks : 0n;
  let nextBlock = checkpoint ? checkpoint.blockNumber + 1n : config.startBlock;
  if (nextBlock > safeHead) {
    return {
      fromBlock: null,
      toBlock: null,
      blocksScanned: 0n,
      rangesCommitted: 0,
      logsDecoded: 0,
    };
  }

  const runEnd = nextBlock + config.maxBlocksPerRun - 1n;
  const finalBlock = runEnd < safeHead ? runEnd : safeHead;
  let firstBlock: bigint | null = null;
  let lastBlock: bigint | null = null;
  let blocksScanned = 0n;
  let rangesCommitted = 0;
  let logsDecoded = 0;

  while (nextBlock <= finalBlock) {
    const rangeEnd = nextBlock + config.blockRange - 1n;
    const toBlock = rangeEnd < finalBlock ? rangeEnd : finalBlock;
    const batch = await scanRange(config, rpc, checkpoint, nextBlock, toBlock, sleep);

    await store.commitBatch(batch);
    checkpoint = batch.checkpoint;
    firstBlock ??= nextBlock;
    lastBlock = toBlock;
    blocksScanned += toBlock - nextBlock + 1n;
    rangesCommitted += 1;
    logsDecoded += batch.events.length;
    nextBlock = toBlock + 1n;
  }

  return {
    fromBlock: firstBlock,
    toBlock: lastBlock,
    blocksScanned,
    rangesCommitted,
    logsDecoded,
  };
}

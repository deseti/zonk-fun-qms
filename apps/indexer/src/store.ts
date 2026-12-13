import type { Address, Hash } from "viem";
import type { IndexerConfig } from "./env";
import type { SerializedChainEvent } from "./events";

export interface Checkpoint {
  blockNumber: bigint;
  blockHash: Hash;
}

export interface StoredBlock {
  blockNumber: bigint;
  blockHash: Hash;
}

export interface BlockRecord {
  block_number: string;
  block_hash: Hash;
  parent_hash: Hash;
  block_timestamp: string;
}

export interface CommitBatch {
  chainId: number;
  factoryAddress: Address;
  expectedCheckpoint: Checkpoint | null;
  checkpoint: Checkpoint;
  blocks: BlockRecord[];
  events: SerializedChainEvent[];
}

export interface IndexerStore {
  getCheckpoint(chainId: number, factoryAddress: Address): Promise<Checkpoint | null>;
  getStoredBlocks(
    chainId: number,
    factoryAddress: Address,
    fromBlock: bigint,
    toBlock: bigint,
    limit: number,
  ): Promise<StoredBlock[]>;
  commitBatch(batch: CommitBatch): Promise<void>;
  rewindCheckpoint(input: {
    chainId: number;
    factoryAddress: Address;
    expectedCheckpoint: Checkpoint;
    ancestor: Checkpoint;
  }): Promise<void>;
}

interface CheckpointRow {
  last_processed_block: string | number;
  last_processed_hash: Hash;
}

interface StoredBlockRow {
  block_number: string | number;
  block_hash: Hash;
}

function parseBlockNumber(value: string | number, field: string): bigint {
  if (!/^\d+$/.test(String(value))) {
    throw new Error(`Supabase returned an invalid ${field}`);
  }
  return BigInt(value);
}

export class SupabaseIndexerStore implements IndexerStore {
  private readonly baseUrl: string;
  private readonly headers: HeadersInit;

  constructor(
    config: Pick<IndexerConfig, "supabaseUrl" | "supabaseServiceRoleKey">,
    private readonly fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
  ) {
    this.baseUrl = `${config.supabaseUrl.replace(/\/$/, "")}/rest/v1/`;
    this.headers = {
      apikey: config.supabaseServiceRoleKey,
      Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
      "Content-Type": "application/json",
    };
  }

  async getCheckpoint(chainId: number, factoryAddress: Address): Promise<Checkpoint | null> {
    const url = new URL("indexer_checkpoints", this.baseUrl);
    url.searchParams.set("select", "last_processed_block,last_processed_hash");
    url.searchParams.set("chain_id", `eq.${chainId}`);
    url.searchParams.set("factory_address", `eq.${factoryAddress.toLowerCase()}`);

    const rows = await this.request<CheckpointRow[]>(url, { method: "GET" });
    if (rows.length === 0) {
      return null;
    }
    if (rows.length !== 1) {
      throw new Error("Supabase returned multiple indexer checkpoints for one Factory");
    }

    return {
      blockNumber: parseBlockNumber(rows[0].last_processed_block, "checkpoint block"),
      blockHash: rows[0].last_processed_hash,
    };
  }

  async getStoredBlocks(
    chainId: number,
    factoryAddress: Address,
    fromBlock: bigint,
    toBlock: bigint,
    limit: number,
  ): Promise<StoredBlock[]> {
    const url = new URL("chain_blocks", this.baseUrl);
    url.searchParams.set("select", "block_number,block_hash");
    url.searchParams.set("chain_id", `eq.${chainId}`);
    url.searchParams.set("factory_address", `eq.${factoryAddress.toLowerCase()}`);
    url.searchParams.set("and", `(block_number.gte.${fromBlock},block_number.lte.${toBlock})`);
    url.searchParams.set("order", "block_number.desc");
    url.searchParams.set("limit", String(limit));

    const rows = await this.request<StoredBlockRow[]>(url, { method: "GET" });
    return rows.map((row) => ({
      blockNumber: parseBlockNumber(row.block_number, "stored block"),
      blockHash: row.block_hash,
    }));
  }

  async commitBatch(batch: CommitBatch): Promise<void> {
    await this.request(
      new URL("rpc/commit_indexer_batch", this.baseUrl),
      {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          p_chain_id: batch.chainId,
          p_factory_address: batch.factoryAddress.toLowerCase(),
          p_expected_block_number: batch.expectedCheckpoint?.blockNumber.toString() ?? null,
          p_expected_block_hash: batch.expectedCheckpoint?.blockHash ?? null,
          p_checkpoint_block_number: batch.checkpoint.blockNumber.toString(),
          p_checkpoint_block_hash: batch.checkpoint.blockHash,
          p_blocks: batch.blocks,
          p_events: batch.events,
        }),
      },
      false,
    );
  }

  async rewindCheckpoint(input: {
    chainId: number;
    factoryAddress: Address;
    expectedCheckpoint: Checkpoint;
    ancestor: Checkpoint;
  }): Promise<void> {
    await this.request(
      new URL("rpc/rewind_indexer_checkpoint", this.baseUrl),
      {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          p_chain_id: input.chainId,
          p_factory_address: input.factoryAddress.toLowerCase(),
          p_expected_block_number: input.expectedCheckpoint.blockNumber.toString(),
          p_expected_block_hash: input.expectedCheckpoint.blockHash,
          p_ancestor_block_number: input.ancestor.blockNumber.toString(),
          p_ancestor_block_hash: input.ancestor.blockHash,
        }),
      },
      false,
    );
  }

  private request<T>(url: URL, init: RequestInit): Promise<T>;
  private request(url: URL, init: RequestInit, parseJson: false): Promise<void>;
  private async request<T>(url: URL, init: RequestInit, parseJson = true): Promise<T | undefined> {
    const response = await this.fetcher(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(10_000),
      headers: { ...this.headers, ...init.headers },
    });
    if (!response.ok) {
      const body = (await response.text()).slice(0, 1000);
      throw new Error(`Supabase request failed (${response.status}): ${body}`);
    }
    if (!parseJson || response.status === 204) {
      return undefined;
    }
    return response.json();
  }
}

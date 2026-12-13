import { getAddress, type Hash } from "viem";
import { describe, expect, it, vi } from "vitest";
import { type CommitBatch, SupabaseIndexerStore } from "../src/store";

const FACTORY = getAddress("0x1111111111111111111111111111111111111111");
const BLOCK_HASH = `0x${"a".repeat(64)}` as Hash;

const config = {
  supabaseUrl: "https://project.supabase.co",
  supabaseServiceRoleKey: "test-service-role-key",
};

const batch: CommitBatch = {
  chainId: 19480,
  factoryAddress: FACTORY,
  expectedCheckpoint: null,
  checkpoint: { blockNumber: 114967n, blockHash: BLOCK_HASH },
  blocks: [
    {
      block_number: "114967",
      block_hash: BLOCK_HASH,
      parent_hash: BLOCK_HASH,
      block_timestamp: "2026-01-01T00:00:00.000Z",
    },
  ],
  events: [],
};

describe("Supabase indexer store", () => {
  it("calls the platform fetch with its global receiver", async () => {
    let receiver: unknown;
    const fetcher = async function (
      this: unknown,
      _input: RequestInfo | URL,
      _init?: RequestInit,
    ): Promise<Response> {
      receiver = this;
      return Response.json([]);
    };
    vi.stubGlobal("fetch", fetcher);

    try {
      await new SupabaseIndexerStore(config).getCheckpoint(19480, FACTORY);
      expect(receiver).toBe(globalThis);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("persists a batch with one atomic PostgREST RPC request", async () => {
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      calls.push({ input, init });
      return new Response(null, { status: 204 });
    };
    const store = new SupabaseIndexerStore(config, fetcher);

    await store.commitBatch(batch);

    expect(calls).toHaveLength(1);
    const { input, init } = calls[0];
    expect(String(input)).toBe("https://project.supabase.co/rest/v1/rpc/commit_indexer_batch");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      p_chain_id: 19480,
      p_factory_address: FACTORY.toLowerCase(),
      p_expected_block_number: null,
      p_checkpoint_block_number: "114967",
      p_events: [],
    });
  });

  it("surfaces database errors so the checkpoint cannot be treated as advanced", async () => {
    let requestCount = 0;
    const fetcher: typeof fetch = async () => {
      requestCount += 1;
      return new Response("transaction rolled back", { status: 500 });
    };
    const store = new SupabaseIndexerStore(config, fetcher);

    await expect(store.commitBatch(batch)).rejects.toThrow(
      "Supabase request failed (500): transaction rolled back",
    );
    expect(requestCount).toBe(1);
  });

  it("loads a persisted checkpoint for restart recovery", async () => {
    const fetcher: typeof fetch = async () =>
      Response.json([
        {
          last_processed_block: "114967",
          last_processed_hash: BLOCK_HASH,
        },
      ]);
    const store = new SupabaseIndexerStore(config, fetcher);

    await expect(store.getCheckpoint(19480, FACTORY)).resolves.toEqual({
      blockNumber: 114967n,
      blockHash: BLOCK_HASH,
    });
  });
});

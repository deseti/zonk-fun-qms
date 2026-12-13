import { describe, expect, it } from "vitest";
import { readIndexerConfig } from "../src/env";

describe("indexer configuration", () => {
  it("defaults the log range to the QMS free RPC limit", () => {
    const config = readIndexerConfig({
      QMS_RPC_URL: "https://rpc.testnet.qms.finance",
      QMS_CHAIN_ID: "19480",
      FACTORY_ADDRESS: "0x11CF478F1836DC69A309977E2d2B8350CE6238fd",
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    });

    expect(config.blockRange).toBe(100n);
    expect(config.maxBlocksPerRun).toBe(100n);
  });
});

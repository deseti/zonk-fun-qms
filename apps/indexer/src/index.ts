import { createIndexerRpcClient } from "./chain";
import { type Env, readIndexerConfig } from "./env";
import { runIndexer } from "./indexer";
import { SupabaseIndexerStore } from "./store";

const worker = {
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    try {
      const config = readIndexerConfig(env);
      const result = await runIndexer(env, {
        rpc: createIndexerRpcClient({ QMS_RPC_URL: config.rpcUrl }),
        store: new SupabaseIndexerStore(config),
      });

      console.info(
        JSON.stringify({
          event: "qms_indexer_run_completed",
          chainId: env.QMS_CHAIN_ID,
          fromBlock: result.fromBlock?.toString() ?? null,
          toBlock: result.toBlock?.toString() ?? null,
          blocksScanned: result.blocksScanned.toString(),
          rangesCommitted: result.rangesCommitted,
          logsDecoded: result.logsDecoded,
        }),
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "qms_indexer_scheduled_run_failed",
          error:
            error instanceof Error ? { name: error.name, message: error.message } : String(error),
        }),
      );
      throw error;
    }
  },
};

export default worker;

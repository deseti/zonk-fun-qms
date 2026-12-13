# QMS Testnet indexer

The scheduled Worker reads Factory `TokenCreated` events and curve `TokensBought`
and `TokensSold` events from QMS Testnet. Contract logs are the source of truth;
the Worker does not infer balances, prices, or trade metrics.

## Database

Apply the versioned SQL migrations in `supabase/migrations` to the Supabase
project before running the Worker. For a linked project, use:

```sh
supabase link --project-ref <project-ref>
supabase db push
```

`commit_indexer_batch` atomically persists blocks, decoded events, derived token
and trade rows, and the checkpoint. Event identity is `(chain_id, tx_hash,
log_index)`. Replayed batches are idempotent; database errors leave the
checkpoint unchanged. The RPC rewind function removes orphaned derived rows
after a detected reorganization. Queries and scans are bounded.

## Worker configuration

`wrangler.jsonc` contains the public QMS Testnet configuration, Factory address,
and initial backfill block. It schedules a run every five minutes. The initial
block `114967` includes the existing ZTT creation event; subsequent invocations
continue from the persisted checkpoint.

Required bindings:

| Variable | Purpose |
| --- | --- |
| `QMS_RPC_URL` | HTTPS QMS Testnet JSON-RPC endpoint |
| `QMS_CHAIN_ID` | Must be `19480`; checked against the RPC before indexing |
| `FACTORY_ADDRESS` | Factory contract to index |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key used for the Supabase REST RPC |

Optional bounded-scan settings are `INDEXER_START_BLOCK`,
`INDEXER_BLOCK_RANGE`, `INDEXER_MAX_BLOCKS_PER_RUN`,
`INDEXER_CONFIRMATION_BLOCKS`, and `INDEXER_REORG_LOOKBACK_BLOCKS`. Defaults are
start block `114967`, range `100`, maximum `100` blocks per run, no extra
confirmation delay, and a `500`-block reorganization lookback. The QMS Testnet
free RPC plan rejects `eth_getLogs` requests spanning more than 100 blocks.
The per-run limit is also set to 100 blocks to stay within the Cloudflare
Workers free-plan subrequest quota.

Set Supabase bindings as local values in the ignored `apps/indexer/.dev.vars`
file for `wrangler dev`. For a deployed Worker, configure them as Cloudflare
secrets:

```sh
cd apps/indexer
pnpm exec wrangler secret put SUPABASE_URL
pnpm exec wrangler secret put SUPABASE_SERVICE_ROLE_KEY
```

Never put the service-role key in `wrangler.jsonc`, source code, or logs. No
deployment is performed by this repository change.

## Commands

```sh
pnpm --filter indexer typecheck
pnpm --filter indexer test
pnpm --filter indexer build
```

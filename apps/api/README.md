# QMS Testnet API

The API is a read-only Hono Cloudflare Worker. It serves token creation records
and trades indexed from QMS Testnet contract events in Supabase. It does not
calculate balances, prices, or other token metrics.

## Configuration

`QMS_CHAIN_ID` and `FACTORY_ADDRESS` are public Worker variables in
`wrangler.jsonc`. The API rejects any chain ID other than QMS Testnet (`19480`).
`CORS_ALLOWED_ORIGINS` is a comma-separated allowlist of exact browser origins;
the production Worker allows `https://zonk.fun`. For local development, set it
to `http://localhost:5173` in `.dev.vars`.

Copy `.dev.vars.example` to `.dev.vars` for local development and configure:

| Variable                    | Purpose                                                            |
| --------------------------- | ------------------------------------------------------------------ |
| `SUPABASE_URL`              | HTTPS URL of the Supabase project containing the indexer migration |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key used to read indexed tables                        |

Never put the service-role key in source code or `wrangler.jsonc`. For deployed
Workers, configure both Supabase values with `wrangler secret put`. Apply the
existing Supabase migration before using the data endpoints.

## Endpoints

- `GET /health` — liveness check; does not depend on Supabase.
- `GET /readyz` — checks API configuration and read access to indexed token and
  trade tables.
- `GET /v1/tokens?limit=20&offset=0` — paginated tokens from the configured
  Factory.
- `GET /v1/tokens/:address` — indexed token creation record.
- `GET /v1/tokens/:address/trades?limit=20&offset=0` — paginated trades for an
  indexed token.
- `GET /v1/trades?limit=20&offset=0` — paginated trades for the configured
  Factory.

Pagination defaults to 20 items, caps page size at 100 and offset at 10,000,
and uses deterministic ordering. Integer quantities are returned as decimal
strings to preserve precision. Responses include the chain ID and Factory
address. Request IDs are returned in `X-Request-ID`; structured request and
error logs do not include credentials or query values.

## Commands

```sh
pnpm --filter api dev
pnpm --filter api typecheck
pnpm --filter api test
pnpm --filter api build
```

The build command is a Wrangler dry-run and does not deploy.

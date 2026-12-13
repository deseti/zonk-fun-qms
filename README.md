# Zonk.fun

Zonk.fun is a token launchpad for **QMS Testnet**. Users can create fixed-supply
tokens, explore tokens created through the Zonk Factory, and buy or sell tokens
through on-chain bonding curves.

> **Testnet only:** This project is deployed on QMS Testnet (chain ID `19480`).
> Testnet tokens have no mainnet value. Always verify the network and transaction
> details in your wallet before signing.

## Live links

- **App:** [zonk.fun](https://zonk.fun)
- **API health:** [QMS API Worker](https://zonk-fun-qms-api.alanilahi123.workers.dev/health)
- **QMS Testnet explorer:** [QMSScan](https://testnet.qmsscan.io)
- **Factory contract:** [0x11CF478F1836DC69A309977E2d2B8350CE6238fd](https://testnet.qmsscan.io/address/0x11CF478F1836DC69A309977E2d2B8350CE6238fd)

## How it works

1. A user connects an EVM wallet configured for QMS Testnet.
2. The Zonk Factory deploys a token and its bonding curve in one transaction.
   Each token has a fixed supply of 1 billion tokens (18 decimals), initially
   held by its curve.
3. Users can buy and sell tokens through the curve. Trades use on-chain quotes
   and user-confirmed wallet transactions. The protocol fee is 1%.
4. A scheduled indexer reads token creation and trade events from QMS Testnet
   and stores them in Supabase.
5. The separate read-only API serves indexed token and trade history to the
   website. On-chain transactions remain the source of truth.

## Architecture

```text
Cloudflare Website Worker ── serves the app ──> Browser and wallet
                                                  │
                          ┌───────────────────────┴────────────────────┐
                          │                                            │
                     read requests                              signed transactions
                          ▼                                            ▼
                   Hono API Worker                         QMS Testnet contracts
                          ▲                                            │
                          │                                            │ events
                       Supabase <──────── indexed records ─── Indexer Worker
```

The web app, API, and indexer are separate Cloudflare Workers. The API does not
sign transactions or perform contract calls.

## Repository layout

| Path | Description |
| --- | --- |
| `apps/web` | React-based dApp, built with vinext and deployed to Cloudflare Workers |
| `apps/api` | Read-only Hono API Worker for indexed token and trade data |
| `apps/indexer` | Scheduled Worker that reads QMS Testnet contract events |
| `contracts` | Solidity Factory, ERC-20 token, bonding curve, deployment script, and Foundry tests |
| `supabase/migrations` | Database schema and functions used by the indexer and API |

Each app has its own README with more detailed setup and configuration:
[web](apps/web/README.md), [API](apps/api/README.md), and
[indexer](apps/indexer/README.md).

## Network details

| Setting | Value |
| --- | --- |
| Network | QMS Testnet |
| Chain ID | `19480` (`0x4c18`) |
| Native asset | QMS |
| RPC endpoint | `https://rpc.testnet.qms.finance` |
| Explorer | [testnet.qmsscan.io](https://testnet.qmsscan.io) |
| Zonk Factory | `0x11CF478F1836DC69A309977E2d2B8350CE6238fd` |

## Getting started

### Requirements

- Node.js 22 or newer
- pnpm 10.33.0
- Foundry, if you want to build or test the Solidity contracts
- Supabase CLI, if you want to set up or apply database migrations

Install the JavaScript workspace dependencies from the repository root:

```sh
corepack enable
pnpm install
```

### Run the website

Copy the example environment file:

```sh
cp apps/web/.env.example apps/web/.env.local
```

For local development with the deployed API, set `VITE_API_BASE_URL` to the
public API Worker URL. To use a local API Worker, set it to
`http://localhost:8787`. Set `VITE_FACTORY_ADDRESS` to the Factory address
listed above.

Start the web app:

```sh
pnpm --filter web dev
```

### Run the API locally

The API reads indexed data from Supabase. Apply the migration to your Supabase
project, then create local Worker bindings:

```sh
supabase link --project-ref <your-project-ref>
supabase db push
cp apps/api/.dev.vars.example apps/api/.dev.vars
```

Add your Supabase project URL and server-only service-role key to
`apps/api/.dev.vars`. Do not commit this file or put the service-role key in
frontend settings.

Start the API Worker in a separate terminal:

```sh
pnpm --filter api dev
```

The example `.dev.vars` allows requests from `http://localhost:5173`, the
default local web origin.

## Common commands

Run these commands from the repository root:

```sh
# Workspace-wide checks
pnpm typecheck
pnpm test
pnpm lint
pnpm format:check

# App-specific checks
pnpm --filter web build
pnpm --filter api typecheck
pnpm --filter api test
pnpm --filter api build
pnpm --filter indexer typecheck
pnpm --filter indexer test
pnpm --filter indexer build

# Solidity contracts
cd contracts
forge build
forge test
```

The API and indexer `build` scripts run Wrangler in dry-run mode; they do not
deploy. The web app can be previewed locally with `pnpm --filter web start`
after building it.

## Configuration and secrets

The web app uses public build-time settings:

- `VITE_API_BASE_URL` — API Worker base URL.
- `VITE_FACTORY_ADDRESS` — QMS Testnet Factory address.

These values are visible to website users and must not contain secrets.

The API and indexer require Supabase settings on the server:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

For local Workers, keep these values in ignored `.dev.vars` files. For deployed
Workers, configure them as Cloudflare secrets. Never commit credentials, private
keys, or wallet recovery phrases.

## Deployment notes

The current site is available at [zonk.fun](https://zonk.fun). The API and
indexer run as separate Cloudflare Workers; the indexer is scheduled to run
every minute and scans bounded block ranges to stay within QMS RPC limits.

Deploying the web app requires the public API URL at build time:

```sh
VITE_API_BASE_URL=https://zonk-fun-qms-api.alanilahi123.workers.dev \
  pnpm --filter web run deploy
```

Cloudflare authentication, configured Worker secrets, a migrated Supabase
project, and an active Cloudflare zone are required for a complete deployment.
Contract deployment is a separate, signed operation and is not part of the web
or Worker deployment commands.

## Safety and scope

This repository targets QMS Testnet and does not provide a mainnet deployment.
An independent security audit is not documented here; test coverage and a
successful testnet deployment are not an audit or a guarantee of security.
Review contract source and verify each transaction in your wallet before use.

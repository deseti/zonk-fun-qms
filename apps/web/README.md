# Zonk.fun QMS Testnet dApp

The English-language frontend is built with vinext and deployed as a Cloudflare
Worker. It connects to QMS Testnet (chain ID `19480`) and the deployed Zonk
Factory. Users can connect an injected EIP-1193 wallet, create tokens, request
on-chain buy/sell quotes, and submit bonding-curve trades. Token and trade
history is read from the separate indexed API; it is not fabricated by the UI.

## Public configuration

Copy `.env.example` to `.env.local` for local development:

| Variable               | Purpose                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `VITE_API_BASE_URL`    | Public base URL of the deployed QMS Testnet API Worker; required for token discovery and indexed trade history. |
| `VITE_FACTORY_ADDRESS` | Public QMS Testnet Factory address. Defaults to the currently deployed Factory if omitted.                      |

These are public frontend settings, not secrets. Never put Supabase service-role
keys, private keys, or wallet credentials in frontend environment variables.
The API Worker must allow the website origin through its CORS configuration.

## Scripts

- `pnpm --filter web dev` starts the local development server.
- `pnpm --filter web build` creates the production Worker build.
- `pnpm --filter web typecheck` validates frontend TypeScript.
- `pnpm --filter web test` runs focused frontend utility tests.
- `pnpm --filter web start` previews the built site locally.
- `pnpm --filter web deploy` deploys the Worker using the existing Cloudflare
  setup.

The Worker is configured for the custom domain `zonk.fun`. Cloudflare
authentication, an active Cloudflare zone, DNS delegation to Cloudflare, a
deployed API/indexer, and a migrated/configured Supabase project are required
for a complete live experience. Contract interactions require a wallet on QMS
Testnet and are initiated only by the user. This frontend does not support
mainnet transactions.

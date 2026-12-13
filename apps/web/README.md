# Zonk.fun website

The informational website is built with vinext and deployed as a Cloudflare
Worker. The homepage is static and contains no wallet connection, token launch,
trading, swap, or transaction functionality.

## Scripts

- `pnpm --filter web dev` starts the local development server.
- `pnpm --filter web build` creates the production Worker build.
- `pnpm --filter web start` previews the built site locally.
- `pnpm --filter web deploy` deploys the Worker using the existing Cloudflare
  setup.

The Worker is configured for the custom domain `zonk.fun`. Cloudflare
authentication, an active Cloudflare zone, and DNS delegation to the
Cloudflare-assigned nameservers are required before deploying to that domain.

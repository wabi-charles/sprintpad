# Sprintpad sync

The whole backend: an opaque blob under a key, with a stamp. It holds pads that
were encrypted in the browser, so there is no password here to check or store,
no accounts, and nothing worth reading if this store were ever exposed.

## Deploy

```bash
cd worker
npx wrangler kv namespace create PADS   # prints an id
# paste that id into wrangler.toml
npx wrangler deploy                     # prints your workers.dev URL
```

The app has no server setting: the endpoint is baked in at build time. Build
Sprintpad with `VITE_SYNC_ENDPOINT=<your workers.dev URL> npm run build` and
host `dist/` wherever you like.

For development, `npm run dev:worker` from the repo root runs this Worker at
`localhost:8787` with a local KV (no Cloudflare account needed), and
`npm run dev:local` runs the app against it.

## Or from the dashboard

1. **Storage & Databases → KV → Create** a namespace.
2. **Compute (Workers) → Create → Worker**, paste `index.js`, deploy.
3. On the Worker: **Settings → Bindings → Add → KV namespace**, variable name
   `PADS`, pointed at the namespace from step 1.

## Free tier

A pad is a few kilobytes and one person generates a handful of writes a minute
at most. Cloudflare's free KV allowance (100k reads and 1k writes a day) is
orders of magnitude more than this needs.

## What it stores

`{ payload: { v, salt, iv, ct }, updatedAt, auth }` — `ct` is AES-GCM
ciphertext, and `auth` is the write token, derived from the password apart from
the encryption key. It is compared on every write and delete and never sent
back. Writes take an optimistic `?prev=<updatedAt>`; a mismatch returns 409 so one
device cannot silently clobber another.

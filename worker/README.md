# Sprintpad sync

The whole backend: an opaque blob under a key, with a stamp. It holds pads that
were encrypted in the browser, so there is no password here to check or store,
no accounts, and nothing worth reading if this store were ever exposed.

## Deploy

This Worker serves the app as well as the API (`wrangler.toml` at the repo
root), so deploying your own Sprintpad is, from the repo root:

```bash
npx wrangler kv namespace create PADS   # prints an id
# paste that id into wrangler.toml
npm run deploy                          # builds the app, then deploys both
```

The app syncs to the origin it was loaded from, so that build needs no server
setting. To host the app somewhere else and keep only the sync here, build it
with `VITE_SYNC_ENDPOINT=<this Worker's URL> npm run build`.

For development, `npm run dev:worker` from the repo root runs this Worker at
`localhost:8787` with a local KV (no Cloudflare account needed), and
`npm run dev:local` runs the app against it.

## Or from the dashboard (sync only)

1. **Storage & Databases → KV → Create** a namespace.
2. **Compute (Workers) → Create → Worker**, paste `index.js`, deploy.
3. On the Worker: **Settings → Bindings → Add → KV namespace**, variable name
   `PADS`, pointed at the namespace from step 1.

That gives the API alone; host the app elsewhere, built with
`VITE_SYNC_ENDPOINT` as above.

## Free tier

A pad is a few kilobytes and one person generates a handful of writes a minute
at most. Cloudflare's free KV allowance (100k reads and 1k writes a day) is
orders of magnitude more than this needs. Serving the app's files is free and
unlimited, and does not run the Worker at all.

## What it stores

`{ payload: { v, salt, iv, ct }, updatedAt, auth }` — `ct` is AES-GCM
ciphertext, and `auth` is the write token, derived from the password apart from
the encryption key. It is compared on every write and delete and never sent
back. Writes take an optimistic `?prev=<updatedAt>`; a mismatch returns 409 so one
device cannot silently clobber another.

# Sprintpad

Keyboard-first focus notepad: a Vite + TypeScript PWA on CodeMirror 6, served
from GitHub Pages at https://sprintpad.app. Opt-in sync goes through a small
Cloudflare Worker (`worker/`) over KV, holding pads encrypted in the browser.
README.md is the spec for behaviour; read the relevant part before changing it.

## Commands

- `npm run dev`: app at localhost:5183. **Syncs to the production Worker.**
- `npm run dev:worker` + `npm run dev:local`: the Worker locally on :8787 with
  a local KV, and the app pointed at it. Use these for anything touching sync,
  so no real pad is created or written.
- `npm test`, `npm run typecheck`, `npm run build`, `npm run preview` (the
  production build with its service worker, on :4173 or the launch config's
  :4183).
- `.claude/launch.json` has a config for each of these.

Vite allows one dev server per folder, so `dev` and `dev:local` cannot run at
the same time.

## Shipping

- Push to `main` and `.github/workflows/deploy.yml` tests, builds and publishes
  to Pages. There are no PRs or branches in the history; work lands on `main`.
- Confirm a deploy by matching the hashed script name in
  `curl -s https://sprintpad.app` against `dist/index.html` from a local build
  of the same commit (builds are reproducible across machines).
- The Worker is not deployed by CI: `npm run deploy:worker` (needs a Cloudflare
  login on the account that owns the KV namespace in `worker/wrangler.toml`).

## Conventions

- Logic lives in modules with no DOM/CodeMirror dependency and is unit tested
  (`src/doc/grammar.ts`, `edits.ts`, `src/focus/timer.ts`, `session.ts`,
  `src/data/`, `src/sync/`). `main.ts` and the shells are wiring.
- Comments explain why, in full sentences.
- Commit subjects are a plain sentence describing what changes for the user
  ("Drag rows on the desktop, carrying everything indented under them"), no
  type prefixes. Bodies say what was asked for, what was decided and why, and
  how it was tested.

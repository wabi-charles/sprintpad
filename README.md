# Sprintpad

A keyboard-first focus notepad. Plan in seconds, focus on one thing.

Your task list is a plain-text document you edit like a text editor. Any line
can become your current focus session with one keystroke.

```bash
npm install
npm run dev
```

Then open http://localhost:5183.

## The document

The whole workpad is one plain-text string. Checkboxes, strikethrough, headers
and the focus highlight are painted over it, so copy, paste, undo and export
behave exactly like a text editor's.

```text
# TODAY
Highrise - Claude data setup
[x] Pay taxes
  A subtask, indented two spaces

# BACKLOG
Anything else
```

- **Every line is a task.** Just type. There are no markers to remember. If you
  type `[]` out of habit at the head of an empty task, it is absorbed rather
  than left sitting next to the checkbox. Press `[` twice for a real bracket.
- `Enter` opens the next task and shows you an empty checkbox, like a bullet
  list. Press it again on that empty line to step back out one indent level at
  a time; at the left margin the checkbox goes away and you have plain blank
  space. Nothing is written to the file until you type, so an abandoned line
  leaves no stray marker behind.
- A line starting with `#` is a header.
- `[x] ` marks a task complete, but you never type it — `⌘D` and the checkbox
  write it for you.
- The `# ` and `[x] ` markers are hidden, and the editor treats each as one
  piece: the caret never stops inside one, `Enter` at the head of the text
  pushes the whole line down, and `Delete` at the end of the line above joins
  the text without dragging the marker up with it. `Delete` on a blank line
  removes just that line.
- A web address is drawn short and clickable; the text still holds all of it.
  The caret steps over a link in one go. `Backspace` after one takes a letter
  while the end of the address is on screen, and the whole link when it is cut
  off with an `…`.
- Indentation is two spaces per level.
- **Position is priority.** There are no priority fields — move the important
  thing to the top.
- A thin rule in the left margin marks the line under the cursor, so it is
  always clear which task `⌘Enter` and `⌘D` will act on. A selection acts on
  the lines it covers; one that ends at the very start of a line leaves that
  line out, and triple-clicking a line selects that line alone.

Paste a list of plain lines and they are simply tasks. Pasting a markdown
checklist works too: `- [ ]`, `- [x]` and `☐`/`☑` are all understood. To get
your list out, select it and copy — it is plain text.

## Keys

| Action | Key |
| --- | --- |
| New task | `Enter` |
| Step back out of a nested task | `Enter` again on the empty line |
| Start focus on the task at the cursor | `⌘Enter` |
| Focus on several tasks at once | select the lines, then `⌘Enter` |
| Start without the keyboard | the **Start** button in the panel |
| Complete task | `⌘D` |
| Unwrap a header or completed task | `Backspace` (or `⌥⌫` / `⌘⌫`) at the head of the text |
| Make a line a header | type `# `, or "Toggle header" in `⌘K` |
| Move task up / down | `⌘↑` / `⌘↓` (or `⌥↑` / `⌥↓`) |
| Indent / outdent | `Tab` / `⇧Tab` |
| Undo / redo | `⌘Z` / `⇧⌘Z` |
| Search | `⌘F` |
| Command palette | `⌘K` |
| Keyboard shortcuts | `⌘/` |
| Pause / resume / keep working | `⇧⌘Space` |
| Done — complete the focused task | `⇧⌘⏎` |
| Take a break | `⇧⌘B` |
| End session | `⇧⌘.` |

The command palette (`⌘K`, `Esc` to close) holds the things with no other
route, ordered by how often you reach for them: timer settings, clear completed
tasks, dark mode, turn into header, restore an earlier version, and switch to
the mobile layout. Anything you can already reach with a key — or with a button
on screen during a session — deliberately stays out of it.

`⌘/` (or the button in the top bar) lists every shortcut.

**Timer settings** is where focus length, break length and count-up live.

Notifications are on by default and are controlled through your browser's own
per-site settings. There is no export or import: the document is plain text,
so select it and copy.

## Focus sessions

`⌘Enter` starts a session on the task under the cursor. No modal, no
confirmation. The idle panel names that task and offers a **Start** button, so
there is a pointer route too — which is what makes the app usable on a phone
without a separate mobile design.

Select several lines first and `⌘Enter` covers all of them in **one** session —
still one timer and one stretch of work, it just spans a few tasks. Headers and
blank lines in the selection are skipped, the panel names the first task and
counts the rest, and **Done** completes the group. A session also ends by
itself once every task in it is ticked off. The timer is wall-clock based, so it stays accurate through a
backgrounded tab and survives a page reload mid-session.

Keep editing while it runs: the session stays attached to its task as you
rename it and rewrite and reorder the list around it, through a reload as well.
It ends by itself once the task is deleted.

A countdown never counts for more than its length, so a laptop that slept
through the end of a 50-minute session reports 50 minutes. Counting up has no
length to stop at, and does include the time asleep.

When the timer ends you choose — **Done**, **Keep working**, or **Take break**.
Nothing is ever marked complete just because a timer expired. And completing a
task early ends the session and tells you what it cost:

```text
✓ Highrise - Claude data setup
17 minutes focused
```

## Deploying

sprintpad.app is one Cloudflare Worker, configured in `wrangler.toml`: it serves
the built app from `dist/` and answers the sync API at `/pad/<id>` on the same
origin. Cloudflare's Git integration (Workers Builds) deploys it on every push
to `main`. Its build command is `npm test && npm run build`, so a failing suite
blocks the deploy; the logs are in the Cloudflare dashboard under **Workers &
Pages → sprintpad → Deployments**. Pushing needs write access to
`wabi-charles/sprintpad` from whichever GitHub account your SSH key belongs to.

To check a deploy landed, compare the script tag in `curl -s https://sprintpad.app`
with `dist/index.html` from a local `npm run build` of the same commit: the
hashed file names match when the build is the same. In a browser, reload twice
(the first load is served by the old service worker).

`npm run deploy` builds and deploys from your machine instead, for when the Git
integration is down; the first run opens a browser to log in to the Cloudflare
account that owns the KV namespace.

Builds from before the move to one Worker sync to the old standalone Worker,
`sprintpad-sync` at `sprintpad-sync.charles-564.workers.dev`, until they load
the new version. It is bound to the same KV namespace, so both see the same
pads; delete it once nothing calls it any more.

### DNS for sprintpad.app

Registered at Porkbun, with its nameservers pointed at Cloudflare, which serves
the DNS. The apex record belongs to the Worker's custom domain (**Workers &
Pages → sprintpad → Settings → Domains & Routes**): Cloudflare creates it and
keeps its certificate current, so there is nothing to maintain by hand. `www`
is a proxied record that a redirect rule (**Rules → Redirect Rules**) sends to
the apex.

`.app` is on the HSTS preload list, so HTTPS is not optional — browsers refuse
the site outright without a valid certificate, rather than warning.

## Development

Node 24 (`.nvmrc`; Cloudflare's build reads the same file).

```bash
npm run dev           # app at localhost:5183, hot reload, no service worker
npm test              # unit tests
npm run build         # typecheck + production build into dist/
npm run preview       # serve dist/ from the Worker as production does, at :4173
```

`npm run preview` is the only way to see the offline cache and the
update-on-next-load behaviour locally; `npm run dev` never registers the
service worker. It runs the real Worker over a local KV, so sync works there
without touching a real pad. It serves whatever is in `dist/`, so build first.

**Sync without touching real pads.** `npm run dev` talks to sprintpad.app, so
a pad you create or edit from it is a real pad. For sync work, run the Worker
locally instead — it keeps its KV in `.wrangler/`, needs no Cloudflare login,
and is gone when you delete that folder:

```bash
npm run dev:worker    # the Worker at localhost:8787, with a local KV
npm run dev:local     # the app at localhost:5183, syncing to it
```

To point a build somewhere else entirely, set `VITE_SYNC_ENDPOINT`, either
inline or in an untracked `.env.local`.

Most suites are pure logic in `node`; the ones that need a DOM opt in with a
`@vitest-environment jsdom` docblock. `src/sync/pad.test.ts` runs the sync
wiring against a fake server implementing the Worker's contract, which is where
a silent data loss would actually happen.

Logic lives in modules with no DOM or CodeMirror dependency and is tested
directly: `src/doc/grammar.ts` and `paste.ts` (the line grammar),
`src/doc/edits.ts` (editing as pure `state -> transaction` functions),
`src/focus/timer.ts` and `session.ts` (the clock and the state machine), and
`src/data/` (storage and history). `src/main.ts` is wiring only.

Storage is `localStorage`, per browser. There is no account and no server —
that is the default and the ordinary way to use Sprintpad.

**Two tabs on one list** — or a tab and the installed app — share it. Each takes
in what the other saves as it is saved. If both change the same line within the
same moment, both versions of the line are kept, one above the other.

**Earlier versions.** Undo only reaches back as far as the current page — a
reload throws its history away. So the document is copied every few minutes as
you work, keeping the last dozen states, and `⌘K → Restore an earlier version`
brings one back. Restoring is itself an edit: it is undoable, and the text it
replaced becomes a version of its own.

**Sync across devices (advanced, off by default).** Adding a pad — from the
list name in the top bar — turns on an opt-in mode that keeps that pad in step
across browsers. Until you add one, nothing leaves the machine.

**A pad is a URL.** Name one `happy` and it lives at `sprintpad.app/happy`,
which opens the same list on any device given the password. The root is never a
pad: `sprintpad.app` on its own is always the local browser list, and it keeps
its own document, history and session, entirely separate from every pad.

The top bar always names the list you are on — **Local** for the one that stays
in this browser, or the pad's name — with a dot for whether it is keeping up:
hollow for local, green synced, amber wanting attention, pulsing while it
works. Click it to manage pads.

That opens **Pads**, which lists the pads this device knows, shows which is
open, and is where you add and remove them.

Adding one is a name and a password. If the pad exists you join it; if it does
not, it is made as a **copy of the list you are looking at** — the local list
stays where it was. The button says which of the two it is about to do, so a
mistyped name cannot quietly make a pad instead of opening one.

Removing a pad comes in two strengths, deliberately: **Remove here** forgets it
on this device only, while **Delete** removes it for every device and needs a
second click. Renaming is not offered; make a new pad and delete the old one.

You are not asked for a server — pads sync to the site the app was loaded from
(`VITE_SYNC_ENDPOINT` points a build elsewhere, for self-hosters). Nothing is written until
a sync actually succeeds, so a wrong password leaves the browser exactly as it
was rather than wedging later loads in a state that needs repairing.

The password is not a login — it is the encryption key. The pad is encrypted in
your browser with AES-GCM under a key stretched from that password
(PBKDF2-SHA256, 310k iterations), so the server only ever holds an unreadable
blob. That is why the backend has no accounts, no password hashes and no auth
logic: there is nothing for it to check.

Two consequences, neither of which can be softened:

- **A forgotten password cannot be reset.** Nobody can read the pad without it.
  New pads therefore require at least 12 characters — a pad is a file anyone
  can fetch, so a weak password can be attacked offline as fast as the attacker
  likes, and length is what defeats that.
- Anyone with both the pad name and the password can read your list.

A memorable name is a guessable one, so writes carry a token derived from the
password alongside the encryption key. Guessing `happy` gets you ciphertext you
can neither read nor overwrite; the token is useless for reading and is never
returned by the server. A pad with no token yet belongs to its first writer.

If two devices edit the same pad apart, you are asked which to keep rather than
one silently winning — and the other side is still in `Restore an earlier
version`, because joining or pulling a pad snapshots what was here first.

Undo is for what was typed on this device: `⌘Z` never takes back a change that
arrived from another one, which would then undo it there too. On a phone,
**Edit as text** merges your edits into the list when you tap Done, so anything
that arrived while it was open stays.

The server is `worker/` — about a hundred lines over a KV namespace, in the
same Worker that serves the app. See `worker/README.md` to deploy your own.

**Offline.** The app installs as a PWA and its files are cached, so it opens
without a network. One consequence worth knowing: a page load is served from
cache, so a new deploy appears on the *next* load rather than the one where it
was fetched. Reload twice if you are checking whether something shipped. Your
list never needed a server; now the page doesn't either.

The deployed site loads [GoatCounter](https://www.goatcounter.com) for pageview
counts — no cookies, and nothing from your document leaves the browser: the
path it records is always `/`, the title always "Sprintpad" (the tab title
carries the running task), and a referrer is only kept when it comes from
another site. `count.js` ignores localhost and private networks, so development
is never counted.

# SillyTavern-OpenWorld-Agent

SillyTavern extension: per-message entity extraction (LLM) → pure candidacy
reducer → human-in-the-loop inbox → lorebook projection. The design doc is
[Docs/Architecture.md](Docs/Architecture.md) (§-references in code comments
point there); running milestone log in [Docs/TODO.md](Docs/TODO.md).

## Commands

```bash
npm test           # vitest run — pure-reducer suite, fast, no ST needed
npm run check      # tsc --noEmit
npm run build      # typecheck + vite build → dist/index.js (committed!)
```

**dist/ is committed on purpose** — ST's git-based extension installer serves
the repo as-is. Never commit source changes without rebuilding.

## Deploy + test loop (local ST)

ST runs at `http://127.0.0.1:8000/`, data under `~/Web/SillyTavern/data/default-user/`.

```bash
npm run build && cp dist/index.js ~/Web/SillyTavern/data/default-user/extensions/SillyTavern-OpenWorld-Agent/dist/index.js
```

Gotchas that have each cost a debugging session:

- **Capture the build's exit code.** `npm run build 2>&1 | tail -3 && cp …`
  deploys a STALE build when the build fails (pipeline exit = tail's 0).
- **Hard-reload the browser after deploy** — ST caches the extension module;
  a normal reload can serve the old code and make you debug a fix that never
  ran. When in doubt, verify a marker from the new build is present.
- ST evaluates the extension module **twice** at boot (guarded via
  `globalThis.__openworld_initialized`).
- Slash-command return values vanish into the STScript pipe — user-visible
  output must go through `echoSystem()`/`toast()` (st.ts).
- `loadWorldInfo` returns a dummy empty book for missing files; existence
  checks must use the book file list (books.ts does this).

## Diagnostics (designed for agent debugging — use them)

- `/ow-status`, `/ow-journal` — state + always-on decision journal
  (`chat_metadata.openworld_journal`, ring buffer; every refusal records why).
- `/ow-why <name>` — replays candidacy rules for one entity, side-effect-free.
- Ledger lives in localforage: `openworld_world_<worldId>` (browser console:
  `SillyTavern.libs.localforage.getItem(...)`).
- Per-message records: `message.extra.openworld`.

## Conventions

- `src/st.ts` is the ONLY file that touches SillyTavern globals; everything
  else is pure or imports st.ts.
- Reducers (candidacy, fold, identity, scan) are pure functions with unit
  tests; new logic of that shape gets a test in the same PR.
- Identity is UIDs, never name strings (P4); message refs are `owMsgId`,
  never array indices.
- Writes follow §13.2 ordering: ledger intent → books → projection hash.
- Live testing against the user's real ST data is authorized (data folder is
  backed up), but clean up synthetic worlds/entities you create, and note
  any real-data artifacts in Docs/TODO.md.

# online-puzzles

Multiplayer race-mode web front-end for
[Simon Tatham's Portable Puzzle Collection](https://www.chiark.greenend.org.uk/~sgtatham/puzzles/).

Each player gets the same puzzle (`params:desc`) and races to be the
first to submit a winning movelog. The server re-runs the movelog
through the same WASM logic the puzzles repo ships and rejects any
cheating submissions. ELO is updated per match.

This is the **MVP**. Real authentication, automatic matchmaking, and
the embedded puzzle UI are out of scope and are documented as TODOs
in the code.

## Stack

- **Next.js 14** (App Router, TypeScript) on Vercel.
- **Supabase** free tier: Postgres + Realtime (for live lobby and
  results updates) + (later) Auth.
- **WASM logic modules** built headless from the puzzles repo via
  the new `WASM_HEADLESS=ON` cmake path. Downloaded into
  `public/wasm/` at build time by `scripts/fetch-wasm.mjs`.

## Local development

```sh
pnpm install        # runs scripts/fetch-wasm.mjs as postinstall
pnpm dev
```

You will need:

- A Supabase project. Run `supabase/schema.sql` in the SQL editor.
  Then copy `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  and the service role key into `.env.local`.
- A `puzzles` repo tag (default `wasm-v0.1.0`) that has been built
  by the GitHub Actions workflow. To build the WASM modules locally
  without going through the workflow:

  ```sh
  # In the puzzles repo:
  emcmake cmake -B build-wasm -DWASM_HEADLESS=ON .
  cmake --build build-wasm --target bridges-logic loopy-logic map-logic
  cp build-wasm/{bridges,loopy,map}-logic.wasm online-puzzles/public/wasm/
  ```

## What's actually built

- Anonymous uuid identity (`lib/identity.ts`).
- Anonymous user upserts in `users` with display name + ELO.
- Lobby (`/`) with create / join by code.
- Match create / join / start / submit API routes.
- Server-side WASM replay for win validation.
- ELO update (pairwise: submitter vs host).
- Live lobby + results updates via Supabase Realtime.
- Leaderboard (`/leaderboard`).

## What's NOT built (TODOs)

- **Embedded puzzle UI** — the room shows a textarea where the
  user pastes a movelog. The clean path forward is a small
  modification to `emcc.c` in the puzzles repo to accept an
  initial `params:desc` from a `window.__puzzlesInit` global,
  and a thin wrapper iframe that posts the movelog back on win.
- **Authentication** — the schema and routes are ready for
  Supabase Auth; the user id column already accommodates a real
  auth user id. Wire it in by replacing `lib/identity.ts`.
- **Auto-matchmaking queue** — invite-code only for now.
- **Multi-player ELO** — current code does pairwise ELO between
  the submitter and the host. For n>2 players, integrate a
  multi-player ELO formula (e.g. Plackett-Luce).
- **Solver anti-cheat** — accepted as residual risk for the MVP;
  a server-side solver min-move threshold is straightforward to
  add as a follow-up.

## Releasing

Push a `wasm-v*` tag on the puzzles repo; the GitHub Actions
workflow will publish a release with the headless logic modules.
Then update `PUZZLES_WASM_VERSION` in `.env.local` (or in Vercel)
and redeploy.

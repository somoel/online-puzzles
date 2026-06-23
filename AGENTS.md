# AGENTS.md

## Local dev

```sh
pnpm install        # postinstall: scripts/fetch-wasm.mjs downloads /public/wasm/
pnpm dev
```

Supabase project required: copy `.env.local.example` to `.env.local`
and fill in. Run `supabase/schema.sql` in the Supabase SQL editor.

## Layout

- `app/` — Next.js App Router. Routes: `/` (lobby), `/room/[code]`
  (match), `/leaderboard`. API routes under `app/api/match/`.
- `lib/` — `supabase.ts` (client + service), `wasm-runner.ts` (raw
  WebAssembly loader, no Emscripten glue), `elo.ts`, `identity.ts`.
- `supabase/schema.sql` — users, matches, match_players, results.
- `scripts/fetch-wasm.mjs` — pulls `*-logic.wasm` from the puzzles
  repo GitHub release tagged `PUZZLES_WASM_VERSION`.
- `public/wasm/` — populated at install/build time, gitignored.

## Conventions

- Serverless API routes: `runtime = 'nodejs'`, `dynamic =
  'force-dynamic'`. Always use `getServiceSupabase()` from
  `lib/supabase.ts`, never the anon client, since RLS denies
  everything in MVP.
- Client: `getBrowserSupabase()` from `lib/supabase.ts`. Realtime
  channels are removed in the cleanup function of `useEffect`.
- Identity is anonymous (uuid in `localStorage`) for the MVP. Do
  not assume auth — every table key is a plain uuid.
- WASM modules are loaded with `loadLogicModule` from
  `lib/wasm-runner.ts`; never reach into the `.js` Emscripten
  glue. We talk to the raw `.wasm` exports via `malloc`/`free`/
  `memory`. Strings are passed by allocating in WASM, copying
  bytes in/out of `memory.buffer`.

## Things easy to miss

- The puzzles repo must be built with `-DWASM_HEADLESS=ON` to
  produce `bridges-logic.wasm` etc. The normal Emscripten build
  of the puzzle (for the iframe renderer) is a different file.
- ELO update in `match/submit` is pairwise (submitter vs host);
  for n>2 players, replace with multi-player ELO (Plackett-Luce
  is a small extension).
- `results.Place` is computed at submission time. If two players
  submit at the exact same `server_ts`, place may collide — fine
  for MVP, fix later by using a fractional rank.

## Reference

- Architecture / puzzles repo conventions: see the puzzles repo's
  own `AGENTS.md`.
- Supabase docs: https://supabase.com/docs
- Next.js App Router: https://nextjs.org/docs/app

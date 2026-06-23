-- online-puzzles schema. Run in Supabase SQL editor.
-- MVP: anonymous users, invite-room matches, ELO, results.

-- Users are anonymous for the MVP: a random uuid minted in the
-- browser's localStorage is the only identity. Real auth can be
-- added later by binding a user row to a Supabase Auth user; the
-- user_id column already accommodates that.
create table if not exists users (
  id uuid primary key,
  display_name text not null default 'Anonymous',
  elo int not null default 1200,
  games_played int not null default 0,
  games_won int not null default 0,
  created_at timestamptz not null default now()
);

-- One match is one race in one puzzle with a shared seed/params/desc.
create table if not exists matches (
  id uuid primary key,
  -- Short, shareable code (8 chars) for the room URL.
  code text not null unique,
  -- Puzzle identifier: 'bridges', 'loopy', 'map'.
  puzzle text not null check (puzzle in ('bridges', 'loopy', 'map')),
  -- Preset index chosen by the host.
  preset int not null,
  -- The exact params and desc all clients play. desc is opaque to
  -- the server; we don't parse it.
  params text not null,
  desc text not null,
  host_id uuid not null references users(id),
  status text not null check (status in ('waiting', 'playing', 'done', 'cancelled')) default 'waiting',
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists matches_code_idx on matches(code);
create index if not exists matches_status_idx on matches(status);

-- Players in a match. Unique on (match_id, user_id).
create table if not exists match_players (
  match_id uuid not null references matches(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (match_id, user_id)
);

-- One row per accepted (or rejected) submission. The server fills
-- server_ts at the moment of acceptance; this is the authoritative
-- finish timestamp. The order of (server_ts asc) is the final
-- ranking when a match has multiple winners.
create table if not exists results (
  id bigserial primary key,
  match_id uuid not null references matches(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  accepted boolean not null,
  reject_reason text,
  -- movelog as a JSON array of strings. NULL for rejected.
  moves jsonb,
  server_ts timestamptz not null default now(),
  place int
);
create index if not exists results_match_idx on results(match_id);
create index if not exists results_user_idx on results(user_id);

-- Realtime: Supabase needs publication on the tables we want to
-- subscribe to from the client. The dashboard usually handles this
-- in the UI; the SQL is here for completeness.
-- alter publication supabase_realtime add table match_players;
-- alter publication supabase_realtime add table results;
-- alter publication supabase_realtime add table matches;

-- Row-level security: deny everything to the anon role; the
-- serverless functions in /app/api use the service_role key which
-- bypasses RLS. Once we add Supabase Auth, we can relax SELECT on
-- matches/users/results so that authenticated users can read their
-- own data.
alter table users enable row level security;
alter table matches enable row level security;
alter table match_players enable row level security;
alter table results enable row level security;

import { NextRequest, NextResponse } from 'next/server';
import { randomUUID, randomBytes } from 'node:crypto';
import { getServiceSupabase } from '@/lib/supabase';
import { getPuzzleModule, PuzzleName, PUZZLE_NAMES } from '@/lib/wasm-runner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CODE_LEN = 8;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

function shortCode(): string {
  const bytes = randomBytes(CODE_LEN);
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) {
    s += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return s;
}

interface CreateBody {
  puzzle: PuzzleName;
  preset: number;
  userId: string;
  displayName?: string;
  params: string;
}

function isPuzzle(s: string): s is PuzzleName {
  return (PUZZLE_NAMES as readonly string[]).includes(s);
}

export async function POST(req: NextRequest) {
  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 });
  }

  if (!body.puzzle || !isPuzzle(body.puzzle)) {
    return NextResponse.json({ error: 'invalid puzzle' }, { status: 400 });
  }
  if (typeof body.preset !== 'number' || body.preset < 0) {
    return NextResponse.json({ error: 'invalid preset' }, { status: 400 });
  }
  if (!body.userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  // Generate a deterministic-ish seed: 15-digit decimal string with
  // a non-zero leading digit, matching midend's expectations.
  const seed =
    String(1 + Math.floor(Math.random() * 9)) +
    Array.from({ length: 14 }, () => Math.floor(Math.random() * 10)).join('');

  // Generate the puzzle description on the server using the same
  // logic WASM the client will use. We also need the *encoded
  // params* string corresponding to the chosen preset. MVP: ask
  // the caller to pass `params` directly in the body; the host UI
  // pulls the preset list from the public preset menu and ships
  // the encoded params back. If the host sends no params, we
  // fall back to the game's default_params encoded as a fresh
  // string... but we don't have access to the WASM-side encoder
  // here, so require params.
  if (!body.params) {
    return NextResponse.json(
      { error: 'params required (host must encode preset)' },
      { status: 400 }
    );
  }

  // Verify the desc generates. We pass the same seed the server
  // produced; this catches mal-formed params/seed pairs.
  const mod = await getPuzzleModule(body.puzzle);
  const desc = mod.newDesc(body.params, seed);
  if (!desc) {
    return NextResponse.json(
      { error: 'puzzle generation failed' },
      { status: 400 }
    );
  }

  const supabase = getServiceSupabase();
  const matchId = randomUUID();
  const code = shortCode();

  // Upsert the host user (anonymous).
  await supabase.from('users').upsert({
    id: body.userId,
    display_name: body.displayName ?? 'Anonymous',
  });

  const { error: matchErr } = await supabase.from('matches').insert({
    id: matchId,
    code,
    puzzle: body.puzzle,
    preset: body.preset,
    params: body.params,
    desc,
    host_id: body.userId,
    status: 'waiting',
  });
  if (matchErr) {
    return NextResponse.json({ error: matchErr.message }, { status: 500 });
  }
  const { error: playerErr } = await supabase.from('match_players').insert({
    match_id: matchId,
    user_id: body.userId,
  });
  if (playerErr) {
    return NextResponse.json({ error: playerErr.message }, { status: 500 });
  }

  return NextResponse.json({ matchId, code, desc, seed });
}

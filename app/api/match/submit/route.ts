import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase';
import { getPuzzleModule, PuzzleName } from '@/lib/wasm-runner';
import { incrementalRaceElo } from '@/lib/elo';

export const runtime = 'nodejs';
// Keep this dynamic: every request is stateful.
export const dynamic = 'force-dynamic';

interface SubmitBody {
  matchId: string;
  userId: string;
  moves: string[];
}

export async function POST(req: NextRequest) {
  let body: SubmitBody;
  try {
    body = (await req.json()) as SubmitBody;
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 });
  }
  if (!body.matchId || !body.userId || !Array.isArray(body.moves)) {
    return NextResponse.json(
      { error: 'matchId, userId and moves[] required' },
      { status: 400 }
    );
  }

  const supabase = getServiceSupabase();

  // Load match + check it belongs to the right user, status, and
  // that the user is a player.
  const { data: match, error: matchErr } = await supabase
    .from('matches')
    .select('id, puzzle, params, desc, status, host_id')
    .eq('id', body.matchId)
    .single();
  if (matchErr || !match) {
    return NextResponse.json({ error: 'match not found' }, { status: 404 });
  }
  if (match.status !== 'playing') {
    return NextResponse.json({ error: 'match not in progress' }, { status: 409 });
  }
  const { data: player } = await supabase
    .from('match_players')
    .select('user_id')
    .eq('match_id', body.matchId)
    .eq('user_id', body.userId)
    .maybeSingle();
  if (!player) {
    return NextResponse.json({ error: 'not a player in this match' }, { status: 403 });
  }

  // Reject duplicate submits. The (match_id, user_id) is not a
  // unique index in schema.sql, so we look up explicitly.
  const { data: prior } = await supabase
    .from('results')
    .select('id, accepted, server_ts, place')
    .eq('match_id', body.matchId)
    .eq('user_id', body.userId)
    .maybeSingle();
  if (prior) {
    return NextResponse.json({ error: 'already submitted', prior }, { status: 409 });
  }

  // Replay the movelog server-side. This is the authoritative
  // check: the client cannot claim a win without a sequence of
  // legal moves that ends in status()==0.
  const mod = await getPuzzleModule(match.puzzle as PuzzleName);
  const result = await mod.replay(match.params, match.desc, body.moves);

  if (!result.ok) {
    await supabase.from('results').insert({
      match_id: body.matchId,
      user_id: body.userId,
      accepted: false,
      reject_reason: 'replay failed',
      moves: body.moves,
    });
    return NextResponse.json({ accepted: false, reason: 'replay failed' }, { status: 400 });
  }
  if (!result.won) {
    await supabase.from('results').insert({
      match_id: body.matchId,
      user_id: body.userId,
      accepted: false,
      reject_reason: 'not a winning state',
      moves: body.moves,
    });
    return NextResponse.json(
      { accepted: false, reason: 'not a winning state' },
      { status: 400 }
    );
  }

  // Accept. The server clock is the tie-breaker; whoever's
  // server_ts is earlier wins ties. This is what makes race
  // rankings reproducible.
  const serverTs = new Date().toISOString();
  const { data: priorAccepted, error: priorErr } = await supabase
    .from('results')
    .select('user_id, server_ts')
    .eq('match_id', body.matchId)
    .eq('accepted', true)
    .order('server_ts', { ascending: true });
  if (priorErr) {
    return NextResponse.json({ error: priorErr.message }, { status: 500 });
  }

  // place = 1 + number of accepted submissions already in.
  const place = (priorAccepted?.length ?? 0) + 1;

  const { error: insErr } = await supabase.from('results').insert({
    match_id: body.matchId,
    user_id: body.userId,
    accepted: true,
    moves: body.moves,
    server_ts: serverTs,
    place,
  });
  if (insErr) {
    return NextResponse.json({ error: insErr.message }, { status: 500 });
  }

  // If this is the first accepted result, mark the match done.
  if (place === 1) {
    await supabase
      .from('matches')
      .update({ status: 'done', finished_at: serverTs })
      .eq('id', body.matchId);
  }

  // ELO update. We run the multi-player calculation only on the
  // first accepted result: the race ends there, and subsequent
  // submissions just append to results with no ELO effect.
  if (place === 1) {
    // Pull every player in the match, with their ELO stats.
    const { data: players, error: playersErr } = await supabase
      .from('match_players')
      .select('user_id, users (id, elo, games_played, games_won)')
      .eq('match_id', body.matchId);
    if (playersErr) {
      return NextResponse.json({ error: playersErr.message }, { status: 500 });
    }

    // Pull all accepted results so far to know each player's place.
    const { data: accepted, error: acceptedErr } = await supabase
      .from('results')
      .select('user_id, place')
      .eq('match_id', body.matchId)
      .eq('accepted', true);
    if (acceptedErr) {
      return NextResponse.json({ error: acceptedErr.message }, { status: 500 });
    }

    const placeByUserId = new Map<string, number>();
    for (const r of accepted ?? []) {
      if (typeof r.place === 'number') {
        placeByUserId.set(r.user_id, r.place);
      }
    }

    const eloInputs: Array<{
      id: string;
      rating: number;
      gamesPlayed: number;
      gamesWon: number;
    }> = [];
    for (const row of players ?? []) {
      // Supabase returns the joined row as a single object on
      // the `users` field; types are loose, so narrow here.
      const u = (row as unknown as {
        users: { id: string; elo: number; games_played: number; games_won: number };
      }).users;
      if (!u) continue;
      eloInputs.push({
        id: u.id,
        rating: u.elo ?? 1200,
        gamesPlayed: u.games_played ?? 0,
        gamesWon: u.games_won ?? 0,
      });
    }

    const updates = incrementalRaceElo(eloInputs, placeByUserId);
    for (const [id, state] of updates) {
      // Only write rows whose state actually changed (a player
      // with no place yet is skipped in the calculation).
      if (!placeByUserId.has(id) && !eloInputs.find((p) => p.id === id)) {
        continue;
      }
      await supabase
        .from('users')
        .update({
          elo: state.rating,
          games_played: state.gamesPlayed,
          games_won: state.gamesWon,
        })
        .eq('id', id);
    }
  }

  return NextResponse.json({ accepted: true, place, serverTs });
}

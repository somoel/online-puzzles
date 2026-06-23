import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface JoinBody {
  code: string;
  userId: string;
  displayName?: string;
}

export async function POST(req: NextRequest) {
  let body: JoinBody;
  try {
    body = (await req.json()) as JoinBody;
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 });
  }
  if (!body.code || !body.userId) {
    return NextResponse.json({ error: 'code and userId required' }, { status: 400 });
  }

  const supabase = getServiceSupabase();

  await supabase.from('users').upsert({
    id: body.userId,
    display_name: body.displayName ?? 'Anonymous',
  });

  const { data: match, error: matchErr } = await supabase
    .from('matches')
    .select('id, status, puzzle, params, desc')
    .eq('code', body.code)
    .single();
  if (matchErr || !match) {
    return NextResponse.json({ error: 'match not found' }, { status: 404 });
  }
  if (match.status !== 'waiting') {
    return NextResponse.json({ error: 'match already started' }, { status: 409 });
  }

  // Reject duplicates. The primary key on match_players would also
  // catch this, but we want a friendlier error.
  const { data: existing } = await supabase
    .from('match_players')
    .select('user_id')
    .eq('match_id', match.id)
    .eq('user_id', body.userId)
    .maybeSingle();
  if (existing) {
    return NextResponse.json({
      matchId: match.id,
      puzzle: match.puzzle,
      params: match.params,
      desc: match.desc,
      alreadyJoined: true,
    });
  }

  const { error: playerErr } = await supabase.from('match_players').insert({
    match_id: match.id,
    user_id: body.userId,
  });
  if (playerErr) {
    return NextResponse.json({ error: playerErr.message }, { status: 500 });
  }

  return NextResponse.json({
    matchId: match.id,
    puzzle: match.puzzle,
    params: match.params,
    desc: match.desc,
    alreadyJoined: false,
  });
}

import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface StartBody {
  matchId: string;
  userId: string;
}

export async function POST(req: NextRequest) {
  let body: StartBody;
  try {
    body = (await req.json()) as StartBody;
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 });
  }
  if (!body.matchId || !body.userId) {
    return NextResponse.json({ error: 'matchId and userId required' }, { status: 400 });
  }

  const supabase = getServiceSupabase();
  const { data: match, error: matchErr } = await supabase
    .from('matches')
    .select('host_id, status')
    .eq('id', body.matchId)
    .single();
  if (matchErr || !match) {
    return NextResponse.json({ error: 'match not found' }, { status: 404 });
  }
  if (match.host_id !== body.userId) {
    return NextResponse.json({ error: 'only the host can start' }, { status: 403 });
  }
  if (match.status !== 'waiting') {
    return NextResponse.json({ error: 'match already started' }, { status: 409 });
  }

  // Authoritative start timestamp from the server.
  const startedAt = new Date().toISOString();
  const { error: updErr } = await supabase
    .from('matches')
    .update({ status: 'playing', started_at: startedAt })
    .eq('id', body.matchId);
  if (updErr) {
    return NextResponse.json({ error: updErr.message }, { status: 500 });
  }
  return NextResponse.json({ startedAt });
}

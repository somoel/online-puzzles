'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getUserId, getDisplayName } from '@/lib/identity';
import { getBrowserSupabase } from '@/lib/supabase';

interface JoinResp {
  matchId: string;
  puzzle: string;
  params: string;
  desc: string;
  alreadyJoined?: boolean;
}

interface Player {
  user_id: string;
}

interface ResultRow {
  user_id: string;
  accepted: boolean;
  server_ts: string;
  place: number | null;
}

export default function Room({ params }: { params: { code: string } }) {
  const code = params.code.toUpperCase();
  const router = useRouter();
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [matchId, setMatchId] = useState<string | null>(null);
  const [puzzle, setPuzzle] = useState<string | null>(null);
  const [desc, setDesc] = useState<string | null>(null);
  const [paramsStr, setParamsStr] = useState<string | null>(null);
  const [hostId, setHostId] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('waiting');
  const [players, setPlayers] = useState<Player[]>([]);
  const [results, setResults] = useState<ResultRow[]>([]);
  const isHost = hostId === getUserId();

  // Join the room on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/match/join', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            code,
            userId: getUserId(),
            displayName: getDisplayName(),
          }),
        });
        const j = (await r.json()) as JoinResp & { error?: string };
        if (!r.ok) throw new Error(j.error ?? 'join failed');
        if (cancelled) return;
        setMatchId(j.matchId);
        setPuzzle(j.puzzle);
        setDesc(j.desc);
        setParamsStr(j.params);
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code]);

  // Subscribe to match + players + results.
  useEffect(() => {
    if (!matchId) return;
    const supabase = getBrowserSupabase();

    let mounted = true;
    (async () => {
      const { data: match } = await supabase
        .from('matches')
        .select('host_id, status')
        .eq('id', matchId)
        .single();
      if (!mounted || !match) return;
      setHostId(match.host_id);
      setStatus(match.status);
    })();

    const playersCh = supabase
      .channel(`players:${matchId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_players', filter: `match_id=eq.${matchId}` },
        async () => {
          const { data } = await supabase
            .from('match_players')
            .select('user_id')
            .eq('match_id', matchId);
          if (data) setPlayers(data as Player[]);
        }
      )
      .subscribe();
    const resultsCh = supabase
      .channel(`results:${matchId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'results', filter: `match_id=eq.${matchId}` },
        async () => {
          const { data } = await supabase
            .from('results')
            .select('user_id, accepted, server_ts, place')
            .eq('match_id', matchId)
            .order('server_ts', { ascending: true });
          if (data) setResults(data as ResultRow[]);
        }
      )
      .subscribe();
    const matchesCh = supabase
      .channel(`match:${matchId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${matchId}` },
        (payload) => {
          const row = payload.new as { status: string };
          setStatus(row.status);
        }
      )
      .subscribe();

    return () => {
      mounted = false;
      supabase.removeChannel(playersCh);
      supabase.removeChannel(resultsCh);
      supabase.removeChannel(matchesCh);
    };
  }, [matchId]);

  async function startMatch() {
    if (!matchId) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch('/api/match/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ matchId, userId: getUserId() }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'start failed');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitMoves(moves: string[]) {
    if (!matchId) return;
    const r = await fetch('/api/match/submit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ matchId, userId: getUserId(), moves }),
    });
    const j = await r.json();
    if (!r.ok) {
      setErr(j.error ?? 'submit failed');
      return null;
    }
    return j;
  }

  if (err) {
    return (
      <main style={{ maxWidth: 480, margin: '2rem auto', fontFamily: 'sans-serif' }}>
        <h1>Room {code}</h1>
        <p style={{ color: 'crimson' }}>Error: {err}</p>
        <button onClick={() => router.push('/')}>Back to lobby</button>
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 720, margin: '2rem auto', fontFamily: 'sans-serif' }}>
      <h1>Room {code}</h1>
      <p>
        Puzzle: <b>{puzzle ?? '...'}</b> &middot; Status: <b>{status}</b>
      </p>

      <section>
        <h2>Players ({players.length})</h2>
        <ul>
          {players.map((p) => (
            <li key={p.user_id}>
              {p.user_id === hostId ? '👑 ' : ''}
              {p.user_id === getUserId() ? '(you) ' : ''}
              {p.user_id.slice(0, 8)}…
            </li>
          ))}
        </ul>
      </section>

      {status === 'waiting' && isHost && (
        <button onClick={startMatch} disabled={busy}>
          Start match
        </button>
      )}

      {status === 'playing' && desc && paramsStr && puzzle && (
        <PuzzleRunner
          puzzle={puzzle}
          params={paramsStr}
          desc={desc}
          onSubmit={submitMoves}
        />
      )}

      {status === 'done' && (
        <section>
          <h2>Results</h2>
          <ol>
            {results
              .filter((r) => r.accepted)
              .map((r) => (
                <li key={r.user_id}>
                  {r.user_id.slice(0, 8)}… —{' '}
                  {new Date(r.server_ts).toLocaleTimeString()}
                </li>
              ))}
          </ol>
        </section>
      )}
    </main>
  );
}

// MVP: the puzzle itself is played out-of-band (paper, head, the
// official binary, etc.). The client just collects a movelog as a
// newline-separated list of movestrings and posts it to the server
// for validation. Replacing this with an embedded puzzle UI is a
// later step (it requires a small modification to emcc.c to accept
// an initial params:desc via postMessage, which the puzzles repo
// does not currently do).
function PuzzleRunner({
  puzzle,
  params,
  desc,
  onSubmit,
}: {
  puzzle: string;
  params: string;
  desc: string;
  onSubmit: (moves: string[]) => Promise<unknown>;
}) {
  const [movelog, setMovelog] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function submit() {
    const moves = movelog
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (moves.length === 0) {
      setFeedback('enter at least one move');
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = (await onSubmit(moves)) as
        | { accepted: boolean; place?: number; reason?: string }
        | undefined;
      if (res?.accepted) {
        setFeedback(`You won! Place: ${res.place}`);
      } else {
        setFeedback(`Not accepted: ${res?.reason ?? 'unknown'}`);
      }
    } catch (e) {
      setFeedback((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section>
      <h2>Play {puzzle}</h2>
      <p>
        Game id: <code>{params}:{desc}</code>
      </p>
      <p>
        Solve the puzzle out-of-band, then paste the moves here (one per
        line) and submit.
      </p>
      <textarea
        value={movelog}
        onChange={(e) => setMovelog(e.target.value)}
        rows={10}
        cols={60}
        placeholder="move 1&#10;move 2&#10;..."
        style={{ fontFamily: 'monospace' }}
      />
      <div>
        <button onClick={submit} disabled={submitting}>
          Submit
        </button>
      </div>
      {feedback && <p>{feedback}</p>}
    </section>
  );
}

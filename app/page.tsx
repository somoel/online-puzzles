'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { getUserId, getDisplayName, setDisplayName } from '@/lib/identity';
import { getPuzzleModule, PUZZLE_NAMES, PuzzleName } from '@/lib/wasm-runner';

export default function Lobby() {
  const router = useRouter();
  const [name, setName] = useState(getDisplayName());
  const [puzzle, setPuzzle] = useState<PuzzleName>('loopy');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      setDisplayName(name);
      // Ask the puzzle WASM for its default params. This is
      // cheap to cache and avoids hardcoding the encoded preset
      // strings in the JS bundle.
      const mod = await getPuzzleModule(puzzle);
      const params = mod.defaultParams();
      const r = await fetch('/api/match/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          puzzle,
          preset: 0,
          userId: getUserId(),
          displayName: name,
          params,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'create failed');
      router.push(`/room/${j.code ?? ''}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    setBusy(true);
    setErr(null);
    try {
      const c = code.trim().toUpperCase();
      if (!c) throw new Error('enter a room code');
      const r = await fetch('/api/match/join', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: c,
          userId: getUserId(),
          displayName: name,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'join failed');
      router.push(`/room/${c}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 480, margin: '2rem auto', fontFamily: 'sans-serif' }}>
      <h1>Online Puzzles</h1>
      <p>Race against friends on the same puzzle. First to solve wins.</p>

      <section style={{ marginTop: '2rem' }}>
        <label>
          Display name:&nbsp;
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={32}
            style={{ padding: 4 }}
          />
        </label>
      </section>

      <section style={{ marginTop: '2rem' }}>
        <h2>Create a match</h2>
        <label>
          Puzzle:&nbsp;
          <select
            value={puzzle}
            onChange={(e) => setPuzzle(e.target.value as PuzzleName)}
          >
            {PUZZLE_NAMES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <div style={{ marginTop: 8 }}>
          <button onClick={create} disabled={busy}>
            Create
          </button>
        </div>
      </section>

      <section style={{ marginTop: '2rem' }}>
        <h2>Join a match</h2>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="ROOM CODE"
          maxLength={8}
          style={{ padding: 4, textTransform: 'uppercase' }}
        />
        &nbsp;
        <button onClick={join} disabled={busy}>
          Join
        </button>
      </section>

      {err && <p style={{ color: 'crimson' }}>Error: {err}</p>}

      <section style={{ marginTop: '2rem' }}>
        <a href="/leaderboard">Leaderboard</a>
      </section>
    </main>
  );
}

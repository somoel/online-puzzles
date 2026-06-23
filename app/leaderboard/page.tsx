import { getServiceSupabase } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

interface UserRow {
  id: string;
  display_name: string;
  elo: number;
  games_played: number;
  games_won: number;
}

export default async function Leaderboard() {
  const supabase = getServiceSupabase();
  const { data, error } = await supabase
    .from('users')
    .select('id, display_name, elo, games_played, games_won')
    .order('elo', { ascending: false })
    .limit(50);
  const users = (data as UserRow[] | null) ?? [];

  return (
    <main style={{ maxWidth: 640, margin: '2rem auto', fontFamily: 'sans-serif' }}>
      <h1>Leaderboard</h1>
      {error && <p style={{ color: 'crimson' }}>Error: {error.message}</p>}
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th align="left">#</th>
            <th align="left">Name</th>
            <th align="right">ELO</th>
            <th align="right">Played</th>
            <th align="right">Won</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u, i) => (
            <tr key={u.id} style={{ borderTop: '1px solid #ddd' }}>
              <td>{i + 1}</td>
              <td>{u.display_name}</td>
              <td align="right">{u.elo}</td>
              <td align="right">{u.games_played}</td>
              <td align="right">{u.games_won}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}

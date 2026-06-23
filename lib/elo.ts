// Standard ELO. K=32 for new players (<2400), K=20 for stronger.
// Returns new ratings for both players given the score (1, 0.5, 0).

const ELO_THRESHOLD = 2400;
const K_HIGH = 32;
const K_LOW = 20;

export function expectedScore(rA: number, rB: number): number {
  return 1 / (1 + Math.pow(10, (rB - rA) / 400));
}

export function kFactor(rating: number): number {
  return rating < ELO_THRESHOLD ? K_HIGH : K_LOW;
}

/**
 * Compute new ratings after a single game.
 * scoreA: 1 for win, 0.5 for draw, 0 for loss.
 */
export function updateElo(
  rA: number,
  rB: number,
  scoreA: number
): { newA: number; newB: number } {
  const eA = expectedScore(rA, rB);
  const eB = 1 - eA;
  const newA = Math.round(rA + kFactor(rA) * (scoreA - eA));
  const newB = Math.round(rB + kFactor(rB) * (1 - scoreA - eB));
  return { newA, newB };
}

/**
 * Apply incremental pairwise ELO updates across every player in a
 * race. The "winner" is the player at finishPlace 1; everyone
 * else is treated as a loser. For every other player, the winner
 * plays a 1-0 game against them.
 *
 * This is n-1 pairwise updates for the winner, n-1 for the rest.
 * Order does not matter: the updates compose to the same final
 * ratings as a single multi-player tournament. We do not award
 * ELO for unfinished games (place=null) — those participants are
 * skipped.
 *
 * Returns a Map<userId, { rating, gamesPlayed, gamesWon }> with
 * the new aggregated state. The caller is responsible for
 * persisting the values (one update per row is simplest).
 */
export function incrementalRaceElo(
  players: Array<{ id: string; rating: number; gamesPlayed: number; gamesWon: number }>,
  placeByUserId: Map<string, number>
): Map<string, { rating: number; gamesPlayed: number; gamesWon: number }> {
  const out = new Map<string, { rating: number; gamesPlayed: number; gamesWon: number }>();
  for (const p of players) {
    out.set(p.id, {
      rating: p.rating,
      gamesPlayed: p.gamesPlayed,
      gamesWon: p.gamesWon,
    });
  }

  const finished = players.filter((p) => {
    const pl = placeByUserId.get(p.id);
    return typeof pl === 'number';
  });
  if (finished.length < 2) return out;

  // Sort by ascending place so we know who won (place=1).
  finished.sort((a, b) => (placeByUserId.get(a.id) ?? 0) - (placeByUserId.get(b.id) ?? 0));
  const winner = finished[0];

  for (let i = 1; i < finished.length; i++) {
    const loser = finished[i];
    const wState = out.get(winner.id)!;
    const lState = out.get(loser.id)!;
    const { newA, newB } = updateElo(wState.rating, lState.rating, 1);
    wState.rating = newA;
    wState.gamesPlayed += 1;
    wState.gamesWon += 1;
    lState.rating = newB;
    lState.gamesPlayed += 1;
    out.set(winner.id, wState);
    out.set(loser.id, lState);
  }
  return out;
}

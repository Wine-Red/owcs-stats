const { sumFightOpenings } = require('../shared/fightOpeningTotals.mjs');
const { matchTimelinePlayer } = require('./TimelinePlayerIdentity');

const { segmentTeamfights } = require('../shared/segmentTeamfights.mjs');

function calculateMapFightOpenings(game, stats, payload, fights = segmentTeamfights(payload)) {
  const result = new Map();
  if (!fights) return result;
  const totals = { maps: 1, fights: 0, review: 0, knownKills: 0, knownDeaths: 0 };
  const credits = new Map(payload.players.map(p => [p.playerId, { firstKills: 0, firstDeaths: 0 }]));
  for (const fight of fights) {
    if (fight.review.length) {
      totals.review++;
      continue;
    }
    totals.fights++;
    if (fight.firstKiller != null) {
      credits.get(fight.firstKiller).firstKills++;
      totals.knownKills++;
    }
    if (fight.firstVictim != null) {
      credits.get(fight.firstVictim).firstDeaths++;
      totals.knownDeaths++;
    }
  }
  const identities = new Map();
  for (const stat of stats) {
    const player = matchTimelinePlayer(game, stat, payload.players);
    if (!player) continue;
    if (!identities.has(player.playerId)) identities.set(player.playerId, new Set());
    identities.get(player.playerId).add(Number(stat.playerId));
  }
  for (const [name, ids] of identities) {
    if (ids.size === 1) result.set([...ids][0], { ...totals, ...credits.get(name) });
  }
  return result;
}

function calculateSeasonFightOpenings({ mapGames, playerStats, playerById, timelines }) {
  const games = new Map(mapGames.map(game => [Number(game.id), game]));
  const byGame = new Map();
  for (const row of playerStats) {
    const id = Number(row.mapGameId);
    if (!byGame.has(id)) byGame.set(id, []);
    byGame.get(id).push({ ...row, player: playerById.get(Number(row.playerId)) || row.player });
  }
  const totals = new Map();
  for (const timeline of timelines) {
    const id = Number(timeline.mapGameId);
    if (!games.has(id)) continue;
    for (const [playerId, row] of calculateMapFightOpenings(games.get(id), byGame.get(id) || [], timeline.payload)) {
      totals.set(playerId, sumFightOpenings([totals.get(playerId), row]));
    }
  }
  return totals;
}

module.exports = { calculateMapFightOpenings, calculateSeasonFightOpenings };

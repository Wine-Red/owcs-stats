const key = value => String(value ?? '').trim().toLowerCase();

function matchTimelinePlayer(game, stat, players) {
  const side = String(stat.teamId) === String(game.team1Id) ? 'A'
    : String(stat.teamId) === String(game.team2Id) ? 'B' : null;
  if (!side) return null;
  const names = new Set([stat.player?.name, stat.playerName, ...(stat.player?.aliases || [])].filter(Boolean).map(key));
  const sidePlayers = players.filter(player => player.teamSide === side);
  const byId = stat.player?.externalId
    ? sidePlayers.filter(player => key(player.playerId) === key(stat.player.externalId)) : [];
  const matches = byId.length ? byId : sidePlayers.filter(player =>
    names.has(key(player.displayName)) || names.has(key(player.playerId)));
  return matches.length === 1 ? matches[0] : null;
}

module.exports = { matchTimelinePlayer };

const { seriesFormat } = require('../shared/seriesFormat.mjs');
const { readFinalBlows } = require('./FletaStatsService');
const { calculateMapFightOpenings } = require('./FightOpeningService');
const { matchTimelinePlayer } = require('./TimelinePlayerIdentity');

const basic = ['kills', 'assists', 'deaths', 'damage', 'healing', 'mitigation'];
const playerCounts = [
  'mapCount', 'timedMaps', 'minutes', ...basic, 'fbMaps', 'fb', 'teamFb',
  'firstKills', 'knownKills', 'firstDeaths', 'knownDeaths'
];
const teamCounts = ['wins', 'losses', 'played', 'mapWins', 'mapLosses', 'fbMaps', 'fb'];
const heroCounts = ['mapCount', 'usage', 'heroFb', 'heroDeaths', 'ready', 'used'];
const mapCounts = ['played', 'mapWins', 'mapLosses', 'fb', 'fbMaps'];
const ratio = (value, total) => (total > 0 && value != null ? value / total : null);
const add = (group, item, fields) => {
  for (const field of fields) {
    if (item[field] != null) group[field] = (group[field] ?? 0) + item[field];
  }
};
const personKey = (r) => r.teamId + '|' + r.playerId;
const heroKey = (h) => h.heroId ?? h.heroExternalId ?? h.heroName;
const identity = (stat, match) => ({
  playerId: stat.playerId,
  playerName: stat.player?.name,
  role: { tank: '重装', damage: '输出', support: '支援' }[stat.player?.role] || stat.player?.role,
  teamId: stat.teamId,
  teamName: stat.team?.name ?? teamName(stat.teamId, match)
});
const teamName = (id, m) => (id === m.team1Id ? m.team1?.name : id === m.team2Id ? m.team2?.name : null);
const result = (one, two, winner) => ({
  wins: Number(one === winner),
  losses: Number(two === winner)
});
const emptySummary = () => ({
  players: new Map(),
  teams: new Map(),
  heroes: new Map(),
  maps: new Map(),
  picks: new Map()
});
function collect(groups, key, item, fields) {
  if (!groups.has(key)) {
    groups.set(key, { ...item });
  } else {
    add(groups.get(key), item, fields);
  }
}
const groupFields = {
  players: playerCounts,
  teams: teamCounts,
  heroes: heroCounts,
  maps: mapCounts,
  picks: ['played']
};
function combine(target, source) {
  for (const [kind, fields] of Object.entries(groupFields)) {
    for (const [key, item] of source[kind]) collect(target[kind], key, item, fields);
  }
}
function playerRates(row) {
  const values = { ...row };
  if (row.timedMaps !== row.mapCount) values.minutes = null;
  values.fleta = ratio(row.fb == null ? null : 2 * row.fb, row.teamFb);
  values.firstKillRate = ratio(row.firstKills, row.knownKills);
  values.firstDeathRate = ratio(row.firstDeaths, row.knownDeaths);
  if (!row.knownKills) values.firstKills = null;
  if (!row.knownDeaths) values.firstDeaths = null;
  values.kd = row.deaths ? row.kills / row.deaths : row.kills;
  values.kad = row.deaths ? (row.kills + row.assists) / row.deaths : row.kills + row.assists;
  for (const field of basic) values[field + 'Per10'] = ratio(row[field] * 10, values.minutes);
  return values;
}
function writePlayers(book, scope, players, heroes) {
  for (const p of players.values()) {
    book.write('选手', {
      ...scope, ...playerRates(p),
      criticalDamageRate: scope.level === '逐图明细' && p.sourceRows === 1 && p.criticalDamagePercent != null
        ? p.criticalDamagePercent / 100 : null
    });
  }
  const totals = new Map();
  for (const h of heroes.values()) totals.set(personKey(h), (totals.get(personKey(h)) || 0) + h.usage);
  for (const h of heroes.values()) {
    book.write('英雄', {
      ...scope,
      ...h,
      usageRate:
        scope.level === '逐图明细' && players.get(personKey(h)).sourceRows === 1
          ? h.sourceUsageRate
          : ratio(h.usage, totals.get(personKey(h))),
      ultPer10: ratio(h.used * 600, h.usage)
    });
  }
}

function writeSummary(book, scope, summary) {
  writePlayers(book, scope, summary.players, summary.heroes);
  for (const t of summary.teams.values()) {
    book.write('战队', { ...scope, ...t, matchDiff: t.wins - t.losses, mapDiff: t.mapWins - t.mapLosses });
  }
  const mapScope = { ...scope, level: scope.level === '赛事汇总' ? '赛事分地图' : '单场分地图' };
  for (const m of summary.maps.values())
    book.write('战队', { ...mapScope, ...m, mapDiff: m.mapWins - m.mapLosses });
  for (const m of summary.picks.values()) book.write('比赛与地图', { ...mapScope, ...m });
}

function writeMatch(book, match, games, statsByGame, full, label) {
  const summary = emptySummary();
  const scope = {
    season: match.Season?.name,
    date: match.matchDate,
    matchName: label || [match.team1?.name, match.team2?.name].join(' vs '),
    level: '单场汇总'
  };
  book.write('比赛与地图', {
    ...scope,
    format: seriesFormat(match.boFormat),
    team1: match.team1?.name,
    team2: match.team2?.name,
    score1: match.team1Score,
    score2: match.team2Score,
    winner: teamName(match.winnerId, match),
    matchCount: 1,
    played: games.length,
    minutes: games.length && games.every((g) => g.duration > 0) ? games.reduce((n, g) => n + g.duration, 0) : null
  });
  for (const [id, opponent] of [
    [match.team1Id, match.team2Id],
    [match.team2Id, match.team1Id]
  ]) {
    summary.teams.set(id, {
      teamId: id,
      teamName: teamName(id, match),
      played: 0,
      mapWins: 0,
      mapLosses: 0,
      fbMaps: 0,
      ...result(id, opponent, match.winnerId)
    });
  }
  const details = [];
  for (const [index, game] of games.entries()) {
    const mapScope = {
      ...scope,
      level: '逐图明细',
      mapNo: (game.externalRoundIndex ?? index) + 1,
      mapName: game.Map?.name
    };
    collect(summary.picks, game.mapId, { mapName: mapScope.mapName, played: 1 }, ['played']);
    const payload = game.timeline?.payload;
    const blows = readFinalBlows(payload);
    const stats = statsByGame.get(game.id) || [];
    const openings = calculateMapFightOpenings(game, stats, payload);
    const sides = { A: game.team1Id ?? match.team1Id, B: game.team2Id ?? match.team2Id };
    for (const [side, id] of Object.entries(sides)) {
      const team = summary.teams.get(id);
      if (!team) continue;
      const { wins, losses } = result(id, side === 'A' ? sides.B : sides.A, game.winnerId);
      add(team, { played: 1, mapWins: wins, mapLosses: losses }, mapCounts);
      const mapTeam = {
        teamName: team.teamName,
        mapName: mapScope.mapName,
        played: 1,
        mapWins: wins,
        mapLosses: losses,
        fbMaps: 0
      };
      if (blows && payload.players.some((p) => p.teamSide === side)) {
        mapTeam.fbMaps = 1;
        mapTeam.fb = blows.totals[side];
        add(team, mapTeam, ['fb', 'fbMaps']);
      }
      collect(summary.maps, id + '|' + game.mapId, mapTeam, mapCounts);
    }
    const appearances = new Map(),
      mapHeroes = new Map();
    for (const stat of stats) {
      const who = identity(stat, match),
        key = personKey(who);
      if (!appearances.has(key)) {
        const player = payload?.players && matchTimelinePlayer(game, stat, payload.players);
        const credit = player && blows && Object.hasOwn(blows.totals, player.teamSide);
        const opening = openings.get(Number(stat.playerId));
        appearances.set(key, {
          ...who,
          mapCount: 1,
          sourceRows: 0,
          criticalDamagePercent: stat.criticalDamagePercent,
          timedMaps: Number(game.duration > 0),
          minutes: game.duration > 0 ? game.duration : null,
          fbMaps: credit ? 1 : 0,
          fb: credit ? blows.counts.get(String(player.playerId).trim().toLowerCase()) : null,
          teamFb: credit ? blows.totals[player.teamSide] : null,
          firstKills: opening?.firstKills,
          knownKills: opening?.knownKills,
          firstDeaths: opening?.firstDeaths,
          knownDeaths: opening?.knownDeaths
        });
      }
      const appearance = appearances.get(key);
      appearance.sourceRows++;
      add(appearance, stat, basic);
      for (const h of stat.heroStats || []) {
        const hero = {
          ...who,
          heroName: h.heroName,
          usage: h.usageSeconds,
          heroFb: h.finalBlows,
          heroDeaths: h.deathsByFinalBlow,
          ready: h.ultReady,
          used: h.ultUsed,
          sourceUsageRate: h.usagePercentage == null ? null : h.usagePercentage / 100
        };
        collect(mapHeroes, key + '|' + heroKey(h), hero, heroCounts);
      }
    }
    for (const [key, p] of appearances) collect(summary.players, key, p, playerCounts);
    for (const [key, h] of mapHeroes) {
      h.mapCount = 1;
      collect(summary.heroes, key, h, heroCounts);
    }
    if (full) {
      details.push({
        mapScope,
        appearances,
        mapHeroes,
        mapResult: {
          ...mapScope,
          mode: game.Map?.type,
          minutes: game.duration > 0 ? game.duration : null,
          played: 1,
          team1: teamName(sides.A, match),
          team2: teamName(sides.B, match),
          score1: game.team1Score,
          score2: game.team2Score,
          winner: teamName(game.winnerId, match),
          ban1: game.team1BanHero?.name,
          ban2: game.team2BanHero?.name
        }
      });
    }
  }
  writeSummary(book, scope, summary);
  for (const detail of details) {
    book.write('比赛与地图', detail.mapResult);
    writePlayers(book, detail.mapScope, detail.appearances, detail.mapHeroes);
  }
  return summary;
}
module.exports = { emptySummary, combine, writeMatch, writeSummary };

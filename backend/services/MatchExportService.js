const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { createInterface } = require('node:readline');
const os = require('node:os');
const path = require('node:path');
const { Op, Transaction } = require('sequelize');
const sequelize = require('../config/database');
const Match = require('../models/Match');
const Season = require('../models/Season');
const Team = require('../models/Team');
const MapGame = require('../models/MapGame');
const GameMap = require('../models/Map');
const Hero = require('../models/Hero');
const Player = require('../models/Player');
const PlayerStat = require('../models/PlayerStat');
const PlayerHeroStat = require('../models/PlayerHeroStat');
const MapGameTimeline = require('../models/MapGameTimeline');
const { resolveCanonicalId } = require('./PlayerIdentityService');
const { createWorkbook } = require('./MatchExportWorkbook');
const { emptySummary, combine, writeMatch, writeSummary } = require('./MatchExportStats');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const positiveId = (value) =>
  (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) &&
  Number.isSafeInteger(Number(value)) &&
  Number(value) > 0;
async function matchWhere(filters, transaction) {
  const where = {};
  if (filters.seasonId) where.seasonId = filters.seasonId;
  if (filters.teamId) {
    const teamId = await resolveCanonicalId('team', filters.teamId, transaction);
    where[Op.or] = [{ team1Id: teamId }, { team2Id: teamId }];
  }
  if (filters.startDate || filters.endDate) {
    where.matchDate = {};
    if (filters.startDate) where.matchDate[Op.gte] = filters.startDate;
    if (filters.endDate) where.matchDate[Op.lte] = filters.endDate;
  }
  return where;
}
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().startsWith(value);
}
async function findMatches(request, transaction) {
  if (!request || (request.matchIds != null) === (request.filters != null)) throw fail('请指定已选比赛或筛选范围');
  if (request.content != null && !['full', 'summary'].includes(request.content)) throw fail('未知的导出内容');
  let where, ids;
  if (request.matchIds != null) {
    if (!Array.isArray(request.matchIds) || !request.matchIds.length || !request.matchIds.every(positiveId))
      throw fail('比赛 ID 无效');
    ids = [...new Set(request.matchIds.map(Number))];
    where = { id: ids };
  } else {
    const f = request.filters;
    if (
      typeof f !== 'object' ||
      Array.isArray(f) ||
      Object.keys(f).some((k) => !['seasonId', 'teamId', 'startDate', 'endDate'].includes(k))
    )
      throw fail('未知的比赛筛选条件');
    if (
      ['seasonId', 'teamId'].some((k) => f[k] != null && !positiveId(f[k])) ||
      ['startDate', 'endDate'].some((k) => f[k] != null && !validDate(f[k])) ||
      (f.startDate && f.endDate && f.startDate > f.endDate)
    )
      throw fail('无效的比赛筛选范围');
    where = await matchWhere(f, transaction);
  }
  const matches = (
    await Match.findAll({
      where,
      include: [{ model: Season }, { model: Team, as: 'team1' }, { model: Team, as: 'team2' }],
      transaction,
      order: [
        ['matchDate', 'ASC'],
        ['id', 'ASC']
      ]
    })
  ).map((m) => m.toJSON());
  if (!matches.length || (ids && matches.length !== ids.length)) throw fail('比赛不存在或当前范围没有比赛', 404);
  return matches;
}
const snapshot = (fn) =>
  sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, fn);
function preview(request) {
  return snapshot(async (transaction) => {
    const matches = await findMatches(request, transaction);
    const matchIds = matches.map((m) => m.id);
    const maps = await MapGame.count({ where: { matchId: matchIds }, transaction });
    const label =
      matches.length === 1
        ? [matches[0].team1?.name, matches[0].team2?.name].join(' vs ')
        : new Set(matches.map((m) => m.seasonId)).size === 1
        ? matches[0].Season?.name
        : '比赛范围';
    return {
      matchIds,
      matches: matches.length,
      maps,
      date: matches.length === 1 ? matches[0].matchDate : null,
      label
    };
  });
}
async function exportFile(request) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'owcs-match-export-'));
  const filename = path.join(directory, 'matches.xlsx');
  const matchRowsFile = path.join(directory, 'match-rows.jsonl');
  const cleanup = async () => {
    await fs.rm(matchRowsFile, { force: true });
    await fs.rm(filename, { force: true });
    await fs.rmdir(directory);
  };
  let book, spool;
  try {
    const multiMatch = await snapshot(async (transaction) => {
      const matches = await findMatches(request, transaction);
      const multi = matches.length > 1,
        full = request.content !== 'summary';
      book = createWorkbook(filename);
      const all = emptySummary();
      // Keep range totals at the top while holding only one match's detail in memory.
      if (multi) spool = await fs.open(matchRowsFile, 'wx');
      const matchNames = matches.map((m) => [m.team1?.name, m.team2?.name].join(' vs '));
      const labelKeys = matches.map((m, i) => JSON.stringify([m.Season?.name, m.matchDate, matchNames[i]]));
      const counts = new Map(),
        seen = new Map();
      for (const key of labelKeys) counts.set(key, (counts.get(key) || 0) + 1);
      for (const [index, match] of matches.entries()) {
        const games = (
          await MapGame.findAll({
            where: { matchId: match.id },
            transaction,
            include: [
              { model: GameMap },
              { model: Hero, as: 'team1BanHero' },
              { model: Hero, as: 'team2BanHero' },
              { model: MapGameTimeline, as: 'timeline' }
            ],
            order: [
              ['externalRoundIndex', 'ASC'],
              ['id', 'ASC']
            ]
          })
        ).map((g) => g.toJSON());
        const stats = games.length
          ? await PlayerStat.findAll({
              where: { mapGameId: games.map((g) => g.id) },
              transaction,
              include: [
                { model: Player, as: 'player' },
                { model: Team, as: 'team' },
                { model: PlayerHeroStat, as: 'heroStats' }
              ],
              order: [
                ['teamId', 'ASC'],
                ['playerId', 'ASC'],
                ['id', 'ASC']
              ]
            })
          : [];
        const byGame = new Map();
        for (const row of stats) {
          if (!byGame.has(row.mapGameId)) byGame.set(row.mapGameId, []);
          byGame.get(row.mapGameId).push(row.toJSON());
        }
        const key = labelKeys[index];
        seen.set(key, (seen.get(key) || 0) + 1);
        const label =
          counts.get(key) > 1 ? matchNames[index] + '（同日第 ' + seen.get(key) + ' 场）' : matchNames[index];
        const batch = [];
        const target = multi ? { write: (sheet, row) => batch.push([sheet, row]) } : book;
        const summary = writeMatch(target, match, games, byGame, full, label);
        if (multi) {
          combine(all, summary);
          await spool.writeFile(JSON.stringify(batch) + '\n');
        }
      }
      if (multi) {
        await spool.close();
        spool = null;
        const season = matches.every((m) => m.seasonId === matches[0].seasonId)
          ? matches[0].Season?.name
          : undefined;
        const scope = { level: '赛事汇总', season };
        book.write('比赛与地图', {
          ...scope,
          matchCount: matches.length,
          played: [...all.picks.values()].reduce((n, p) => n + p.played, 0)
        });
        writeSummary(book, scope, all);
      }
      return multi;
    });
    if (multiMatch) {
      const stream = createReadStream(matchRowsFile);
      try {
        for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
          for (const [sheet, row] of JSON.parse(line)) book.write(sheet, row);
        }
      } finally {
        stream.destroy();
      }
    }
    await book.close();
    return { filename, cleanup };
  } catch (error) {
    if (book) book.abort();
    await spool?.close();
    await cleanup();
    throw error;
  }
}
module.exports = { matchWhere, preview, exportFile };

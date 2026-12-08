const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { createWorkbook } = require('../services/MatchExportWorkbook');
const { writeMatch, emptySummary, combine, writeSummary } = require('../services/MatchExportStats');

const match = { id: 1, team1Id: 10, team2Id: 20, team1: { name: 'A' }, team2: { name: 'B' }, winnerId: 10 };
const player = {
  playerId: 7,
  player: { name: 'P' },
  teamId: 10,
  kills: 5,
  assists: 3,
  deaths: 2,
  damage: 200,
  healing: 0,
  mitigation: 0
};
const game = {
  id: 1,
  mapId: 8,
  Map: { name: 'Control' },
  externalRoundIndex: 0,
  team1Id: 10,
  team2Id: 20,
  winnerId: 10,
  duration: 10
};
const hero = {
  heroId: 4,
  heroName: 'Tracer',
  usageSeconds: 120,
  finalBlows: 1,
  deathsByFinalBlow: 0,
  ultReady: 2,
  ultUsed: 1
};
function sink() {
  const rows = {};
  return {
    rows,
    write(name, row) {
      (rows[name] ??= []).push(row);
    }
  };
}

test('folds duplicate player and hero records once per appearance and keeps transfers separate', () => {
  const book = sink(),
    range = emptySummary();
  const stats = new Map([
    [
      1,
      [
        { ...player, heroStats: [hero] },
        { ...player, heroStats: [hero] }
      ]
    ]
  ]);
  combine(range, writeMatch(book, match, [game], stats, true));
  combine(
    range,
    writeMatch(
      book,
      { ...match, id: 2 },
      [{ ...game, id: 2, team1Id: 20, team2Id: 10 }],
      new Map([[2, [{ ...player, teamId: 20, heroStats: [hero] }]]]),
      true
    )
  );
  writeSummary(book, { level: '赛事汇总' }, range);
  const [a, b] = book.rows['选手'].filter((r) => r.level === '赛事汇总');
  assert.deepEqual(
    [a.mapCount, a.minutes, a.kills, a.killsPer10, b.teamName, b.mapCount],
    [1, 10, 10, 10, 'B', 1]
  );
  assert.equal(a.fb, null);
  assert.equal(book.rows['比赛与地图'].find((r) => r.level === '赛事分地图').played, 2);
  assert.deepEqual(
    book.rows['英雄']
      .filter((r) => r.level === '赛事汇总')
      .map((h) => [h.mapCount, h.usage, h.usageRate, h.ultPer10]),
    [
      [1, 240, 1, 5],
      [1, 120, 1, 5]
    ]
  );
});

test('keeps final blows and Fleta aggregated, exposing only the four report subjects', () => {
  const book = sink();
  const players = Array.from({ length: 10 }, (_, i) => ({ playerId: 'p' + i, teamSide: i < 5 ? 'A' : 'B' }));
  const payload = {
    players,
    events: [
      { eventId: 'k1', type: 'kill', killerId: 'p0', victimId: 'p5' },
      { eventId: 'k2', type: 'kill', killerId: 'p1', victimId: 'p6' },
      { eventId: 'u1', type: 'ultimate_ready', playerId: 'p0' }
    ]
  };
  const stats = players.map((p, i) => ({
    ...player,
    playerId: i + 1,
    player: { name: p.playerId },
    teamId: i < 5 ? 10 : 20,
    heroStats: [hero]
  }));
  writeMatch(book, match, [{ ...game, timeline: { payload } }], new Map([[1, stats]]), true);
  assert.deepEqual(Object.keys(book.rows).sort(), ['比赛与地图', '战队', '选手', '英雄'].sort());
  const teams = book.rows['战队'].filter((r) => r.level === '单场汇总');
  assert.deepEqual(
    teams.map((t) => [t.fb, t.played]),
    [
      [2, 1],
      [0, 1]
    ]
  );
  const playersByMap = book.rows['选手'].filter((r) => r.level === '逐图明细');
  assert.deepEqual([playersByMap[0].fb, playersByMap[0].fleta, playersByMap[5].fleta], [1, 1, null]);
  assert.equal(book.rows['英雄'].filter((r) => r.level === '逐图明细').length, 10);
});

test('a missing map duration leaves the combined rate unknown without dropping counting statistics', () => {
  const book = sink();
  const stats = new Map([
    [1, [player]],
    [2, [player]]
  ]);
  writeMatch(book, match, [game, { ...game, id: 2, duration: 0 }], stats, false);
  const [row] = book.rows['选手'];
  assert.deepEqual([row.mapCount, row.timedMaps, row.minutes, row.kills, row.killsPer10], [2, 1, null, 10, null]);
});

test('player openings use identifiable kills and deaths on covered appearances at every level', () => {
  const book = sink();
  const range = emptySummary();
  const roster = Array.from({ length: 10 }, (_, i) => ({ playerId: 'p' + i, teamSide: i < 5 ? 'A' : 'B' }));
  const round = { roundId: 'r1', startMs: 0, endMs: 90000 };
  function coveredGame(id, kills) {
    const events = kills.map(([timeMs, killerId, victimId]) => ({
      timeMs, killerId, victimId, roundId: 'r1', type: 'kill', status: 'confirmed'
    }));
    return { ...game, id, timeline: { payload: {
      schemaVersion: 2, timebase: { kind: 'round-local' }, rounds: [round], segments: [round], players: roster, events
    } } };
  }
  const first = coveredGame(1, [[3000, 'p0', 'p5'], [5000, 'p1', 'p6']]);
  const second = coveredGame(2, [
    [3000, 'p6', 'p0'], [5000, 'p5', 'p1'],
    [30000, 'p5', 'p0'], [32000, 'p7', 'p1'],
    [60000, 'p6', 'p2'], [60400, 'p6', 'p3']
  ]);
  const stat = { ...player, player: { name: 'p0' } };
  const stats = new Map([[1, [stat, stat]], [2, [stat]], [3, [stat]]]);
  combine(range, writeMatch(book, match, [first, { ...game, id: 3 }], stats, true));
  combine(range, writeMatch(book, { ...match, id: 2 }, [second], stats, false));
  writeSummary(book, { level: '赛事汇总' }, range);
  const values = book.rows['选手'].map(r => [r.level, r.firstKills, r.firstKillRate, r.firstDeaths, r.firstDeathRate]);
  assert.deepEqual(values, [
    ['单场汇总', 1, 1, 0, 0], ['逐图明细', 1, 1, 0, 0], ['逐图明细', null, null, null, null],
    ['单场汇总', 0, 0, 2, 1], ['赛事汇总', 1, 1/4, 2, 2/3]
  ]);
  const ambiguous = coveredGame(1, [[3000, 'p0', 'p5'], [3400, 'p0', 'p6']]);
  const partial = sink();
  writeMatch(partial, match, [ambiguous], stats, false);
  const [row] = partial.rows['选手'];
  assert.deepEqual([row.firstKills, row.firstKillRate, row.firstDeaths, row.firstDeathRate], [1, 1, null, null]);
});

test('saved full and summary workbooks use four sheets and human-facing columns only', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'match-export-layout-'));
  t.after(() => fs.rm(dir, {recursive:true,force:true}));
  for (const full of [true,false]) {
    const filename = path.join(dir, String(full)+'.xlsx');
    const book=createWorkbook(filename);
    const summary = writeMatch(book, {...match, boFormat:'BO7'}, [game],
      new Map([[1, [{...player, heroStats:[{...hero, avgUltChargeSeconds:35}]}]]]), full);
    writeSummary(book, { level: '赛事汇总' }, summary);
    await book.close();
    const saved=new ExcelJS.Workbook();
    await saved.xlsx.readFile(filename);
    assert.deepEqual(saved.worksheets.map(s=>s.name),['比赛与地图','战队','选手','英雄']);
    const levelColors = new Map();
    for (const sheet of saved.worksheets) {
      const headers = sheet.getRow(1).values;
      assert.doesNotMatch(headers.join(' '), /ID|充能|暴击|时间线|事件|修订|版本|回放代码/i);
      assert.deepEqual(headers.filter(h => /团战|首杀|首死/.test(h)), sheet.name === '选手'
        ? ['团战首杀次数', '团战首杀率', '团战首死次数', '团战首死率'] : []);
      for (let index = 2; index <= sheet.rowCount; index++) {
        const row = sheet.getRow(index);
        const level = row.getCell(1).value;
        const color = row.getCell(1).fill.fgColor.argb;
        if (levelColors.has(level)) assert.equal(color, levelColors.get(level));
        levelColors.set(level, color);
        for (let col = 1; col < headers.length; col++) assert.equal(row.getCell(col).fill.fgColor.argb, color);
      }
    }
    assert.equal(levelColors.size, full ? 5 : 4);
    assert.equal(new Set(levelColors.values()).size, levelColors.size);
    const heroSheet=saved.getWorksheet('英雄');
    assert.ok(heroSheet.getRow(1).values.includes('被击杀'));
    const maps = saved.getWorksheet('比赛与地图');
    assert.equal(maps.getRow(2).getCell(maps.getRow(1).values.indexOf('赛制')).value, 'FT4');
    assert.equal(heroSheet.getRow(2).getCell(heroSheet.getRow(1).values.indexOf('使用占比')).numFmt, '0.0%');
    const levels=heroSheet.getColumn(1).values;
    assert.equal(levels.includes('逐图明细'),full);
    assert.ok(heroSheet.getRow(1).values.includes('普通大招释放'));
  }
});

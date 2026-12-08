const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTournamentSnapshot, validSnapshot } = require('../services/TournamentSnapshotLoader');
const { bindTournament } = require('../services/TournamentMatchMatcher');
const { parseTournamentUrl } = require('../services/LiquipediaRosterParser');
const { calculatePlayerSeasonHistory } = require('../services/SeasonStatsCalculator');

const source = parseTournamentUrl('https://liquipedia.net/overwatch/Example/Finals');
const table = (rows, kind = 'placement') => `<table class="prizepooltable-${kind}"><tbody>${rows}</tbody></table>`;
const row = (name, rank, span = 1) => `<tr>${rank ? `<td class="prizepooltable-place" rowspan="${span}">${rank}</td>` : ''}
  <td class="prizepooltable-col-team"><span class="name"><a href="/overwatch/${name}" title="${name}">${name}</a></span></td></tr>`;
const load = html => loadTournamentSnapshot(source, {
  fetchPage: async () => ({ html }), fetchCanonicalPages: async () => ({ Former: 'Renamed' })
});

test('event prize placements survive snapshot storage and team binding, including shared places', async () => {
  const html = '<h2>Information</h2><h3>Prize Pool</h3>'
    + table(row('T1', '1') + row('ZETA', '2nd') + row('Former', '5–6', 2) + row('TeamB') + row('Unexpected') + row('TBD', '7'))
    + table(row('ZETA', '1'), 'award') + '<h2>Results</h2><h3>Group A</h3><h4>Prize Pool</h4>' + table(row('ZETA', '1'));
  const snapshot = await load(html);
  assert.ok(validSnapshot(snapshot, source.page));
  assert.deepEqual(snapshot.placements.map(r => r.team.name), ['T1', 'ZETA', 'Former', 'TeamB']);
  const teams = ['T1', 'ZETA', 'Renamed', 'TeamB'].map((name, i) => ({
    id: 11+i, name, liquipediaUrl: 'https://liquipedia.net/overwatch/'+name
  }));
  const bound = bindTournament(snapshot, { teams });
  const { teamTournamentPlacement } = await import('../../src/utils/tournamentPlacements.mjs');
  for (const [id, first, last] of [[11,1,1], [12,2,2], [13,5,6], [14,5,6]]) {
    assert.deepEqual(teamTournamentPlacement(bound, id), { first, last });
  }
  assert.equal(teamTournamentPlacement(bound, 99), null);
});

test('legacy ranks require a unique championship bracket and a decided match', async () => {
  const { teamTournamentPlacement } = await import('../../src/utils/tournamentPlacements.mjs');
  const match = (sourceRound, first, second) => ({
    sourceRound, opponents: [{ teamId: first, winner: true }, { teamId: second, winner: false }]
  });
  const playoffs = { type: 'bracket', stageId: 'playoffs', matches: [match('Grand Final', 11, 29), match('Third Place Match', 9, 10)] };
  const group = { ...playoffs, stageId: 'groups', groupKey: 'group a' };
  const snapshot = { blocks: [group, playoffs] };
  assert.deepEqual(teamTournamentPlacement(snapshot, 11), { first: 1, last: 1 });
  assert.deepEqual(teamTournamentPlacement(snapshot, 10), { first: 4, last: 4 });
  assert.equal(teamTournamentPlacement({ blocks: [group] }, 11), null);
  assert.equal(teamTournamentPlacement({ blocks: [playoffs, playoffs] }, 11), null);
  assert.deepEqual(teamTournamentPlacement({ ...snapshot, placements: [] }, 11), { first: 1, last: 1 });
  playoffs.matches[0].opponents[0].winner = false;
  assert.equal(teamTournamentPlacement(snapshot, 11), null);
});

test('a late import for a former team does not change the team used for final placement', async () => {
  const opening = { id: 2, seasonId: 31, matchId: 21, Match: { matchDate: '2026-12-02' } };
  const final = { id: 1, seasonId: 31, matchId: 20, Match: { matchDate: '2026-12-06' } };
  const [history] = await calculatePlayerSeasonHistory(32, { rawData: {
    playerById: new Map([[32, { id: 32, name: 'Player' }]]),
    playerStats: [
      { id: 1, playerId: 32, teamId: 11, mapGameId: final.id, MapGame: final, kills: 3 },
      { id: 2, playerId: 32, teamId: 29, mapGameId: opening.id, MapGame: opening, kills: 5 }
    ],
    gameById: new Map([[opening.id, opening], [final.id, final]]),
    teamById: new Map([[11, { id: 11, name: 'T1' }], [29, { id: 29, name: 'ZETA' }]]),
    seasonById: new Map([[31, { id: 31, name: 'Finals' }]])
  } });
  assert.equal(history.team.id, 11);
  assert.equal(history.elims, 8);
});

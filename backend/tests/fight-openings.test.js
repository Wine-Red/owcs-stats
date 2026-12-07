const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateMapFightOpenings, calculateSeasonFightOpenings } = require('../services/FightOpeningService');

const game = { id: 5, team1Id: 1, team2Id: 2 };
const players = Array.from({ length: 10 }, (_, i) => ({ playerId: String(i+1), teamSide: i < 5 ? 'A' : 'B' }));
const stats = players.map(p => ({ mapGameId: 5, playerId: Number(p.playerId), teamId: p.teamSide === 'A' ? 1 : 2,
  player: { externalId: p.playerId } }));
const segment = { roundId: 'r1', startMs: 0, endMs: 100000 };
const kill = (timeMs, killerId, victimId) => ({ type: 'kill', timeMs, killerId, victimId });
const ult = (timeMs, playerId) => ({ type: 'ultimate_used', timeMs, playerId });
const death = (timeMs, playerId) => ({ type: 'death', timeMs, playerId });
const timeline = events => ({
  schemaVersion: 2, timebase: { kind: 'round-local' }, players,
  rounds: [segment], segments: [segment],
  events: events.map((e, i) => ({ roundId: 'r1', status: 'confirmed', eventId: String(i), ...e }))
});
const score = (p, id = 1) => calculateMapFightOpenings(game, stats, p).get(id);

test('12s joins directly; up to 20s requires intervening usage from both sides', () => {
  const events = [kill(3000,'1','6'), kill(15000,'2','7'), kill(35000,'6','1'), kill(36000,'7','2')];
  assert.equal(score(timeline(events)).fights, 2);
  assert.equal(score(timeline([...events,ult(19000,'1'),ult(25000,'2')])).fights, 2);
  assert.equal(score(timeline([...events,ult(19000,'1'),ult(25000,'6')])).fights, 1);
  assert.equal(score(timeline([...events,ult(19000,'1'),{...ult(25000,'6'),status:'candidate'}])).fights, 2);
  assert.equal(score(timeline([...events,ult(19000,'1'),{...ult(25000,'6'),statisticsEligible:false}])).fights, 2);
});

test('kill and death use independent denominators, including ties and missing killers', () => {
  const p = timeline([kill(3000,'1','6'), kill(3500,'1','7'), death(30000,'2'), kill(32000,'6','3')]);
  assert.deepEqual(score(p), { maps:1, fights:2, review:0, knownKills:1, knownDeaths:1, firstKills:1, firstDeaths:0 });
  assert.equal(score(p, 2).firstDeaths, 1);
  const trade = timeline([kill(3000,'1','6'), kill(3500,'7','1')]);
  assert.equal(score(trade).knownKills, 0);
  assert.equal(score(trade).knownDeaths, 0);
});

test('reserve evidence links even when a HUD death is far earlier than its matched kill', () => {
  const p = timeline([{...death(3500,'6'),evidenceIds:['d6']},kill(6500,'2','7'),
    {...kill(9000,'1','6'),evidenceIds:['feed','d6']},death(9100,'8'),kill(9500,'3','8')]);
  assert.equal(score(p, 2).firstKills, 1);
  assert.equal(score(p, 7).firstDeaths, 1);
});

test('clip boundaries, isolated deaths and long chains are reviewed, never merged across cuts', () => {
  const p = timeline([kill(1500,'1','6'),kill(4000,'1','7'),kill(28000,'2','6'),
    kill(29000,'3','7'),kill(64000,'4','8')]);
  p.segments = [{...segment,endMs:28000},{...segment,startMs:28000}];
  assert.equal(score(p).review, 3);
  assert.equal(score(p).fights, 0);
  const long = timeline(Array.from({length:6}, (_,i) => kill(3000+10000*i,'1',i%2?'6':'7')));
  assert.equal(score(long).review, 1);
});

test('supported media-clock timelines, round resets, incomplete rosters and season substitutions', () => {
  const p = timeline([kill(3000,'1','6'),kill(4000,'1','7')]);
  const legacy = {...p, schemaVersion:1, timebase:{kind:'media'}, segments:[],
    events:p.events.map(e => ({...e,roundId:null}))};
  assert.equal(score(legacy).firstKills, 1);
  const two = {...p,rounds:[segment,{...segment,roundId:'r2'}],segments:[segment,{...segment,roundId:'r2'}],
    events:[...p.events,...p.events.map(e => ({...e,roundId:'r2',eventId:'r2-'+e.eventId}))]};
  assert.equal(score(two).fights, 2);
  assert.equal(score({...p,players:players.slice(1)}), undefined);
  assert.equal(score(null), undefined);
  const secondStats = stats.map(s => ({...s, mapGameId:6, ...(s.playerId===1 ? {playerId:11} : {})}));
  const totals = calculateSeasonFightOpenings({mapGames:[game,{...game,id:6}],playerById:new Map(),
    playerStats:[...stats,...secondStats,stats[1]],timelines:[{mapGameId:5,payload:p},{mapGameId:6,payload:two}]});
  assert.equal(totals.get(1).knownKills, 1);
  assert.equal(totals.get(11).knownKills, 2);
  assert.equal(totals.get(2).knownKills, 3);
});

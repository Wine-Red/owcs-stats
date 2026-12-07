const directGapMs = 12_000;
const extendedGapMs = 20_000;
const openingWindowMs = 500;
const relevant = new Set(['kill', 'final_blow', 'death', 'ultimate_used', 'duplicate_ultimate_used']);
const isUlt = event => event.type === 'ultimate_used' || event.type === 'duplicate_ultimate_used';
const isKill = event => event.type === 'kill' || event.type === 'final_blow';
const validTime = value => Number.isFinite(value) && value >= 0;

// A round-local clock restarts each round. Media-clock events without a round ID
// can only be placed when exactly one declared round contains that timestamp.
function readRounds(payload) {
  const local = payload.schemaVersion === 2 && payload.timebase?.kind === 'round-local';
  const media = payload.schemaVersion === 1 && (!payload.timebase?.kind || payload.timebase.kind === 'media');
  if ((!local && !media) || !Array.isArray(payload.rounds) || !payload.rounds.length || !Array.isArray(payload.events)
    || (payload.segments != null && !Array.isArray(payload.segments)) || (payload.phases != null && !Array.isArray(payload.phases))) return null;
  const rounds = new Map();
  for (const round of payload.rounds) {
    if (round?.roundId == null || rounds.has(round.roundId) || !validTime(round.startMs)
      || !validTime(round.endMs) || !(round.endMs > round.startMs)) return null;
    let segments = (payload.segments || []).filter(s => s?.roundId === round.roundId).sort((a,b) => a.startMs-b.startMs);
    if (!segments.length) {
      if (round.segmentIds?.length || payload.segments?.length || local) return null;
      // Older media timelines can contain removed footage between gameplay phases.
      segments = (payload.phases || []).filter(p => p?.kind === 'gameplay'
        && (p.roundId == null || p.roundId === round.roundId) && p.startMs >= round.startMs && p.endMs <= round.endMs)
        .sort((a,b) => a.startMs-b.startMs);
      if (!segments.length) segments = [round];
    }
    if (segments.some((s,i) => !validTime(s.startMs) || !(s.endMs > s.startMs)
      || s.startMs < round.startMs || s.endMs > round.endMs || (i && segments[i-1].endMs > s.startMs))) return null;
    rounds.set(round.roundId, { ...round, segments, events: [] });
  }
  const seen = new Set();
  for (const event of payload.events) {
    if (!event || event.status !== 'confirmed' || event.statisticsEligible === false || !relevant.has(event.type)) continue;
    if (!validTime(event.timeMs)) return null;
    if (event.eventId && seen.has(event.eventId)) continue;
    if (event.eventId) seen.add(event.eventId);
    let round = rounds.get(event.roundId);
    if (!round && media && event.roundId == null) {
      const matches = [...rounds.values()].filter(r => r.startMs <= event.timeMs && event.timeMs <= r.endMs);
      if (matches.length === 1) round = matches[0];
    }
    if (!round || !round.segments.some(s => s.startMs <= event.timeMs && event.timeMs <= s.endMs)) return null;
    round.events.push(event);
  }
  return rounds;
}

function roundCasualties(events, sides) {
  const deaths = events.filter(e => e.type === 'death');
  const kills = events.filter(isKill);
  if (deaths.some(e => !sides.has(e.playerId)) || kills.some(e => !sides.has(e.victimId))) return null;
  const remaining = new Set(deaths);
  const linked = new Set();
  // Reserve explicit evidence links before looking for a unique legacy time match.
  for (const kill of kills) {
    const evidence = new Set(kill.evidenceIds || []);
    const matches = deaths.filter(d => d.playerId === kill.victimId && d.evidenceIds?.some(id => evidence.has(id)));
    if (matches.length > 1 || (matches.length && !remaining.delete(matches[0]))) return null;
    if (matches.length) linked.add(kill);
  }
  for (const kill of kills) {
    if (linked.has(kill)) continue;
    const matches = [...remaining].filter(d => d.playerId === kill.victimId && Math.abs(d.timeMs-kill.timeMs) <= 1500);
    if (matches.length > 1) return null;
    if (matches.length) remaining.delete(matches[0]);
  }
  return [...kills.map(k => ({
    timeMs: k.timeMs, victim: k.victimId,
    killer: sides.has(k.killerId) && sides.get(k.killerId) !== sides.get(k.victimId) ? k.killerId : null
  })), ...[...remaining].map(d => ({ timeMs: d.timeMs, victim: d.playerId, killer: null }))]
    .sort((a,b) => a.timeMs-b.timeMs);
}

function partition(casualties, ults, sides) {
  const fights = [];
  for (const event of casualties) {
    const current = fights.at(-1);
    if (current) {
      const previous = current.at(-1).timeMs;
      const gap = event.timeMs - previous;
      if (gap <= directGapMs || (gap <= extendedGapMs && new Set(ults
        .filter(u => previous < u.timeMs && u.timeMs < event.timeMs)
        .map(u => sides.get(u.playerId))).size === 2)) {
        current.push(event);
        continue;
      }
    }
    fights.push([event]);
  }
  return fights;
}


function describe(fight, startMs, afterCut) {
  const start = fight[0].timeMs;
  const end = fight.at(-1).timeMs;
  const victims = new Set(fight.map(e => e.victim));
  const participants = new Set([...victims, ...fight.map(e => e.killer).filter(Boolean)]);
  const review = [];
  if (victims.size < 2 || participants.size < 3) review.push('isolated');
  if (end - start > 45_000) review.push('extended');
  if (start - startMs <= (afterCut ? 20_000 : 2000)) review.push(afterCut ? 'cut' : 'roundStart');
  const opening = fight.filter(e => e.timeMs <= start + openingWindowMs);
  const unique = field => opening.every(e => e[field] === opening[0][field]) ? opening[0][field] : null;
  return { start, end, review, firstKiller: unique('killer'), firstVictim: unique('victim') };
}

export function segmentTeamfights(payload) {
  if (!Array.isArray(payload?.players) || payload.players.some(p => p?.playerId == null || p.playerId === '')) return null;
  const sides = new Map(payload.players.map(p => [p.playerId, p.teamSide]));
  // Older exports omit rosterScope. Ten distinct players, five per side, still
  // identify the appearances. A larger roster cannot establish who was in play.
  if (sides.size !== 10 || sides.size !== payload.players.length
    || ['A','B'].some(side => payload.players.filter(p => p.teamSide === side).length !== 5)) return null;
  const rounds = readRounds(payload);
  if (!rounds) return null;
  const result = [];
  for (const round of rounds.values()) {
    const deaths = roundCasualties(round.events, sides);
    if (!deaths) return null;
    const ults = round.events.filter(e => isUlt(e) && sides.has(e.playerId));
    round.segments.forEach((segment, i, segments) => {
      const next = segments[i+1];
      const inside = e => e.timeMs >= segment.startMs && e.timeMs <= segment.endMs && (!next || e.timeMs < next.startMs);
      for (const fight of partition(deaths.filter(inside), ults.filter(inside), sides)) {
        const afterCut = i > 0 || segment.startMs > round.startMs;
        result.push({ roundId: round.roundId, round: round.index ?? round.roundId, ...describe(fight, segment.startMs, afterCut) });
      }
    });
  }
  return result;
}

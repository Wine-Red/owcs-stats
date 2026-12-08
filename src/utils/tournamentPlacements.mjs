// Some tournaments and older offline snapshots only contain brackets.
// Only the championship final and its explicit third-place match settle ranks.
function finalMatchPlacements(snapshot) {
  const brackets = (snapshot?.blocks || []).filter(block => {
    if (block.type !== 'bracket' || block.groupKey || block.stageIssue) return false;
    const eventResults = block.stageId === 'other' && block.sourceUrl === snapshot.sourceUrl && block.sourceHeadings?.length === 1
      && block.sourceHeadings[0] === 'Results';
    return (block.stageId === 'playoffs' || eventResults)
      && block.matches.some(m => /^Grand Finals?$/i.test(m.sourceRound));
  });
  if (brackets.length !== 1) return [];
  const rows = [];
  for (const [round, place] of [[/^Grand Finals?$/i, 1], [/^Third[- ]Place (?:Match|Playoff)$/i, 3]]) {
    const matches = brackets[0].matches.filter(m => round.test(m.sourceRound));
    if (matches.length !== 1 || matches[0].sourceConflict) continue;
    const sides = matches[0].opponents;
    if (sides?.length !== 2 || sides.filter(t => t.winner).length !== 1
      || !sides.every(t => t.teamId) || sides[0].teamId === sides[1].teamId) continue;
    for (const team of sides) {
      const rank = team.winner ? place : place + 1;
      rows.push({ team, first: rank, last: rank });
    }
  }
  return rows;
}

export function teamTournamentPlacement(snapshot, teamId) {
  if (!teamId) return null;
  const rows = (snapshot?.placements?.length ? snapshot.placements : finalMatchPlacements(snapshot))
    .filter(row => String(row.team?.teamId) === String(teamId));
  if (rows.length !== 1) return null;
  const { first, last } = rows[0];
  return Number.isSafeInteger(first) && Number.isSafeInteger(last) && first > 0 && last >= first
    ? { first, last } : null;
}

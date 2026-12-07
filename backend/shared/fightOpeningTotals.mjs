// Counts are additive across a player's covered map appearances. Rates are not.
export function sumFightOpenings(rows) {
  const present = rows.filter(Boolean);
  if (!present.length) return null;
  const total = { maps: 0, fights: 0, review: 0, firstKills: 0, firstDeaths: 0, knownKills: 0, knownDeaths: 0 };
  for (const row of present) {
    for (const field of Object.keys(total)) total[field] += row[field];
  }
  return total;
}

export function openingRate(count, known) {
  return known > 0 ? count * 100 / known : null;
}

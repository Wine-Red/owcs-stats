export function seriesWinTarget(value) {
  const match = /^(BO|FT)\s*([1-9]\d*)$/i.exec(String(value ?? '').trim());
  if (!match) return null;
  const games = Number(match[2]);
  if (!Number.isSafeInteger(games)) return null;
  return match[1].toUpperCase() === 'FT' ? games : Math.floor(games / 2) + 1;
}

export function seriesFormat(value) {
  const wins = seriesWinTarget(value);
  return wins === null ? null : `FT${wins}`;
}

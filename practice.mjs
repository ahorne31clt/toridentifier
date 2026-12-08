const grades = 'ABCDF';

export function rankPracticeMisses(catalog, rounds) {
  const ids = new Map(catalog.map(event => [event.id, event]));
  const names = new Map();
  for (const event of catalog) {
    names.set(event.name, names.has(event.name) ? null : event.id);
  }
  const misses = new Map();
  for (const round of rounds) {
    const severity = typeof round.grade === 'string' && round.grade.length === 1 ? grades.indexOf(round.grade) : -1;
    if (severity <= 0) continue;
    const id = round.id ?? names.get(round.name);
    if (!ids.has(id)) continue;
    const entry = misses.get(id) || {event: ids.get(id), count: 0, severity: 0, worst: 0, totalMiles: 0, farthestMiles: null};
    entry.count++;
    entry.severity += severity;
    entry.worst = Math.max(entry.worst, severity);
    if (Number.isFinite(round.miles) && round.miles >= 0) {
      entry.totalMiles += round.miles;
      entry.farthestMiles = Math.max(entry.farthestMiles ?? 0, round.miles);
    }
    misses.set(id, entry);
  }
  return [...misses.values()].sort((a, b) =>
    b.count - a.count || b.severity - a.severity || b.totalMiles - a.totalMiles ||
    a.event.id.localeCompare(b.event.id)
  ).map(({event, count, worst, farthestMiles}) => ({event, count, worstGrade: grades[worst], farthestMiles}));
}

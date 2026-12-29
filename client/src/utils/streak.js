const before = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

/**
 * Days written in a row up to today, for the timeline kept on the device. The API answers the same
 * (GET /api/v1/streak, server/src/entries/dates.ts): streak.test.ts compares the two.
 */
export function streakOf(dates, today) {
  const missed = [0, 1, 2].find((n) => dates.has(before(today, n)));
  if (missed === undefined) return { days: 0, atRisk: false };
  let days = 0;
  while (dates.has(before(today, missed + days))) days++;
  return { days, atRisk: missed === 2 };
}

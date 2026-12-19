// Calendar dates (YYYY-MM-DD) in the user's local time zone. Never derive "today" from
// toISOString(): that is UTC, so between midnight and 1-2 a.m. in France it is still yesterday
// and a late-night entry would land on the wrong day.
export function getLocalDateStr(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

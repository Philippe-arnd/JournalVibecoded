export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const days = (n) => plural(n, 'day', 'days');
/** "2026-01-02" -> "Jan 2, 2026" */
export const formatDate = (date) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

const TITLES = { professional: 'Professional', personal: 'Personal', learning: 'Learning', gratitude: 'Gratitude' };
export const titleOf = (section) => TITLES[section] ?? section;

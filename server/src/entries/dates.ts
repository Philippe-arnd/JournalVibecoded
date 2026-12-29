// Calendar days, "YYYY-MM-DD" in the user's own time zone. The server never guesses "today": it
// does not know where the user is.
const DAY_MS = 24 * 60 * 60 * 1000;

export function isDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "0001") return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

export const addDays = (date: string, n: number): string =>
    new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * Days written in a row, ending today, yesterday or the day before. Two missed days end a streak;
 * one puts it at risk. The web app does the same in client/src/utils/streak.js, to show it before
 * the network answers: streak.test.ts compares the two.
 */
export function streakOf(dates: Set<string>, today: string): { days: number; atRisk: boolean } {
    let missed = 0;
    while (missed < 3 && !dates.has(addDays(today, -missed))) missed++;
    if (missed === 3) return { days: 0, atRisk: false };
    let days = 0;
    while (dates.has(addDays(today, -missed - days))) days++;
    return { days, atRisk: missed === 2 };
}

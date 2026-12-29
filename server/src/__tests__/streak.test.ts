// The API and the web app each work out the streak: they must agree.
import { describe, it, expect } from 'vitest';
import { addDays, streakOf } from '../entries/dates';
import { streakOf as inTheApp } from '../../../client/src/utils/streak.js';

const TODAY = '2026-03-01';
const days = (...ago: number[]) => new Set(ago.map((n) => addDays(TODAY, -n)));

describe('streak', () => {
    it.each<[string, number[], number, boolean]>([
        ['nothing written', [], 0, false],
        ['today only', [0], 1, false],
        ['up to yesterday', [1, 2, 3], 3, false],
        ['yesterday missed too', [2, 3], 2, true],
        ['two full days missed', [3, 4, 5], 0, false],
        ['a gap ends it, across a month', [0, 1, 2, 4, 5], 3, false],
        ['tomorrow does not count', [-1, 1], 1, false],
    ])('%s', (_, ago, count, atRisk) => {
        const expected = { days: count, atRisk };
        expect(streakOf(days(...ago), TODAY)).toEqual(expected);
        expect(inTheApp(days(...ago), TODAY)).toEqual(expected);
    });
});

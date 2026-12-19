import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'events';
import { MAX_DRAIN_MS, parseDrainMs, trackInflight, inflightCount, waitForIdle } from '../lifecycle';

describe('parseDrainMs', () => {
    it('defaults to 8s when unset, empty or invalid', () => {
        for (const raw of [undefined, '', '  ', '8s', 'abc', '-5']) expect(parseDrainMs(raw)).toBe(8_000);
    });
    it('accepts 0 and plain numbers, capped under the stop timeout', () => {
        expect(parseDrainMs('0')).toBe(0);
        expect(parseDrainMs('4000')).toBe(4000);
        expect(parseDrainMs('60000')).toBe(MAX_DRAIN_MS);
    });
});

describe('in-flight tracking', () => {
    it('waits for open requests, then resolves', async () => {
        const res = new EventEmitter();
        const before = inflightCount();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        trackInflight({} as any, res as any, () => {});
        expect(inflightCount()).toBe(before + 1);
        const idle = waitForIdle(2000, 10);
        setTimeout(() => res.emit('close'), 30);
        await idle;
        expect(inflightCount()).toBe(before);
    });
});

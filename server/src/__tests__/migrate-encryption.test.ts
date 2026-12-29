import { describe, it, expect, vi } from 'vitest';
import CryptoJS from 'crypto-js';
import { createCipheriv, createHash, randomBytes } from 'crypto';
import { migrateEncryption } from '../scripts/migrate-encryption';
import { encryptText, audioToPacked, openText, isServerEncryptedText, packAudio } from '../crypto/entryCrypto';

const LEGACY = 'legacy-test-passphrase';

// Resolves each select to the next queued result, and records what is written.
function fakeDb(selects: any[]) {
    const written: any[] = [];
    const select = () => {
        const q: any = { from: () => q, where: () => Promise.resolve(selects.shift()) };
        return q;
    };
    const db: any = {
        select,
        insert: () => ({ values: (v: any) => { written.push(v); return { onConflictDoNothing: async () => {} }; } }),
        update: () => ({ set: (v: any) => { written.push(v); return { where: async () => {} }; } }),
        transaction: (cb: any) => cb(db),
    };
    return { db, written };
}

describe('migrateEncryption', () => {
    it('converts every older stored format, and leaves what it cannot read untouched', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const already = encryptText('already sealed');
        const packed = packAudio('audio/webm', Buffer.from([1, 2, 3]));
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(LEGACY).digest(), iv);
        const clientV1 = Buffer.concat([Buffer.from([1]), iv, cipher.update(packed), cipher.final(), cipher.getAuthTag()]);

        const { db, written } = fakeDb([
            [{
                id: 'e1', userId: 'u1', entryDate: '2026-01-01',
                professionalRecap: CryptoJS.AES.encrypt('old text', LEGACY).toString(),
                personalRecap: 'plain text',
                learningReflections: already,
                gratitude: CryptoJS.AES.encrypt('lost', 'another-passphrase').toString(),
                gratitudeAudio: CryptoJS.AES.encrypt('data:audio/webm;base64,AQID', LEGACY).toString(),
            }],
            [
                { id: 'a1', data: Buffer.concat([Buffer.from([0]), packed]) },
                { id: 'a2', data: clientV1 },
            ],
        ]);

        expect(await migrateEncryption(db)).toEqual({ textConverted: 2, audioMoved: 1, audioResealed: 2, failures: 1 });

        const [moved, entry, a1, a2] = written;
        expect(moved).toMatchObject({ userId: 'u1', entryDate: '2026-01-01', section: 'gratitude_audio' });
        for (const row of [moved, a1, a2]) {
            expect(row.data[0]).toBe(0x81);
            expect(audioToPacked(row.data)).toEqual(packed);
        }
        expect(Object.keys(entry).sort()).toEqual(['gratitudeAudio', 'personalRecap', 'professionalRecap']);
        expect(isServerEncryptedText(entry.professionalRecap)).toBe(true);
        expect(openText(entry.professionalRecap)).toBe('old text');
        expect(openText(entry.personalRecap)).toBe('plain text');
        expect(entry.gratitudeAudio).toBeNull();
        vi.restoreAllMocks();
    });
});

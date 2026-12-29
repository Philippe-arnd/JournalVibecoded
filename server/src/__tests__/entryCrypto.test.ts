import { beforeEach, describe, it, expect } from 'vitest';
import CryptoJS from 'crypto-js';
import { webcrypto, createCipheriv, createHash, hkdfSync } from 'crypto';
import {
    sealText, openText, toPlaintext, encryptText, isServerEncryptedText,
    sealAudio, openAudio, encryptAudio, audioToPacked, packAudio, legacyAudioToPacked, InvalidAudioError, format,
} from '../crypto/entryCrypto';

const LEGACY = 'legacy-test-passphrase';
const U = 'user-1';
beforeEach(() => { format.perUser = false; });

describe('entryCrypto text', () => {
    it('seals plaintext with the server key and opens it back', () => {
        const sealed = sealText('<p>Journée <b>calme</b> ✨</p>', U)!;
        expect(isServerEncryptedText(sealed)).toBe(true);
        expect(sealed).not.toContain('calme');
        expect(openText(sealed, U)).toBe('<p>Journée <b>calme</b> ✨</p>');
    });

    it('uses a fresh IV each time', () => {
        expect(encryptText('same', U)).not.toBe(encryptText('same', U));
    });

    it('reads CryptoJS passphrase ciphertext written by the old browser code', () => {
        const legacy = CryptoJS.AES.encrypt('Texte écrit avant', LEGACY).toString();
        expect(legacy.startsWith('U2FsdGVkX1')).toBe(true);
        expect(toPlaintext(legacy, U)).toBe('Texte écrit avant');
        // only from the database: received in a request, it is ordinary text
        expect(openText(sealText(legacy, U), U)).toBe(legacy);
    });

    it('stores received text as what was typed, whatever it looks like', () => {
        const typed = encryptText('x', U);
        const sealed = sealText(typed, U)!;
        expect(sealed).not.toBe(typed);
        expect(openText(sealed, U)).toBe(typed);
        expect(openText(sealText('jenc1: my notes', U), U)).toBe('jenc1: my notes');
    });

    it('keeps empty values, and leaves an unreadable value as is on read', () => {
        expect(sealText('', U)).toBe('');
        expect(sealText(null, U)).toBeNull();
        const wrongKey = CryptoJS.AES.encrypt('secret', 'another-passphrase').toString();
        expect(openText(wrongKey, U)).toBe(wrongKey);
    });

    it('detects tampering', () => {
        const sealed = encryptText('intact', U);
        const raw = Buffer.from(sealed.slice(6), 'base64');
        raw[20] ^= 1;
        expect(() => toPlaintext('jenc1:' + raw.toString('base64'), U)).toThrow();
    });
});

describe('entryCrypto audio', () => {
    const packed = packAudio('audio/webm;codecs=opus', Buffer.from([1, 2, 3, 4, 5]));

    it('seals the client plain format and opens it back to it', () => {
        const sealed = sealAudio(Buffer.concat([Buffer.from([0]), packed]), U);
        expect(sealed[0]).toBe(0x81);
        expect(openAudio(sealed, U)).toEqual(Buffer.concat([Buffer.from([0]), packed]));
    });

    it('accepts only the format clients send', () => {
        const sealed = sealAudio(Buffer.concat([Buffer.from([0]), packed]), U);
        expect(() => sealAudio(sealed, U)).toThrow(InvalidAudioError);
        expect(() => sealAudio(Buffer.from([7, 1, 2]), U)).toThrow(InvalidAudioError);
    });

    it('reads the client AES-GCM format (SHA-256 of the old key) written this morning', async () => {
        const key = await webcrypto.subtle.importKey('raw', createHash('sha256').update(LEGACY).digest(), 'AES-GCM', false, ['encrypt']);
        const iv = webcrypto.getRandomValues(new Uint8Array(12));
        const ct = Buffer.from(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, packed));
        const clientV1 = Buffer.concat([Buffer.from([1]), Buffer.from(iv), ct]);
        expect(audioToPacked(clientV1, U)).toEqual(packed);
        expect(audioToPacked(encryptAudio(audioToPacked(clientV1, U), U), U)).toEqual(packed);
        expect(() => sealAudio(clientV1, U)).toThrow(InvalidAudioError); // read from the database only
    });

    it('converts a legacy encrypted data URL', () => {
        const dataUrl = 'data:audio/webm;codecs=opus;base64,' + Buffer.from([9, 8, 7]).toString('base64');
        const legacy = CryptoJS.AES.encrypt(dataUrl, LEGACY).toString();
        expect(legacyAudioToPacked(legacy, U)).toEqual(packAudio('audio/webm', Buffer.from([9, 8, 7])));
    });
});

describe('one key per user', () => {
    const packed = packAudio('audio/webm', Buffer.from([1, 2, 3]));

    it('only opens a value for the user it was written for', () => {
        format.perUser = true;
        const text = encryptText('mine', U);
        expect(text).toMatch(/^jenc2:/);
        expect(toPlaintext(text, U)).toBe('mine');
        expect(() => toPlaintext(text, 'user-2')).toThrow();
        const audio = encryptAudio(packed, U);
        expect(audio[0]).toBe(0x82);
        expect(audioToPacked(audio, U)).toEqual(packed);
        expect(() => audioToPacked(audio, 'user-2')).toThrow();
        expect(() => encryptText('nobody', '')).toThrow();
    });

    it('is read whichever format is written', () => {
        const shared = [encryptText('before', U), encryptAudio(packed, U)] as const;
        format.perUser = true;
        const own = [encryptText('after', U), encryptAudio(packed, U)] as const;
        expect(toPlaintext(shared[0], U)).toBe('before');
        expect(audioToPacked(shared[1], U)).toEqual(packed);
        format.perUser = false;
        expect(toPlaintext(own[0], U)).toBe('after');
        expect(audioToPacked(own[1], U)).toEqual(packed);
    });

    // Stored values depend on it: a change here loses every entry.
    it('derives the key in a way that never changes', () => {
        const key = Buffer.from(hkdfSync('sha256', Buffer.from(process.env.ENTRY_ENCRYPTION_KEY!, 'base64'), 'journal-entries-v2', U, 32));
        const cipher = createCipheriv('aes-256-gcm', key, Buffer.alloc(12, 7));
        const body = Buffer.concat([Buffer.alloc(12, 7), cipher.update('fixed'), cipher.final(), cipher.getAuthTag()]);
        expect(toPlaintext('jenc2:' + body.toString('base64'), U)).toBe('fixed');
    });
});

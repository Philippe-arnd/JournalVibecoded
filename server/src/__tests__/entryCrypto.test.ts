import { describe, it, expect } from 'vitest';
import CryptoJS from 'crypto-js';
import { webcrypto, createHash } from 'crypto';
import {
    sealText, openText, toPlaintext, encryptText, isServerEncryptedText,
    sealAudio, openAudio, encryptAudio, audioToPacked, packAudio, legacyAudioToPacked, InvalidAudioError,
} from '../crypto/entryCrypto';

const LEGACY = 'legacy-test-passphrase';

describe('entryCrypto text', () => {
    it('seals plaintext with the server key and opens it back', () => {
        const sealed = sealText('<p>Journée <b>calme</b> ✨</p>')!;
        expect(isServerEncryptedText(sealed)).toBe(true);
        expect(sealed).not.toContain('calme');
        expect(openText(sealed)).toBe('<p>Journée <b>calme</b> ✨</p>');
    });

    it('uses a fresh IV each time', () => {
        expect(encryptText('same')).not.toBe(encryptText('same'));
    });

    it('reads CryptoJS passphrase ciphertext written by the old browser code', () => {
        const legacy = CryptoJS.AES.encrypt('Texte écrit avant', LEGACY).toString();
        expect(legacy.startsWith('U2FsdGVkX1')).toBe(true);
        expect(toPlaintext(legacy)).toBe('Texte écrit avant');
        // only from the database: received in a request, it is ordinary text
        expect(openText(sealText(legacy))).toBe(legacy);
    });

    it('stores received text as what was typed, whatever it looks like', () => {
        const typed = encryptText('x');
        const sealed = sealText(typed)!;
        expect(sealed).not.toBe(typed);
        expect(openText(sealed)).toBe(typed);
        expect(openText(sealText('jenc1: my notes'))).toBe('jenc1: my notes');
    });

    it('keeps empty values, and leaves an unreadable value as is on read', () => {
        expect(sealText('')).toBe('');
        expect(sealText(null)).toBeNull();
        const wrongKey = CryptoJS.AES.encrypt('secret', 'another-passphrase').toString();
        expect(openText(wrongKey)).toBe(wrongKey);
    });

    it('detects tampering', () => {
        const sealed = encryptText('intact');
        const raw = Buffer.from(sealed.slice(6), 'base64');
        raw[20] ^= 1;
        expect(() => toPlaintext('jenc1:' + raw.toString('base64'))).toThrow();
    });
});

describe('entryCrypto audio', () => {
    const packed = packAudio('audio/webm;codecs=opus', Buffer.from([1, 2, 3, 4, 5]));

    it('seals the client plain format and opens it back to it', () => {
        const sealed = sealAudio(Buffer.concat([Buffer.from([0]), packed]));
        expect(sealed[0]).toBe(0x81);
        expect(openAudio(sealed)).toEqual(Buffer.concat([Buffer.from([0]), packed]));
    });

    it('accepts only the format clients send', () => {
        const sealed = sealAudio(Buffer.concat([Buffer.from([0]), packed]));
        expect(() => sealAudio(sealed)).toThrow(InvalidAudioError);
        expect(() => sealAudio(Buffer.from([7, 1, 2]))).toThrow(InvalidAudioError);
    });

    it('reads the client AES-GCM format (SHA-256 of the old key) written this morning', async () => {
        const key = await webcrypto.subtle.importKey('raw', createHash('sha256').update(LEGACY).digest(), 'AES-GCM', false, ['encrypt']);
        const iv = webcrypto.getRandomValues(new Uint8Array(12));
        const ct = Buffer.from(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, packed));
        const clientV1 = Buffer.concat([Buffer.from([1]), Buffer.from(iv), ct]);
        expect(audioToPacked(clientV1)).toEqual(packed);
        expect(audioToPacked(encryptAudio(audioToPacked(clientV1)))).toEqual(packed);
        expect(() => sealAudio(clientV1)).toThrow(InvalidAudioError); // read from the database only
    });

    it('converts a legacy encrypted data URL', () => {
        const dataUrl = 'data:audio/webm;codecs=opus;base64,' + Buffer.from([9, 8, 7]).toString('base64');
        const legacy = CryptoJS.AES.encrypt(dataUrl, LEGACY).toString();
        expect(legacyAudioToPacked(legacy)).toEqual(packAudio('audio/webm', Buffer.from([9, 8, 7])));
    });
});

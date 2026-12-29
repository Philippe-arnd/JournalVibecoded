// Encryption at rest for journal content, done by the server with a key that only the server
// has (ENTRY_ENCRYPTION_KEY, 32 random bytes, base64). Before, the browser encrypted with
// VITE_ENCRYPTION_KEY, which was baked into the public JavaScript bundle: anyone holding a copy
// of the database (or a backup) could decrypt everything.
//
// Formats written:
//   text  "jenc1:" + base64(iv[12] | ciphertext | tag[16])        AES-256-GCM
//   audio 0x81 | iv[12] | ciphertext | tag[16]                     AES-256-GCM, over the client's
//         packed plaintext [mime length][mime][audio bytes] (client utils/audioFormat.js)
//
// Formats still read from the database (written by older clients, converted by
// scripts/migrate-encryption.ts), never accepted from a request:
//   text  CryptoJS passphrase output ("U2FsdGVkX1..." = "Salted__"), AES-256-CBC, EVP_BytesToKey MD5
//   text  plaintext (never encrypted)
//   audio 0x01 | iv[12] | ciphertext+tag  AES-GCM with SHA-256(VITE_ENCRYPTION_KEY) (client, 2026-12)
//   audio 0x00 | packed plaintext                                   (client dev builds)
// The legacy key comes from LEGACY_ENCRYPTION_KEY (the old VITE_ENCRYPTION_KEY value).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

export const TEXT_PREFIX = "jenc1:";
const CRYPTOJS_PREFIX = "U2FsdGVkX1";
export const AUDIO_SERVER_V1 = 0x81;
const AUDIO_CLIENT_V1 = 0x01;
const AUDIO_CLIENT_PLAIN = 0x00;
const IV_BYTES = 12;
const TAG_BYTES = 16;

let cachedKey: Buffer | null = null;
function serverKey(): Buffer {
    if (cachedKey) return cachedKey;
    const raw = process.env.ENTRY_ENCRYPTION_KEY || "";
    const key = Buffer.from(raw, "base64");
    if (key.length !== 32) {
        throw new Error("ENTRY_ENCRYPTION_KEY must be 32 random bytes, base64-encoded (openssl rand -base64 32)");
    }
    cachedKey = key;
    return key;
}

/** Throws at boot when the key is missing or malformed, rather than at the first write. */
export function assertEncryptionConfigured(): void {
    serverKey();
}

const legacyPassphrase = () => process.env.LEGACY_ENCRYPTION_KEY || "";

function gcmEncrypt(key: Buffer, plain: Buffer): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([iv, body, cipher.getAuthTag()]);
}

function gcmDecrypt(key: Buffer, data: Buffer): Buffer {
    if (data.length < IV_BYTES + TAG_BYTES) throw new Error("Ciphertext too short");
    const iv = data.subarray(0, IV_BYTES);
    const tag = data.subarray(data.length - TAG_BYTES);
    const body = data.subarray(IV_BYTES, data.length - TAG_BYTES);
    // Pin the tag length so a truncated tag can never be accepted.
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
}

// OpenSSL EVP_BytesToKey with MD5, one iteration: what CryptoJS does with a passphrase.
function evpBytesToKey(passphrase: Buffer, salt: Buffer): { key: Buffer; iv: Buffer } {
    let derived = Buffer.alloc(0);
    let block = Buffer.alloc(0);
    while (derived.length < 48) {
        block = createHash("md5").update(Buffer.concat([block, passphrase, salt])).digest();
        derived = Buffer.concat([derived, block]);
    }
    return { key: derived.subarray(0, 32), iv: derived.subarray(32, 48) };
}

export const isServerEncryptedText = (value: unknown): value is string =>
    typeof value === "string" && value.startsWith(TEXT_PREFIX);
const isCryptoJsText = (value: unknown): value is string =>
    typeof value === "string" && value.startsWith(CRYPTOJS_PREFIX);

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

/** Decrypts CryptoJS passphrase output. Throws when it cannot (no/wrong legacy key, corrupt). */
function decryptCryptoJs(value: string): string {
    const pass = legacyPassphrase();
    if (!pass) throw new Error("LEGACY_ENCRYPTION_KEY is not set: cannot read legacy ciphertext");
    const raw = Buffer.from(value, "base64");
    if (raw.length < 32 || raw.subarray(0, 8).toString("latin1") !== "Salted__") {
        throw new Error("Not CryptoJS passphrase output");
    }
    const { key, iv } = evpBytesToKey(Buffer.from(pass, "utf8"), raw.subarray(8, 16));
    const decipher = createDecipheriv("aes-256-cbc", key, iv);
    const bytes = Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]);
    // A wrong key still yields valid PKCS#7 padding about once in 256 tries: reject
    // anything that is not valid UTF-8 so garbage is never taken for plaintext.
    let plain: string;
    try {
        plain = strictUtf8.decode(bytes);
    } catch {
        throw new Error("Legacy ciphertext decrypted to invalid UTF-8 (wrong key?)");
    }
    if (!plain) throw new Error("Legacy ciphertext decrypted to nothing (wrong key?)");
    return plain;
}

/**
 * Any stored text -> plaintext. Server ciphertext and CryptoJS ciphertext are
 * decrypted; anything else is plaintext already. Throws if a ciphertext cannot be decrypted:
 * callers decide whether to fail or keep the value untouched.
 */
export function toPlaintext(value: string): string {
    if (isServerEncryptedText(value)) {
        return gcmDecrypt(serverKey(), Buffer.from(value.slice(TEXT_PREFIX.length), "base64")).toString("utf8");
    }
    if (isCryptoJsText(value)) return decryptCryptoJs(value);
    return value;
}

export function encryptText(plain: string): string {
    return TEXT_PREFIX + gcmEncrypt(serverKey(), Buffer.from(plain, "utf8")).toString("base64");
}

/**
 * Text from a client -> stored form. Clients send plaintext: whatever the value looks like, it
 * is what the user typed.
 */
export function sealText(value: string | null | undefined): string | null | undefined {
    if (value === null || value === undefined || value === "") return value;
    return encryptText(value);
}

/** Stored text -> plaintext for the API. A value that cannot be decrypted is returned as is. */
export function openText(value: string | null | undefined): string | null | undefined {
    if (value === null || value === undefined || value === "") return value;
    try {
        return toPlaintext(value);
    } catch (error) {
        console.error("[crypto] cannot decrypt a stored value, returned as is:", (error as Error).message);
        return value;
    }
}

/** Stored audio, in any format -> client packed plaintext ([mimeLen][mime][bytes]). */
export function audioToPacked(data: Buffer): Buffer {
    switch (data[0]) {
        case AUDIO_SERVER_V1:
            return gcmDecrypt(serverKey(), data.subarray(1));
        case AUDIO_CLIENT_V1: {
            const pass = legacyPassphrase();
            if (!pass) throw new Error("LEGACY_ENCRYPTION_KEY is not set: cannot read legacy audio");
            const key = createHash("sha256").update(pass, "utf8").digest();
            return gcmDecrypt(key, data.subarray(1));
        }
        case AUDIO_CLIENT_PLAIN:
            return data.subarray(1);
        default:
            throw new Error(`Unknown audio format ${data[0]}`);
    }
}

/** Packed plaintext -> stored form. */
export function encryptAudio(packed: Buffer): Buffer {
    return Buffer.concat([Buffer.from([AUDIO_SERVER_V1]), gcmEncrypt(serverKey(), packed)]);
}

/** The payload is not in the format clients send: the request is wrong, not the server. */
export class InvalidAudioError extends Error {}

/** Audio from a client ([0][mimeLen][mime][bytes]) -> stored form. */
export function sealAudio(data: Buffer): Buffer {
    if (data[0] !== AUDIO_CLIENT_PLAIN) throw new InvalidAudioError(`Unsupported audio format ${data[0]}`);
    return encryptAudio(data.subarray(1));
}

/** Stored audio -> the client's plain v0 format (what utils/audioFormat.js decodes). */
export function openAudio(data: Buffer): Buffer {
    return Buffer.concat([Buffer.from([AUDIO_CLIENT_PLAIN]), audioToPacked(data)]);
}

/** Packs raw audio bytes with their MIME type (legacy data-URL migration). */
export function packAudio(mime: string, bytes: Buffer): Buffer {
    const mimeBytes = Buffer.from(mime.slice(0, 255), "utf8");
    return Buffer.concat([Buffer.from([mimeBytes.length]), mimeBytes, bytes]);
}

/** Packed plaintext -> MIME type and raw audio bytes. */
export function unpackAudio(packed: Buffer): { mime: string; bytes: Buffer } {
    const end = 1 + packed[0];
    if (packed.length < end) throw new Error("Audio is cut short");
    return { mime: packed.toString("utf8", 1, end), bytes: packed.subarray(end) };
}

/** A base64 data URL -> packed plaintext. */
export function dataUrlToPacked(dataUrl: string): Buffer {
    const match = /^data:([^;,]*)(?:;[^,;]*)*;base64,(.*)$/s.exec(dataUrl);
    if (!match) throw new InvalidAudioError("Audio is not a base64 data URL");
    const bytes = Buffer.from(match[2], "base64");
    if (bytes.length === 0) throw new InvalidAudioError("Audio is empty");
    return packAudio(match[1] || "audio/webm", bytes);
}

/** A legacy audio column value (CryptoJS-encrypted, or plain, data URL) -> packed plaintext. */
export function legacyAudioToPacked(value: string): Buffer {
    return dataUrlToPacked(toPlaintext(value));
}

/** A legacy audio column value -> the client's plain v0 format, as a client would upload it. */
export function legacyAudioToPayload(value: string): Buffer {
    return Buffer.concat([Buffer.from([AUDIO_CLIENT_PLAIN]), legacyAudioToPacked(value)]);
}

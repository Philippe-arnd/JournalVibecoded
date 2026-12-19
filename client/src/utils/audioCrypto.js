// Binary encryption for voice notes, with WebCrypto (native, fast on large buffers) rather than
// CryptoJS, whose base64-in/base64-out API inflated each recording ~1.8x and was slow to run.
//
// Format (all bytes): [version][12-byte IV][AES-GCM ciphertext of: [mime length][mime][audio]]
// version 1 = AES-256-GCM with SHA-256(VITE_ENCRYPTION_KEY) as the key; version 0 = not
// encrypted (dev builds without a key only). The MIME type travels inside the ciphertext, so
// the server stores opaque bytes and needs no extra header.
import { hasEncryptionKey } from './encryption';

const ENCRYPTION_KEY = import.meta.env.VITE_ENCRYPTION_KEY;
const VERSION_PLAIN = 0;
const VERSION_AES_GCM = 1;
const IV_BYTES = 12;

let keyPromise = null;
function getKey() {
  if (!keyPromise) {
    keyPromise = crypto.subtle
      .digest('SHA-256', new TextEncoder().encode(ENCRYPTION_KEY))
      .then((raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
  }
  return keyPromise;
}

function pack(mime, audioBytes) {
  const mimeBytes = new TextEncoder().encode((mime || '').slice(0, 255));
  const out = new Uint8Array(1 + mimeBytes.length + audioBytes.byteLength);
  out[0] = mimeBytes.length;
  out.set(mimeBytes, 1);
  out.set(new Uint8Array(audioBytes), 1 + mimeBytes.length);
  return out;
}

function unpack(bytes) {
  const mimeLength = bytes[0];
  const mime = new TextDecoder().decode(bytes.subarray(1, 1 + mimeLength));
  return new Blob([bytes.subarray(1 + mimeLength)], { type: mime || 'audio/webm' });
}

// Blob -> encrypted bytes (Uint8Array).
export async function encryptAudio(blob) {
  const plain = pack(blob.type, await blob.arrayBuffer());
  if (!hasEncryptionKey) {
    if (import.meta.env.PROD) {
      throw new Error('VITE_ENCRYPTION_KEY is missing from this build: refusing to save unencrypted audio.');
    }
    const out = new Uint8Array(1 + plain.length);
    out[0] = VERSION_PLAIN;
    out.set(plain, 1);
    return out;
  }
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await getKey(), plain));
  const out = new Uint8Array(1 + IV_BYTES + cipher.length);
  out[0] = VERSION_AES_GCM;
  out.set(iv, 1);
  out.set(cipher, 1 + IV_BYTES);
  return out;
}

// Encrypted bytes (ArrayBuffer) -> Blob with its original MIME type.
export async function decryptAudio(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === VERSION_PLAIN) return unpack(bytes.subarray(1));
  if (bytes[0] !== VERSION_AES_GCM) throw new Error(`Unknown audio format ${bytes[0]}`);
  const iv = bytes.subarray(1, 1 + IV_BYTES);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await getKey(), bytes.subarray(1 + IV_BYTES));
  return unpack(new Uint8Array(plain));
}

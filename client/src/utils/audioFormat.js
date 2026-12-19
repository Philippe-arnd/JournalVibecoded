// Wire format for voice notes between the browser and the API: [0][mime length][mime][audio].
// No encryption here: the server encrypts at rest with a key only it holds
// (server/src/crypto/entryCrypto.ts); the bytes travel over TLS.
const VERSION_PLAIN = 0;

export async function packAudio(blob) {
  const mimeBytes = new TextEncoder().encode((blob.type || '').slice(0, 255));
  const audio = new Uint8Array(await blob.arrayBuffer());
  const out = new Uint8Array(2 + mimeBytes.length + audio.length);
  out[0] = VERSION_PLAIN;
  out[1] = mimeBytes.length;
  out.set(mimeBytes, 2);
  out.set(audio, 2 + mimeBytes.length);
  return out;
}

export function unpackAudio(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== VERSION_PLAIN) throw new Error(`Unknown audio format ${bytes[0]}`);
  const mimeLength = bytes[1];
  const mime = new TextDecoder().decode(bytes.subarray(2, 2 + mimeLength));
  return new Blob([bytes.subarray(2 + mimeLength)], { type: mime || 'audio/webm' });
}

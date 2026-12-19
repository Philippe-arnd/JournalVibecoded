// Cuts a recording into standalone segments at natural pauses, so each one can be transcribed
// while the user is still talking: after "stop", only the last segment is left to wait for.
//
// A second MediaRecorder runs on the same stream and is restarted at each cut, so every segment
// is a complete file whisper can decode on its own (MediaRecorder chunks are not). Cuts happen
// only in a silence (never mid-word) once a segment is long enough; a segment with no pause at
// all is cut at MAX_SEGMENT_MS. The next recorder starts before the previous one stops, so the
// few milliseconds at the seam overlap instead of being lost.
const MIN_SEGMENT_MS = 10_000;
const MAX_SEGMENT_MS = 25_000;
const SILENCE_MS = 350;
const TICK_MS = 50;

// -> { stop(): Promise<void> } or null when segmenting is not possible (then transcribe the
// whole take at the end, as before). `onSegment(blob)` is called in recording order.
export function createSegmenter(stream, { audioContext, mimeType, onSegment }) {
  if (!audioContext) return null;
  let source;
  let analyser;
  try {
    source = audioContext.createMediaStreamSource(stream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
  } catch {
    return null;
  }
  const samples = new Float32Array(analyser.fftSize);
  const options = { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 };

  let current = null;
  const pending = []; // every segment's onstop, so stop() also waits for a cut just before it
  const startSegment = () => {
    const chunks = [];
    const recorder = new MediaRecorder(stream, options);
    recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
    const done = new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
        if (blob.size > 0) onSegment(blob);
        resolve();
      };
    });
    recorder.start();
    pending.push(done);
    current = { recorder, done, startedAt: performance.now() };
  };

  try {
    startSegment();
  } catch {
    source.disconnect();
    return null;
  }

  // Noise floor: the quietest level heard, drifting up slowly so a noisy room is learnt.
  let floor = Infinity;
  let silentSince = null;
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / samples.length);
    floor = Math.min(rms, floor * 1.01);
    const now = performance.now();
    silentSince = rms < Math.max(floor * 3, 0.005) ? (silentSince ?? now) : null;

    const length = now - current.startedAt;
    const pause = silentSince !== null && now - silentSince >= SILENCE_MS;
    if (length >= MAX_SEGMENT_MS || (length >= MIN_SEGMENT_MS && pause)) {
      const previous = current;
      startSegment();
      previous.recorder.stop();
      silentSince = null;
    }
  }, TICK_MS);

  return {
    stop() {
      clearInterval(timer);
      source.disconnect();
      if (current.recorder.state !== 'inactive') current.recorder.stop();
      return Promise.all(pending).then(() => {});
    },
  };
}

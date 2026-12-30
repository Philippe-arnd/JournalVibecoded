import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Square, Loader2, Play, Pause, RotateCcw, ChevronDown } from 'lucide-react';
import {
  createLiveTake, isDictationSetUp, isDictationSupported, prepareDictation, setUpDictation, transcribeRecording,
} from '../speech/liveDictation';
import { DOWNLOAD_MB, downloadPercent } from '../speech/packs';
import { TRANSCRIPTION_LANGUAGES, getTranscriptionLanguage, setTranscriptionLanguage } from '../utils/transcriptionLanguage';
import { lensTrack } from '../openlens';
import { trackWork } from '../utils/pendingWork';
import { unlockAudioElement } from '../services/audioService';

// Recording is capped at 60s client-side to keep audio payloads small
// (stored encrypted, apart from the entry text, see services/audioService.js)
// and to bound the work of the speech engine.
const MAX_RECORDING_SECONDS = 60;
const AUDIO_MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];

const isRecordingSupported = () =>
  typeof window !== 'undefined' &&
  !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
  typeof window.MediaRecorder !== 'undefined';

function pickAudioMimeType() {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return undefined;
  return AUDIO_MIME_CANDIDATES.find((candidate) => MediaRecorder.isTypeSupported(candidate));
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

// `audioSrc`: a playable source already in memory (fresh take, or loaded earlier).
// `hasStoredAudio` + `loadAudio()`: a saved recording, downloaded only when play is pressed.
// `onAudioRecorded(blob)`: a new take; may reject if it could not be kept.
// `onTranscript(text)`: also called after this button is gone (card swiped away, view closed), so
// the text is never dropped.
// `onLiveText({ text, partial })` / `onLiveEnd()`: dictation as it goes (speech/liveDictation.js), also
// called after this button is gone.
// `onBusyChange(bool)`: true once the recording is stopped and until its transcript is in.
export default function VoiceInputButton({ audioSrc, hasStoredAudio, loadAudio, onAudioRecorded, onTranscript, onLiveText, onLiveEnd, onBusyChange }) {
  const [status, setStatus] = useState('idle'); // idle | recording | processing | transcribing
  const [elapsed, setElapsed] = useState(0);
  const [errorMessage, setErrorMessage] = useState(null);
  // First recording on this device: which language, before downloading its pack.
  const [askingLanguage, setAskingLanguage] = useState(false);
  const [language, setLanguage] = useState(getTranscriptionLanguage);
  const [downloaded, setDownloaded] = useState(0); // bytes, while a take waits for the pack
  const [failedTake, setFailedTake] = useState(null); // { blob, language }: "try again"

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const hasAudio = !!audioSrc || !!hasStoredAudio;
  // Set when play was pressed before the recording was downloaded: play once it arrives.
  const playWhenReadyRef = useRef(false);

  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const audioRef = useRef(null);
  // Guards the async tail of onstop: the card can be swiped away while a
  // transcription is still in flight.
  const mountedRef = useRef(true);

  const supported = isRecordingSupported();
  const busy = status === 'processing' || status === 'transcribing';

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  // Unmounted mid-transcription (card swiped away): don't leave the dots on.
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  // Ready before the microphone is pressed.
  useEffect(() => {
    if (isDictationSetUp()) prepareDictation(getTranscriptionLanguage()).catch(() => {});
  }, []);

  const releaseResources = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopRecording(); // left while recording: the take is kept and transcribed like any other
      releaseResources();
    };
  }, [releaseResources, stopRecording]);

  // A new recording invalidates the player's position and duration.
  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    if (audioSrc && playWhenReadyRef.current) {
      playWhenReadyRef.current = false;
      audioRef.current?.play().catch(() => setErrorMessage('Lecture impossible.'));
    }
  }, [audioSrc]);

  // `live`: why the text did not come while speaking.
  const transcribe = async (blob, takeLanguage, live) => {
    setFailedTake(null);
    setStatus('transcribing');
    try {
      let text;
      try {
        text = await transcribeRecording(blob, takeLanguage, (bytes) => {
          if (mountedRef.current) setDownloaded(bytes);
        });
      } catch (error) {
        const reason = String(error?.message || error).slice(0, 80);
        lensTrack('voice_failed', { live, after: reason });
        if (mountedRef.current) {
          setFailedTake({ blob, language: takeLanguage });
          setErrorMessage(`La transcription n'a pas marché (${reason}). L'audio a été conservé.`);
        }
        return;
      }
      if (text) {
        await onTranscript(text);
        lensTrack('voice_transcribed', { engine: 'device', live });
      } else if (mountedRef.current) {
        setErrorMessage("Aucune parole n'a été reconnue, l'audio a été conservé.");
      }
    } catch (error) {
      if (mountedRef.current) setErrorMessage(error.message);
    } finally {
      if (mountedRef.current) {
        setStatus('idle');
        setElapsed(0);
      }
    }
  };

  const retryTranscription = () => {
    setErrorMessage(null);
    trackWork(transcribe(failedTake.blob, failedTake.language, 'retry'));
  };

  const pressMicrophone = () => {
    if (isDictationSupported() && !isDictationSetUp()) {
      setErrorMessage(null);
      setLanguage(getTranscriptionLanguage());
      setAskingLanguage(true);
    } else startRecording();
  };

  // Recording starts at once: the text follows when the pack is there.
  const confirmLanguage = () => {
    setTranscriptionLanguage(language);
    setUpDictation();
    startRecording();
  };

  const startRecording = async () => {
    setErrorMessage(null);
    setFailedTake(null);
    setDownloaded(0);
    setAskingLanguage(false);
    if (audioRef.current) audioRef.current.pause();
    const takeLanguage = getTranscriptionLanguage();
    const live = createLiveTake(takeLanguage, onLiveText);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = pickAudioMimeType();
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 32000,
      });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };

      const handleStop = async () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const liveResult = live?.finish().finally(onLiveEnd);
        releaseResources();

        // Persist the audio before transcribing: the recording is the part the user
        // can't reproduce, and transcription is the step that may fail or time out.
        setStatus('processing');
        try {
          await onAudioRecorded(blob);
        } catch {
          await liveResult;
          if (mountedRef.current) {
            setErrorMessage("Impossible d'enregistrer l'audio.");
            setStatus('idle');
            setElapsed(0);
          }
          return;
        }

        setStatus('transcribing');
        const { ok, heardText, reason } = (await liveResult) || {};
        if (live && !heardText) {
          // The recording is sound even when the live part was not: same engine, after the fact.
          await transcribe(blob, takeLanguage, reason.slice(0, 80));
          return;
        }
        // Its text is in the entry already: transcribing the recording too would write it twice.
        if (live) lensTrack('voice_transcribed', { engine: 'device', live: ok ? 'ok' : reason.slice(0, 80) });
        if (mountedRef.current) {
          if (live && !ok) setErrorMessage("La dictée s'est interrompue. L'audio a été conservé.");
          else if (!isDictationSupported()) setErrorMessage("Ce navigateur ne sait pas transcrire. L'audio a été conservé.");
          setStatus('idle');
          setElapsed(0);
        }
      };

      recorder.onstop = () => { trackWork(handleStop()); };

      recorder.start();
      live?.start(stream);
      setStatus('recording');

      let seconds = 0;
      timerRef.current = setInterval(() => {
        seconds += 1;
        setElapsed(seconds);
        if (seconds >= MAX_RECORDING_SECONDS) {
          stopRecording();
        }
      }, 1000);
    } catch {
      live?.cancel();
      releaseResources();
      setErrorMessage('Microphone inaccessible. Vérifiez les permissions.');
      setStatus('idle');
    }
  };

  const togglePlayback = async () => {
    const el = audioRef.current;
    if (!el || isLoadingAudio) return;
    if (!audioSrc) {
      // First press on a saved recording: download it now (iOS needs the element unlocked
      // inside the tap, see unlockAudioElement), then play it when the source is set.
      setErrorMessage(null);
      unlockAudioElement(el);
      playWhenReadyRef.current = true;
      setIsLoadingAudio(true);
      try {
        const src = await loadAudio();
        if (!src) {
          playWhenReadyRef.current = false;
          setErrorMessage('Enregistrement introuvable.');
        }
      } catch {
        playWhenReadyRef.current = false;
        if (mountedRef.current) setErrorMessage('Lecture impossible.');
      } finally {
        if (mountedRef.current) setIsLoadingAudio(false);
      }
      return;
    }
    if (el.paused) el.play().catch(() => setErrorMessage('Lecture impossible.'));
    else el.pause();
  };

  // MediaRecorder blobs carry no duration header, so browsers report Infinity until
  // the element has seeked past the end. Force that seek, then rewind.
  const handleLoadedMetadata = () => {
    const el = audioRef.current;
    if (!el) return;
    if (Number.isFinite(el.duration)) {
      setDuration(el.duration);
      return;
    }
    const onTimeUpdate = () => {
      el.removeEventListener('timeupdate', onTimeUpdate);
      if (Number.isFinite(el.duration)) setDuration(el.duration);
      el.currentTime = 0;
    };
    el.addEventListener('timeupdate', onTimeUpdate);
    el.currentTime = 1e101;
  };

  const handleSeek = (event) => {
    const el = audioRef.current;
    const value = Number(event.target.value);
    if (el && Number.isFinite(value)) {
      el.currentTime = value;
      setCurrentTime(value);
    }
  };

  if (!supported) return null;

  // Every interactive element is sized for a thumb (>=44px) rather than a cursor:
  // on mobile the mic is the primary way into a card, not a secondary affordance.
  // The round controls show a 36px disc inside a 44px button: the smaller disc leaves
  // breathing room inside the 48px pill while the hit area stays thumb-sized.
  // Same idea for the scrubber below — a 4px native track is fine with a mouse and
  // unusable with a thumb, so the input keeps a tall touch area over a thin track.
  const scrubberClasses = `flex-1 min-w-0 h-11 bg-transparent appearance-none cursor-pointer
    touch-manipulation disabled:cursor-not-allowed
    [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full
    [&::-webkit-slider-runnable-track]:bg-journal-200
    [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-4
    [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:-mt-[5px]
    [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-journal-500
    [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full
    [&::-moz-range-track]:bg-journal-200
    [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:border-0
    [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-journal-500`;

  const micButton = (
    <button
      type="button"
      onClick={pressMicrophone}
      data-feature="voice-input"
      aria-label="Enregistrer un vocal"
      title="Enregistrer un vocal"
      className="flex items-center justify-center min-h-[44px] min-w-[44px]
        rounded-lg text-journal-500 hover:text-journal-900 hover:bg-journal-50
        active:scale-95 transition-all touch-manipulation"
    >
      <Mic size={18} />
    </button>
  );

  // Idle with nothing to show sits inline at the end of the toolbar, discreet like the
  // format buttons. Every other state — including an error worth reading — needs a full
  // row, claimed via basis-full since the toolbar is flex-wrap. Transcription language
  // lives in Settings: it is a set-once preference, not a per-recording decision.
  const compact = status === 'idle' && !hasAudio && !errorMessage && !askingLanguage;

  return (
    <div className={compact
      ? 'ml-auto flex items-center'
      : 'basis-full w-full flex flex-col gap-1.5 mt-2'}>
      {status === 'idle' && askingLanguage && (
        <div className="w-full flex flex-col p-4 rounded-2xl bg-journal-50 border border-journal-200">
          <label htmlFor="dictation-language" className="text-sm font-semibold text-journal-900">
            Dans quelle langue parles-tu ?
          </label>
          <div className="relative mt-2">
            <select
              id="dictation-language"
              value={language}
              onChange={(event) => setLanguage(event.target.value)}
              className="w-full min-h-[48px] appearance-none pl-4 pr-10 rounded-xl bg-white border border-journal-200
                text-base text-journal-900 cursor-pointer focus:outline-none focus:ring-2 focus:ring-journal-500/40"
            >
              {TRANSCRIPTION_LANGUAGES.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
            </select>
            <ChevronDown
              size={16}
              className="absolute right-4 top-1/2 -translate-y-1/2 text-journal-500 pointer-events-none"
            />
          </div>
          <button
            type="button"
            onClick={confirmLanguage}
            data-feature="voice-input"
            className="mt-3 w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-journal-900
              hover:bg-journal-800 text-white text-sm font-semibold touch-manipulation active:scale-[0.98] transition-all"
          >
            <Mic size={16} /> Commencer à parler
          </button>
          <p className="mt-3 text-xs text-center text-journal-500 leading-relaxed">
            Transcrit sur ton appareil : {DOWNLOAD_MB} Mo à télécharger, une seule fois.
          </p>
          <button
            type="button"
            onClick={startRecording}
            className="self-center min-h-[44px] px-4 text-xs font-medium text-journal-800 underline underline-offset-4
              decoration-journal-200 hover:decoration-journal-500 touch-manipulation transition-colors"
          >
            Enregistrer sans transcrire
          </button>
        </div>
      )}

      {status === 'idle' && !hasAudio && !askingLanguage && (
        compact ? micButton : <div className="flex justify-end">{micButton}</div>
      )}

      {status === 'recording' && (
        <div className="w-full flex items-center gap-3 min-h-[48px] px-3 rounded-2xl
          bg-journal-accent/10 border border-journal-accent/30">
          <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full
              bg-journal-accent opacity-60" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-journal-accent" />
          </span>
          <span className="text-sm font-semibold text-journal-900 tabular-nums shrink-0">
            {formatTime(elapsed)}
          </span>
          {/* Fills as the 60s cap approaches, so the limit is visible before it hits. */}
          <div className="flex-1 min-w-0 h-1.5 rounded-full bg-journal-accent/25 overflow-hidden">
            <div
              className="h-full bg-journal-accent transition-[width] duration-1000 ease-linear"
              style={{ width: `${(elapsed / MAX_RECORDING_SECONDS) * 100}%` }}
            />
          </div>
          <button
            type="button"
            onClick={stopRecording}
            aria-label="Arrêter l'enregistrement"
            className="group shrink-0 flex items-center justify-center h-11 w-11
              touch-manipulation"
          >
            <span className="flex items-center justify-center h-9 w-9 rounded-full
              bg-journal-accent text-white group-hover:opacity-90 group-active:scale-95
              transition-all">
              <Square size={15} className="fill-current" />
            </span>
          </button>
        </div>
      )}

      {busy && (
        <div className="w-full flex items-center gap-2.5 min-h-[48px] px-4 rounded-2xl
          bg-journal-100 border border-journal-200">
          <Loader2 size={17} className="animate-spin text-journal-500 shrink-0" />
          <span className="text-sm font-semibold text-journal-800">
            {status === 'processing'
              ? 'Enregistrement…'
              : downloaded > 0
                ? `Téléchargement de la langue… ${downloadPercent(downloaded)} %`
                : 'Transcription…'}
          </span>
        </div>
      )}

      {status === 'idle' && hasAudio && !askingLanguage && (
        <div className="w-full flex items-center gap-1.5 min-h-[48px] px-2 rounded-2xl
          bg-journal-100 border border-journal-200">
          <button
            type="button"
            onClick={togglePlayback}
            aria-label={isPlaying ? 'Mettre en pause' : 'Écouter'}
            disabled={isLoadingAudio}
            className="group shrink-0 flex items-center justify-center h-11 w-11
              touch-manipulation"
          >
            <span className="flex items-center justify-center h-9 w-9 rounded-full
              bg-journal-500 text-white group-hover:bg-journal-800 group-active:scale-95
              transition-all">
              {isLoadingAudio
                ? <Loader2 size={15} className="animate-spin" />
                : isPlaying
                  ? <Pause size={15} className="fill-current" />
                  : <Play size={15} className="fill-current translate-x-[1px]" />}
            </span>
          </button>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.1}
            value={Math.min(currentTime, duration || 0)}
            onChange={handleSeek}
            disabled={!duration}
            aria-label="Position de lecture"
            className={scrubberClasses}
          />
          <span className="shrink-0 text-xs font-semibold text-journal-800 tabular-nums">
            {formatTime(currentTime)}&nbsp;/&nbsp;{formatTime(duration)}
          </span>
          {/* Re-recording replaces the take; there is deliberately no delete action. */}
          <button
            type="button"
            onClick={pressMicrophone}
            aria-label="Réenregistrer"
            title="Réenregistrer"
            className="group shrink-0 flex items-center justify-center h-11 w-11
              touch-manipulation"
          >
            <span className="flex items-center justify-center h-9 w-9 rounded-full
              text-journal-500 group-hover:text-journal-900 group-hover:bg-journal-200
              group-active:scale-95 transition-all">
              <RotateCcw size={16} />
            </span>
          </button>
        </div>
      )}

      {hasAudio && (
        <audio
          ref={audioRef}
          src={audioSrc || undefined}
          preload="metadata"
          className="hidden"
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={(event) => setCurrentTime(event.target.currentTime)}
          onPlay={() => { if (audioSrc) setIsPlaying(true); }}
          onPause={() => setIsPlaying(false)}
          onEnded={() => { setIsPlaying(false); setCurrentTime(0); }}
        />
      )}

      {errorMessage && (
        <span className="text-xs text-journal-accent-dark leading-snug px-1">{errorMessage}</span>
      )}
      {status === 'idle' && failedTake && !askingLanguage && (
        <button
          type="button"
          onClick={retryTranscription}
          className="self-start min-h-[44px] px-4 rounded-lg bg-journal-100 hover:bg-journal-200 text-sm
            font-medium text-journal-900 touch-manipulation transition-colors"
        >
          Réessayer la transcription
        </button>
      )}
    </div>
  );
}

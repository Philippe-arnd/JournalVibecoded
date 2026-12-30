import { useEffect, useState } from 'react';
import { isLiveDictationOn, isLiveDictationSupported, prepareLiveDictation, setLiveDictation } from '../speech/liveDictation';
import { DOWNLOAD_MB, packFor } from '../speech/packs';

// A choice of this device, like the transcription language next to it: the language pack is
// downloaded here, and an old phone may prefer the server.
export default function LiveDictationSetting({ language }) {
  const [on, setOn] = useState(isLiveDictationOn);
  const [state, setState] = useState('idle'); // idle | loading | ready | failed
  const [received, setReceived] = useState(0);
  const hasPack = !!packFor(language);

  useEffect(() => {
    if (!on || !hasPack) return undefined;
    let shown = true;
    setState('loading');
    setReceived(0);
    prepareLiveDictation(language, (bytes) => { if (shown) setReceived(bytes); }).then(
      () => { if (shown) setState('ready'); },
      () => { if (shown) setState('failed'); },
    );
    return () => { shown = false; };
  }, [on, hasPack, language]);

  if (!isLiveDictationSupported()) return null;

  const toggle = (event) => {
    setLiveDictation(event.target.checked);
    setOn(event.target.checked);
  };

  let status = `Your words appear while you speak, recognized on this device. It downloads about ${DOWNLOAD_MB} MB per language group, once. The recording is still kept with your entry, and the server takes over if this device cannot do it.`;
  if (on && !hasPack) status = 'Pick a language above to use it: with automatic detection, the server transcribes.';
  else if (on && state === 'loading') {
    status = received > 0
      ? `Downloading… ${Math.min(99, Math.round(received / 1e4 / DOWNLOAD_MB))}%`
      : 'Getting ready…';
  } else if (on && state === 'ready') status = 'Ready on this device. The recording is still kept with your entry.';
  else if (on && state === 'failed') status = 'It could not start on this device, so the server transcribes. It will try again next time.';

  return (
    <div className="mt-5">
      <label className="flex items-center justify-between gap-3 min-h-11 text-sm text-journal-900 cursor-pointer">
        Live dictation (beta)
        <input
          type="checkbox"
          checked={on}
          onChange={toggle}
          data-feature="voice-input"
          aria-describedby="live-dictation-status"
          className="w-5 h-5 shrink-0"
        />
      </label>
      <p id="live-dictation-status" role="status" className="text-xs text-journal-500 leading-relaxed">{status}</p>
    </div>
  );
}

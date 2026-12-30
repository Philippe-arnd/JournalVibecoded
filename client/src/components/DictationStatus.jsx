import { useEffect, useState } from 'react';
import { isDictationSetUp, isDictationSupported, prepareDictation } from '../speech/liveDictation';
import { DOWNLOAD_MB, downloadPercent } from '../speech/packs';

// Under the transcription language in Settings: whether this device can dictate in it. Once
// dictation is in use here, choosing another language downloads what it needs at once.
export default function DictationStatus({ language }) {
  const [setUp] = useState(isDictationSetUp);
  const [state, setState] = useState('loading'); // loading | ready | failed
  const [received, setReceived] = useState(0);

  useEffect(() => {
    if (!setUp) return undefined;
    let shown = true;
    setState('loading');
    setReceived(0);
    prepareDictation(language, (bytes) => { if (shown) setReceived(bytes); }).then(
      () => { if (shown) setState('ready'); },
      () => { if (shown) setState('failed'); },
    );
    return () => { shown = false; };
  }, [setUp, language]);

  let status = `Your voice is turned into text on this device. The first recording downloads about ${DOWNLOAD_MB} MB, once.`;
  if (!isDictationSupported()) status = 'This browser cannot turn your voice into text. You can still record and listen.';
  else if (setUp && state === 'ready') status = 'Ready: your voice is turned into text on this device.';
  else if (setUp && state === 'failed') status = 'This language could not be downloaded. The next recording tries again.';
  else if (setUp) status = received > 0 ? `Downloading… ${downloadPercent(received)}%` : 'Getting ready…';

  return <p role="status" className="mt-2 text-xs text-journal-500 leading-relaxed">{status}</p>;
}

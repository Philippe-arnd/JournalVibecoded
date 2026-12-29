import { useState } from 'react';
import { trackWork } from './pendingWork';

/** One action at a time in a settings panel, with what TaskStatus shows about it. */
export function useTask() {
  const [busy, setBusy] = useState(''); // what is going on, or ''
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const run = async (label, action) => {
    setBusy(label);
    setError('');
    setDone('');
    try {
      await trackWork(action());
    } catch (e) {
      setError(e instanceof TypeError ? 'The connection was lost. Try again.' : e.message);
    } finally {
      setBusy('');
    }
  };
  return { busy, error, done, run, setBusy, setDone, setError };
}

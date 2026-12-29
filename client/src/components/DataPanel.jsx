import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Loader2, Trash2, Upload } from 'lucide-react';
import PasswordInput from './PasswordInput';
import { useAuth } from '../contexts/AuthContext';
import { exportJournal, importArchive, openArchive } from '../services/archiveService';
import { trackWork } from '../utils/pendingWork';
import { lensTrack } from '../openlens';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const days = (n) => plural(n, 'day', 'days');
const formatDate = (date) => new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

const BUTTON = 'w-full min-h-11 p-3 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed';
const SOFT = `${BUTTON} bg-journal-50 hover:bg-journal-100 text-journal-900`;
const DARK = `${BUTTON} bg-journal-900 hover:bg-black text-white`;

// "Your data", in the settings: take the whole journal out as one file, bring one back, or leave.
export default function DataPanel({ onImported }) {
  const fileInput = useRef(null);
  const [busy, setBusy] = useState(''); // what is going on, or ''
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const { deleteAccount } = useAuth();
  const [leaving, setLeaving] = useState(false);
  const [password, setPassword] = useState('');
  const [archive, setArchive] = useState(null); // opened and checked, waiting for a yes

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

  const download = () => run('Preparing your archive…', async () => {
    const { days: count, unreadable } = await exportJournal();
    lensTrack('journal_exported');
    setDone(`Your archive is ready: ${days(count)}.` + (unreadable > 0
      ? ` ${plural(unreadable, 'text or recording', 'texts or recordings')} could not be decrypted: they are listed in journal.json.`
      : ''));
  });

  const choose = (e) => {
    const [file] = e.target.files;
    e.target.value = ''; // the same file can be chosen again
    if (file) run('Checking the file…', async () => setArchive(await openArchive(file)));
  };

  const confirm = () => run('Importing…', async () => {
    const total = archive.days.length;
    try {
      const added = await importArchive(archive, (n) => setBusy(`Importing… ${n} of ${days(total)}`));
      setArchive(null);
      lensTrack('journal_imported');
      setDone(`${days(added)} added to your journal.`);
    } catch (e) {
      setArchive(null); // what is left to add has changed
      throw new Error(`The import stopped: ${days(e.added ?? 0)} of ${total} added, each one complete. Import the same file again to add the rest.`, { cause: e });
    } finally {
      onImported();
    }
  });

  const leave = (e) => {
    e.preventDefault();
    run('Deleting your account…', async () => {
      const { error: refused } = await deleteAccount(password);
      if (refused) throw new Error(refused.message || 'Your account could not be deleted. Try again.');
      lensTrack('account_deleted');
      window.location.assign('/'); // nothing of the journal stays in memory
    });
  };

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="font-medium text-journal-900">Export</h3>
        <p className="text-sm text-journal-800 leading-relaxed">
          Your whole journal in one ZIP file: a page per day, your recordings, and everything needed
          to import it again, here or on another server.
        </p>
        <p className="text-sm text-journal-800 leading-relaxed">
          <strong className="font-medium text-journal-900">The file is not encrypted.</strong> Anyone
          who has it can read your journal, so keep it somewhere safe.
        </p>
        <button type="button" onClick={download} disabled={!!busy} data-feature="export-journal" className={DARK}>
          <Download size={16} /> Export my journal
        </button>
      </section>

      <section className="space-y-3 pt-6 border-t border-journal-50">
        <h3 className="font-medium text-journal-900">Import</h3>
        <p className="text-sm text-journal-800 leading-relaxed">
          Adds the days of an exported file. Days you have already written are never changed.
        </p>
        <input ref={fileInput} type="file" accept=".zip,application/zip" onChange={choose} aria-label="Exported file" className="hidden" />
        {!archive && (
          <button type="button" onClick={() => fileInput.current.click()} disabled={!!busy} data-feature="import-journal" className={SOFT}>
            <Upload size={16} /> Choose a file
          </button>
        )}
        {archive && (
          <div className="bg-journal-50 rounded-lg p-4 space-y-3 text-sm text-journal-800">
            <ul className="space-y-1">
              {archive.days.length > 0
                ? <li><strong>{days(archive.days.length)}</strong> to add, with {plural(archive.recordings, 'recording', 'recordings')}</li>
                : <li>Nothing to add from this file.</li>}
              {archive.unreadable > 0 && (
                <li>{plural(archive.unreadable, 'text or recording', 'texts or recordings')} already unreadable when exported</li>
              )}
            </ul>
            {archive.present.length > 0 && (
              <details>
                <summary className="cursor-pointer">{days(archive.present.length)} already in your journal, left as {archive.present.length === 1 ? 'it is' : 'they are'}</summary>
                <p className="mt-2 max-h-32 overflow-y-auto text-xs leading-relaxed">{archive.present.map(formatDate).join(' · ')}</p>
              </details>
            )}
            {archive.days.length > 0 && (
              <button type="button" onClick={confirm} disabled={!!busy} data-feature="import-journal" className={DARK}>
                Add {days(archive.days.length)}
              </button>
            )}
            <button type="button" onClick={() => setArchive(null)} disabled={!!busy} className={`${BUTTON} text-journal-800 hover:bg-journal-100`}>
              {archive.days.length > 0 ? 'Cancel' : 'Close'}
            </button>
          </div>
        )}
      </section>

      <section className="space-y-3 pt-6 border-t border-journal-50">
        <h3 className="font-medium text-journal-900">Delete my account</h3>
        {!leaving ? (
          <button type="button" onClick={() => setLeaving(true)} disabled={!!busy} className={`${BUTTON} text-red-600 hover:bg-red-50`}>
            <Trash2 size={16} /> Delete my account…
          </button>
        ) : (
          <form onSubmit={leave} className="space-y-3">
            <p className="text-sm text-journal-800 leading-relaxed">
              Your entries, recordings and account are deleted at once, for good.
              <strong className="font-medium text-journal-900"> Export your journal first</strong> if you want to keep it.
            </p>
            <p className="text-sm text-journal-800 leading-relaxed">
              Encrypted copies stay in existing backups until those are removed: see <Link to="/privacy" className="underline">Privacy</Link>.
            </p>
            <PasswordInput label="Your password" value={password} onChange={setPassword} autoComplete="current-password" />
            <button type="submit" disabled={!!busy || !password} data-feature="delete-account" className={`${BUTTON} bg-red-600 hover:bg-red-700 text-white`}>
              <Trash2 size={16} /> Delete everything
            </button>
            <button type="button" onClick={() => { setLeaving(false); setPassword(''); }} disabled={!!busy} className={`${BUTTON} text-journal-800 hover:bg-journal-100`}>
              Cancel
            </button>
          </form>
        )}
      </section>

      <div aria-live="polite" className="text-sm empty:hidden">
        {busy && <p className="flex items-center gap-2 text-journal-800"><Loader2 size={16} className="animate-spin" /> {busy}</p>}
        {error && <p ref={(el) => el?.scrollIntoView?.({ block: 'nearest' })} className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 break-words">{error}</p>}
        {done && <p className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-700">{done}</p>}
      </div>
    </div>
  );
}

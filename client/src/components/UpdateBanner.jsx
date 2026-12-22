import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { isNewVersionOnline } from '../utils/appVersion';
import { settleWork } from '../utils/pendingWork';

const MIN_CHECK_GAP_MS = 60_000;
const CHECK_EVERY_MS = 30 * 60_000;

// Offers to reload when a new release is online. Checked when the app comes back to the front, and
// from time to time while it stays there. Never reloads by itself, and stays hidden while an entry
// is being written: it shows once back on the timeline.
export default function UpdateBanner({ reload = () => window.location.reload() }) {
  const { pathname } = useLocation();
  const [available, setAvailable] = useState(false);
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    if (available) return undefined;
    let cancelled = false;
    let lastCheck = Date.now(); // the page was just loaded
    const check = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastCheck < MIN_CHECK_GAP_MS) return;
      lastCheck = Date.now();
      if (await isNewVersionOnline() && !cancelled) setAvailable(true);
    };
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', check);
      clearInterval(timer);
    };
  }, [available]);

  if (!available || pathname === '/create') return null;

  const handleReload = async () => {
    setReloading(true);
    await settleWork(); // a transcript or a save still on its way
    reload();
  };

  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-sm
        flex items-center justify-between gap-3 pl-5 pr-2 py-2 rounded-2xl bg-white text-journal-900
        border border-journal-200 shadow-xl"
    >
      <span className="text-sm font-medium">A new version is available</span>
      <button
        type="button"
        onClick={handleReload}
        disabled={reloading}
        className="min-h-[44px] px-4 rounded-xl bg-journal-900 text-white text-sm font-medium
          flex items-center gap-2 hover:bg-black transition-colors touch-manipulation disabled:opacity-60"
      >
        {reloading && <Loader2 size={16} className="animate-spin" />}
        {reloading ? 'Updating…' : 'Update'}
      </button>
    </div>
  );
}

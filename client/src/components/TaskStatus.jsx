import { Loader2 } from 'lucide-react';

// The action can be far down a long panel: its outcome comes into view.
const show = (el) => el?.scrollIntoView?.({ block: 'nearest' });

export default function TaskStatus({ busy, error, done }) {
  return (
    <div aria-live="polite" className="text-sm empty:hidden">
      {busy && <p className="flex items-center gap-2 text-journal-800"><Loader2 size={16} className="animate-spin" /> {busy}</p>}
      {error && <p ref={show} className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 break-words">{error}</p>}
      {done && <p ref={show} className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-700">{done}</p>}
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { api } from '../services/api';
import { lensTrack } from '../openlens';
import { formatDate, plural, titleOf } from '../utils/format';
import { useTask } from '../utils/useTask';
import EntryText from './EntryText';
import { SOFT } from './panelStyles';
import TaskStatus from './TaskStatus';

const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// "Recently deleted", in the settings: whole days, recordings included.
export default function TrashPanel({ onChanged }) {
  const [items, setItems] = useState(null);
  const [keptDays, setKeptDays] = useState(30);
  const { run, setError, ...status } = useTask();

  const load = useCallback(() => api.listTrash().then(({ items }) => setItems(items)), []);
  useEffect(() => {
    load().catch((e) => setError(e.message));
    api.getMeta().then(({ limits }) => setKeptDays(limits.trashDays), () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const restore = (item) => run('Bringing it back…', async () => {
    await api.restoreEntry(item.id);
    lensTrack('day_restored');
    status.setDone(`${formatDate(item.date)} is back in your journal.`);
    onChanged();
    await load();
  });

  return (
    <div className="space-y-4">
      <p className="text-sm text-journal-800 leading-relaxed">
        Days you delete stay here for {keptDays} days, with their recordings. Then they are gone for good.
      </p>
      <TaskStatus {...status} />
      {items?.length === 0 && <p className="text-sm text-journal-500">Nothing deleted recently.</p>}
      <ul className="space-y-3">
        {items?.map((item) => (
          <li key={item.id} className="bg-journal-50 rounded-lg p-4 space-y-3 text-sm">
            <div>
              <p className="font-medium text-journal-900">{formatDate(item.date)}</p>
              <p className="text-journal-800">
                Deleted {day(item.deletedAt)}
                {item.recordings.length > 0 && `, with ${plural(item.recordings.length, 'recording', 'recordings')}`}
              </p>
            </div>
            {Object.values(item.sections).some(Boolean) && (
              <details>
                <summary className="cursor-pointer min-h-11 flex items-center underline text-journal-800">Read it</summary>
                <div className="space-y-3 max-h-60 overflow-y-auto">
                  {Object.entries(item.sections).filter(([, text]) => text).map(([section, text]) => (
                    <div key={section}>
                      <p className="font-medium text-journal-900">{titleOf(section)}</p>
                      <EntryText html={text} />
                    </div>
                  ))}
                </div>
              </details>
            )}
            <button type="button" onClick={() => restore(item)} disabled={!!status.busy} data-feature="trash" className={`${SOFT} bg-white`}>
              <RotateCcw size={16} /> Bring it back
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

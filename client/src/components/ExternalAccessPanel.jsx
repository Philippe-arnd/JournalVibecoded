import { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { API_BASE_URL } from '../lib/apiUrl';
import { api } from '../services/api';
import { lensTrack } from '../openlens';
import { days, formatDate, titleOf } from '../utils/format';
import { useTask } from '../utils/useTask';
import AccessWarning from './AccessWarning';
import EntryText from './EntryText';
import { BUTTON, DARK, QUIET, RED, SOFT } from './panelStyles';
import TaskStatus from './TaskStatus';

const show = (el) => el?.scrollIntoView?.({ block: 'nearest' });
const FIELD = 'mt-1 w-full p-3 text-base bg-white border border-journal-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-journal-500/40';
const TEXT = 'text-sm text-journal-800 leading-relaxed';
const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const time = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const VERBS = { read: 'read', create: 'wrote', append: 'added to', update: 'changed', delete: 'deleted', undo: 'undid a change to' };
function describe({ channel, tokenName, action, dateFrom, dateTo, count }) {
  const who = channel === 'web' ? 'You' : tokenName;
  const range = dateFrom === dateTo ? formatDate(dateFrom) : `${formatDate(dateFrom)} to ${formatDate(dateTo)}`;
  return `${who} ${VERBS[action] ?? action} ${action === 'read' && count > 1 ? `${days(count)}, ${range}` : range}`;
}

function ActivityItem({ item, busy, onUndo }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const open = (e) => {
    if (!e.currentTarget.open || detail) return;
    api.getActivity(item.id).then(setDetail, (failure) => setError(failure.message));
  };
  return (
    <li className="py-3 text-sm">
      <p className="text-journal-900 break-words">{describe(item)}</p>
      <p className="text-xs text-journal-500 break-words">
        {time(item.at)}{item.client && ` · ${item.client}`}{item.undoneAt && ' · undone'}
      </p>
      {item.canUndo && (
        <details onToggle={open}>
          <summary className="cursor-pointer min-h-11 flex items-center underline text-journal-800">
            {item.action === 'delete' ? 'Bring it back' : 'See or undo'}
          </summary>
          <div className="space-y-3 pb-2">
            {!detail && !error && <Loader2 size={16} className="animate-spin" />}
            {error && <p className="text-red-600">{error}</p>}
            {detail?.changes.map(({ section, before, now }) => (
              <div key={section} className="bg-journal-50 rounded-lg p-3 space-y-2 max-h-72 overflow-y-auto">
                <p className="font-medium text-journal-900">{titleOf(section)}, before</p>
                <EntryText html={before} />
                <p className="font-medium text-journal-900 pt-2 border-t border-journal-200">Now</p>
                <EntryText html={now} />
              </div>
            ))}
            {detail?.changedSince && (
              <p className={TEXT}>This day changed since. Undoing puts back the text shown as “before”, without those later changes. You can undo that too.</p>
            )}
            {detail && (
              <button type="button" onClick={() => onUndo(item)} disabled={busy} data-feature="external-access" className={SOFT}>
                {item.action === 'delete' ? 'Bring this day back' : 'Undo'}
              </button>
            )}
          </div>
        </details>
      )}
    </li>
  );
}

// "External access", in the settings: off by default. Tokens, and what was done with them.
export default function ExternalAccessPanel({ onChanged }) {
  const [enabled, setEnabled] = useState(null);
  const [tokens, setTokens] = useState([]);
  const [apps, setApps] = useState([]);
  const [activity, setActivity] = useState({ items: [], nextCursor: null });
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);
  const { run, setError, ...status } = useTask();
  const busy = !!status.busy;
  const mcpUrl = `${API_BASE_URL || window.location.origin}/mcp`;

  const load = useCallback(async () => {
    const [access, tokenList, appList, log] = await Promise.all([
      api.getExternalAccess(), api.listTokens(), api.listConnections(), api.listActivity({ limit: 20 }),
    ]);
    setEnabled(access.enabled);
    setTokens(tokenList.items);
    setApps(appList.items);
    setActivity(log);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  const turn = (on) => run(on ? 'Turning on…' : 'Revoking…', async () => {
    await api.setExternalAccess({ enabled: on });
    setCreated(null);
    await load();
    if (on) lensTrack('external_access_on');
    else status.setDone('External access is off. Every token is revoked, every application disconnected.');
  });

  const create = (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const { name, access, expiry } = Object.fromEntries(new FormData(form));
    run('Creating…', async () => {
      setCopied(false);
      setCreated(await api.createToken({ name, access, expiresInDays: expiry === 'never' ? null : Number(expiry) }));
      lensTrack('token_created');
      form.reset();
      await load();
    });
  };

  const revoke = (id) => run('Revoking…', async () => {
    await api.revokeToken(id);
    if (created?.id === id) setCreated(null);
    await load();
  });

  const disconnect = (id) => run('Disconnecting…', async () => {
    await api.revokeConnection(id);
    await load();
  });

  const undo = (item) => run('Undoing…', async () => {
    await api.undoActivity(item.id);
    lensTrack('external_change_undone');
    status.setDone(`${formatDate(item.dateFrom)} is as it was before.`);
    onChanged();
    await load();
  });

  const more = () => run('Loading…', async () => {
    const next = await api.listActivity({ limit: 20, cursor: activity.nextCursor });
    setActivity(({ items }) => ({ items: [...items, ...next.items], nextCursor: next.nextCursor }));
  });

  const copy = () => navigator.clipboard?.writeText(created.token)
    .then(() => setCopied(true), () => setError('Copy it by hand: the browser refused.'));

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <p className={TEXT}>
          Let an AI agent, a script or another app read your journal, or add to it.
        </p>
        <AccessWarning />
        {enabled === false && (
          <button type="button" onClick={() => turn(true)} disabled={busy} data-feature="external-access" className={DARK}>
            Turn on external access
          </button>
        )}
      </section>

      <TaskStatus {...status} />

      {enabled && (
        <section className="space-y-3 pt-6 border-t border-journal-50">
          <h3 className="font-medium text-journal-900">Connected applications</h3>
          <p className={TEXT}>
            In claude.ai or another AI app that takes custom connectors (MCP), add this address, then allow it here:
          </p>
          <code className="block text-sm break-all bg-journal-50 rounded p-3 select-all">{mcpUrl}</code>
          <ul className="divide-y divide-journal-100">
            {apps.map((app) => (
              <li key={app.id} className="py-2 flex items-center gap-2 text-sm">
                <div className="flex-1 min-w-0">
                  <p className="text-journal-900 break-words">{app.name}</p>
                  <p className="text-xs text-journal-500 break-all">
                    {app.host} · {app.access === 'write' ? 'read and add' : 'read only'} · since {day(app.createdAt)}
                  </p>
                </div>
                <button type="button" onClick={() => disconnect(app.id)} disabled={busy} className={`${BUTTON} !w-auto text-red-600 hover:bg-red-50`}>
                  Disconnect
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {enabled && (
        <section className="space-y-3 pt-6 border-t border-journal-50">
          <h3 className="font-medium text-journal-900">Tokens</h3>
          <p className={TEXT}>For a script, or an app that cannot ask you by itself.</p>
          {created && (
            <div ref={show} className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 space-y-3 text-sm">
              <p className="text-journal-900">Copy this token now: it is not shown again.</p>
              <code className="block break-all bg-white rounded p-2 select-all">{created.token}</code>
              <button type="button" onClick={copy} className={`${SOFT} bg-white`}><Copy size={16} /> {copied ? 'Copied' : 'Copy'}</button>
            </div>
          )}
          <ul className="divide-y divide-journal-100">
            {tokens.map((token) => (
              <li key={token.id} className="py-2 flex items-center gap-2 text-sm">
                <div className="flex-1 min-w-0">
                  <p className="text-journal-900 break-words">{token.name}</p>
                  <p className="text-xs text-journal-500">
                    {token.access === 'write' ? 'Read and write' : 'Read only'}
                    {token.lastUsedAt ? ` · used ${day(token.lastUsedAt)}` : ' · never used'}
                    {token.expiresAt && ` · until ${day(token.expiresAt)}`}
                  </p>
                </div>
                <button type="button" onClick={() => revoke(token.id)} disabled={busy} className={`${BUTTON} !w-auto text-red-600 hover:bg-red-50`}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={create} className="space-y-3 text-sm text-journal-900">
            <label className="block">Name of the app or agent
              <input name="name" required maxLength={32} pattern=".*\S.*" autoComplete="off" className={FIELD} />
            </label>
            <label className="block">It may
              <select name="access" className={FIELD}>
                <option value="read">Only read</option>
                <option value="write">Read and write</option>
              </select>
            </label>
            <label className="block">For
              <select name="expiry" defaultValue="90" className={FIELD}>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="365">1 year</option>
                <option value="never">As long as I do not revoke it</option>
              </select>
            </label>
            <button type="submit" disabled={busy} data-feature="external-access" className={SOFT}><KeyRound size={16} /> Create a token</button>
          </form>
          <details className={TEXT}>
            <summary className="cursor-pointer min-h-11 flex items-center underline">How to use a token</summary>
            <p>
              Send the header <code>Authorization: Bearer</code> followed by the token, to the address above (MCP) or to
              the API: see the <a href="/llms.txt" target="_blank" rel="noopener noreferrer" className="underline">API guide</a>.
            </p>
          </details>
          <button type="button" onClick={() => turn(false)} disabled={busy} className={RED}>
            <Trash2 size={16} /> Turn off and cut all access
          </button>
        </section>
      )}

      {(enabled || activity.items.length > 0) && (
        <section className="space-y-2 pt-6 border-t border-journal-50">
          <h3 className="font-medium text-journal-900">Activity</h3>
          <p className="text-xs text-journal-500">The last 90 days. What you write yourself is not listed, only what you delete.</p>
          {activity.items.length === 0 && <p className={TEXT}>Nothing yet.</p>}
          <ul className="divide-y divide-journal-100">
            {activity.items.map((item) => <ActivityItem key={item.id} item={item} busy={busy} onUndo={undo} />)}
          </ul>
          {activity.nextCursor && <button type="button" onClick={more} disabled={busy} className={QUIET}>Show older</button>}
        </section>
      )}
    </div>
  );
}

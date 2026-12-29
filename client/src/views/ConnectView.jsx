import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Plug } from 'lucide-react';
import AccessWarning from '../components/AccessWarning';
import { DARK, SOFT } from '../components/panelStyles';
import { API_BASE_URL } from '../lib/apiUrl';
import { lensTrack } from '../openlens';
import { api } from '../services/api';

const WRITE = 'journal:write';
const hostOf = (url) => (URL.canParse(url) ? new URL(url).host : '');
const isLocal = (host) => /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host);

// `/connect`: "Allow this application?". The address holds the application's request, signed by the
// server, which refuses it if anything was changed.
export default function ConnectView({ user }) {
  const [query] = useState(() => window.location.search.slice(1));
  const params = new URLSearchParams(query);
  const clientId = params.get('client_id');
  const scopes = (params.get('scope') ?? '').split(' ').filter(Boolean);
  const [client, setClient] = useState(null);
  const [canWrite, setCanWrite] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const signedIn = !!user;
  useEffect(() => {
    if (!signedIn || !clientId) return;
    fetch(`${API_BASE_URL}/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`, { credentials: 'include' })
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then(setClient)
      .catch(() => setError('This application is unknown. Start again from it.'));
  }, [signedIn, clientId]);

  if (!clientId || !params.has('sig')) return <Navigate to="/home" replace />;
  if (!user) return <Navigate to={`/login?${query}`} replace />;

  const answer = async (accept) => {
    setBusy(true);
    setError('');
    const scope = scopes.filter((s) => s !== WRITE || canWrite).join(' ');
    try {
      if (accept) await api.setExternalAccess({ enabled: true });
      const response = await fetch(`${API_BASE_URL}/api/auth/oauth2/consent`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accept, ...(accept && { scope }), oauth_query: query }),
      });
      const { url } = await response.json();
      if (!response.ok || !url) throw new Error();
      if (accept) lensTrack('app_connected');
      window.location.assign(url);
    } catch {
      setError('This request has expired. Start again from the application.');
      setBusy(false);
    }
  };

  // What the application says of itself is only a claim: the two addresses are facts.
  const from = hostOf(clientId);
  const back = hostOf(params.get('redirect_uri'));
  return (
    <div className="min-h-screen bg-journal-50 flex items-center justify-center p-4 text-journal-900">
      <main data-feature="external-access" className="bg-white w-full max-w-md rounded-2xl shadow-sm border border-journal-200 p-6 md:p-8 space-y-6">
        <h1 className="text-2xl font-serif font-bold flex items-center gap-3">
          <Plug size={24} className="text-journal-accent shrink-0" aria-hidden="true" /> Connect an application
        </h1>
        {client && (
          <>
            <p>
              <strong className="font-medium break-words">{client.client_name || from}</strong> asks to read your journal.
            </p>
            <dl className="bg-journal-50 rounded-lg p-4 text-sm space-y-2">
              <div className="flex gap-2"><dt className="text-journal-500">From</dt><dd className="break-all">{from}</dd></div>
              <div className="flex gap-2">
                <dt className="text-journal-500 whitespace-nowrap">Sends you back to</dt>
                <dd className="break-all">{isLocal(back) ? 'this computer' : back}</dd>
              </div>
            </dl>
            <AccessWarning />
            {scopes.includes(WRITE) && (
              <label className="flex items-center gap-3 text-sm min-h-11 cursor-pointer">
                <input type="checkbox" checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} className="w-5 h-5 shrink-0" />
                Let it add text to my entries too
              </label>
            )}
            <p className="text-sm text-journal-500">
              Continue only if you started this yourself. Allowing it turns on external access. You can disconnect it at any
              time: Settings, External access.
            </p>
            <div className="flex gap-3">
              <button type="button" onClick={() => answer(false)} disabled={busy} className={SOFT}>Refuse</button>
              <button type="button" onClick={() => answer(true)} disabled={busy} className={DARK}>Allow</button>
            </div>
          </>
        )}
        {error && <p role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600">{error}</p>}
      </main>
    </div>
  );
}

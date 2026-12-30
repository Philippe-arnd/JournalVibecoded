import { lazy, Suspense, useState, useEffect, useCallback, useRef } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from './contexts/AuthContext';
import { entryService } from './services/entryService';
import { authorizationUrl } from './utils/authorizationUrl';
import { getLocalDateStr } from './utils/date';
import LandingView from './views/LandingView';
import LoginView from './views/LoginView';
import { Loader2 } from 'lucide-react';

// The landing and login views stay in the main bundle (first paint of signed-out visitors),
// so they must not import framer-motion: it would come back into it (121 KB).
// Everything else is split out, so it is not parsed before the first render.
const loadHomeView = () => import('./views/HomeView');
const loadEntryCreationView = () => import('./views/EntryCreationView');
const HomeView = lazy(loadHomeView);
const EntryCreationView = lazy(loadEntryCreationView);
const PrivacyPolicyView = lazy(() => import('./views/PrivacyPolicyView'));
const TermsOfServiceView = lazy(() => import('./views/TermsOfServiceView'));
const ConnectView = lazy(() => import('./views/ConnectView'));
const UpdatePasswordView = lazy(() => import('./views/UpdatePasswordView'));

// A returning user lands straight on /home or /create: download that chunk while the session
// is being fetched, instead of after it (which would add a round trip to the LCP).
if (window.location.pathname === '/home') loadHomeView();
if (window.location.pathname === '/create') loadEntryCreationView();

// The timeline is not asked for again when it was loaded less than this long ago.
const RECENT_MS = 10_000;

function PageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-journal-50">
      <Loader2 className="animate-spin text-journal-900" size={40} />
    </div>
  );
}

function App() {
  const { user, loading: authLoading, passwordRecoveryMode } = useAuth();
  const [entries, setEntries] = useState([]);
  const [dataLoading, setDataLoading] = useState(false);
  // Read through a ref so loadData does not depend on `entries`: depending on entries.length
  // (or on the `user` object, which is a new reference on every session refetch) recreated
  // loadData after each load and re-triggered the effect below, i.e. 2-5 identical
  // GET /api/v1/sync (and full re-decryption) on every page load.
  const hasEntriesRef = useRef(false);
  // A call made while a load is in flight joins it instead of firing another GET /api/v1/sync
  // (App's initial load and AuthenticatedHome's refresh-on-mount otherwise run back to back).
  // After a write, pass { fresh: true }: the load then starts once the one in flight is done, so
  // a request issued before the write can neither be reused nor overwrite the fresh result.
  const inflightRef = useRef(null);
  // The cached timeline is shown on the first load only: later loads (e.g. right after a save)
  // must not flash an older local copy over what is already on screen.
  const cacheShownForRef = useRef(null);
  // When the last successful load ended, for { recent }: the home screen mounts after its script
  // has arrived, often once the first load is over, and used to ask for the same thing again.
  const loadedAtRef = useRef(0);
  const userId = user?.id;

  // Centralized Data Loading. Resolves with the up-to-date list, or null when it failed.
  const loadData = useCallback((background = false, { fresh = false, recent = false } = {}) => {
    if (!userId) return Promise.resolve(null);

    const fetchAndApply = async () => {
      if (!background && !hasEntriesRef.current) setDataLoading(true);
      try {
        // Cached timeline first (first load only), then only what changed on the server.
        const firstLoad = cacheShownForRef.current !== userId;
        cacheShownForRef.current = userId;
        const entryData = await entryService.syncEntries(userId, {
          onCached: firstLoad ? (cachedList) => {
            hasEntriesRef.current = cachedList.length > 0;
            setEntries(cachedList);
            setDataLoading(false);
          } : undefined,
        });
        hasEntriesRef.current = (entryData || []).length > 0;
        setEntries(entryData || []);
        loadedAtRef.current = Date.now();
        return entryData || [];
      } catch (error) {
        console.error('Error loading data:', error);
        return null;
      } finally {
        if (!background) setDataLoading(false);
      }
    };

    const current = inflightRef.current;
    if (current && !fresh) return current;
    if (recent && Date.now() - loadedAtRef.current < RECENT_MS) return Promise.resolve(null);
    const next = (current ? current.catch(() => {}) : Promise.resolve())
      .then(fetchAndApply)
      .finally(() => {
        if (inflightRef.current === next) inflightRef.current = null;
      });
    inflightRef.current = next;
    return next;
  }, [userId]);

  // Puts an entry the server just returned into the list right away, so the timeline shows it
  // without waiting for the full GET /api/v1/sync + decryption of every entry (2-3s on mobile).
  const upsertEntry = useCallback((entry) => {
    if (!entry?.entry_date) return;
    hasEntriesRef.current = true;
    setEntries(prev => [entry, ...prev.filter(e => e.entry_date !== entry.entry_date)]
      .sort((a, b) => b.entry_date.localeCompare(a.entry_date)));
  }, []);

  useEffect(() => {
    if (userId) {
      loadData();
    } else {
      hasEntriesRef.current = false;
      inflightRef.current = null;
      loadedAtRef.current = 0;
      setEntries([]);
    }
  }, [userId, loadData]);


  // Render Loading
  if (authLoading) {
    return <PageLoader />;
  }

  // Reset link opened (token in the URL): signed out or not, whoever forgot their password is
  // signed out most of the time.
  if (passwordRecoveryMode) {
    return (
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="*" element={<UpdatePasswordView />} />
        </Routes>
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<PageLoader />}>
    <Routes>
      {/* Public Routes */}
      <Route path="/" element={user ? <Navigate to="/home" replace /> : <LandingView />} />
      <Route path="/connect" element={<ConnectView user={user} />} />
      <Route path="/login" element={user ? <AfterSignIn /> : <LoginView mode="login" />} />
      <Route path="/signup" element={user ? <Navigate to="/home" replace /> : <LoginView mode="signup" />} />
      <Route path="/privacy" element={<PrivacyPolicyView />} />
      <Route path="/terms" element={<TermsOfServiceView />} />
      <Route path="/update-password" element={<InvalidResetLink />} />

      {/* Protected Routes */}
      <Route 
        path="/home" 
        element={
          user ? (
            <AuthenticatedHome 
              entries={entries} 
              refreshData={loadData} 
              loading={dataLoading} 
            />
          ) : (
            <Navigate to="/login" replace />
          )
        } 
      />
      <Route 
        path="/create" 
        element={
          user ? (
            <AuthenticatedCreate entries={entries} onDataUpdate={loadData} onEntrySaved={upsertEntry} />
          ) : (
            <Navigate to="/login" replace />
          )
        } 
      />
    </Routes>
    </Suspense>
  );
}

// An application is waiting to be connected: go on with that, not to the timeline.
function AfterSignIn() {
  const next = authorizationUrl(useLocation().search);
  useEffect(() => { if (next) window.location.replace(next); }, [next]);
  return next ? <PageLoader /> : <Navigate to="/home" replace />;
}

// /update-password without a token (with one, App shows the form before the routes): better-auth
// adds ?error= when the link has expired or was already used.
function InvalidResetLink() {
  const { search } = useLocation();
  return <Navigate to="/login" replace state={{ resetLinkError: new URLSearchParams(search).has('error') }} />;
}

// Component for authenticated home route
function AuthenticatedHome({ entries, refreshData, loading }) {
  const navigate = useNavigate();

  // Refresh data in background on mount, unless it has just been loaded
  useEffect(() => {
    refreshData(true, { recent: true });
  }, [refreshData]);

  const handleStartNew = (options = {}) => {
    const { entry_date } = options;

    // Store entry data in navigation state
    if (entry_date) {
      const existingEntry = entries.find(e => e.entry_date === entry_date);
      navigate('/create', { state: { entry: existingEntry || { entry_date } } });
    } else {
      const today = getLocalDateStr();
      const todayEntry = entries.find(e => e.entry_date === today);
      navigate('/create', { state: { entry: todayEntry || { entry_date: today } } });
    }
  };

  const handleEditEntry = (entry) => {
    navigate('/create', { state: { entry } });
  };

  const handleDeleteEntry = async (date) => {
    if (window.confirm('Delete this day and its recordings? For 30 days you can bring it back from Settings, Recently deleted.')) {
      try {
        await entryService.deleteEntry(date);
        await refreshData(true, { fresh: true });
      } catch (error) {
        console.error('Failed to delete:', error);
        alert('Failed to delete entry: ' + error.message);
      }
    }
  };

  // Only show full screen loader if we have NO data and are loading
  if (loading && entries.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-journal-50">
        <Loader2 className="animate-spin text-journal-900" size={40} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-journal-50 font-sans text-journal-900">
      <HomeView
        entries={entries}
        onStartNew={handleStartNew}
        onEdit={handleEditEntry}
        onDelete={handleDeleteEntry}
        onChanged={() => refreshData(true, { fresh: true })}
      />
    </div>
  );
}

// Opening waits at most this long for the server's version of the entry.
const OPEN_TIMEOUT_MS = 8000;

// Component for authenticated create route
function AuthenticatedCreate({ entries, onDataUpdate, onEntrySaved }) {
  const navigate = useNavigate();
  const location = useLocation();
  // The entry in the navigation state is only a pointer to a day: the browser keeps that state
  // across reloads, so its text can be older than what was saved since (typically a phone that
  // killed the tab), and editing it would overwrite the newer text. Load the day's entry first,
  // and fix it once: later list refreshes must not remount the editor.
  const [initialEntry, setInitialEntry] = useState(null);
  const entriesRef = useRef(entries);
  useEffect(() => { entriesRef.current = entries; }, [entries]);

  useEffect(() => {
    let cancelled = false;
    const requested = location.state?.entry;
    const date = requested?.entry_date || getLocalDateStr();
    const open = (list) => {
      if (cancelled) return;
      const known = (list || entriesRef.current).find(e => e.entry_date === date);
      // Without an answer from the server, the navigation state is still better than nothing.
      setInitialEntry(prev => prev || known || (!list && requested) || { entry_date: date });
    };
    const timer = setTimeout(() => open(null), OPEN_TIMEOUT_MS);
    entryService.pendingSaves()
      .then((waited) => onDataUpdate(true, { fresh: waited }))
      .then(open);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLeave = (savedEntry) => {
    if (savedEntry) {
      onEntrySaved(savedEntry); // shown on the timeline immediately
      onDataUpdate(true, { fresh: true }); // then reconciled with the server in the background
    }
    navigate('/home');
  };

  if (!initialEntry) return <PageLoader />;

  return (
    <div className="min-h-screen bg-journal-50 font-sans text-journal-900">
      <EntryCreationView
        initialEntry={initialEntry}
        onFinish={handleLeave}
        onClose={handleLeave}
        onLateSave={onEntrySaved}
      />
    </div>
  );
}

export default App;
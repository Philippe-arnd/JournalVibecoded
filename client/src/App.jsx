import { lazy, Suspense, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from './contexts/AuthContext';
import { entryService } from './services/entryService';
import LandingView from './views/LandingView';
import LoginView from './views/LoginView';
import { Loader2 } from 'lucide-react';

// The landing and login views stay in the main bundle (first paint of signed-out visitors).
// Everything else is split out, so it is not parsed before the first render.
const loadHomeView = () => import('./views/HomeView');
const loadEntryCreationView = () => import('./views/EntryCreationView');
const HomeView = lazy(loadHomeView);
const EntryCreationView = lazy(loadEntryCreationView);
const PrivacyPolicyView = lazy(() => import('./views/PrivacyPolicyView'));
const TermsOfServiceView = lazy(() => import('./views/TermsOfServiceView'));
const UpdatePasswordView = lazy(() => import('./views/UpdatePasswordView'));

// A returning user lands straight on /home or /create: download that chunk while the session
// is being fetched, instead of after it (which would add a round trip to the LCP).
if (window.location.pathname === '/home') loadHomeView();
if (window.location.pathname === '/create') loadEntryCreationView();

function PageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-journal-50">
      <Loader2 className="animate-spin text-journal-900" size={40} />
    </div>
  );
}

// Helper to calculate streak from entries
function calculateStreak(entries) {
  if (!entries || entries.length === 0) return 0;

  // Entries are sorted by date desc
  const today = new Date().toISOString().split('T')[0];
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = yesterdayDate.toISOString().split('T')[0];
  
  const latestEntry = entries[0];
  if (!latestEntry) return 0;
  
  const latestDate = latestEntry.entry_date;
  
  // If latest entry is not today or yesterday, streak is broken
  if (latestDate !== today && latestDate !== yesterday) {
      return 0;
  }
  
  let currentStreak = 1;
  let currentDate = new Date(latestDate);
  
  for (let i = 1; i < entries.length; i++) {
      currentDate.setDate(currentDate.getDate() - 1);
      const expectedDateStr = currentDate.toISOString().split('T')[0];
      
      if (entries[i].entry_date === expectedDateStr) {
          currentStreak++;
      } else {
          break;
      }
  }
  
  return currentStreak;
}

function App() {
  const { user, loading: authLoading, passwordRecoveryMode } = useAuth();
  const [entries, setEntries] = useState([]);
  const streak = useMemo(() => calculateStreak(entries), [entries]);
  const [dataLoading, setDataLoading] = useState(false);
  // Read through a ref so loadData does not depend on `entries`: depending on entries.length
  // (or on the `user` object, which is a new reference on every session refetch) recreated
  // loadData after each load and re-triggered the effect below, i.e. 2-5 identical
  // GET /api/entries (and full re-decryption) on every page load.
  const hasEntriesRef = useRef(false);
  // A call made while a load is in flight joins it instead of firing another GET /api/entries
  // (App's initial load and AuthenticatedHome's refresh-on-mount otherwise run back to back).
  // After a write, pass { fresh: true }: the load then starts once the one in flight is done, so
  // a request issued before the write can neither be reused nor overwrite the fresh result.
  const inflightRef = useRef(null);
  // The cached timeline is shown on the first load only: later loads (e.g. right after a save)
  // must not flash an older local copy over what is already on screen.
  const cacheShownForRef = useRef(null);
  const userId = user?.id;

  // Centralized Data Loading
  const loadData = useCallback((background = false, { fresh = false } = {}) => {
    if (!userId) return Promise.resolve();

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
      } catch (error) {
        console.error('Error loading data:', error);
      } finally {
        if (!background) setDataLoading(false);
      }
    };

    const current = inflightRef.current;
    if (current && !fresh) return current;
    const next = (current ? current.catch(() => {}) : Promise.resolve())
      .then(fetchAndApply)
      .finally(() => {
        if (inflightRef.current === next) inflightRef.current = null;
      });
    inflightRef.current = next;
    return next;
  }, [userId]);

  // Puts an entry the server just returned into the list right away, so the timeline shows it
  // without waiting for the full GET /api/entries + decryption of every entry (2-3s on mobile).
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
      setEntries([]);
    }
  }, [userId, loadData]);


  // Render Loading
  if (authLoading) {
    return <PageLoader />;
  }

  // Force password update if in recovery mode
  if (user && passwordRecoveryMode) {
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
      <Route path="/login" element={user ? <Navigate to="/home" replace /> : <LoginView mode="login" />} />
      <Route path="/signup" element={user ? <Navigate to="/home" replace /> : <LoginView mode="signup" />} />
      <Route path="/privacy" element={<PrivacyPolicyView />} />
      <Route path="/terms" element={<TermsOfServiceView />} />
      <Route path="/update-password" element={user ? <UpdatePasswordView /> : <Navigate to="/login" replace />} />

      {/* Protected Routes */}
      <Route 
        path="/home" 
        element={
          user ? (
            <AuthenticatedHome 
              entries={entries} 
              streak={streak} 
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
            <AuthenticatedCreate onDataUpdate={loadData} onEntrySaved={upsertEntry} />
          ) : (
            <Navigate to="/login" replace />
          )
        } 
      />
    </Routes>
    </Suspense>
  );
}

// Component for authenticated home route
function AuthenticatedHome({ entries, streak, refreshData, loading }) {
  const navigate = useNavigate();

  // Refresh data in background on mount
  useEffect(() => {
    refreshData(true);
  }, [refreshData]);

  const handleStartNew = (options = {}) => {
    const { entry_date } = options;

    // Store entry data in navigation state
    if (entry_date) {
      const existingEntry = entries.find(e => e.entry_date === entry_date);
      navigate('/create', { state: { entry: existingEntry || { entry_date } } });
    } else {
      const today = new Date().toISOString().split('T')[0];
      const todayEntry = entries.find(e => e.entry_date === today);
      navigate('/create', { state: { entry: todayEntry || null } });
    }
  };

  const handleEditEntry = (entry) => {
    navigate('/create', { state: { entry } });
  };

  const handleDeleteEntry = async (id) => {
    if (window.confirm('Are you sure you want to delete this entry?')) {
      try {
        await entryService.deleteEntry(id);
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
        streak={streak}
        onStartNew={handleStartNew}
        onEdit={handleEditEntry}
        onDelete={handleDeleteEntry}
      />
    </div>
  );
}

// Component for authenticated create route
function AuthenticatedCreate({ onDataUpdate, onEntrySaved }) {
  const navigate = useNavigate();
  const location = useLocation();
  const selectedEntry = location.state?.entry;

  const handleEntryFinish = (savedEntry) => {
    onEntrySaved(savedEntry); // shown on the timeline immediately
    onDataUpdate(true, { fresh: true }); // then reconciled with the server in the background
    navigate('/home');
  };

  const handleClose = () => {
    navigate('/home');
  };

  return (
    <div className="min-h-screen bg-journal-50 font-sans text-journal-900">
      <EntryCreationView
        key={selectedEntry?.id || 'new'}
        initialEntry={selectedEntry}
        onFinish={handleEntryFinish}
        onClose={handleClose}
      />
    </div>
  );
}

export default App;
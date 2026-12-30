import { Plus, ChevronDown, Trash2, Edit2, Calendar as CalendarIcon, List, Settings, LogOut, Lock, X, ChevronLeft, ChevronRight, Sparkles, Loader2, Snowflake, Mic, Play, Square, Download, Archive, Plug } from 'lucide-react';
import { TRANSCRIPTION_LANGUAGES, getTranscriptionLanguage, setTranscriptionLanguage } from '../utils/transcriptionLanguage';
import { motion, AnimatePresence } from 'framer-motion';
import { useEffect, useRef, useState, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Flame } from 'lucide-react';
import { Link } from 'react-router-dom';
import DOMPurify from 'dompurify';
import { SOURCE_URL } from '../source';
import Logo from '../components/Logo';
import DailysInsights from './DailysInsights';
import PasswordInput from '../components/PasswordInput';
import DataPanel from '../components/DataPanel';
import DictationStatus from '../components/DictationStatus';
import ExternalAccessPanel from '../components/ExternalAccessPanel';
import TrashPanel from '../components/TrashPanel';
import PasswordConfirmation from '../components/PasswordConfirmation';
import { lensTrack } from '../openlens';
import { useInstallApp } from '../utils/useInstallApp';
import { loadSectionAudio, unlockAudioElement } from '../services/audioService';
import { getLocalDateStr } from '../utils/date';
import { streakOf } from '../utils/streak';

const DETAIL_SECTIONS = [
  ['Professional', 'professional_recap'],
  ['Personal', 'personal_recap'],
  ['Learning', 'learning_reflections'],
  ['Gratitude', 'gratitude'],
];

export default function HomeView({ onStartNew, entries, onEdit, onDelete, onChanged }) {
  const { signOut } = useAuth();
  const [viewMode, setViewMode] = useState('timeline');
  const [showSettings, setShowSettings] = useState(false);
  const [showDateSelection, setShowDateSelection] = useState(false);

  const { days: streakCount, atRisk: isAtRisk } = useMemo(
    () => streakOf(new Set(entries.map((e) => e.entry_date)), getLocalDateStr()),
    [entries],
  );

  const handleStartNewClick = () => {
    const todayStr = getLocalDateStr(new Date());
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = getLocalDateStr(yesterday);
    
    const hasYesterday = entries.some(e => e?.entry_date?.split('T')[0] === yesterdayStr);
    const hasToday = entries.some(e => e?.entry_date?.split('T')[0] === todayStr);

    if (hasToday) {
      onStartNew();
      return;
    }
    
    if (!hasYesterday) {
      setShowDateSelection(true);
    } else {
      onStartNew();
    }
  };

  const handleDateSelect = (date) => {
    setShowDateSelection(false);
    onStartNew({ entry_date: date });
  };
  

  return (
    <div className="min-h-screen bg-journal-50 pb-32 relative font-sans">
      <header className="px-6 pt-12 pb-8 flex justify-between items-start max-w-2xl mx-auto w-full">
        <div>
          <div className="flex items-center gap-3">
            <Logo size={32} />
            <h1 className="text-3xl font-serif font-medium text-journal-900">My Journal</h1>
          </div>
          
          <div className="flex items-center gap-2 mt-2 flex-nowrap min-w-0">
            <p className="text-journal-500 text-sm sm:text-base md:text-lg font-light whitespace-nowrap overflow-hidden text-ellipsis min-w-0">
              Consistency is the key.
            </p>
            
            {/* Streak Badge */}
            {streakCount > 0 && (
              <div className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1 rounded-full border shadow-sm animate-in fade-in slide-in-from-left-4 duration-700 whitespace-nowrap ${
                isAtRisk 
                  ? 'bg-blue-50 text-blue-700 border-blue-100' 
                  : 'bg-orange-100 text-orange-800 border-orange-200'
              }`}>
                {isAtRisk ? (
                  <Snowflake size={16} strokeWidth={2.5} className="animate-pulse" />
                ) : (
                  <Flame size={16} fill="currentColor" strokeWidth={1} />
                )}
                <span className="text-sm font-bold">{streakCount} Day{streakCount > 1 ? 's' : ''}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button 
            onClick={() => setViewMode('calendar')}  data-feature="calendar"
            aria-label="Calendar"
            className={`p-2 rounded-full transition-colors ${viewMode === 'calendar' ? 'text-journal-900 bg-journal-100' : 'text-journal-400 hover:text-journal-600 hover:bg-journal-100'}`}
          >
            <CalendarIcon size={24} strokeWidth={1.5} />
          </button>
          <button 
            onClick={() => setShowSettings(true)}
            aria-label="Settings"
            className="text-journal-400 hover:text-journal-600 p-2 rounded-full hover:bg-journal-100 transition-colors"
          >
            <Settings size={24} strokeWidth={1.5} />
          </button>
        </div>
      </header>

      {/* View Switcher */}
      <div className="px-6 mb-12 flex justify-center sticky top-6 z-30">
        <div className="bg-white/90 backdrop-blur-md p-1 rounded-2xl shadow-sm border border-journal-100 flex gap-1">
          <button
            onClick={() => setViewMode('timeline')} data-feature="timeline"
            className={`px-5 py-2 rounded-xl flex items-center gap-2 text-sm font-medium transition-all ${
              viewMode === 'timeline' 
                ? 'bg-journal-900 text-white shadow-md' 
                : 'text-journal-500 hover:text-journal-900 hover:bg-journal-50'
            }`}
          >
            <List size={16} strokeWidth={2} /> Timeline
          </button>
          <button
            onClick={() => setViewMode('insights')} data-feature="insights"
            className={`px-5 py-2 rounded-xl flex items-center gap-2 text-sm font-medium transition-all ${
              viewMode === 'insights' 
                ? 'bg-journal-900 text-white shadow-md' 
                : 'text-journal-500 hover:text-journal-900 hover:bg-journal-50'
            }`}
          >
            <Sparkles size={16} strokeWidth={2} /> Insights
          </button>
        </div>
      </div>

      <div className="px-4 md:px-6">
        {viewMode === 'timeline' ? (
          <TimelineView 
            entries={entries} 
            onStartNew={handleStartNewClick} 
            onEdit={onEdit} 
            onDelete={onDelete} 
          />
        ) : viewMode === 'calendar' ? (
          <CalendarView 
            entries={entries} 
            onStartNew={onStartNew} 
            onEdit={onEdit} 
            onDelete={onDelete} 
          />
        ) : (
          <DailysInsights />
        )}
      </div>

      <AnimatePresence>
        {showSettings && (
          <SettingsModal
            onClose={() => setShowSettings(false)}
            onChanged={onChanged}
            onSignOut={async () => {
              try {
                await signOut();
              } catch {
                // Ignore errors during sign out
              }
              localStorage.clear();
              window.location.href = '/';
            }}
          />
        )}
        {showDateSelection && (
          <DateSelectionModal onClose={() => setShowDateSelection(false)} onSelect={handleDateSelect} />
        )}
      </AnimatePresence>
    </div>
  );
}

// Weeks drawn at first, then added each time the end comes near: a year of cards at once took
// seconds to draw on a slow phone.
const WEEKS_STEP = 6;

function TimelineView({ entries, onStartNew, onEdit, onDelete }) {
  const [weeksShown, setWeeksShown] = useState(WEEKS_STEP);
  const moreRef = useRef(null);
  // 1. Grouping Logic
  const groupedEntries = useMemo(() => entries.reduce((groups, entry) => {
    const date = new Date(`${entry.entry_date}T00:00:00`); // local midnight, not UTC
    const day = date.getDay();
    // Calculate Monday of the week
    const diff = date.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(date.setDate(diff));
    const weekKey = getLocalDateStr(monday);
    
    // Create label (e.g., "Jan 12 - Jan 18")
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    const label = `${monday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} - ${sunday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;

    if (!groups[weekKey]) {
      groups[weekKey] = { label, entries: [] };
    }
    groups[weekKey].entries.push(entry);
    return groups;
  }, {}), [entries]);

  // Sort weeks descending (newest first)
  const sortedWeeks = Object.keys(groupedEntries).sort((a, b) => new Date(b) - new Date(a));
  const hasMore = sortedWeeks.length > weeksShown;
  const showMore = () => setWeeksShown((n) => n + WEEKS_STEP);

  // Observed again after each step, so that a tall screen keeps filling up.
  useEffect(() => {
    if (!hasMore || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([end]) => { if (end.isIntersecting) showMore(); }, { rootMargin: '1200px' });
    observer.observe(moreRef.current);
    return () => observer.disconnect();
  }, [hasMore, weeksShown]);

  return (
    <div className="max-w-xl mx-auto relative pb-20">
      {/* Continuous Spine Line */}
      <div className="absolute left-1/2 top-0 bottom-0 w-px bg-journal-200/60 -translate-x-1/2" />

      <div className="space-y-10 relative z-10">
        {/* Add Button */}
        <div className="flex justify-center mb-12">
          <button 
            onClick={onStartNew} data-feature="write-entry"
            aria-label="Write today's entry"
            className="bg-journal-900 text-white w-16 h-16 rounded-full shadow-xl shadow-journal-900/20 flex items-center justify-center hover:scale-105 active:scale-95 transition-all group border-[3px] border-journal-50 z-20"
          >
            <Plus size={32} strokeWidth={1.5} className="group-hover:rotate-90 transition-transform duration-300" />
          </button>
        </div>

        {/* Render Week Groups */}
        {sortedWeeks.slice(0, weeksShown).map((weekKey) => {
          const group = groupedEntries[weekKey];
          return (
            <div key={weekKey} className="w-full">
              {/* Week Header (Sticky visual anchor) */}
              <div className="flex justify-center mb-6">
                <div className="bg-journal-50 border border-journal-200 px-4 py-1.5 rounded-full flex items-center gap-3 shadow-sm z-20">
                  <span className="text-xs font-bold text-journal-400 uppercase tracking-widest">
                    {group.label}
                  </span>
                  <span className="w-px h-3 bg-journal-200" />
                  <span className="text-[10px] font-bold bg-white text-journal-900 px-2 py-0.5 rounded-full border border-journal-100">
                    {group.entries.length} Entries
                  </span>
                </div>
              </div>

              {/* Stacked Cards for this Week */}
              <div className="space-y-3">
                {group.entries.map((entry) => (
                  <TimelineCard 
                    key={entry.id} 
                    entry={entry} 
                    onEdit={onEdit} 
                    onDelete={onDelete} 
                  />
                ))}
              </div>
            </div>
          );
        })}

        {/* Comes into view by itself; a button for the keyboard and screen readers */}
        {hasMore && (
          <div ref={moreRef} className="flex justify-center">
            <button onClick={showMore} className="relative z-20 min-h-11 bg-journal-50 border border-journal-200 px-5 rounded-full text-sm font-medium text-journal-600">
              Show earlier weeks
            </button>
          </div>
        )}

        {entries.length === 0 && (
          <div className="text-center py-12 z-20 relative bg-white/50 backdrop-blur-sm rounded-3xl border border-journal-100 mx-4">
            <p className="text-journal-400 font-light">No entries yet.</p>
            <p className="text-journal-300 text-sm mt-1">Tap the + button to start writing.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function CalendarView({ entries, onStartNew, onEdit, onDelete }) {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(null);

  const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  const firstDayOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay();

  const prevMonth = () => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
    setSelectedDate(null);
  };
  const nextMonth = () => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));
    setSelectedDate(null);
  };

  const monthEntries = entries.filter(entry => {
    const entryDate = entry.entry_date; // YYYY-MM-DD
    const currentMonthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
    return typeof entryDate === 'string' && entryDate.startsWith(currentMonthStr);
  });

  const entriesByDay = monthEntries.reduce((acc, entry) => {
    const day = parseInt(entry.entry_date.split('-')[2], 10);
    acc[day] = entry;
    return acc;
  }, {});

  const selectedEntry = selectedDate ? entriesByDay[selectedDate.getDate()] : null;

  const handleDayClick = (day) => {
    const newDate = new Date(currentDate.getFullYear(), currentDate.getMonth(), day);
    setSelectedDate(newDate);
    lensTrack('day_opened');
  };

  return (
    <div className="max-w-xl mx-auto pb-20">
      <div className="flex items-center justify-between mb-8 px-2">
        <h2 className="text-2xl font-serif font-medium text-journal-900">
          {currentDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
        </h2>
        <div className="flex gap-2">
          <button onClick={prevMonth} aria-label="Previous month" className="p-2 hover:bg-journal-100 rounded-full text-journal-500 transition-colors">
            <ChevronLeft size={20} />
          </button>
          <button onClick={nextMonth} aria-label="Next month" className="p-2 hover:bg-journal-100 rounded-full text-journal-500 transition-colors">
            <ChevronRight size={20} />
          </button>
        </div>
      </div>

      <div className="bg-white rounded-3xl p-6 shadow-sm border border-journal-100 mb-8">
        <div className="grid grid-cols-7 mb-4">
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => (
            <div key={d} className="text-center text-xs font-bold text-journal-300 uppercase tracking-wider">{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-4 gap-x-2">
          {Array.from({ length: firstDayOfMonth }).map((_, i) => (
            <div key={`empty-${i}`} />
          ))}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const day = i + 1;
            const entry = entriesByDay[day];
            const isToday = new Date().getDate() === day && 
                           new Date().getMonth() === currentDate.getMonth() && 
                           new Date().getFullYear() === currentDate.getFullYear();
            const isSelected = selectedDate?.getDate() === day;
            
            return (
              <div key={day} className="flex flex-col items-center gap-1">
                <button
                  onClick={() => handleDayClick(day)}
                  className={`
                    w-10 h-10 rounded-full flex items-center justify-center text-sm font-medium transition-all relative
                    ${isSelected ? 'bg-journal-900 text-white scale-110 shadow-lg z-10' : isToday ? 'border-2 border-journal-900 text-journal-900' : 'text-journal-700 hover:bg-journal-50'}
                  `}
                >
                  {day}
                  {entry && (
                    <div className={`absolute -bottom-1 w-1.5 h-1.5 rounded-full bg-emerald-500`} />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-4">
        {selectedDate ? (
          <div className="animate-in fade-in slide-in-from-top-2 duration-300">
            <div className="flex items-center justify-between px-2 mb-4">
              <h3 className="text-xs font-bold text-journal-400 uppercase tracking-widest">
                {selectedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
              </h3>
            </div>
            
            {selectedEntry ? (
              <TimelineCard key={selectedEntry.id} entry={selectedEntry} onEdit={onEdit} onDelete={onDelete} />
            ) : (
              <div className="bg-white rounded-3xl p-12 border border-journal-100 border-dashed text-center flex flex-col items-center">
                <p className="text-journal-400 mb-8 font-light">No entry for this day.</p>
                <button 
                  onClick={() => onStartNew({ entry_date: getLocalDateStr(selectedDate) })} data-feature="write-entry"
                  aria-label="Write an entry for this day"
                  className="bg-journal-900 text-white w-16 h-16 rounded-full shadow-xl shadow-journal-900/20 flex items-center justify-center hover:scale-105 active:scale-95 transition-all group border-[3px] border-white z-20"
                >
                  <Plus size={32} strokeWidth={1.5} className="group-hover:rotate-90 transition-transform duration-300" />
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="text-center py-12">
            <p className="text-journal-400 font-light">Select a day to view or create an entry.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function TimelineCard({ entry, onEdit, onDelete }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const dateObj = new Date(`${entry.entry_date}T00:00:00`);
  const day = dateObj.getDate();
  const month = dateObj.toLocaleDateString('en-US', { month: 'short' });
  const weekday = dateObj.toLocaleDateString('en-US', { weekday: 'long' });

  return (
    <motion.div 
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="w-full relative z-20"
    >
      <motion.div 
        layout
        className={`w-full bg-white rounded-2xl border border-journal-100 shadow-sm hover:shadow-md transition-all overflow-hidden ${
          isExpanded ? 'ring-1 ring-journal-900/5 my-4' : ''
        }`}
      >
        <div 
          className="p-5 cursor-pointer"
          onClick={() => {
            if (!isExpanded) lensTrack('entry_opened');
            setIsExpanded(!isExpanded);
          }}
        >
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-4">
              {/* Date Block */}
              <div className="flex flex-col items-center justify-center w-12 h-12 bg-journal-50 rounded-xl border border-journal-100 text-journal-900">
                <span className="text-[10px] font-bold uppercase text-journal-400 leading-none mb-0.5">{month}</span>
                <span className="text-lg font-serif font-bold leading-none">{day}</span>
              </div>

              <div>
                <h3 className="font-serif font-medium text-lg text-journal-900">
                   {weekday}
                </h3>
              </div>
            </div>

            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-journal-300 transition-transform duration-300 ${isExpanded ? 'rotate-180 text-journal-900 bg-journal-50' : ''}`}>
              <ChevronDown size={20} strokeWidth={1.5} />
            </div>
          </div>
        </div>

        <AnimatePresence>
          {isExpanded && (
            <motion.div 
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="border-t border-journal-50"
            >
              <div className="p-6 space-y-8">
                {DETAIL_SECTIONS.map(([title, field]) => (
                  <SectionDetail key={field} title={title} content={entry[field]} entryDate={entry.entry_date} audioField={`${field}_audio`} hasAudio={entry.audio_sections?.includes(`${field}_audio`)} />
                ))}
                
                <div className="flex justify-end gap-2 pt-6 border-t border-journal-50">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(entry.id);
                    }}
                    className="flex items-center gap-2 px-3 py-1.5 text-red-700 hover:text-red-800 hover:bg-red-50 rounded-lg transition-colors text-sm font-medium"
                  >
                    <Trash2 size={16} strokeWidth={1.5} /> Delete
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit(entry);
                    }}
                    className="flex items-center gap-2 px-3 py-1.5 text-journal-500 hover:text-journal-900 hover:bg-journal-50 rounded-lg transition-colors text-sm font-medium"
                  >
                    <Edit2 size={16} strokeWidth={1.5} /> Edit
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}

const PANEL_TITLES = { settings: 'Settings', password: 'Change Password', data: 'Your data', trash: 'Recently deleted', access: 'External access' };

function SettingsModal({ onClose, onSignOut, onChanged }) {
  const { changePassword } = useAuth();
  const { canInstall, install: installApp } = useInstallApp();
  const [panel, setPanel] = useState('settings');
  const [transcriptionLanguage, setTranscriptionLanguageState] = useState(getTranscriptionLanguage);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  // Calculate password strength for validation
  const calculatePasswordStrength = (pwd) => {
    let score = 0;
    if (pwd.length >= 8) score++;
    if (/[A-Z]/.test(pwd)) score++;
    if (/[a-z]/.test(pwd)) score++;
    if (/\d/.test(pwd)) score++;
    if (/[!@#$%^&*(),.?":{}|<>]/.test(pwd)) score++;
    return Math.min(score, 4);
  };

  const passwordStrength = calculatePasswordStrength(newPassword);
  const passwordsMatch = newPassword === confirmNewPassword && confirmNewPassword.length > 0;
  const isPasswordValid = passwordStrength >= 2; // Fair or Strong
  const isFormValid = currentPassword && passwordsMatch && isPasswordValid;

  const handlePasswordUpdate = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess(false);
    setLoading(true);

    try {
      // Validate before submission
      if (!passwordsMatch) {
        setError('New passwords do not match');
        setLoading(false);
        return;
      }
      if (passwordStrength < 2) {
        setError('New password is not strong enough');
        setLoading(false);
        return;
      }
      if (newPassword === currentPassword) {
        setError('New password must be different from current password');
        setLoading(false);
        return;
      }

      // Verify current password and update to new password
      const { error: updateError } = await changePassword(currentPassword, newPassword);

      if (updateError) {
        setError(updateError.message);
      } else {
        setSuccess(true);
        // Close modal after showing success message
        setTimeout(() => {
          setCurrentPassword('');
          setNewPassword('');
          setConfirmNewPassword('');
          setPanel('settings');
          setSuccess(false);
          onClose();
        }, 1500);
      }
    } catch {
      setError('Failed to update password. Please try again.');
    }
    setLoading(false);
  };

  const handlePasswordChangeCancel = () => {
    setPanel('settings');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setError('');
    setSuccess(false);
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 bg-journal-900/20 backdrop-blur-sm z-50 flex items-center justify-center p-6"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        className="bg-white rounded-2xl shadow-xl w-full max-w-sm max-h-full flex flex-col overflow-hidden border border-white/50"
        onClick={e => e.stopPropagation()}
      >
        <div className="p-6 border-b border-journal-50 flex justify-between items-center">
          <h2 className="text-lg font-serif font-medium text-journal-900">
            {PANEL_TITLES[panel]}
          </h2>
          <button onClick={onClose} aria-label="Close" className="-m-3 p-3 text-journal-400 hover:text-journal-600">
            <X size={20} strokeWidth={1.5} />
          </button>
        </div>

        <div className="p-6 space-y-6 overflow-y-auto">
          {panel === 'data' ? (
            <DataPanel onImported={onChanged} />
          ) : panel === 'trash' ? (
            <TrashPanel onChanged={onChanged} />
          ) : panel === 'access' ? (
            <ExternalAccessPanel onChanged={onChanged} />
          ) : panel === 'password' ? (
            // Password Change Form
            <form onSubmit={handlePasswordUpdate} className="space-y-4">
              <PasswordInput
                label="Current Password"
                value={currentPassword}
                onChange={setCurrentPassword}
                showStrength={false}
                showRequirements={false}
                autoComplete="current-password"
              />

              <PasswordConfirmation
                password={newPassword}
                confirmPassword={confirmNewPassword}
                onPasswordChange={setNewPassword}
                onConfirmPasswordChange={setConfirmNewPassword}
                showStrength={true}
              />

              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                  {error}
                </div>
              )}

              {success && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-700">
                  ✓ Password updated successfully
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="submit"
                  disabled={loading || !isFormValid}
                  className="flex-1 bg-journal-900 text-white p-2 rounded-lg text-sm font-medium hover:bg-black transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Updating...
                    </>
                  ) : (
                    'Update Password'
                  )}
                </button>
                <button
                  type="button"
                  onClick={handlePasswordChangeCancel}
                  className="flex-1 bg-journal-50 text-journal-900 p-2 rounded-lg text-sm font-medium hover:bg-journal-100 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            // Settings Menu
            <>
              <div>
                <h3 className="text-xs font-bold text-journal-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Mic size={14} /> Voice
                </h3>
                <label htmlFor="transcription-language" className="block text-sm text-journal-900 mb-2">
                  Transcription language
                </label>
                <div className="relative">
                  <select
                    id="transcription-language"
                    value={transcriptionLanguage}
                    onChange={(e) => {
                      setTranscriptionLanguageState(e.target.value);
                      setTranscriptionLanguage(e.target.value);
                    }}
                    className="w-full appearance-none bg-journal-50 hover:bg-journal-100 text-journal-900
                      p-3 pr-10 rounded-lg text-sm font-medium transition-colors cursor-pointer
                      focus:outline-none focus:ring-2 focus:ring-journal-500/40"
                  >
                    {TRANSCRIPTION_LANGUAGES.map((entry) => (
                      <option key={entry.code} value={entry.code}>{entry.label}</option>
                    ))}
                  </select>
                  <ChevronDown
                    size={16}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-journal-500 pointer-events-none"
                  />
                </div>
                <DictationStatus language={transcriptionLanguage} />
              </div>

              {canInstall && (
                <div className="pt-6 border-t border-journal-50">
                  <h3 className="text-xs font-bold text-journal-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <Download size={14} /> App
                  </h3>
                  <button
                    type="button"
                    onClick={installApp}
                    data-feature="install-app"
                    className="w-full bg-journal-50 hover:bg-journal-100 text-journal-900 p-3 rounded-lg text-sm font-medium transition-colors"
                  >
                    Install Journal as an app
                  </button>
                </div>
              )}

              <div className="pt-6 border-t border-journal-50">
                <h3 className="text-xs font-bold text-journal-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Archive size={14} /> Your data
                </h3>
                <button
                  type="button"
                  onClick={() => setPanel('data')}
                  className="w-full bg-journal-50 hover:bg-journal-100 text-journal-900 p-3 rounded-lg text-sm font-medium transition-colors"
                >
                  Export, import or delete
                </button>
                <button
                  type="button"
                  onClick={() => setPanel('trash')}
                  data-feature="trash"
                  className="mt-2 w-full bg-journal-50 hover:bg-journal-100 text-journal-900 p-3 rounded-lg text-sm font-medium transition-colors"
                >
                  Recently deleted
                </button>
              </div>

              <div className="pt-6 border-t border-journal-50">
                <h3 className="text-xs font-bold text-journal-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Plug size={14} /> External access
                </h3>
                <button
                  type="button"
                  onClick={() => setPanel('access')}
                  data-feature="external-access"
                  className="w-full bg-journal-50 hover:bg-journal-100 text-journal-900 p-3 rounded-lg text-sm font-medium transition-colors"
                >
                  Connect an app or an AI agent
                </button>
              </div>

              <div className="pt-6 border-t border-journal-50">
                <h3 className="text-xs font-bold text-journal-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Lock size={14} /> Security
                </h3>
                <button
                  onClick={() => setPanel('password')}
                  className="w-full bg-journal-50 hover:bg-journal-100 text-journal-900 p-3 rounded-lg text-sm font-medium transition-colors"
                >
                  Change Password
                </button>
              </div>

              <div className="pt-6 border-t border-journal-50">
                <button
                  type="button"
                  onClick={onSignOut}
                  className="w-full flex items-center justify-center gap-2 text-red-700 hover:bg-red-50 p-3 rounded-lg transition-colors font-medium text-sm"
                >
                  <LogOut size={16} /> Sign Out
                </button>
                <p className="mt-4 text-center text-xs text-journal-500">
                  <Link to="/privacy" className="inline-block p-2 underline">Privacy</Link>
                  <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer" className="inline-block p-2 underline">Source code (AGPL-3.0)</a>
                </p>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

const SectionDetail = ({ title, content, entryDate, audioField, hasAudio }) => (
  <div>
    <h4 className="text-[10px] font-bold text-journal-400 uppercase mb-1.5 tracking-widest flex items-center gap-1.5">
      {title}
      {hasAudio && <SectionAudioButton entryDate={entryDate} field={audioField} />}
    </h4>
    <div
      className="text-journal-700 leading-relaxed font-normal text-base [&_ul]:list-disc [&_ul_ul]:list-[circle] [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
      dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(content || "No entry recorded.") }}
    />
  </div>
);

// Tracks the single audio element currently playing across all inline replay
// buttons, so starting one playback stops any other that's already going.
let activePlaybackAudio = null;

// Discreet inline replay for a section's recorded voice note. Two states only
// (play / stop, no scrubber) — this is a "listen back" affordance, not a player.
function SectionAudioButton({ entryDate, field }) {
  const audioRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const loadedRef = useRef(false);

  useEffect(() => () => {
    if (activePlaybackAudio === audioRef.current) activePlaybackAudio = null;
  }, []);

  const stopOthers = (el) => {
    if (activePlaybackAudio && activePlaybackAudio !== el) {
      activePlaybackAudio.pause();
      activePlaybackAudio.currentTime = 0;
    }
    activePlaybackAudio = el;
  };

  // The recording is only downloaded here, on the first press (never with the timeline).
  const toggle = async (e) => {
    e.stopPropagation();
    const el = audioRef.current;
    if (!el || isLoading) return;
    if (isPlaying) {
      el.pause();
      el.currentTime = 0;
      return;
    }
    stopOthers(el);
    if (loadedRef.current) {
      el.play().catch(() => {});
      return;
    }
    unlockAudioElement(el);
    setIsLoading(true);
    try {
      const src = await loadSectionAudio(entryDate, field);
      if (!src || activePlaybackAudio !== el) return;
      loadedRef.current = true;
      el.src = src;
      await el.play();
    } catch (error) {
      console.error('Audio playback failed', error);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={isPlaying ? "Arrêter l'écoute" : "Écouter l'enregistrement"}
      title={isPlaying ? "Arrêter" : "Écouter"}
      className="inline-flex items-center justify-center w-4 h-4 rounded-full text-journal-300 hover:text-journal-600 transition-colors normal-case tracking-normal"
    >
      {isLoading
        ? <Loader2 size={9} className="animate-spin" />
        : isPlaying
          ? <Square size={9} className="fill-current" />
          : <Play size={9} className="fill-current translate-x-[0.5px]" />}
      <audio
        ref={audioRef}
        preload="none"
        className="hidden"
        onPlay={() => { if (loadedRef.current) setIsPlaying(true); }}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
      />
    </button>
  );
}

function DateSelectionModal({ onClose, onSelect }) {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = getLocalDateStr(yesterday);
  const todayStr = getLocalDateStr(new Date());

  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 bg-journal-900/20 backdrop-blur-sm z-50 flex items-center justify-center p-6"
      onClick={onClose}
    >
      <motion.div 
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden border border-white/50"
        onClick={e => e.stopPropagation()}
      >
        <div className="p-6 border-b border-journal-50 flex justify-between items-center">
          <h2 className="text-lg font-serif font-medium text-journal-900">New Entry</h2>
          <button onClick={onClose} aria-label="Close" className="-m-3 p-3 text-journal-400 hover:text-journal-600">
            <X size={20} strokeWidth={1.5} />
          </button>
        </div>
        
        <div className="p-6">
          <p className="text-journal-500 mb-6 text-sm leading-relaxed">
            You haven't written for yesterday yet. Which day would you like to journal for?
          </p>
          
          <div className="space-y-3">
            <button 
              onClick={() => onSelect(yesterdayStr)}
              className="w-full flex items-center justify-between bg-journal-900 hover:bg-black p-4 rounded-xl transition-colors group shadow-md shadow-journal-900/20"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white">
                  <Flame size={20} strokeWidth={1.5} />
                </div>
                <div className="text-left">
                  <div className="text-sm font-bold text-white">Yesterday</div>
                  <div className="text-xs text-white/60">Continue your streak</div>
                </div>
              </div>
              <ChevronRight size={20} className="text-white/40 group-hover:text-white transition-colors" />
            </button>

            <button 
              onClick={() => onSelect(todayStr)}
              className="w-full flex items-center justify-between bg-journal-50 hover:bg-journal-100 p-4 rounded-xl transition-colors group border border-journal-100"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-white border border-journal-100 flex items-center justify-center text-journal-400 group-hover:text-journal-900 transition-colors">
                  <CalendarIcon size={20} strokeWidth={1.5} />
                </div>
                <div className="text-left">
                  <div className="text-sm font-bold text-journal-900">Today</div>
                  <div className="text-xs text-journal-400">{new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</div>
                </div>
              </div>
              <ChevronRight size={20} className="text-journal-300 group-hover:text-journal-900 transition-colors" />
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

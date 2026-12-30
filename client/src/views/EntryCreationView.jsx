import React, { useState, useRef, useEffect, useLayoutEffect, forwardRef, useImperativeHandle } from 'react';
import DOMPurify from 'dompurify';
import { lensTrack } from '../openlens';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, X, Check, Loader2, Bold, List, Indent, Outdent } from 'lucide-react';
import { entryService } from '../services/entryService';
import { uploadSectionAudio, loadSectionAudio, rememberSectionAudio } from '../services/audioService';
import { getLocalDateStr } from '../utils/date';
import VoiceInputButton from '../components/VoiceInputButton';

const SECTIONS = [
  {
    id: 'professional',
    title: 'Professional Recap',
    prompt: 'What did you accomplish professionally?',
    helper: 'Think about work wins, meetings, projects, or challenges',
    field: 'professional_recap',
    audioField: 'professional_recap_audio'
  },
  {
    id: 'personal',
    title: 'Personal Recap',
    prompt: 'What did you do with your personal time?',
    helper: 'Time with family/friends, hobbies, exercise, self-care',
    field: 'personal_recap',
    audioField: 'personal_recap_audio'
  },
  {
    id: 'learning',
    title: 'Learning Reflections',
    prompt: 'What did you learn recently?',
    helper: 'From podcasts, books, conversations, or experiences',
    field: 'learning_reflections',
    audioField: 'learning_reflections_audio'
  },
  {
    id: 'gratitude',
    title: 'Gratitude',
    prompt: 'What are you grateful for today?',
    helper: 'Big or small, personal or professional',
    field: 'gratitude',
    audioField: 'gratitude_audio'
  }
];

// On mobile the on-screen keyboard does not shrink the layout viewport (iOS) or `vh` units, so an
// 85vh card overflows the visible area and the browser scrolls the page to reveal the caret,
// pushing the card's "next" button off screen. Track the visual viewport instead: the overlay
// then always fits exactly above the keyboard and nothing needs to scroll.
function useVisualViewportBox() {
  const [box, setBox] = useState(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const update = () => {
      setBox({ height: vv.height, top: vv.offsetTop });
      // iOS still scrolls the window when focusing; undo it, the overlay already fits.
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return box;
}

// True when the editor's HTML holds visible text (not just <br>, &nbsp; or empty tags).
const hasText = (html) => !!html && html.replace(/<[^>]*>/g, '').replace(/&nbsp;|\s/g, '') !== '';
// A list or a quote started with no text yet is not empty: its bullet is already drawn where
// the placeholder would go.
const hasContent = (html) => hasText(html) || /<(ul|ol|li|blockquote)[\s>]/i.test(html || '');

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const RichTextEditor = forwardRef(({ value, onChange, placeholder, voiceSlot, transcribing }, ref) => {
  const editorRef = useRef(null);
  // Set while a transcript is being revealed: shows the rest of it at once.
  const finishRevealRef = useRef(null);

  // Live dictation: marks where its text goes, and shows the words that may still change. Never
  // part of the entry (getHtml).
  const dictationRef = useRef(null);

  const getHtml = () => {
    const el = editorRef.current;
    if (!el.querySelector('[data-dictation]')) return el.innerHTML;
    const copy = el.cloneNode(true);
    copy.querySelectorAll('[data-dictation]').forEach((mark) => mark.remove());
    return copy.innerHTML;
  };

  // Initial value only
  useEffect(() => {
    // Cleaned: an entry can come from an imported file, so from someone else.
    const html = DOMPurify.sanitize(value || '');
    if (editorRef.current && editorRef.current.innerHTML !== html) {
      editorRef.current.innerHTML = html; // nosemgrep: xss-risk-dangerous-html -- sanitized just above
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleInput = () => {
    if (editorRef.current) {
      onChange(getHtml());
    }
  };

  // The card goes away (swipe, close) in the middle of a reveal: put the whole part in and report
  // it, or the end of the transcript would be lost. A layout cleanup, so it runs before the
  // parent's own unmount save.
  useLayoutEffect(() => () => finishRevealRef.current?.(), []);

  const exec = (command, val = null) => {
    document.execCommand(command, false, val);
    editorRef.current?.focus();
  };

  // Returns the current caret range inside the editor, or a collapsed range at the
  // end of its content if the editor isn't focused/selected.
  const getInsertionRange = (el) => {
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && el.contains(selection.anchorNode)) {
      return { selection, range: selection.getRangeAt(0) };
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    return { selection, range };
  };

  useImperativeHandle(ref, () => ({
    // Inserts transcribed text at the caret (or the end, if the editor isn't focused)
    // so voice input can be appended without clobbering what's already typed.
    insertText(text) {
      const el = editorRef.current;
      if (!el) return;
      // Before focus(): it puts the caret at the start of an editor that had none.
      const { selection, range } = getInsertionRange(el);
      el.focus();
      range.deleteContents();
      const needsLeadingSpace = !!el.textContent && !/\s$/.test(el.textContent);
      const textNode = document.createTextNode(`${needsLeadingSpace ? ' ' : ''}${text}`);
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.collapse(true);
      selection?.removeAllRanges();
      selection?.addRange(range);
      handleInput();
    },
    // Live dictation: adds `text` for good and shows `partial` after it. Final words are only ever
    // added before the mark, so what the user edits meanwhile, dictated or not, stays as it is.
    // Never takes the focus: it would open the keyboard.
    dictate({ text, partial }) {
      const el = editorRef.current;
      if (!el) return;
      let mark = dictationRef.current;
      if (!mark || !el.contains(mark)) {
        const range = getInsertionRange(el).range.cloneRange(); // not the user's own selection
        // The mark was erased with the text around it: go on at the end.
        if (mark) {
          range.selectNodeContents(el);
          range.collapse(false);
        }
        mark = document.createElement('span');
        mark.dataset.dictation = '';
        mark.contentEditable = 'false';
        range.collapse(false);
        range.insertNode(mark);
        dictationRef.current = mark;
      }
      const spaceBefore = () => {
        const before = document.createRange();
        before.selectNodeContents(el);
        before.setEndBefore(mark);
        return /\S$/.test(before.toString()) ? ' ' : '';
      };
      if (text) {
        const added = spaceBefore() + text;
        const previous = mark.previousSibling;
        if (previous?.nodeType === Node.TEXT_NODE) previous.appendData(added);
        else mark.before(added);
      }
      mark.textContent = partial ? spaceBefore() + partial : '';
      if (text) handleInput();
      mark.scrollIntoView?.({ block: 'nearest' });
    },
    endDictation() {
      const el = editorRef.current;
      const mark = dictationRef.current;
      dictationRef.current = null;
      if (!el) return;
      const selection = window.getSelection();
      if (mark && el.contains(mark) && document.activeElement === el && selection?.isCollapsed) {
        const range = document.createRange();
        range.setStartBefore(mark);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      el.querySelectorAll('[data-dictation]').forEach((node) => node.remove());
    },
    // Same insertion point as insertText, but reveals the text progressively
    // (typewriter effect) instead of all at once — used for voice transcripts.
    // Resolves once the whole text is shown.
    insertTypedText(text) {
      const el = editorRef.current;
      if (!el || !text) return Promise.resolve();
      let done;
      const finished = new Promise((resolve) => { done = resolve; });
      // Before focus(): it puts the caret at the start of an editor that had none.
      const { selection, range } = getInsertionRange(el);
      el.focus();
      range.deleteContents();
      const prefix = el.textContent && !/\s$/.test(el.textContent) ? ' ' : '';
      const textNode = document.createTextNode(prefix);
      range.insertNode(textNode);

      const CHARS_PER_TICK = 3;
      let index = 0;
      const finish = () => {
        finishRevealRef.current = null;
        done();
      };
      finishRevealRef.current = () => {
        if (el.contains(textNode)) {
          textNode.textContent = prefix + text;
          onChange(getHtml());
        }
        finish();
      };
      const revealNext = () => {
        if (finishRevealRef.current === null) return; // already finished by the unmount
        if (!editorRef.current || !editorRef.current.contains(textNode)) return finish();
        // Hidden page: animation frames are paused, so show everything now.
        index = document.hidden ? text.length : Math.min(index + CHARS_PER_TICK, text.length);
        textNode.textContent = prefix + text.slice(0, index);
        handleInput();
        if (index < text.length) {
          requestAnimationFrame(revealNext);
        } else {
          // Caret after the text only while the editor has focus: a part landing after the
          // user tapped elsewhere must not pull the focus (and the keyboard) back.
          if (document.activeElement === editorRef.current) {
            const finalRange = document.createRange();
            finalRange.setStartAfter(textNode);
            finalRange.collapse(true);
            selection?.removeAllRanges();
            selection?.addRange(finalRange);
          }
          finish();
        }
      };
      revealNext();
      return finished;
    }
  }));

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="flex flex-wrap items-center gap-1 mb-2 border-b border-journal-100 pb-2">
        <button
          onClick={() => exec('bold')}
          className="flex items-center justify-center min-h-[44px] min-w-[44px] text-journal-500 hover:text-journal-900 hover:bg-journal-50 rounded-lg transition-colors touch-manipulation"
          title="Bold"
        >
          <Bold size={18} />
        </button>
        <div className="w-px bg-journal-100 mx-1" />
        <button
          onClick={() => exec('insertUnorderedList')}
          className="flex items-center justify-center min-h-[44px] min-w-[44px] text-journal-500 hover:text-journal-900 hover:bg-journal-50 rounded-lg transition-colors touch-manipulation"
          title="Bullet List"
        >
          <List size={18} />
        </button>
        <button
          onClick={() => exec('outdent')}
          className="flex items-center justify-center min-h-[44px] min-w-[44px] text-journal-500 hover:text-journal-900 hover:bg-journal-50 rounded-lg transition-colors touch-manipulation"
          title="Outdent"
        >
          <Outdent size={18} />
        </button>
        <button
          onClick={() => exec('indent')}
          className="flex items-center justify-center min-h-[44px] min-w-[44px] text-journal-500 hover:text-journal-900 hover:bg-journal-50 rounded-lg transition-colors touch-manipulation"
          title="Indent"
        >
          <Indent size={18} />
        </button>
        {voiceSlot}
      </div>

      <div
        ref={editorRef}
        contentEditable
        className="relative flex-1 overflow-y-auto outline-none text-lg text-journal-900 prose prose-journal
          [&_ul]:list-disc [&_ul]:pl-5
          [&_ol]:list-decimal [&_ol]:pl-5
          [&_ul_ul]:list-[circle] [&_ul_ul_ul]:list-[square]
          [&_blockquote]:border-l-4 [&_blockquote]:border-journal-200 [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:ml-0"
        onInput={handleInput}
        // contentEditable has no native placeholder: index.css draws data-placeholder while
        // the editor holds no visible text.
        data-placeholder={placeholder}
        data-empty={!hasContent(value)}
        // Recording stopped, transcript still coming: index.css draws pulsing dots after the last
        // word.
        data-transcribing={transcribing ? 'true' : undefined}
        aria-busy={transcribing || undefined}
        style={{ minHeight: '4.5rem' }}
      />
    </div>
  );
});

// `onFinish(saved)` / `onClose(saved)`: leaving, with the last saved entry if there is one.
// `onLateSave(saved)`: something was still to be saved when the view went away (back button, a
// transcript arriving after closing) and now is.
export default function EntryCreationView({ onClose, onFinish, onLateSave, initialEntry }) {
  const [currentSectionIndex, setCurrentSectionIndex] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  // Recording stopped, transcript still coming (VoiceInputButton).
  const [voiceBusy, setVoiceBusy] = useState(false);
  

  const [entryData, setEntryData] = useState({
    entry_date: initialEntry?.entry_date || getLocalDateStr(new Date()),
    professional_recap: initialEntry?.professional_recap || '',
    personal_recap: initialEntry?.personal_recap || '',
    learning_reflections: initialEntry?.learning_reflections || '',
    gratitude: initialEntry?.gratitude || ''
  });
  // Same values, updated synchronously: saves and late transcripts read them here, never from the
  // render they were created in.
  const dataRef = useRef(entryData);
  const mountedRef = useRef(true);

  // Voice notes live outside entryData: they are uploaded on their own (binary, as soon as
  // they are recorded) and saved recordings are only downloaded when play is pressed.
  const [audioSrcs, setAudioSrcs] = useState({}); // audioField -> playable src in memory
  const [storedAudio] = useState(() => new Set(initialEntry?.audio_sections || []));
  // Takes not uploaded yet: retried on every save, and awaited before finishing.
  const pendingAudioRef = useRef(new Map()); // audioField -> Blob
  // Uploads in flight, so a save during an upload waits for it instead of sending the take again.
  const uploadsRef = useRef(new Map()); // audioField -> { blob, promise }

  const uploadAudio = (field, blob) => {
    const inFlight = uploadsRef.current.get(field);
    if (inFlight?.blob === blob) return inFlight.promise;
    const promise = uploadSectionAudio(entryData.entry_date, field, blob)
      .then(() => {
        if (pendingAudioRef.current.get(field) === blob) pendingAudioRef.current.delete(field);
      })
      .catch((error) => console.error('Audio upload failed, will retry', error))
      .finally(() => {
        if (uploadsRef.current.get(field)?.promise === promise) uploadsRef.current.delete(field);
      });
    uploadsRef.current.set(field, { blob, promise });
    return promise;
  };

  const flushPendingAudio = () =>
    Promise.all([...pendingAudioRef.current].map(([field, blob]) => uploadAudio(field, blob)));

  const handleAudioRecorded = async (field, blob) => {
    const src = URL.createObjectURL(blob);
    setAudioSrcs(prev => {
      if (prev[field]?.startsWith('blob:')) URL.revokeObjectURL(prev[field]);
      return { ...prev, [field]: src };
    });
    rememberSectionAudio(entryData.entry_date, field, src);
    pendingAudioRef.current.set(field, blob);
    await uploadAudio(field, blob);
    reportSaveState();
  };

  const loadAudio = async (field) => {
    const src = await loadSectionAudio(entryData.entry_date, field);
    if (src) setAudioSrcs(prev => (prev[field] ? prev : { ...prev, [field]: src }));
    return src;
  };

  // One editor per section: during the swipe animation two cards are mounted, and a single shared
  // ref was reset to null when the leaving card unmounted, so the transcript of the new
  // card went nowhere until the next render.
  const [editors] = useState(() => new Map()); // field -> editor handle
  const viewportBox = useVisualViewportBox();

  // Calculate direction for animation (1 for next, -1 for prev)
  const [direction, setDirection] = useState(0);

  // Fields touched since the last successful save, so saveProgress only ships
  // what actually changed instead of re-encrypting/re-uploading every section
  // (including prior sections' audio) on every step transition.
  const dirtyFieldsRef = useRef(new Set());
  // Serializes background saves so two in-flight requests never race on the
  // same not-yet-created row (upsert-by-date would otherwise double-insert).
  const saveQueueRef = useRef(Promise.resolve());

  // Consecutive failed saves: shows the warning and spaces the retries.
  const [saveFailures, setSaveFailures] = useState(0);

  const updateEntryField = (field, value) => {
    dirtyFieldsRef.current.add(field);
    dataRef.current = { ...dataRef.current, [field]: value };
    setEntryData(dataRef.current);
  };

  const hasUnsaved = () => dirtyFieldsRef.current.size > 0 || pendingAudioRef.current.size > 0;

  // After a save or an upload. A take still pending with no upload running has failed.
  const reportSaveState = (textFailed = false) => {
    const audioFailed = [...pendingAudioRef.current.keys()].some((field) => !uploadsRef.current.has(field));
    setSaveFailures((count) => (textFailed || audioFailed ? count + 1 : 0));
  };

  // Resolves with the last saved entry, or null when the save failed.
  // `keepalive`: the request survives the page being hidden or closed (pagehide).
  const saveProgress = (finishing = false, { keepalive = false } = {}) => {
    const fieldsToSave = Array.from(dirtyFieldsRef.current);
    if (fieldsToSave.length === 0 && !finishing) {
      // No text changed: only wait for the save in flight and send the recordings left.
      return Promise.all([saveQueueRef.current, flushPendingAudio()]).then(([saved]) => saved);
    }
    dirtyFieldsRef.current.clear();

    const payload = { entry_date: dataRef.current.entry_date };
    fieldsToSave.forEach(field => { payload[field] = dataRef.current[field]; });

    const run = async () => {
      setIsSaving(true);
      let failed = false;
      // Text and recordings are independent on the server: send them side by side.
      const audioDone = flushPendingAudio();
      try {
        const [saved] = await Promise.all([entryService.saveEntry(payload, { keepalive }), audioDone]);
        lensTrack('entry_saved');
        return saved;
      } catch (error) {
        console.error("Failed to save:", error);
        failed = true;
        fieldsToSave.forEach(field => dirtyFieldsRef.current.add(field)); // retried below
        return null;
      } finally {
        setIsSaving(false);
        reportSaveState(failed);
      }
    };

    saveQueueRef.current = saveQueueRef.current.then(run);
    return saveQueueRef.current;
  };

  // Typing is saved on its own, not only when moving to the next card: on a phone the app can be
  // backgrounded or killed mid-card (a call, switching apps) and the text would be lost.
  // A failed save is tried again, without waiting for more typing.
  const AUTOSAVE_DELAY_MS = 2000;
  const RETRY_DELAY_MS = 10000;
  useEffect(() => {
    if (!hasUnsaved()) return undefined;
    const timer = setTimeout(() => {
      // Only recordings left: saveProgress has no text to send, so report their outcome here.
      const audioOnly = dirtyFieldsRef.current.size === 0;
      saveProgress(false).then(() => { if (audioOnly) reportSaveState(); });
    }, saveFailures > 0 ? RETRY_DELAY_MS : AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryData, saveFailures]);

  // For what is left once the view is gone: save it and tell the timeline.
  const saveLate = async () => {
    if (!hasUnsaved()) return;
    const saved = await saveProgress(false, { keepalive: true });
    if (saved) onLateSave?.(saved);
  };

  const saveProgressRef = useRef(saveProgress);
  const saveLateRef = useRef(saveLate);
  useEffect(() => {
    saveProgressRef.current = saveProgress;
    saveLateRef.current = saveLate;
  });
  useEffect(() => {
    mountedRef.current = true;
    const flush = () => {
      if (document.visibilityState === 'hidden' && dirtyFieldsRef.current.size > 0) {
        saveProgressRef.current(false, { keepalive: true });
      }
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', flush);
      mountedRef.current = false;
      // Left without the buttons (browser back): save what the autosave had not sent yet.
      saveLateRef.current();
    };
  }, []);

  // A transcript belongs to the section it was recorded in, wherever the user is by now:
  // in its editor if the card is on screen, else at the end of the section's text.
  const insertTranscript = (field, text) => {
    const editor = editors.get(field);
    if (editor) return editor.insertTypedText(text);
    const current = dataRef.current[field];
    updateEntryField(field, `${current}${hasText(current) ? ' ' : ''}${escapeHtml(text)}`);
    return mountedRef.current ? Promise.resolve() : saveLate();
  };

  // Live dictation follows the same rule.
  const insertLiveText = (field, { text, partial }) => {
    const editor = editors.get(field);
    if (editor) editor.dictate({ text, partial });
    else if (text) insertTranscript(field, text);
  };

  const handleNext = () => {
    if (currentSectionIndex < SECTIONS.length - 1) {
      saveProgress(false); // background save, doesn't block navigation
      setDirection(1);
      setCurrentSectionIndex(prev => prev + 1);
    } else {
      handleComplete();
    }
  };

  const handlePrev = () => {
    if (currentSectionIndex > 0) {
      setDirection(-1);
      setCurrentSectionIndex(prev => prev - 1);
    }
  };

  // Leaving only once everything is saved. On a failure (`saved` null, or a take not uploaded)
  // the view stays, with the text in it. Text added during that last save goes with saveLate.
  const leavingRef = useRef(false);
  const handleComplete = async () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    const saved = await saveProgress(true);
    leavingRef.current = false;
    if (!mountedRef.current) return;
    if (saved && pendingAudioRef.current.size === 0) onFinish(saved);
    else setSaveFailures((count) => count + 1);
  };

  const closingRef = useRef(false);
  const handleClose = async () => {
    const confirmLeave = () => window.confirm('Your last changes are not saved yet. Leave and lose them?');
    // Second press while the save hangs (bad network): let the user out.
    if (closingRef.current) {
      if (confirmLeave()) onClose(null);
      return;
    }
    closingRef.current = true;
    const saved = await saveProgress(false);
    closingRef.current = false;
    if (!mountedRef.current) return;
    if ((saved !== null && pendingAudioRef.current.size === 0) || confirmLeave()) onClose(saved);
  };

  // Variants for card stack animation
  const variants = {
    enter: (dir) => ({
      x: dir > 0 ? 1000 : -1000,
      opacity: 0,
      scale: 0.9,
      rotate: dir > 0 ? 5 : -5,
    }),
    center: {
      zIndex: 1,
      x: 0,
      opacity: 1,
      scale: 1,
      rotate: 0,
    },
    exit: (dir) => ({
      zIndex: 0,
      x: dir < 0 ? 1000 : -1000,
      opacity: 0,
      scale: 0.9,
      rotate: dir < 0 ? 5 : -5,
    })
  };

  const section = SECTIONS[currentSectionIndex];

  const swipeConfidenceThreshold = 10000;
  const swipePower = (offset, velocity) => {
    return Math.abs(offset) * velocity;
  };

  return (
    <div
      className="fixed inset-x-0 top-0 h-[100dvh] bg-journal-50/80 backdrop-blur-sm text-journal-900 font-sans flex flex-col overflow-hidden"
      style={viewportBox ? { height: viewportBox.height, transform: `translateY(${viewportBox.top}px)` } : undefined}
    >
      {/* Header */}
      <div className="px-6 pt-4 pb-1 flex justify-between items-center z-50 shrink-0">
        <button onClick={handleClose} aria-label="Close" className="p-2 -ml-2 text-journal-500 hover:text-journal-900 transition-colors bg-white/50 rounded-full hover:bg-white">
          <X size={24} />
        </button>
        <div className="flex items-center gap-3">
           <div className="text-xs font-bold text-journal-500 uppercase tracking-widest">
              {currentSectionIndex + 1} / {SECTIONS.length}
          </div>
          <div className="w-4 flex justify-end">
            {isSaving && <Loader2 size={16} className="animate-spin text-journal-500" />}
          </div>
        </div>
      </div>

      {saveFailures > 0 && (
        <div role="alert" className="mx-6 mt-1 px-4 py-2 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 z-50 shrink-0">
          Not saved yet. Keep this page open: your entry is still here and saving will be retried.
        </div>
      )}

      {/* Card Stack Container */}
      <div className="flex-1 min-h-0 relative flex items-center justify-center p-4">
        {/* Stack visuals - Next cards peeking */}
        {[2, 1].map((offset) => {
          const index = (currentSectionIndex + offset) % SECTIONS.length;
          const peek = SECTIONS[index];

          // Alternating rotations to show corners
          const rotate = offset === 1 ? 2 : -1;
          const translateY = offset * 8;
          const scale = 1 - offset * 0.04;

          return (
            <div
              key={peek.id}
              className="absolute w-[90%] md:w-full max-w-md bg-white rounded-3xl shadow-sm border border-journal-200 h-[calc(100%-2rem)] max-h-[85vh] transition-all duration-500 ease-in-out flex flex-col overflow-hidden"
              style={{
                zIndex: -offset,
                transform: `translateY(${translateY}px) scale(${scale}) rotate(${rotate}deg)`,
                opacity: Math.max(0.4, 0.8 - offset * 0.2),
              }}
            >
              <div className="p-8 flex-1 flex flex-col opacity-20 pointer-events-none select-none">
                <h2 className="text-2xl font-serif font-bold text-journal-900 mb-2">
                  {peek.title}
                </h2>
              </div>
            </div>
          );
        })}

        <AnimatePresence initial={false} custom={direction}>
          <motion.div
            key={currentSectionIndex}
            custom={direction}
            variants={variants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{
              x: { type: "spring", stiffness: 300, damping: 30 },
              opacity: { duration: 0.2 }
            }}
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={1}
            onDragEnd={(_e, { offset, velocity }) => {
              const swipe = swipePower(offset.x, velocity.x);
              if (swipe < -swipeConfidenceThreshold) {
                handleNext();
              } else if (swipe > swipeConfidenceThreshold) {
                handlePrev();
              }
            }}
            className="absolute w-[90%] md:w-full max-w-md bg-white rounded-3xl shadow-xl border border-journal-200 flex flex-col h-[calc(100%-2rem)] max-h-[85vh] z-10"
          >
            {/* Navigation Buttons Floating */}
            <div className="absolute top-6 right-6 z-20">
              <button 
                onClick={handleNext}
                aria-label={currentSectionIndex === SECTIONS.length - 1 ? 'Finish' : 'Next section'}
                className="bg-journal-900 text-white p-3 rounded-full shadow-lg shadow-journal-900/20 hover:scale-105 active:scale-95 transition-all flex items-center gap-2"
              >
                {currentSectionIndex === SECTIONS.length - 1 ? <Check size={20} /> : <ArrowRight size={20} />}
              </button>
            </div>
            
             {currentSectionIndex > 0 && (
                <div className="absolute top-6 left-6 z-20">
                  <button 
                    onClick={handlePrev}
                    aria-label="Previous section"
                    className="bg-white border border-journal-100 text-journal-500 p-2 rounded-full shadow-sm hover:text-journal-900 hover:scale-105 active:scale-95 transition-all"
                  >
                    <ArrowLeft size={18} />
                  </button>
                </div>
             )}

            <div className="p-8 pt-16 flex-1 flex flex-col min-h-0">
              <div className="flex justify-between items-start mb-2">
                <div>
                  <span className="text-sm font-bold text-journal-500 uppercase tracking-widest">
                    {new Date(entryData.entry_date + 'T00:00:00').toLocaleDateString('en-US', { 
                      weekday: 'long',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric'
                    })}
                  </span>
                </div>
              </div>

              <h2 className="text-3xl font-serif font-bold text-journal-900 mb-2">
                {section.title}
              </h2>
              <p className="text-journal-500 text-base mb-6 leading-relaxed">
                {section.prompt}
              </p>
              
              <RichTextEditor
                ref={(handle) => {
                  const { field } = section;
                  editors.set(field, handle);
                  return () => {
                    if (editors.get(field) === handle) editors.delete(field);
                  };
                }}
                value={entryData[section.field]}
                onChange={(newValue) => {
                  const { field } = section;
                  updateEntryField(field, newValue);
                }}
                placeholder="Type here..."
                transcribing={voiceBusy}
                voiceSlot={
                  <VoiceInputButton
                    audioSrc={audioSrcs[section.audioField] || null}
                    hasStoredAudio={storedAudio.has(section.audioField)}
                    loadAudio={() => loadAudio(section.audioField)}
                    onAudioRecorded={(blob) => handleAudioRecorded(section.audioField, blob)}
                    onTranscript={(text) => insertTranscript(section.field, text)}
                    onLiveText={(live) => insertLiveText(section.field, live)}
                    onLiveEnd={() => editors.get(section.field)?.endDictation()}
                    onBusyChange={setVoiceBusy}
                  />
                }
              />
              
              {/* Guidance for an empty card only: once writing starts it just takes room from the text. */}
              {!hasText(entryData[section.field]) && (
                <div className="mt-4 text-xs text-journal-500 italic shrink-0">
                  {section.helper}
                </div>
              )}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

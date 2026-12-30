import React, { useRef, useEffect, useLayoutEffect, forwardRef, useImperativeHandle } from 'react';
import DOMPurify from 'dompurify';
import { Bold, List, Indent, Outdent, Undo2 } from 'lucide-react';
import { EditorState, Plugin, PluginKey, Selection } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { baseKeymap, chainCommands, lift, toggleMark, wrapIn } from 'prosemirror-commands';
import { closeHistory, history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import 'prosemirror-view/style/prosemirror.css';
import { isEmpty, schema, toDocument, toHtml } from '../utils/entryDocument';

const { list_item: item, bullet_list: bullets, blockquote } = schema.nodes;
const { strong, em, underline } = schema.marks;

const hardBreak = (state, dispatch) => {
  dispatch?.(state.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView());
  return true;
};
const toggleList = chainCommands(liftListItem(item), wrapInList(bullets));
const indent = chainCommands(sinkListItem(item), (state, dispatch) => {
  for (let d = state.selection.$from.depth; d > 0; d--) if (state.selection.$from.node(d).type === item) return false;
  return wrapIn(blockquote)(state, dispatch);
});
const outdent = chainCommands(liftListItem(item), lift);

// Voice text in the editor. None of this is part of the document, so none of it can be saved:
//   dictation { pos, partial }  where the next final words go, and the words that may still change
//   reveal { from, to }         the end of a transcript that is already in, not shown yet
const voiceKey = new PluginKey('voice');
const voice = new Plugin({
  key: voiceKey,
  state: {
    init: () => ({ dictation: null, reveal: null }),
    apply(tr, value) {
      const next = { ...value, ...tr.getMeta(voiceKey) };
      if (tr.docChanged && next.dictation === value.dictation && next.dictation) {
        next.dictation = { ...next.dictation, pos: tr.mapping.map(next.dictation.pos) };
      }
      if (tr.docChanged && next.reveal === value.reveal && next.reveal) {
        next.reveal = { from: tr.mapping.map(next.reveal.from), to: tr.mapping.map(next.reveal.to, -1) };
      }
      return next;
    },
  },
  props: {
    decorations(state) {
      const { dictation, reveal } = voiceKey.getState(state);
      const shown = [];
      if (dictation?.partial) {
        const text = spaceBefore(state.doc, dictation.pos) + dictation.partial;
        shown.push(Decoration.widget(dictation.pos, () => {
          const mark = document.createElement('span');
          mark.dataset.dictation = '';
          mark.textContent = text;
          return mark;
        }, { side: 1, key: text }));
      }
      if (reveal && reveal.from < reveal.to) {
        shown.push(Decoration.inline(reveal.from, reveal.to, { style: 'opacity: 0' }));
      }
      return DecorationSet.create(state.doc, shown);
    },
  },
});

function spaceBefore(doc, pos) {
  const $pos = doc.resolve(pos);
  const before = $pos.parent.textBetween(0, $pos.parentOffset, null, ' ');
  return /\S$/.test(before) ? ' ' : '';
}

/** Where voice text goes: the caret, or the end when there has been none. */
const voicePosition = (state, hadFocus) => (hadFocus ? state.selection : Selection.atEnd(state.doc)).to;

/** One "undo" of its own, not grouped with what was typed just before or just after. */
function dispatchAlone(view, tr) {
  view.dispatch(closeHistory(tr));
  view.dispatch(closeHistory(view.state.tr));
}

const createState = (html) => EditorState.create({
  // Cleaned: an entry can come from an imported file, so from someone else.
  doc: toDocument(DOMPurify.sanitize(html || '')),
  plugins: [
    voice,
    history(),
    keymap({
      'Mod-z': undo, 'Mod-y': redo, 'Shift-Mod-z': redo,
      'Mod-b': toggleMark(strong), 'Mod-i': toggleMark(em), 'Mod-u': toggleMark(underline),
      Enter: splitListItem(item), 'Shift-Enter': hardBreak,
    }),
    keymap(baseKeymap),
  ],
});

/**
 * The text of one section. `value` is only read when the editor appears; `onChange` gets the HTML
 * to save, and is never called for something the user or a transcript did not change.
 */
const RichTextEditor = forwardRef(({ value, onChange, placeholder, voiceSlot, transcribing }, ref) => {
  const mountRef = useRef(null);
  const viewRef = useRef(null);
  // Without a caret yet, voice text goes at the end.
  const hadFocusRef = useRef(false);
  // Dictated words waiting for the phone's keyboard to be done with the word it is composing:
  // changing the text around that word makes it appear twice.
  const heldRef = useRef(null);
  const releaseRef = useRef(null);
  const latest = useRef(null);
  useLayoutEffect(() => { latest.current = { value, onChange }; });

  useLayoutEffect(() => {
    const view = new EditorView(mountRef.current, {
      state: createState(latest.current.value),
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
        if (tr.docChanged) latest.current.onChange(toHtml(view.state.doc));
      },
      transformPastedHTML: (html) => DOMPurify.sanitize(html),
      handleDOMEvents: {
        // After ProseMirror has read the composed word (it waits up to 50 ms on some phones).
        compositionend: (v) => {
          setTimeout(() => { if (!v.isDestroyed && !v.composing) releaseRef.current(); }, 60);
          return false;
        },
        focus: () => { hadFocusRef.current = true; return false; },
        // "Undo" from the system (shake on iOS, Edit menu), not from the keyboard.
        beforeinput: (v, event) => {
          const command = { historyUndo: undo, historyRedo: redo }[event.inputType];
          if (!command) return false;
          event.preventDefault();
          command(v.state, v.dispatch);
          return true;
        },
      },
    });
    viewRef.current = view;
    releaseRef.current = () => {
      const held = heldRef.current;
      heldRef.current = null;
      if (!held) return;
      const pos = voiceKey.getState(view.state).dictation?.pos ?? voicePosition(view.state, hadFocusRef.current);
      const { tr } = view.state;
      let end = pos;
      if (held.text) {
        tr.insertText(spaceBefore(tr.doc, pos) + held.text, pos);
        end = tr.mapping.map(pos);
      }
      tr.setMeta(voiceKey, { dictation: { pos: end, partial: held.partial } });
      if (held.text) dispatchAlone(view, tr);
      else view.dispatch(tr);
      view.dom.querySelector('[data-dictation]')?.scrollIntoView?.({ block: 'nearest' });
    };
    return () => {
      releaseRef.current(); // the view closes in the middle of a word: nothing dictated is lost
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  useEffect(() => {
    viewRef.current?.setProps({
      attributes: (state) => ({
        class: 'relative flex-1 overflow-y-auto outline-none text-lg text-journal-900 prose prose-journal min-h-[4.5rem] '
          + '[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 '
          + '[&_ul_ul]:list-[circle] [&_ul_ul_ul]:list-[square] '
          + '[&_blockquote]:border-l-4 [&_blockquote]:border-journal-200 [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:ml-0',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': placeholder,
        // index.css draws the placeholder while there is no text.
        'data-placeholder': placeholder,
        'data-empty': String(isEmpty(state.doc) && !voiceKey.getState(state).dictation?.partial),
        // Recording stopped, transcript still coming: index.css draws pulsing dots after the last word.
        ...(transcribing ? { 'data-transcribing': 'true', 'aria-busy': 'true' } : {}),
      }),
    });
  }, [placeholder, transcribing]);

  const run = (command) => {
    const view = viewRef.current;
    command(view.state, view.dispatch);
    view.focus();
  };

  useImperativeHandle(ref, () => ({
    // Live dictation: adds `text` for good and shows `partial` after it. The place follows what the
    // user edits meanwhile. Never takes the focus: it would open the keyboard.
    dictate({ text, partial }) {
      if (!viewRef.current) return;
      const held = heldRef.current;
      heldRef.current = { text: [held?.text, text].filter(Boolean).join(' '), partial: partial || '' };
      if (!viewRef.current.composing) releaseRef.current();
    },
    endDictation() {
      const view = viewRef.current;
      if (!view) return;
      releaseRef.current();
      view.dispatch(view.state.tr.setMeta(voiceKey, { dictation: null }));
    },
    // A whole transcript. It is in the entry at once, so nothing can cut it short; only its display
    // is progressive. Resolves once all of it is shown.
    async insertTypedText(text) {
      const view = viewRef.current;
      if (!view || !text) return;
      const pos = voicePosition(view.state, hadFocusRef.current);
      const added = spaceBefore(view.state.doc, pos) + text;
      const reveal = { from: pos, to: pos + added.length };
      dispatchAlone(view, view.state.tr.insertText(added, pos).setMeta(voiceKey, { reveal }));
      const CHARS_PER_FRAME = 3;
      for (;;) {
        // Hidden page: animation frames are paused, so show everything now.
        if (document.hidden || viewRef.current !== view) break;
        await new Promise(requestAnimationFrame);
        const left = viewRef.current === view && voiceKey.getState(view.state).reveal;
        if (!left || left.from + CHARS_PER_FRAME >= left.to) break;
        view.dispatch(view.state.tr.setMeta(voiceKey, { reveal: { ...left, from: left.from + CHARS_PER_FRAME } }));
      }
      if (viewRef.current === view) view.dispatch(view.state.tr.setMeta(voiceKey, { reveal: null }));
    },
  }));

  const buttons = [
    ['Bold', Bold, toggleMark(strong)],
    ['Bullet List', List, toggleList],
    ['Outdent', Outdent, outdent],
    ['Indent', Indent, indent],
    ['Undo', Undo2, undo],
  ];

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="flex flex-wrap items-center gap-1 mb-2 border-b border-journal-100 pb-2">
        {buttons.map(([title, Icon, command]) => (
          <button
            key={title}
            type="button"
            // The editor keeps the focus, so the phone's keyboard does not close and open again.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => run(command)}
            className="flex items-center justify-center min-h-[44px] min-w-[44px] text-journal-500 hover:text-journal-900 hover:bg-journal-50 rounded-lg transition-colors touch-manipulation"
            title={title}
          >
            <Icon size={18} />
          </button>
        ))}
        {voiceSlot}
      </div>
      <div ref={mountRef} className="flex flex-col flex-1 min-h-0" />
    </div>
  );
});

export default RichTextEditor;

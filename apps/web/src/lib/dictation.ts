import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/**
 * Live dictation with the browser's own speech recognition (Chrome, Edge,
 * Safari). It works like the iPhone keyboard's microphone: the words appear at
 * the cursor while you speak (or replace the selected text), and the rest of
 * the field is never rewritten. Type, delete or move the cursor while
 * dictating and the next words go where the cursor is. Browsers without it
 * (Firefox) show no button; the keyboard's own microphone still works there.
 */

interface SpeechResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechResultList {
  length: number;
  [index: number]: SpeechResult;
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { resultIndex: number; results: SpeechResultList }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Joins text pieces with single spaces, skipping empty ones. */
export function joinSpoken(...parts: string[]): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ');
}

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** The field after dictation wrote to it, and where the cursor goes (after the new words). */
export interface DictationChange {
  text: string;
  cursor: number;
}

/**
 * Puts dictated words into a field the way the iPhone keyboard does.
 *
 * Dictation owns one range of the field: the words of the phrase being spoken
 * now. Each result replaces only that range, in the field as it is now, so
 * text the person typed or deleted is left alone. When the phrase is
 * finished, its words stay and the range starts again after them. When the
 * person edits the field or moves the cursor while a phrase is still being
 * spoken, the words already shown stay where they are, and only the words
 * that come after them go to the new cursor.
 *
 * Offsets are UTF-16 code units, as in `selectionStart` and `selectionEnd`.
 */
export class DictationInsert {
  private text: string;
  /** The range dictation owns. At the start it is the selection, which the first words replace. */
  private start: number;
  private end: number;
  private cursor: number;
  /** True once this range holds dictated words (a selection is only replaced when words arrive). */
  private wrote = false;
  /** Results before this index are finished and in the field already. */
  private pendingFrom = 0;
  /** Words at the start of the phrase in progress that are already in the field (shown before an edit). */
  private dropWords = 0;
  /** Words of the phrase in progress that are in the range now. */
  private shownWords = 0;
  /** The selection after the last write, so the field's own events about it are not taken as edits. */
  private lastSelection: [number, number];

  constructor(text: string, selectionStart = text.length, selectionEnd = selectionStart) {
    this.text = text;
    this.start = clamp(Math.min(selectionStart, selectionEnd), text.length);
    this.end = clamp(Math.max(selectionStart, selectionEnd), text.length);
    this.cursor = this.end;
    this.lastSelection = [selectionStart, selectionEnd];
  }

  /**
   * One `onresult` event, with the session's whole result list. Returns the
   * new field, or null when the field does not change.
   */
  results(results: SpeechResultList): DictationChange | null {
    const parts: string[] = [];
    let allFinal = results.length > this.pendingFrom;
    for (let i = this.pendingFrom; i < results.length; i++) {
      const result = results[i]!;
      parts.push(result[0].transcript);
      if (!result.isFinal) allFinal = false;
    }
    const spoken = words(joinSpoken(...parts)).slice(this.dropWords);
    const change = spoken.length > 0 || this.wrote ? this.write(spoken.join(' ')) : null;
    if (allFinal) {
      this.pendingFrom = results.length;
      this.finishPhrase();
    }
    return change;
  }

  /** The person typed, deleted or moved the cursor. The next words go to the new cursor or selection. */
  userEdited(text: string, selectionStart: number, selectionEnd: number) {
    if (text === this.text && selectionStart === this.lastSelection[0] && selectionEnd === this.lastSelection[1]) return;
    this.dropWords += this.shownWords;
    this.shownWords = 0;
    this.text = text;
    this.start = clamp(Math.min(selectionStart, selectionEnd), text.length);
    this.end = clamp(Math.max(selectionStart, selectionEnd), text.length);
    this.cursor = this.end;
    this.wrote = false;
    this.lastSelection = [selectionStart, selectionEnd];
  }

  /** The browser ended the session (some stop after a pause). The next session numbers its results from 0. */
  newSession() {
    this.pendingFrom = 0;
    this.finishPhrase();
  }

  private finishPhrase() {
    if (this.wrote) {
      this.start = this.cursor;
      this.end = this.cursor;
    }
    this.wrote = false;
    this.dropWords = 0;
    this.shownWords = 0;
  }

  /** Replace the owned range with `spoken`, with a space on each side where one is needed. */
  private write(spoken: string): DictationChange {
    const before = this.text.slice(0, this.start);
    const after = this.text.slice(this.end);
    const lead = spoken && before && !/\s$/.test(before) && !/^[.,!?;:)\]}]/.test(spoken) ? ' ' : '';
    const trail = spoken && /^[\p{L}\p{N}]/u.test(after) ? ' ' : '';
    const inserted = spoken ? lead + spoken + trail : '';
    this.text = before + inserted + after;
    this.end = this.start + inserted.length;
    this.cursor = this.start + (spoken ? lead.length + spoken.length : 0);
    this.wrote = true;
    this.shownWords = words(spoken).length;
    this.lastSelection = [this.cursor, this.cursor];
    return { text: this.text, cursor: this.cursor };
  }
}

function clamp(n: number, max: number): number {
  return Math.max(0, Math.min(n, max));
}

/** The field dictation writes to: its text and selection, and how to set them. */
export interface DictationField {
  text: string;
  selectionStart: number;
  selectionEnd: number;
  /** Show the new text with the cursor at `cursor`. */
  apply: (change: DictationChange) => void;
}

/**
 * Write a dictation change into a textarea or input that React controls.
 * The value and the cursor change in the same task, so the field's
 * selection events see the final state and are not taken for an edit.
 */
export function applyToField(element: HTMLTextAreaElement | HTMLInputElement | null, setValue: (text: string) => void, change: DictationChange) {
  flushSync(() => setValue(change.text));
  if (!element) return;
  if (document.activeElement !== element) element.focus({ preventScroll: true });
  element.setSelectionRange(change.cursor, change.cursor);
}

export function useDictation() {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<Recognition | null>(null);
  const insert = useRef<DictationInsert | null>(null);
  /** True after the person taps Stop; otherwise a session that ends by itself is restarted. */
  const stopped = useRef(true);

  useEffect(
    () => () => {
      stopped.current = true;
      current.current?.stop();
    },
    [],
  );

  /** Start listening. Words go in at the field's cursor, or replace its selection. */
  const start = (field: DictationField) => {
    const Ctor = recognitionCtor();
    if (!Ctor || current.current) return;
    const text = new DictationInsert(field.text, field.selectionStart, field.selectionEnd);
    insert.current = text;
    stopped.current = false;
    setError(null);
    setListening(true);

    const session = () => {
      const recognition = new Ctor();
      recognition.lang = navigator.language || 'en-US';
      recognition.interimResults = true;
      recognition.continuous = true;
      recognition.onresult = (event) => {
        const change = text.results(event.results);
        if (change) field.apply(change);
      };
      recognition.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          stopped.current = true;
          setError('To dictate, allow the microphone for this site.');
        } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
          setError('Dictation stopped. Try again, or type it.');
        }
      };
      recognition.onend = () => {
        text.newSession();
        current.current = null;
        // Some browsers end the session after a pause: keep listening until Stop.
        if (!stopped.current) {
          try {
            session();
            return;
          } catch {
            stopped.current = true;
          }
        }
        setListening(false);
      };
      current.current = recognition;
      recognition.start();
    };

    try {
      session();
    } catch {
      stopped.current = true;
      current.current = null;
      setListening(false);
    }
  };

  const stop = () => {
    stopped.current = true;
    current.current?.stop();
  };

  /**
   * Tell dictation the person changed the field or moved the cursor. Call it
   * from the field's change and select events; it ignores dictation's own writes.
   */
  const userEdited = (text: string, selectionStart: number, selectionEnd: number) => {
    insert.current?.userEdited(text, selectionStart, selectionEnd);
  };

  return { supported: recognitionCtor() !== null, listening, error, start, stop, userEdited };
}

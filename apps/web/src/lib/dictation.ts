import { useEffect, useRef, useState } from 'react';

/**
 * Live dictation with the browser's own speech recognition (Chrome, Edge,
 * Safari). The words appear in the field while you speak, and they are always
 * added at the end: nothing said before a pause is replaced. Browsers without
 * it (Firefox) show no button; the keyboard's own microphone still works there.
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

/**
 * Keeps dictated text that only grows at the end. Finished phrases are kept
 * for good; the phrase in progress is shown after them and may still change.
 * When the browser starts a new session (it stops after a pause in some
 * browsers), the finished text becomes the base of the next one.
 */
export class DictationText {
  private base: string;
  private finals = new Map<number, string>();
  private interim = '';

  constructor(base: string) {
    this.base = base.trim();
  }

  /** One `onresult` event: results from `resultIndex` on are new or changed. */
  update(resultIndex: number, results: SpeechResultList): string {
    this.interim = '';
    for (let i = resultIndex; i < results.length; i++) {
      const result = results[i]!;
      const transcript = result[0].transcript;
      if (result.isFinal) this.finals.set(i, transcript);
      else this.interim = joinSpoken(this.interim, transcript);
    }
    return this.text;
  }

  /** The session ended: keep everything heard so far as the base of the next one. */
  newSession(): string {
    this.base = this.text;
    this.finals.clear();
    this.interim = '';
    return this.base;
  }

  get text(): string {
    const finals = [...this.finals.entries()].sort(([a], [b]) => a - b).map(([, t]) => t);
    return joinSpoken(this.base, ...finals, this.interim);
  }
}

export function useDictation() {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<Recognition | null>(null);
  /** True after the person taps Stop; otherwise a session that ends by itself is restarted. */
  const stopped = useRef(true);

  useEffect(
    () => () => {
      stopped.current = true;
      current.current?.stop();
    },
    [],
  );

  /** Start listening. `prefix` is what the field already holds; spoken words go after it. */
  const start = (prefix: string, onText: (text: string) => void) => {
    const Ctor = recognitionCtor();
    if (!Ctor || current.current) return;
    const text = new DictationText(prefix);
    stopped.current = false;
    setError(null);
    setListening(true);

    const session = () => {
      const recognition = new Ctor();
      recognition.lang = navigator.language || 'en-US';
      recognition.interimResults = true;
      recognition.continuous = true;
      recognition.onresult = (event) => onText(text.update(event.resultIndex, event.results));
      recognition.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          stopped.current = true;
          setError('To dictate, allow the microphone for this site.');
        } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
          setError('Dictation stopped. Try again, or type it.');
        }
      };
      recognition.onend = () => {
        onText(text.newSession());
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

  return { supported: recognitionCtor() !== null, listening, error, start, stop };
}

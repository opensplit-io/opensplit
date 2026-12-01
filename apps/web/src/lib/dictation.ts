import { useEffect, useRef, useState } from 'react';

/**
 * Live dictation with the browser's own speech recognition (Chrome, Edge,
 * Safari). The words appear in the field while you speak. Browsers without it
 * (Firefox) show no button; the keyboard's own microphone still works there.
 */

interface SpeechResultList {
  length: number;
  [index: number]: { 0: { transcript: string } };
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: SpeechResultList }) => void) | null;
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

export function useDictation() {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<Recognition | null>(null);

  useEffect(() => () => current.current?.stop(), []);

  /** Start listening. `prefix` is what the field already holds; spoken words go after it. */
  const start = (prefix: string, onText: (text: string) => void) => {
    const Ctor = recognitionCtor();
    if (!Ctor || current.current) return;
    const recognition = new Ctor();
    recognition.lang = navigator.language || 'en-US';
    recognition.interimResults = true;
    recognition.continuous = true;
    const lead = prefix.trim();
    recognition.onresult = (event) => {
      let spoken = '';
      for (let i = 0; i < event.results.length; i++) spoken += event.results[i]![0].transcript;
      spoken = spoken.trim();
      if (spoken) onText(lead ? `${lead} ${spoken}` : spoken);
    };
    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') setError('To dictate, allow the microphone for this site.');
      else if (event.error !== 'aborted' && event.error !== 'no-speech') setError('Dictation stopped. Try again, or type it.');
    };
    recognition.onend = () => {
      current.current = null;
      setListening(false);
    };
    current.current = recognition;
    setError(null);
    setListening(true);
    try {
      recognition.start();
    } catch {
      current.current = null;
      setListening(false);
    }
  };

  const stop = () => current.current?.stop();

  return { supported: recognitionCtor() !== null, listening, error, start, stop };
}

import { describe, expect, it } from 'vitest';
import { DictationText } from './dictation';

/** A browser SpeechRecognitionResultList, as plain data. */
function results(...items: [string, boolean][]) {
  const list = items.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } }));
  return Object.assign(list, { length: list.length });
}

describe('dictation text', () => {
  it('adds spoken words after what the field already holds', () => {
    const text = new DictationText('Kevin had a beer,');
    expect(text.update(0, results(['Sara had', false]))).toBe('Kevin had a beer, Sara had');
    expect(text.update(0, results(['Sara had oolong tea', true]))).toBe('Kevin had a beer, Sara had oolong tea');
  });

  it('keeps finished phrases when the next one starts after a pause', () => {
    const text = new DictationText('');
    text.update(0, results(['Sara had oolong tea.', true]));
    // Only the new result is reported from index 1 on.
    expect(text.update(1, results(['Sara had oolong tea.', true], [' Ray', false]))).toBe('Sara had oolong tea. Ray');
    expect(text.update(1, results(['Sara had oolong tea.', true], [' Ray had oil noodles', true]))).toBe(
      'Sara had oolong tea. Ray had oil noodles',
    );
  });

  it('keeps everything when the browser ends the session and a new one starts', () => {
    const text = new DictationText('');
    text.update(0, results(['Sara had oolong tea', true]));
    expect(text.newSession()).toBe('Sara had oolong tea');
    // The new session numbers its results from 0 again.
    expect(text.update(0, results(['Kevin had a beer', false]))).toBe('Sara had oolong tea Kevin had a beer');
  });
});

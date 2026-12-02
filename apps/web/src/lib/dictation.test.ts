import { describe, expect, it } from 'vitest';
import { DictationInsert } from './dictation';

/** A browser SpeechRecognitionResultList, as plain data. */
function results(...items: [string, boolean][]) {
  const list = items.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } }));
  return Object.assign(list, { length: list.length });
}

/** The field as text with a `|` where the cursor is. */
function show(change: { text: string; cursor: number } | null): string {
  if (!change) return '(no change)';
  return change.text.slice(0, change.cursor) + '|' + change.text.slice(change.cursor);
}

describe('dictation at the cursor', () => {
  it('adds words at the end of what the field holds, with a space', () => {
    const d = new DictationInsert('Kevin had a beer,');
    expect(show(d.results(results(['Sara had', false])))).toBe('Kevin had a beer, Sara had|');
    expect(show(d.results(results(['Sara had oolong tea', true])))).toBe('Kevin had a beer, Sara had oolong tea|');
  });

  it('inserts at the cursor in the middle, and leaves the rest alone', () => {
    const text = 'Kevin had a beer. Ray had noodles.';
    const d = new DictationInsert(text, 17, 17); // after "beer."
    expect(show(d.results(results(['Sara had tea.', false])))).toBe('Kevin had a beer. Sara had tea.| Ray had noodles.');
  });

  it('replaces the selected text, like the iPhone keyboard', () => {
    const text = 'Kevin had a beer and Sara had tea';
    const start = text.indexOf('a beer');
    const d = new DictationInsert(text, start, start + 'a beer'.length);
    // Nothing changes until words arrive.
    expect(show(d.results(results(['', false])))).toBe('(no change)');
    expect(show(d.results(results(['two beers', true])))).toBe('Kevin had two beers| and Sara had tea');
  });

  it('keeps text deleted while dictating deleted, and does not rewrite the field', () => {
    const d = new DictationInsert('Sara had tea.');
    expect(show(d.results(results(['Ray had noodles.', true])))).toBe('Sara had tea. Ray had noodles.|');
    // The person selects "Sara had tea. " and deletes it.
    d.userEdited('Ray had noodles.', 0, 0);
    // The next phrase goes at the cursor (now at the start); the deleted words do not come back.
    expect(show(d.results(results(['Ray had noodles.', true], ['Kevin had a beer.', false])))).toBe('Kevin had a beer.| Ray had noodles.');
  });

  it('after a cursor move in the middle of a phrase, only the new words go to the new cursor', () => {
    const d = new DictationInsert('Hello.');
    expect(show(d.results(results(['Sara had', false])))).toBe('Hello. Sara had|');
    // Tap at the start of the field while still speaking.
    d.userEdited('Hello. Sara had', 0, 0);
    expect(show(d.results(results(['Sara had oolong tea', false])))).toBe('oolong tea| Hello. Sara had');
    expect(show(d.results(results(['Sara had oolong tea.', true])))).toBe('oolong tea.| Hello. Sara had');
  });

  it('keeps typed text that is typed while dictating', () => {
    const d = new DictationInsert('');
    expect(show(d.results(results(['Sara had tea.', true])))).toBe('Sara had tea.|');
    // The person types after the words.
    d.userEdited('Sara had tea. Jo had', 21, 21);
    expect(show(d.results(results(['Sara had tea.', true], ['a coffee', false])))).toBe('Sara had tea. Jo had a coffee|');
  });

  it('puts no space before punctuation and a space before a following word', () => {
    const d = new DictationInsert('Kevin had a beer', 16, 16);
    expect(show(d.results(results([', Sara had tea', true])))).toBe('Kevin had a beer, Sara had tea|');
    const e = new DictationInsert('Kevin had beer', 6, 6); // before "had"
    expect(show(e.results(results(['Sara', true])))).toBe('Kevin Sara| had beer');
  });

  it('ignores the field reporting the cursor that dictation itself set', () => {
    const d = new DictationInsert('');
    const change = d.results(results(['Sara', false]))!;
    d.userEdited(change.text, change.cursor, change.cursor);
    expect(show(d.results(results(['Sara had tea', false])))).toBe('Sara had tea|');
  });

  it('keeps everything when the browser ends the session and a new one starts', () => {
    const d = new DictationInsert('');
    d.results(results(['Sara had oolong tea', true]));
    d.newSession();
    // The new session numbers its results from 0 again.
    expect(show(d.results(results(['Kevin had a beer', false])))).toBe('Sara had oolong tea Kevin had a beer|');
  });

  it('keeps an unfinished phrase when the session ends before its final result', () => {
    const d = new DictationInsert('');
    d.results(results(['Sara had', false]));
    d.newSession();
    expect(show(d.results(results(['Ray had noodles', false])))).toBe('Sara had Ray had noodles|');
  });
});

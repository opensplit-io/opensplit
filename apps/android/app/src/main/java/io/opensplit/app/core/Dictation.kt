package io.opensplit.app.core

/**
 * Put dictated words into a field the way the iPhone keyboard does: at the
 * cursor, or over the selected text, and never rewriting the rest. A space
 * goes before the words when the text before them does not end in one (and
 * the words do not start with punctuation), and after them when a word
 * follows. Offsets are UTF-16 code units, as in Compose's `TextRange`.
 *
 * Returns the new text and the cursor, which goes after the new words.
 */
fun insertDictated(text: String, selectionStart: Int, selectionEnd: Int, spoken: String): Pair<String, Int> {
    val words = spoken.trim()
    val start = minOf(selectionStart, selectionEnd).coerceIn(0, text.length)
    val end = maxOf(selectionStart, selectionEnd).coerceIn(start, text.length)
    if (words.isEmpty()) return text to end
    val before = text.substring(0, start)
    val after = text.substring(end)
    val lead = if (before.isNotEmpty() && !before.last().isWhitespace() && words.first() !in ",.!?;:)]}") " " else ""
    val trail = if (after.firstOrNull()?.isLetterOrDigit() == true) " " else ""
    return (before + lead + words + trail + after) to (start + lead.length + words.length)
}

package io.opensplit.app.core

import org.junit.Assert.assertEquals
import org.junit.Test

class DictationTest {
    /** The field with a `|` where the cursor is. */
    private fun show(result: Pair<String, Int>) = result.first.substring(0, result.second) + "|" + result.first.substring(result.second)

    @Test fun addsAtTheEndWithASpace() {
        assertEquals("Kevin had a beer, Sara had tea|", show(insertDictated("Kevin had a beer,", 17, 17, "Sara had tea")))
    }

    @Test fun insertsAtTheCursorAndLeavesTheRestAlone() {
        val text = "Kevin had a beer. Ray had noodles."
        assertEquals("Kevin had a beer. Sara had tea.| Ray had noodles.", show(insertDictated(text, 17, 17, "Sara had tea.")))
    }

    @Test fun replacesTheSelection() {
        val text = "Kevin had a beer and Sara had tea"
        assertEquals("Kevin had two beers| and Sara had tea", show(insertDictated(text, 10, 16, "two beers")))
    }

    @Test fun noSpaceBeforePunctuationAndASpaceBeforeAWord() {
        assertEquals("Kevin had a beer, Sara had tea|", show(insertDictated("Kevin had a beer", 16, 16, ", Sara had tea")))
        assertEquals("Kevin Sara| had beer", show(insertDictated("Kevin had beer", 6, 6, "Sara")))
    }

    @Test fun anEmptyFieldGetsJustTheWords() {
        assertEquals("Sara had tea|", show(insertDictated("", 0, 0, "  Sara had tea ")))
    }

    @Test fun nothingSpokenChangesNothing() {
        assertEquals("Kevin|", show(insertDictated("Kevin", 5, 5, "  ")))
    }
}

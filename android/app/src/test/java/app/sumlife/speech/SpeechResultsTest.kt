package app.sumlife.speech

import org.junit.Assert.assertEquals
import org.junit.Test

class SpeechResultsTest {
    @Test
    fun firstNonBlankResultWins() {
        assertEquals(
            SpeechResults.Outcome.Text("zwei Eier"),
            SpeechResults.outcome(true, listOf("  ", " zwei Eier ", "zwei Eiern")),
        )
    }

    @Test
    fun cancelledDialogIsCancelled() {
        val outcome = SpeechResults.outcome(false, listOf("ignored"))
        assertEquals("cancelled", (outcome as SpeechResults.Outcome.Failure).code)
    }

    @Test
    fun emptyResultIsNoMatch() {
        assertEquals("no_match", (SpeechResults.outcome(true, null) as SpeechResults.Outcome.Failure).code)
        assertEquals("no_match", (SpeechResults.outcome(true, listOf("")) as SpeechResults.Outcome.Failure).code)
    }

    @Test
    fun languageFallsBackToGerman() {
        assertEquals("de-DE", SpeechResults.language("de-DE"))
        assertEquals("en-US", SpeechResults.language(" en-US "))
        assertEquals("de-DE", SpeechResults.language(null))
        assertEquals("de-DE", SpeechResults.language("de DE; drop"))
    }
}

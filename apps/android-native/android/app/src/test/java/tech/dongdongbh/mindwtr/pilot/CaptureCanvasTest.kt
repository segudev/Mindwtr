package tech.dongdongbh.mindwtr.pilot

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CaptureCanvasTest {
    @Test fun universalTagsRoundTripWithoutMixingKinds() {
        val canvas = CaptureCanvas(selections = listOf("@home", "#home", "#Home", "#two words"))
        val restored = CaptureCanvas.restore(JSONObject(canvas.state().toString()))
        assertEquals(canvas, restored)
        assertEquals(listOf("@home"), restored.fields().getJSONArray("contexts").let { a -> List(a.length()) { a.getString(it) } })
        assertEquals(listOf("#home", "#two words"), restored.fields().getJSONArray("tags").let { a -> List(a.length()) { a.getString(it) } })
    }

    @Test fun draftRestoresAndSubmitsLastLineWithoutAnExtraReturn() {
        val canvas = CaptureCanvas(input = "First", tags = "travel, #trip #travel", reminder = false, repeat = "weekly")
            .append().copy(input = "Second")
        val draft = CaptureDraft.opened(JSONObject().put("options", JSONObject())).copy(canvas = canvas)
        val restored = CaptureDraft.restore(JSONObject(draft.state().toString()))
        assertEquals(canvas, restored.canvas)
        val fields = restored.submissionOptions().getJSONObject("canvas")
        assertEquals(listOf("First", "Second"), fields.menuObjects("checklist").map { it.getString("title") })
        assertTrue(fields.menuObjects("checklist").none { it.getBoolean("isCompleted") })
        assertEquals("skip", fields.getString("reminderPolicy"))
        assertEquals("weekly", fields.getString("repeat"))
        assertEquals("[\"#travel\",\"#trip\"]", fields.getJSONArray("tags").toString())
    }

    @Test fun blankDraftKeepsLegacyOptionsAndStartSuggestsNextUntilOverridden() {
        val draft = CaptureDraft.opened(JSONObject().put("options", JSONObject().put("startTime", "2026-12-20")))
        assertFalse(draft.submissionOptions().has("canvas"))
        assertEquals("next", draft.displayStatus())
        assertEquals("inbox", draft.copy(canvas = CaptureCanvas(status = "inbox")).displayStatus())
    }
}

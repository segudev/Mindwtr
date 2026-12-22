package tech.dongdongbh.mindwtr.pilot

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class PlacedCaptureTest {
    @Test fun aPlacedCaptureKeepsItsPlaceItsValuesAndItsIdAfterARestart() {
        val options = JSONObject().put("canvas", JSONObject().put("status", "someday"))
            .put("place", JSONObject().put("list", "someday").put("id", "a").put("edge", "after"))
        val opened = CaptureDraft.opened(JSONObject().put("options", options)).copy(text = "Typed")
        val restored = CaptureDraft.restore(JSONObject(opened.state().toString()))
        assertEquals("Typed", restored.text)
        assertEquals(opened.captureId, restored.captureId)
        assertEquals("someday", restored.openedStatus)
        assertEquals(opened.submissionOptions().toString(), restored.submissionOptions().toString())
        assertEquals("a", restored.submissionOptions().getJSONObject("place").getString("id"))
        assertEquals("someday", restored.submissionOptions().getJSONObject("canvas").getString("status"))
        assertFalse(restored.options.has("canvas"))
    }

    @Test fun addAnotherStartsFromTheValuesOfTheSavedToDo() {
        val opened = CaptureDraft.opened(JSONObject().put("options", JSONObject().put("canvas", JSONObject().put("status", "someday")).put("place", JSONObject())))
        val reset = JSONObject().put("text", "").put("options", JSONObject().put("projectId", "p").put("canvas", JSONObject().put("status", "waiting")).put("place", JSONObject()))
        val next = opened.copy(text = "Typed").again(reset)
        assertEquals("", next.text)
        assertEquals("p", next.submissionOptions().getString("projectId"))
        assertEquals("waiting", next.submissionOptions().getJSONObject("canvas").getString("status"))
        assertEquals("waiting", next.openedStatus)
    }
}

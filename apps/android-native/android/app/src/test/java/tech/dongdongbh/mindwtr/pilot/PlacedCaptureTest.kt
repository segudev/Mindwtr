package tech.dongdongbh.mindwtr.pilot

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class PlacedCaptureTest {
    @Test fun aPlacedCaptureKeepsItsPlaceItsValuesAndItsIdAfterARestart() {
        val options = JSONObject().put("canvas", JSONObject().put("status", "someday"))
            .put("place", JSONObject().put("list", "someday").put("id", "a").put("edge", "after"))
        val opened = CaptureDraft.opened(JSONObject().put("options", options), placeRequest("someday", "r1", "main", "a", true)).copy(text = "Typed")
        val restored = CaptureDraft.restore(JSONObject(opened.state().toString()))
        assertEquals("Typed", restored.text)
        assertEquals(opened.captureId, restored.captureId)
        assertEquals("a", restored.place!!.getString("id"))
        assertEquals("someday", restored.openedStatus)
        assertEquals(opened.submissionOptions().toString(), restored.submissionOptions().toString())
        assertEquals("a", restored.submissionOptions().getJSONObject("place").getString("id"))
        assertEquals("someday", restored.submissionOptions().getJSONObject("canvas").getString("status"))
        assertFalse(restored.options.has("canvas"))
    }
}

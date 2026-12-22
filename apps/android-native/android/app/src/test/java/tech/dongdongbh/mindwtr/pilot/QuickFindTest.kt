package tech.dongdongbh.mindwtr.pilot

import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class QuickFindTest {
    @Test
    fun lateReplyCannotReplaceNewerResults() {
        val results = QuickFindResults()
        val first = results.request()
        val second = results.request()
        results.receive(second, JSONObject().put("countLabel", ""))
        results.receive(first, null)
        assertTrue(results.ready(second))
        assertFalse(results.ready(first))
        assertFalse(results.failed)
    }
}

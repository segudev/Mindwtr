package tech.dongdongbh.mindwtr.pilot

import android.content.SharedPreferences
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.SavedStateHandle
import java.lang.reflect.Proxy
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ProjectPageTest {
    @Test fun `compact controls center their artwork inside a 48 dp minimum target`() {
        val artwork = Modifier.size(40.dp, 34.dp)
        assertEquals(Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).wrapContentSize().then(artwork),
            Modifier.projectTarget().then(artwork))
    }

    @Test fun `folds belong to the current area axis only`() {
        val prefs = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences::class.java)) { _, method, args ->
            check(method.name == "getString" && args!![0] == "mindwtr:view:group-collapse:area:v1")
            """{"area:home":["later"],"area:work":["projects"]}"""
        } as SharedPreferences
        assertEquals("[\"later\"]", areaParams(prefs, "home").getJSONArray("collapsedGroupIds").toString())
        assertEquals(0, areaParams(prefs, "other").getJSONArray("collapsedGroupIds").length())
    }

    @Test fun `scroll offsets survive leaving the page and stay separate by project`() {
        val state = SavedStateHandle()
        ProjectScrollPositions(state).keep("home", 12, 9)
        ProjectScrollPositions(state).keep("work", 2, 30)
        assertEquals(12 to 9, ProjectScrollPositions(state).position("home"))
        assertEquals(2 to 30, ProjectScrollPositions(state).position("work"))
        assertEquals(0 to 0, ProjectScrollPositions(state).position("other"))
    }

    @Test fun `search paging stops at total or when a read makes no progress`() {
        val pages = HighlightPages()
        assertTrue(pages.more(50, 112))
        assertFalse(pages.more(50, 112))
        assertTrue(pages.more(100, 112))
        assertFalse(pages.more(112, 112))
    }

    @Test fun `title and notes keep the original base and the local draft on conflict`() {
        for (trim in listOf(true, false)) {
            val field = ProjectText()
            field.type("local", "A")
            field.observe("remote")
            field.type("local edit", "remote")
            val write = field.submit(trim)!!
            assertEquals("A", write.base)
            field.answered(write, false)
            field.observe("remote")
            assertEquals("local edit", field.draft)
            assertEquals("A", field.submit(trim)!!.base)
        }
    }

    @Test fun `a stale read between acknowledgement and blur cannot erase the reversal`() {
        val field = ProjectText()
        field.type("B", "A")
        val write = field.submit(false)!!
        field.type("A", "A")
        field.answered(write, true)
        field.observe("A")
        val next = field.submit(false)!!
        assertEquals("B", next.base)
        assertEquals("A", next.text)
    }

    @Test fun `title and notes revert against the pending value and ignore late reads`() {
        for (trim in listOf(true, false)) {
            val field = ProjectText()
            field.type("B", "A")
            val first = field.submit(trim)!!
            field.type("A", "A")
            field.observe("A")
            val last = field.submit(trim)!!
            assertEquals("B", last.base)
            assertEquals("A", last.text)
            field.answered(first, true)
            field.observe("B")
            assertEquals("A", field.draft)
            assertNull(field.submit(trim))
            field.answered(last, true)
            field.observe("A")
            assertNull(field.draft)
        }
    }
}

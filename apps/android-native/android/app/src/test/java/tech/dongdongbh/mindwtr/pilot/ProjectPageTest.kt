package tech.dongdongbh.mindwtr.pilot

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ProjectPageTest {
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

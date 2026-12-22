package tech.dongdongbh.mindwtr.pilot

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ListDropTest {
    private val work = DropRow("area:w", "areas", "main", "w", "projects", "area:w")
    private val home = DropRow("area:h", "areas", "main", "h", "projects", "area:h")
    private val project = DropRow("p", "projects", "area:w", "p")
    private val second = DropRow("q", "projects", "area:h", "q")
    private val visible = listOf(RowBounds(work, -20, 50), RowBounds(project, 30, 96), RowBounds(home, 126, 54))

    @Test fun resolvesClippedHeadersAndBothHalvesOfVariableHeightRows() {
        assertEquals(InsertionPlace("projects", "area:w", null, true, "area:w"), insertionAt(visible, 0f, "projects"))
        assertEquals(InsertionPlace("projects", "area:w", "p", false, "p"), insertionAt(visible, 77f, "projects"))
        assertEquals(InsertionPlace("projects", "area:w", "p", true, "p"), insertionAt(visible, 78f, "projects"))
        assertEquals(InsertionPlace("areas", "main", "h", false, "area:h"), insertionAt(visible, 126f, "areas"))
        assertNull(insertionAt(visible, 30f, "areas"))
        assertNull(insertionAt(visible, 180f, "projects"))
    }

    @Test fun headingCarriesChildrenAndLandsAfterTheOtherGroup() {
        val next = placedRows(listOf(work, project, home, second), setOf(work.key), insertionAt(visible, 160f, "areas")!!) { it }
        assertEquals(listOf(home, second, work, project), next)
    }

    @Test fun reversingASlidePreservesPriorSelectionsAndSelectAllExclusions() {
        val ids = listOf("a", "b", "c", "d")
        assertEquals(ids.toSet(), slideIds(ids, "b", "d", setOf("a"), false))
        assertEquals(setOf("a", "b"), slideIds(ids, "b", "b", setOf("a"), false))
        assertEquals(setOf("d"), slideIds(ids, "c", "a", setOf("a", "d"), true))
    }
}

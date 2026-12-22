package tech.dongdongbh.mindwtr.pilot

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputChange
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ListDropTest {
    @Test fun aReleaseTheSystemConsumedIsACancel() {
        fun release(consumed: Boolean) = PointerInputChange(PointerId(1), 10, Offset.Zero, false, 0, Offset.Zero, true, consumed)
        assertTrue(release(consumed = true).cancelled)
        assertFalse(release(consumed = false).cancelled)
    }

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

    @Test fun aNeighbourGivesWayHalfARowAheadAndTheEndOfTheListIsReachable() {
        val a = DropRow("a", "today", "main", "a")
        val b = DropRow("b", "today", "main", "b")
        val before = listOf(RowBounds(a, 0, 50), RowBounds(b, 50, 50))
        val after = listOf(RowBounds(b, 0, 50), RowBounds(a, 50, 50))
        val end = InsertionPlace("today", "main", "b", true, "b")
        assertEquals(InsertionPlace("today", "main", "b", false, "b"), leadingPlace(before, 24f, 50, 0, "today"))
        assertEquals(end, leadingPlace(before, 25f, 50, 0, "today"))
        assertEquals(end, leadingPlace(after, 25f, 50, 50, "today"))
        assertEquals(end, leadingPlace(before, 900f, 50, 0, "today"))
    }

    @Test fun headingCarriesChildrenAndLandsAfterTheOtherGroup() {
        val next = placedRows(listOf(work, project, home, second), setOf(work.key), insertionAt(visible, 160f, "areas")!!) { it }
        assertEquals(listOf(home, second, work, project), next)
    }

    @Test fun aStepMovesInsideTheGroupThenIntoTheNextOneEvenWhenItIsEmpty() {
        val empty = DropRow("area:e", "areas", "main", "e", "projects", "area:e")
        val third = DropRow("r", "projects", "area:h", "r")
        val rows = listOf(work, project, empty, home, second, third)
        fun step(row: DropRow, down: Boolean, manual: Boolean = true) = neighbourPlace(rows, row, setOf(row.key), down, manual)
        assertEquals(InsertionPlace("projects", "area:h", "r", true, "r"), step(second, true))
        assertEquals(InsertionPlace("projects", "area:h", "q", false, "q"), step(third, false))
        assertEquals(InsertionPlace("projects", "area:e", null, true, "area:e"), step(project, true))
        assertEquals(InsertionPlace("projects", "area:e", null, true, "area:e"), step(second, false))
        assertEquals(InsertionPlace("projects", "area:e", null, true, "area:e"), step(third, false, manual = false))
        assertEquals(InsertionPlace("areas", "main", "e", true, "area:e"), step(work, true))
        assertNull(step(project, false))
    }

    @Test fun aSelectionStepsOverItsOwnRows() {
        val third = DropRow("r", "projects", "area:h", "r")
        val rows = listOf(work, project, home, second, third)
        assertEquals(InsertionPlace("projects", "area:w", "p", true, "p"), neighbourPlace(rows, third, setOf("q", "r"), false, true))
        assertNull(neighbourPlace(rows, second, setOf("q", "r"), true, true))
    }

    @Test fun reversingASlidePreservesPriorSelectionsAndSelectAllExclusions() {
        val ids = listOf("a", "b", "c", "d")
        assertEquals(ids.toSet(), slideIds(ids, "b", "d", setOf("a"), false))
        assertEquals(setOf("a", "b"), slideIds(ids, "b", "b", setOf("a"), false))
        assertEquals(setOf("d"), slideIds(ids, "c", "a", setOf("a", "d"), true))
    }

    @Test fun thePlusKeepsOneSlotBetweenTwoRowsAndEndsInTheLastGroup() {
        val rows = listOf(work, project, home, second)
        val third = DropRow("r", "projects", "area:h", "r")
        assertEquals(InsertionPlace("projects", "area:h", "q", true, "q"), endPlace(rows, "projects"))
        assertEquals(InsertionPlace("inbox", "main", null, true, ""), endPlace(emptyList(), "inbox"))
        val after = insertionAt(listOf(RowBounds(second, 0, 50), RowBounds(third, 50, 50)), 40f, "projects")!!
        val before = insertionAt(listOf(RowBounds(second, 0, 50), RowBounds(third, 50, 50)), 60f, "projects")!!
        assertTrue(sameSlot(rows + third, after, before))
        assertFalse(sameSlot(rows + third, after, endPlace(rows + third, "projects")!!))
    }
}

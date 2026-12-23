package tech.dongdongbh.mindwtr.pilot

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputChange
import org.json.JSONObject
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

    @Test fun todayCommandsSelectTheRowAndStepOnlyToAllowedNeighbours() {
        val a = DropRow("a", "today", "main", "a")
        val b = DropRow("b", "today", "main", "b")
        val evening = DropRow("target:evening", "today", "evening")
        val rows = listOf(a, b, evening)
        val sent = mutableListOf<InsertionPlace>()
        var selected = false
        fun commands(manual: Boolean, cross: Boolean, editable: Boolean = true) = rowCommands(
            RowActions(select = { selected = true }),
            DragSource(rows, "1", "today", manual, cross).rowSteps(rows, b, setOf(b.key), true, { it }, sent::add),
            editable, picked = false)
        val locked = commands(manual = true, cross = true, editable = false)
        assertNull(locked.select)
        assertTrue(locked.steps.isEmpty())
        val sorted = commands(manual = false, cross = true)
        sorted.select!!.invoke()
        assertTrue(selected)
        assertTrue(sent.isEmpty())
        assertTrue(sorted.steps.single().action())
        assertEquals(InsertionPlace("today", "evening", null, true, evening.key), sent.single())
        assertTrue(commands(manual = true, cross = false).steps.single().action())
        assertEquals(InsertionPlace("today", "main", a.id, false, a.key), sent.last())
        assertTrue(commands(manual = false, cross = false).steps.isEmpty())
    }

    @Test fun onlyPickedRowsCanMoveTheSelectionAndItsMembersAreSkipped() {
        val rows = listOf("a", "b", "c").map { DropRow(it, "inbox", "main", it) }
        val sent = mutableListOf<InsertionPlace>()
        val source = DragSource(rows, "1", "inbox", manual = true, cross = false)
        val steps = source.rowSteps(rows, rows.first(), setOf("a", "b"), true, { it }, sent::add)
        val bulk = RowActions(selecting = true, select = { error("must not start another selection") })
        assertTrue(rowCommands(bulk, steps, editable = true, picked = false).steps.isEmpty())
        val commands = rowCommands(bulk, steps, editable = true, picked = true)
        assertNull(commands.select)
        assertTrue(commands.steps.single().action())
        assertEquals(InsertionPlace("inbox", "main", "c", true, "c"), sent.single())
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

    private fun task(id: String, revision: String = "1") = TaskRow(id, id, "next", false,
        RowMeta(emptyList(), null, null, false, RowSwipe("done", "", ""), false, "", false, null, false, null, null), null, false, revision, null)
    private fun held(id: String, revision: String = "1", list: String = "today", group: String = "main") =
        DragEntry(id, id, DropRow(id, list, group, id), task(id, revision))
    private fun byKey(vararg entries: DragEntry<String>) = entries.associateBy { it.key }

    @Test fun aRefreshEndsTheDragOnlyWhenItChangedARowInTheHand() {
        val seen = mapOf("a" to held("a").seen)
        assertTrue(liftHolds(seen, byKey(held("b", "2"), held("a"), held("c"))))
        assertFalse(liftHolds(seen, byKey(held("a", "2"), held("b"))))
        assertFalse(liftHolds(seen, byKey(held("a", group = "evening"), held("b"))))
        assertFalse(liftHolds(seen, byKey(held("b"))))
        assertFalse(liftHolds(seen + ("b" to held("b").seen), byKey(held("a"), held("b", "2"))))
    }

    @Test fun aPlaceGoesWithTheRowItLeansOn() {
        val place = InsertionPlace("today", "main", "b", true, "b")
        assertTrue(place.holds(listOf(DropRow("b", "today", "main", "b"))))
        assertFalse(place.holds(listOf(DropRow("b", "today", "evening", "b"))))
        assertFalse(place.holds(emptyList()))
    }

    @Test fun aRowThatCannotTakeTheCardClearsItsPlaceButItsOwnSlotDoesNot() {
        val open = "project:p"
        val rows = listOf(RowBounds(DropRow("b", open, "main", "b"), 0, 50), RowBounds(DropRow("a", open, "main", "a"), 50, 50),
            RowBounds(DropRow("later:later", "later:p", "main"), 100, 50), RowBounds(DropRow("l", "later:p", "main", "l"), 150, 50))
        val place = InsertionPlace(open, "main", "b", true, "b")
        fun follow(top: Float) = followedPlace(rows, top, 50, 50, open, setOf("a"), place) { true }
        assertEquals(place, follow(50f))
        assertEquals("a card that leans over the edge is still over its own slot", place, follow(70f))
        assertNull(follow(80f))
        assertNull(follow(150f))
        assertNull(follow(400f))
        assertEquals(InsertionPlace(open, "main", "b", false, "b"), follow(0f))
        assertNull(followedPlace(rows, 0f, 50, 50, open, setOf("a"), place) { false })
    }

    @Test fun aRangeExtendingPastTheLoadedPageCannotMoveInPart() {
        val page = listOf(held("a", list = "project:p"), held("b", list = "project:p"))
        assertTrue(incompleteSelection(page, setOf("a", "b", "unloaded")))
        assertFalse(incompleteSelection(page, setOf("a", "b")))
    }

    @Test fun aSelectionOfCurrentAndLaterTasksIsNotLifted() {
        val entries = listOf(held("a", list = "project:p"), held("b", list = "project:p"), held("l", list = "later:p"),
            DragEntry("h", "h", DropRow("h", "headings:p", "main", "h")))
        fun mixed(vararg ids: String) = mixedSelection(entries, "project:p") { it.id in ids }
        assertTrue(mixed("a", "l"))
        assertFalse(mixed("a", "b"))
        assertFalse(mixed("a", "h"))
    }

    @Test fun aDropWaitingForAnOperationThatFailsSaysSo() {
        val calls = mutableListOf<String>()
        var idle = true
        var waiting = {}
        fun drop() = queuedDrop({ waiting = it }, { idle }, failed = { calls += "failed" }) { calls += "sent" }
        drop()
        assertEquals(emptyList<String>(), calls)
        waiting()
        drop()
        idle = false
        waiting()
        assertEquals(listOf("sent", "failed"), calls)
    }

    @Test fun aDropIsPlannedOnceSoARetrySendsTheSameText() {
        val asked = mutableListOf<String>()
        val plan = { input: String -> asked += input; JSONObject().put("kind", "task").put("rows", asked.size) }
        val sent = plannedDrop("r1", """{"list":"today","requestId":"r1"}""", plan)
        assertEquals(sent, plannedDrop("r1", """{"list":"today","requestId":"r1"}""", plan))
        assertEquals(1, asked.size)
        assertEquals("r1", JSONObject(sent).getString("requestId"))
        assertEquals("task", JSONObject(sent).getJSONObject("plan").getString("kind"))
        assertFalse(JSONObject(sent).has("list"))
        dropSettled("r1")
        plannedDrop("r1", """{"list":"today","requestId":"r1"}""", plan)
        assertEquals(2, asked.size)
        dropSettled("r1")
        val undo = """{"undo":"u","requestId":"r2"}"""
        assertEquals(undo, plannedDrop("r2", undo, plan))
        assertEquals(2, asked.size)
    }

    private fun section(kind: String, id: String, collapsed: Boolean? = null) = DetailSection(kind, id, id.uppercase(), 1, collapsed, null)
    private fun detail(id: String) = DetailTask(task(id), null)
    private fun page(laterFolded: Boolean) = projectEntries(listOf(detail("a"), section("section", "s1", false), section("section", "s2", false), section("section", "s3", false),
        section("later", "later", laterFolded)) + (if (laterFolded) emptyList() else listOf(detail("l"), section("later-section", "s2"), detail("m"))) + section("logged", "logged", true), "p")

    @Test fun laterOffersItsEmptyHeadingsAsDestinationsInPageOrder() {
        val entries = page(laterFolded = false)
        assertEquals(listOf("later:later", "task:l", "later-section:s1", "later-section:s2", "task:m", "later-section:s3", "logged:logged"),
            entries.map { it.key }.dropWhile { it != "later:later" })
        assertEquals("only there during a drag", listOf("later-section:s1", "later-section:s3"), entries.filter { it.temporary }.map { it.key })
        assertTrue(page(laterFolded = true).none { it.temporary })
    }

    @Test fun talkBackMovesALaterTaskIntoAHeadingWithNoLaterTask() {
        val rows = page(laterFolded = false).mapNotNull { it.row }
        fun step(id: String, down: Boolean) = rows.first { it.id == id }.let { neighbourPlace(rows, it, setOf(it.key), down, true) }
        assertEquals(InsertionPlace("later:p", "section:s1", null, true, "later-section:s1"), step("l", true))
        assertEquals(InsertionPlace("later:p", "section:s3", null, true, "later-section:s3"), step("m", true))
        assertEquals("a current task does not see them", "section:s1", step("a", true)?.group)
        assertEquals("project:p", step("a", true)?.list)
    }

    @Test fun moveToAreaShowsItsPickerWhereverItWasAsked() {
        assertTrue(projectOverlaysShown(Screen.Projects, null, areaMove = false))
        assertFalse(projectOverlaysShown(Screen.Projects, "p", areaMove = false))
        assertFalse(projectOverlaysShown(Screen.Today, null, areaMove = false))
        for (screen in Screen.entries) assertTrue(projectOverlaysShown(screen, null, areaMove = true))
    }
}

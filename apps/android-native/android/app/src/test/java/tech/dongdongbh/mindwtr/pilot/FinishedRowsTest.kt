package tech.dongdongbh.mindwtr.pilot

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class FinishedRowsTest {
    private val timers = ArrayList<() -> Unit>()
    private val finished = FinishedRows { _, run -> timers += run }
    private val receipt = JSONObject().put("id", "b")

    private fun row(id: String, revision: String = "1") = TaskRow(id, id, "next", false,
        RowMeta(emptyList(), null, null, false, RowSwipe("done", "", ""), false, "", false, null, false, null, null),
        null, false, revision, null)

    private fun shown(previous: List<Any>, next: List<Any>, open: Any? = null) = finished.shown(previous, next,
        key = { if (it is TaskRow) "task:${it.id}" else it }, row = { it as? TaskRow }, heading = { it is String }, open = open)

    private fun ids(items: List<Any>) = items.map { if (it is TaskRow) it.id else it }

    private fun fire() { timers.toList().also { timers.clear() }.forEach { it() } }

    @Test fun tappingDuringCompletionReopensThePendingWriteInsteadOfRestoringToInbox() {
        val task = row("b")
        var restored = false
        fun tap(closed: Boolean, selecting: Boolean = false) = rowTick(selecting, finished.ticked(task), closed,
            complete = RowTick("complete") { finished.begin(task.id, task.taskRevision) },
            undo = RowTick("undo") { finished.reopen(task.id) },
            restore = RowTick("restore") { restored = true })
        assertNull(tap(closed = false, selecting = true))
        tap(closed = false)!!.onClick()
        assertTrue(finished.wanted(task.id))
        tap(closed = true)!!.onClick()
        assertFalse(finished.wanted(task.id))
        assertFalse(restored)
        assertNull(tap(closed = true))
        finished.reopened(task.id)
        fire()
        tap(closed = true)!!.onClick()
        assertTrue(restored)
    }

    @Test fun aCompletionIsWrittenOnce() {
        assertTrue(finished.begin("b", "1"))
        assertFalse(finished.begin("b", "1"))
        finished.saved("b", receipt)
        assertFalse(finished.begin("b", "1"))
        assertTrue(finished.begin("b", "2"))
    }

    @Test fun aQueuedCompletionCancelledBeforeItsWriteIsNeverSent() {
        finished.begin("b", "1")
        assertNull(finished.reopen("b"))
        assertFalse(finished.wanted("b"))
    }

    @Test fun cancellingDuringTheWriteUndoesItOnceSaved() {
        finished.begin("b", "1")
        finished.reopen("b")
        assertFalse(finished.saved("b", receipt))
        assertEquals(false, finished.ticked(row("b")))
    }

    @Test fun cancellingAfterTheWriteReturnsItsReceipt() {
        finished.begin("b", "1")
        assertTrue(finished.saved("b", receipt))
        assertSame(receipt, finished.reopen("b"))
        fire()
        assertEquals(false, finished.ticked(row("b")))
    }

    @Test fun aRowStillShownAfterItsTimeCanBeUndone() {
        finished.begin("b", "1")
        finished.saved("b", receipt)
        fire()
        assertEquals(true, finished.ticked(row("b")))
        assertSame(receipt, finished.reopen("b"))
    }

    @Test fun aFailedWriteShowsTheRealRow() {
        finished.begin("b", "1")
        finished.drop("b")
        assertNull(finished.ticked(row("b")))
        assertEquals(listOf("a"), ids(shown(listOf(row("a"), row("b")), listOf(row("a")))))
    }

    @Test fun aFinishedRowStaysInPlaceWithItsHeadingUntilItsTime() {
        val before = listOf("One", row("a"), "Two", row("b"), "Three", row("c"))
        val after = listOf("One", row("a"), "Three", row("c"), row("d"))
        finished.begin("b", "1")
        finished.saved("b", receipt)
        val held = shown(before, after)
        assertEquals(listOf("One", "a", "Two", "b", "Three", "c", "d"), ids(held))
        assertEquals(ids(held), ids(shown(held, after)))
        fire()
        assertEquals(ids(after), ids(shown(held, after)))
    }

    @Test fun severalCompletionsLeaveTogether() {
        val before = listOf(row("a"), row("b"), row("c"))
        finished.begin("a", "1")
        finished.saved("a", receipt)
        finished.begin("b", "1")
        finished.saved("b", receipt)
        timers.removeAt(0)()
        assertEquals(listOf("a", "b", "c"), ids(shown(before, listOf(row("c")))))
        fire()
        assertEquals(listOf("c"), ids(shown(before, listOf(row("c")))))
    }

    @Test fun anUndoneRowStaysUntilTheListHasItAgain() {
        val before = listOf(row("a"), row("b"))
        finished.begin("b", "1")
        finished.saved("b", receipt)
        finished.reopen("b")
        assertEquals(listOf("a", "b"), ids(shown(before, listOf(row("a")))))
        val back = listOf(row("b", "3"), row("a"))
        assertSame(back[0], shown(before, back)[0])
        assertNull(finished.ticked(row("b", "3")))
    }

    @Test fun aCompletionFromTheOpenCardIsWrittenOnTheRevisionItsEditsMade() {
        assertTrue(finished.begin("b", "1", editing = true))
        assertFalse(finished.begin("b", "2"))
        assertFalse(finished.wanted("b"))
        assertEquals(true, finished.ticked(row("b", "2")))
        assertTrue(finished.edited("b", "2"))
        assertTrue(finished.wanted("b"))
        finished.saved("b", receipt)
        assertEquals(listOf("a", "b"), ids(shown(listOf(row("a"), row("b", "2")), listOf(row("a")))))
    }

    @Test fun aCompletionCancelledWhileTheCardSavesIsNeverSent() {
        finished.begin("b", "1", editing = true)
        finished.reopen("b")
        assertFalse(finished.edited("b", "2"))
    }

    @Test fun theOpenRowStaysInPlaceUntilItIsClosed() {
        val before = listOf("One", row("a"), "Two", row("b"), row("c"))
        val after = listOf("One", row("b", "2"), row("a"), row("c"))
        val held = shown(before, after, open = "task:b")
        assertEquals(listOf("One", "a", "Two", "b", "c"), ids(held))
        assertEquals(ids(after), ids(shown(held, after)))
        assertEquals(ids(before), ids(shown(before, listOf("One", row("a"), row("c")), open = "task:b")))
    }
}

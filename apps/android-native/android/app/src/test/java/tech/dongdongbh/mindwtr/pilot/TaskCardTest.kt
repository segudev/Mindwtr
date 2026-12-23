package tech.dongdongbh.mindwtr.pilot

import androidx.lifecycle.SavedStateHandle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TaskCardTest {
    private val sent = ArrayList<String>()
    private val saved = SavedStateHandle()

    private val shell = object : CardShell {
        override var place: String? = "today"
        override var editor: TaskEditor? = null
        override var busy = false
        override val finished = FinishedRows { _, _ -> }
        override fun whenIdle(run: () -> Unit) = run()
        override fun openEditor(id: String) { sent += "full $id" }
        override fun read(id: String, wanted: () -> Boolean, finished: () -> Unit): Boolean {
            if (wanted()) editor = editorOf(id)
            finished()
            return true
        }
        override fun save() { sent += "save ${editor?.id}" }
        override fun complete(row: TaskRow, inboxRow: Boolean) { sent += "complete ${row.id}" }
        override fun completeSaved(row: TaskRow, inboxRow: Boolean) { sent += "complete saved ${row.id} ${row.taskRevision}" }
    }
    private val card = TaskCardModel(shell, saved)

    private fun editorOf(id: String) = TaskEditor.open(editorModel(id), "task")

    private fun row(id: String) = TaskRow(id, id, "next", false,
        RowMeta(emptyList(), null, null, false, RowSwipe("done", "", ""), false, "", false, null, false, null, null),
        null, false, "1", null)

    private fun closed() {
        shell.editor = null
        card.closed()
    }

    @Test fun `a card closed twice is saved once`() {
        card.open("task:a", "a")
        card.close()
        card.close()
        card.seen(null)
        assertEquals(listOf("save a"), sent)
        assertTrue(card.closing)
        closed()
        assertNull(card.open)
    }

    @Test fun `another row opens only after the first is saved`() {
        card.open("task:a", "a")
        card.open("task:b", "b")
        assertEquals("a", card.open?.id)
        shell.busy = true
        closed()
        assertNull(card.open)
        shell.busy = false
        card.proceed()
        assertEquals("b", card.open?.id)
        assertEquals("b", shell.editor?.id)
        assertEquals(listOf("save a"), sent)
    }

    @Test fun `a completion waits for the edits of the card`() {
        card.open("task:a", "a")
        card.complete(row("a"), false)
        card.complete(row("a"), false)
        assertEquals(listOf("save a"), sent)
        closed()
        assertEquals(listOf("save a", "complete saved a 1"), sent)
    }

    @Test fun `completion uses the write receipt if the card saved before closing`() {
        card.open("task:a", "a")
        card.complete(row("a"), false)
        card.saved("a", "2")
        closed()
        assertEquals(listOf("save a", "complete saved a 2"), sent)
    }

    @Test fun `duplicate in full editor waits for success and is cancelled on failure`() {
        shell.editor = editorOf("a").edit(mapOf("title" to "Edited"))
        card.close { sent += "duplicate" }
        card.failed()
        assertEquals("Edited", shell.editor?.text("title"))
        closed()
        assertEquals(listOf("save a"), sent)
        shell.editor = editorOf("b")
        card.close { sent += "duplicate" }
        closed()
        assertFalse(card.closing)
        assertEquals(listOf("save a", "save b", "duplicate"), sent)
    }

    @Test fun `destructive project actions run only after a successful card save`() {
        card.open("task:a", "a")
        shell.editor = shell.editor!!.edit(mapOf("title" to "Edited"))
        card.close { sent += "delete" }
        card.failed()
        closed()
        assertEquals(listOf("save a"), sent)
        card.open("task:b", "b")
        card.close { sent += "complete project" }
        shell.busy = true
        closed()
        assertEquals(listOf("save a", "save b"), sent)
        shell.busy = false
        card.proceed()
        assertEquals("complete project", sent.last())
    }

    @Test fun `a failed save opens the full editor and sends nothing more`() {
        card.open("task:a", "a")
        card.complete(row("a"), false)
        card.failed()
        assertNull(card.open)
        assertEquals("a", shell.editor?.id)
        assertNull(shell.finished.ticked(row("a")))
        closed()
        assertEquals(listOf("save a"), sent)
    }

    @Test fun `More keeps the draft open and saves nothing`() {
        card.open("task:a", "a")
        val draft = shell.editor
        card.expand()
        assertNull(card.open)
        assertEquals(draft, shell.editor)
        assertTrue(sent.isEmpty())
    }

    @Test fun `leaving the list saves the card`() {
        card.open("task:a", "a")
        card.seen("someday")
        assertEquals(listOf("save a"), sent)
    }

    @Test fun `a restored card opens only in its list`() {
        card.open("task:a", "a")
        val back = TaskCardModel(shell, saved)
        back.restore("b")
        assertNull(back.open)
        back.restore("a")
        back.seen("today")
        assertEquals(card.open, back.open)

        val elsewhere = TaskCardModel(shell, saved)
        elsewhere.restore("a")
        elsewhere.seen("inbox")
        assertNull(elsewhere.open)
        assertEquals("a", shell.editor?.id)
        assertFalse(elsewhere.closing)
        assertTrue(sent.isEmpty())
    }
}

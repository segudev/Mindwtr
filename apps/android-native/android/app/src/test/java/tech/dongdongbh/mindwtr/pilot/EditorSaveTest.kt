package tech.dongdongbh.mindwtr.pilot

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

internal fun editorModel(id: String = "t1", revision: String = "1", draft: Map<String, Any?> = mapOf("title" to "Call", "description" to ""),
                         checklist: String = "[]"): EditorModel {
    val date = JSONObject("""{"value":"","label":"","hasTime":false,"dateOnly":"","picker":{"date":"","time":""},"quickDates":[]}""")
    val model = JSONObject().put("version", 1).put("id", id).put("readOnly", false).put("focusStar", JSONObject())
        .put("draft", JSONObject(draft.mapValues { it.value ?: JSONObject.NULL }))
        .put("layout", JSONObject("""{"sections":[],"showSomedaySection":false,"recurrence":{"dailyInterval":1,"monthlyPattern":"date"}}"""))
        .put("options", JSONObject(listOf("statuses", "priorities", "energyLevels", "recurrences", "timeEstimates", "projects", "sections", "areas", "somedaySections")
            .associateWith { JSONArray() }))
        .put("fields", JSONObject().put("startTime", date).put("dueDate", date).put("reviewAt", date).put("dateIssue", "")
            .put("recurrence", JSONObject()).put("reminders", JSONObject()).put("timeEstimate", JSONObject()).put("timeSpent", JSONObject("""{"enabled":false}""")))
    return EditorModel.of(model, JSONObject().put("checklistBase", JSONArray(checklist)).put("taskRevision", revision))
}

class EditorSaveTest {
    private fun items(vararg titles: String) =
        JSONArray(titles.mapIndexed { index, title -> JSONObject().put("id", "c$index").put("title", title).put("isCompleted", false) }).toString()

    private fun save(editor: TaskEditor) = FailedAction("saveDraft", editor.id, editor.checklistSave, base = editor.base, patch = editor.patch,
        attachments = editor.attachmentsSave)

    private fun open(checklist: String = "[]") = TaskEditor.open(editorModel(checklist = checklist), "card")

    private fun written(title: String, description: String, checklist: String = "[]") =
        TaskEditor.open(editorModel(revision = "2", draft = mapOf("title" to title, "description" to description), checklist = checklist), "task")

    @Test fun `a failed read retries only the read and preserves later edits even if both reads fail`() {
        val sent = open().edit(mapOf("title" to "B"))
        val typed = sent.edit(mapOf("title" to "C"))
        val receipt = JSONObject("""{"draft":{"title":"B","description":""},"taskRevision":"2"}""")
        var reads = 0
        val fresh = sent.afterWrite(receipt, save(sent)) { reads++; error("offline") }
        val kept = typed.saved(fresh, save(sent))
        assertEquals(2, reads)
        assertFalse(sent.saved(fresh, save(sent)).unsaved)
        assertFalse(kept.state().has("pending"))
        assertEquals(save(kept), save(TaskEditor.restore(fresh.model, kept.state())))
        assertEquals(draftLiteral("B"), kept.base["title"])
        assertEquals(draftLiteral("C"), kept.patch["title"])
    }

    @Test fun `close waits for the background write even when the title has reverted`() {
        val sent = open().edit(mapOf("title" to "B"))
        val reverted = sent.edit(mapOf("title" to "Call"))
        assertFalse(reverted.unsaved)
        assertTrue(reverted.waitForSave(true))
        val kept = reverted.saved(written("B", ""), save(sent))
        assertTrue(kept.unsaved)
        assertEquals(draftLiteral("Call"), kept.patch["title"])
    }

    @Test fun `an editor kept open after its save has nothing left to save`() {
        val typed = open().edit(mapOf("title" to "Call Ana", "description" to "Tomorrow")).withChecklist(items("Number"))
        val kept = typed.saved(written("Call Ana", "Tomorrow", items("Number")), save(typed))
        assertFalse(kept.dirty)
        assertEquals("Call Ana", kept.text("title"))
        assertEquals("2", kept.model.taskRevision)
        assertEquals(items("Number"), kept.checklistNow)
        assertEquals(typed.session, kept.session)
        assertEquals("card", kept.tab)
    }

    @Test fun `the next save starts from what the background save wrote`() {
        val typed = open().edit(mapOf("title" to "Call Ana"))
        val again = typed.saved(written("Call Ana", ""), save(typed)).edit(mapOf("title" to "Call Bob"))
        assertEquals(mapOf("title" to draftLiteral("Call Ana")), again.base)
        assertEquals(mapOf("title" to draftLiteral("Call Bob")), again.patch)
    }

    @Test fun `text typed while the save runs stays to be saved`() {
        val sent = open().edit(mapOf("title" to "Call Ana"))
        val typed = sent.edit(mapOf("title" to "Call Ana now", "description" to "At noon")).withChecklist(items("Number"))
        val kept = typed.saved(written("Call Ana", ""), save(sent))
        assertEquals(mapOf("title" to draftLiteral("Call Ana now"), "description" to draftLiteral("At noon")), kept.patch)
        assertEquals(mapOf("title" to draftLiteral("Call Ana"), "description" to draftLiteral("")), kept.base)
        assertTrue(kept.checklistChanged)
        assertEquals("[]", JSONObject(kept.checklistSave).getJSONArray("base").toString())
    }

    @Test fun `text put back to the old value while the save runs is saved again`() {
        val sent = open().edit(mapOf("title" to "Call Ana"))
        val kept = sent.edit(mapOf("title" to "Call")).saved(written("Call Ana", ""), save(sent))
        assertEquals(mapOf("title" to draftLiteral("Call")), kept.patch)
        assertEquals(mapOf("title" to draftLiteral("Call Ana")), kept.base)
    }

    @Test fun `a token and a checklist line still being typed survive the save`() {
        val sent = open().edit(mapOf("title" to "Call Ana"))
        val kept = sent.typed("tags", "#ho").copy(checklistAdd = "Num").saved(written("Call Ana", ""), save(sent))
        assertEquals("#ho", kept.input("tags"))
        assertTrue(kept.waiting)
        assertEquals("Num", kept.checklistAdd)
    }

    @Test fun `the full editor takes the draft of the card as it is`() {
        val card = open(items("Number")).edit(mapOf("title" to "Call Ana")).typed("tags", "#ho").withChecklist(items("Number", "Hour"))
        val full = card.copy(tab = "task")
        assertEquals(save(card), save(full))
        assertEquals(card.session, full.session)
    }

    @Test fun `a draft read back after a process death gives the same card and the same save`() {
        val card = open(items("Number")).edit(mapOf("title" to "Call Ana")).withChecklist(items("Number", "Hour")).copy(checklistAdd = "Num")
        val back = TaskEditor.restore(card.model, JSONObject(card.state().toString()))
        assertEquals("card", back.tab)
        assertEquals("Num", back.checklistAdd)
        assertEquals(save(card), save(back))
    }
}

package tech.dongdongbh.mindwtr.pilot

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.lifecycle.SavedStateHandle


private val CARD_LISTS = THINGS_LISTS + setOf("inbox", "someday")

internal data class OpenCard(val place: String, val key: String, val id: String)

internal data class RenamedRow(val id: String, val revision: String, val title: String)


internal interface CardShell {
    val place: String?
    val editor: TaskEditor?
    val busy: Boolean
    val finished: FinishedRows
    fun whenIdle(run: () -> Unit)
    fun openEditor(id: String)
    fun read(id: String, wanted: () -> Boolean, finished: () -> Unit): Boolean
    fun save()
    fun complete(row: TaskRow, inboxRow: Boolean)
    fun completeSaved(row: TaskRow, inboxRow: Boolean)
}

internal fun InboxViewModel.cardShell() = object : CardShell {
    private val shell = this@cardShell
    override val place get() = cardPlace()
    override val editor get() = shell.editor
    override val busy get() = shell.busy
    override val finished get() = shell.finished
    override fun whenIdle(run: () -> Unit) = menu.whenIdle(run)
    override fun openEditor(id: String) = shell.openEditor(id)
    override fun read(id: String, wanted: () -> Boolean, finished: () -> Unit) = readCard(id, wanted, finished)
    override fun save() = saveEditor()
    override fun complete(row: TaskRow, inboxRow: Boolean) = shell.complete(row.id, row.taskRevision, askNext = true, inboxFeedback = inboxRow)
    override fun completeSaved(row: TaskRow, inboxRow: Boolean) = shell.completeSaved(row.id, row.taskRevision, inboxRow)
}

private fun InboxViewModel.cardPlace(): String? {
    if (search != null || processing?.hidden == false || capture != null || captureModal.open != null) return null
    if (menu.screen == MenuScreen.Projects || (menu.screen == null && screen == Screen.Projects && menu.quickView == "projects"))
        return openProjectId?.let { "project:$it" }
    val list = menu.list?.takeIf { it in CARD_LISTS } ?: return null
    return if (list == "area") "area:${menu.own(list).optString("id")}" else list
}


internal class TaskCardModel(private val shell: CardShell, private val saved: SavedStateHandle) {
    var open by mutableStateOf<OpenCard?>(null); private set
    var closing by mutableStateOf(false); private set
    var renamed by mutableStateOf<RenamedRow?>(null); private set
    var picker by mutableStateOf<String?>(null)
    var bounds: LayoutCoordinates? = null

    private var placed = false
    private var unshown = true
    private var completionRevision: String? = null
    private var completing: String? = null
    private var next: (() -> Unit)? = null

    val place: String? get() = shell.place

    fun open(key: String, id: String) {
        if (open != null) return close { open(key, id) }
        val opening = OpenCard(place ?: return shell.openEditor(id), key, id)
        placed = true
        show(opening)
        shell.whenIdle {
            if (open === opening && !shell.read(id, wanted = { open === opening && !closing }, finished = { if (shell.editor == null) lost(opening) })) lost(opening)
        }
    }

    fun close(then: (() -> Unit)? = null) {
        if (then != null) next = then
        if (closing) return
        if (shell.editor == null) {
            show(null)
            return proceed()
        }
        closing = true
        picker = null
        renamed = shell.editor?.let { editor -> editor.text("title").trim().takeIf(String::isNotEmpty)?.let { RenamedRow(editor.id, editor.model.taskRevision, it) } }
        shell.save()
    }

    fun complete(row: TaskRow, inboxRow: Boolean) {
        if (shell.editor == null) {
            close()
            return shell.complete(row, inboxRow)
        }
        if (closing || !shell.finished.begin(row.id, row.taskRevision, editing = true)) return
        completionRevision = shell.editor?.takeIf { it.id == row.id }?.model?.taskRevision ?: row.taskRevision
        completing = row.id
        close {
            completing = null
            shell.completeSaved(row.copy(taskRevision = completionRevision ?: row.taskRevision), inboxRow)
        }
    }

    fun saved(id: String, revision: String) {
        if (completing == id) completionRevision = revision
    }

    fun expand() {
        completing?.let(shell.finished::drop)
        next = null
        renamed = null
        show(null)
    }

    fun failed() { if (closing) expand() }

    fun firstShown(): Boolean = unshown.also { unshown = false }

    fun seen(at: String?) {
        val card = open ?: return
        if (at == card.place) placed = true else if (placed) close() else expand()
    }

    fun missing(key: String) { if (!closing && open?.key == key && open?.place == place) expand() }

    fun restore(id: String) {
        val (place, key, task) = saved.get<ArrayList<String>>("card") ?: return
        if (task == id) open = OpenCard(place, key, id)
    }

    fun closed() {
        if (open != null || closing) show(null)
        proceed()
    }

    fun proceed() {
        if (shell.editor != null || shell.busy) return
        val then = next ?: return
        next = null
        then()
    }

    private fun lost(opening: OpenCard) { if (open === opening) show(null) }

    private fun show(card: OpenCard?) {
        open = card
        unshown = true
        closing = false
        picker = null
        completing = null
        saved["card"] = card?.let { arrayListOf(it.place, it.key, it.id) }
    }
}

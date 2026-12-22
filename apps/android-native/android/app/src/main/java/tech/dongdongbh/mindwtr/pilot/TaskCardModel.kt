package tech.dongdongbh.mindwtr.pilot

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.lifecycle.SavedStateHandle


private val CARD_LISTS = THINGS_LISTS + setOf("inbox", "someday")

internal data class OpenCard(val place: String, val key: String, val id: String)

internal data class RenamedRow(val id: String, val revision: String, val title: String)


internal class TaskCardModel(private val shell: InboxViewModel, private val saved: SavedStateHandle) {
    var open by mutableStateOf<OpenCard?>(null); private set
    var closing by mutableStateOf(false); private set
    var renamed by mutableStateOf<RenamedRow?>(null); private set
    var picker by mutableStateOf<String?>(null)
    var bounds: LayoutCoordinates? = null

    private var placed = false
    private var unshown = true
    private var completing: String? = null
    private var next: (() -> Unit)? = null

    val place: String? get() {
        val menu = shell.menu
        if (shell.search != null || shell.processing?.hidden == false || shell.capture != null || shell.captureModal.open != null) return null
        if (menu.screen == MenuScreen.Projects || (menu.screen == null && shell.screen == Screen.Projects && menu.quickView == "projects"))
            return shell.openProjectId?.let { "project:$it" }
        val list = menu.list?.takeIf { it in CARD_LISTS } ?: return null
        return if (list == "area") "area:${menu.own(list).optString("id")}" else list
    }

    fun open(key: String, id: String) {
        if (open != null) return close { open(key, id) }
        val opening = OpenCard(place ?: return shell.openEditor(id), key, id)
        placed = true
        show(opening)
        shell.menu.whenIdle {
            if (open === opening && !shell.readCard(id, wanted = { open === opening && !closing }, finished = { if (shell.editor == null) lost(opening) })) lost(opening)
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
        shell.saveEditor()
    }

    fun complete(row: TaskRow, inboxRow: Boolean) {
        if (shell.editor == null) {
            close()
            return shell.complete(row.id, row.taskRevision, askNext = true, inboxFeedback = inboxRow)
        }
        if (closing || !shell.finished.begin(row.id, row.taskRevision, editing = true)) return
        completing = row.id
        close {
            completing = null
            shell.completeSaved(row.id, inboxRow)
        }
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
        if (open != null) show(null)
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

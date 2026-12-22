package tech.dongdongbh.mindwtr.pilot

import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject


internal class FinishedRows(private val later: (Long, () -> Unit) -> Unit) {
    private enum class Stage { Saving, Saved, Reopening, Due }
    private class Entry(val revision: String, val stage: Stage, val receipt: JSONObject? = null)

    private var entries by mutableStateOf(emptyMap<String, Entry>())
    private var round = 0

    private fun entry(row: TaskRow) = entries[row.id]?.takeIf { it.revision == row.taskRevision }

    fun ticked(row: TaskRow): Boolean? = entry(row)?.let { it.stage != Stage.Reopening }

    fun begin(id: String, revision: String): Boolean {
        val known = entries[id]
        if (known != null && known.stage != Stage.Due && known.revision == revision) return false
        entries = entries + (id to Entry(revision, Stage.Saving))
        return true
    }

    fun wanted(id: String): Boolean = entries[id]?.stage == Stage.Saving

    fun reopening(id: String): Boolean = entries[id]?.stage == Stage.Reopening

    fun saved(id: String, receipt: JSONObject): Boolean {
        val known = entries[id] ?: return true
        if (known.stage == Stage.Reopening) {
            entries = entries + (id to Entry(known.revision, Stage.Reopening, receipt))
            return false
        }
        entries = entries + (id to Entry(known.revision, Stage.Saved, receipt))
        val mine = ++round
        later(Motion.LINGER) { if (mine == round) markDue() }
        return true
    }

    private fun markDue() {
        entries = entries.filterValues { it.stage != Stage.Due }
            .mapValues { (_, entry) -> if (entry.stage == Stage.Saved) Entry(entry.revision, Stage.Due, entry.receipt) else entry }
    }

    fun reopen(id: String): JSONObject? {
        val known = entries[id] ?: return null
        if (known.stage == Stage.Due) drop(id)
        else entries = entries + (id to Entry(known.revision, Stage.Reopening, known.receipt))
        return known.receipt
    }

    fun reopened(id: String) {
        val known = entries[id] ?: return
        later(Motion.LINGER) { if (entries[id] === known) drop(id) }
    }

    fun drop(id: String) { entries = entries - id }

    fun <T> shown(previous: List<T>, next: List<T>, key: (T) -> Any, row: (T) -> TaskRow?, heading: (T) -> Boolean): List<T> {
        if (entries.isEmpty()) return next
        val arrived = next.mapNotNull(row).associateBy { it.id }
        val held = previous.mapNotNull(row).filter { holds(it, arrived[it.id]) }.mapTo(HashSet()) { it.id }
        if (held.isEmpty()) return next
        val placed = next.filterTo(ArrayList()) { row(it)?.id !in held }
        val present = placed.mapTo(HashSet(), key)
        val kept = HashSet<Any>()
        previous.forEachIndexed { index, item ->
            if (row(item)?.id !in held) return@forEachIndexed
            kept += key(item)
            var at = index - 1
            while (at >= 0 && !heading(previous[at])) at--
            while (at >= 0 && heading(previous[at])) kept += key(previous[at--])
        }
        var after: Any? = null
        for (item in previous) {
            val own = key(item)
            if (own in kept && present.add(own)) placed.add(placed.indexOfFirst { key(it) == after } + 1, item)
            if (own in present) after = own
        }
        return placed
    }

    private fun holds(row: TaskRow, next: TaskRow?): Boolean {
        val entry = entry(row) ?: return false
        return when (entry.stage) {
            Stage.Due -> false
            Stage.Reopening -> next == null
            else -> next?.taskRevision != entry.revision
        }
    }
}


@Composable
internal fun <T> lingering(model: InboxViewModel, scope: Any?, items: List<T>, key: (T) -> Any, row: (T) -> TaskRow?,
                           heading: (T) -> Boolean = { row(it) == null }): List<T> {
    val last = remember(scope) { arrayOf(items) }
    val shown = model.finished.shown(last[0], items, key, row, heading)
    SideEffect { last[0] = shown }
    return shown
}

@Composable
internal fun lingering(model: InboxViewModel, page: MenuPage): List<MenuItem> =
    lingering(model, page.list, page.items, MenuItem::key, MenuItem::row)

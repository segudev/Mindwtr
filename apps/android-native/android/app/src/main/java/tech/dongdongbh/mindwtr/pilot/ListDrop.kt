package tech.dongdongbh.mindwtr.pilot

internal data class DropRow(
    val key: String, val list: String, val group: String, val id: String? = null,
    val childList: String? = null, val childGroup: String? = null,
) {
    fun groupIn(list: String) = if (childList == list) childGroup else group.takeIf { this.list == list }
}

internal data class InsertionPlace(
    val list: String, val group: String, val id: String?, val after: Boolean, val key: String,
)

internal data class RowBounds(val row: DropRow, val top: Int, val height: Int)

private fun placeAt(row: DropRow, list: String, after: Boolean): InsertionPlace? {
    val group = row.groupIn(list) ?: return null
    val id = row.id.takeIf { row.list == list }
    return InsertionPlace(list, group, id, id == null || after, row.key)
}

internal fun insertionAt(rows: List<RowBounds>, y: Float, list: String): InsertionPlace? {
    val hit = rows.firstOrNull { y >= it.top && y < it.top + it.height } ?: return null
    return placeAt(hit.row, list, y >= hit.top + hit.height / 2f)
}

internal fun leadingPlace(rows: List<RowBounds>, top: Float, height: Int, slot: Int?, list: String): InsertionPlace? {
    if (rows.isEmpty()) return null
    val edge = if (slot == null || top > slot) top + height else top
    return insertionAt(rows, edge.coerceIn(rows.first().top.toFloat(), rows.last().run { this.top + this.height - 1f }), list)
}

/** Where the card goes now. Over its own slot it keeps [place]; over a row that cannot take it, it has none. */
internal fun followedPlace(
    rows: List<RowBounds>, top: Float, height: Int, slot: Int?, list: String, moving: Set<String>, place: InsertionPlace?, allowed: (InsertionPlace) -> Boolean,
): InsertionPlace? {
    val hit = leadingPlace(rows, top, height, slot, list)
    if (hit != null) return if (hit.key in moving) place else hit.takeIf(allowed)
    if (rows.isEmpty()) return null
    val middle = (top + height / 2f).coerceIn(rows.first().top.toFloat(), rows.last().run { this.top + this.height - 1f })
    return place?.takeIf { rows.any { middle >= it.top && middle < it.top + it.height && it.row.groupIn(list) != null } }
}

/** False once a refresh took the row this place leans on away, or moved it to another group. */
internal fun InsertionPlace.holds(rows: List<DropRow>) = rows.any { it.key == key && it.groupIn(list) == group }

/** False once a refresh changed or removed a row the user picked up: what they saw is no longer what a drop would overwrite. */
internal fun liftHolds(seen: Map<String, Any?>, now: Map<String, DragEntry<*>>) = seen.all { (key, was) -> now[key]?.seen == was }

/** A selection moves whole or not at all: rows of another list, like Later, cannot go to the same place. */
internal fun incompleteSelection(entries: List<DragEntry<*>>, selected: Set<String>): Boolean {
    val loaded = entries.mapNotNullTo(HashSet()) { if (it.task != null) it.row?.id else null }
    return !loaded.containsAll(selected)
}

internal fun mixedSelection(entries: List<DragEntry<*>>, list: String, picked: (DropRow) -> Boolean) =
    entries.any { it.task != null && it.row != null && it.row.list != list && picked(it.row) }

/** The operation a drop waits for can fail, and then the drop has to say that it did not happen. */
internal fun queuedDrop(whenIdle: (() -> Unit) -> Unit, idle: () -> Boolean, failed: () -> Unit, send: () -> Unit) =
    whenIdle { if (idle()) send() else failed() }

internal fun endPlace(rows: List<DropRow>, list: String): InsertionPlace? {
    val last = rows.lastOrNull() ?: return InsertionPlace(list, "main", null, true, "")
    return placeAt(last, list, true)
}

internal fun sameSlot(rows: List<DropRow>, one: InsertionPlace, other: InsertionPlace): Boolean {
    fun slot(place: InsertionPlace) = rows.indexOfFirst { it.key == place.key } + if (place.after) 1 else 0
    return one.list == other.list && one.group == other.group && slot(one) == slot(other)
}

internal fun neighbourPlace(rows: List<DropRow>, row: DropRow, moving: Set<String>, down: Boolean, manual: Boolean): InsertionPlace? {
    val ahead = if (down) rows else rows.asReversed()
    for (target in ahead.drop(ahead.indexOf(row) + 1)) {
        if (target.key in moving) continue
        val same = target.groupIn(row.list) == row.group
        val place = placeAt(target, row.list, same == down) ?: continue
        if (!same || manual && place.id != null) return place
    }
    return null
}

internal fun <T> placedRows(rows: List<T>, moving: Set<String>, place: InsertionPlace, describe: (T) -> DropRow?): List<T> {
    val parents = rows.mapNotNull(describe).filter { it.key in moving && it.childList != null }
    val (carried, stationary) = rows.partition { value ->
        val row = describe(value)
        row != null && (row.key in moving || parents.any { it.childList == row.list && it.childGroup == row.group })
    }
    val rest = stationary.toMutableList()
    val anchor = rest.indexOfFirst { describe(it)?.key == place.key }
    if (anchor < 0) return rows
    val target = describe(rest[anchor]) ?: return rows
    var index = if (place.after) anchor + 1 else anchor
    if (place.after && target.list == place.list && target.childList != null) {
        while (index < rest.size && describe(rest[index])?.group == target.childGroup) index++
    }
    rest.addAll(index, carried)
    return rest
}

internal fun slideIds(order: List<String>, from: String, to: String, initial: Set<String>, except: Boolean): Set<String> {
    val start = order.indexOf(from)
    val end = order.indexOf(to)
    if (start < 0 || end < 0) return initial
    val range = order.subList(minOf(start, end), maxOf(start, end) + 1)
    return if (except) initial - range.toSet() else initial + range
}

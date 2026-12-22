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

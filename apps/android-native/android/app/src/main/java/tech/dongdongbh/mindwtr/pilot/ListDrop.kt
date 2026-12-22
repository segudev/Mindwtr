package tech.dongdongbh.mindwtr.pilot

internal data class DropRow(
    val key: String, val list: String, val group: String, val id: String? = null,
    val childList: String? = null, val childGroup: String? = null,
)

internal data class InsertionPlace(
    val list: String, val group: String, val id: String?, val after: Boolean, val key: String,
)

internal data class RowBounds(val row: DropRow, val top: Int, val height: Int)

internal fun insertionAt(rows: List<RowBounds>, y: Float, list: String): InsertionPlace? {
    val hit = rows.firstOrNull { y >= it.top && y < it.top + it.height } ?: return null
    val row = hit.row
    if (row.childList == list && row.childGroup != null) return InsertionPlace(list, row.childGroup, null, true, row.key)
    if (row.list != list) return null
    return InsertionPlace(list, row.group, row.id, row.id == null || y >= hit.top + hit.height / 2f, row.key)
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

package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import java.text.SimpleDateFormat
import java.util.Calendar.*
import java.util.GregorianCalendar
import java.util.Locale
import kotlinx.coroutines.delay
import org.json.JSONObject
import androidx.compose.ui.graphics.vector.ImageVector

@Composable
internal fun PickerHeader(title: String, canClear: Boolean, clear: (() -> Unit)?, done: () -> Unit, doneTag: String = "picker-done") {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = rnText(21, 600), color = c.text, maxLines = 2, modifier = Modifier.weight(1f).semantics { heading() })
        if (clear != null) IconButton(onClick = { clear(); done() }, enabled = canClear, modifier = Modifier.size(48.dp).testTag("picker-clear")) {
            Icon(Lucide.X, t("common.clear"), tint = c.danger.copy(alpha = if (canClear) 1f else .38f))
        }
        IconButton(onClick = done, modifier = Modifier.size(48.dp).testTag(doneTag)) { Icon(Lucide.Check, t("common.done"), tint = c.success) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PickerSheet(title: String, dismiss: () -> Unit, clear: (() -> Unit)? = null, canClear: Boolean = true,
                         modifier: Modifier = Modifier, done: () -> Unit = dismiss, content: @Composable ColumnScope.() -> Unit) {
    val c = LocalTheme.current.colors
    ModalBottomSheet(onDismissRequest = dismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.cardBg) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 24.dp).then(modifier)) {
            PickerHeader(title, canClear, clear, done)
            content()
        }
    }
}

private fun GregorianCalendar.iso() = pickedDay(get(YEAR), get(MONTH), get(DAY_OF_MONTH))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SchedulePicker(model: InboxViewModel, start: String, deadline: String, evening: Boolean, someday: Boolean,
                            enabled: Boolean, dismiss: () -> Unit, apply: (JSONObject) -> Unit,
                            initial: String = "startTime", advanced: @Composable (Boolean) -> Unit = {}) {
    val c = LocalTheme.current.colors
    var field by rememberSaveable { mutableStateOf(initial) }
    val whenTab = field == "startTime"
    val chosen = if (whenTab) start else deadline
    val day = chosen.take(10).takeIf { it.isNotBlank() }
    val clock = start.substringAfter('T', "").take(5).takeIf { !evening && it.isNotBlank() }
    var query by rememberSaveable(field) { mutableStateOf("") }
    var calendar by remember { mutableStateOf<JSONObject?>(null) }
    var results by remember(field, query) { mutableStateOf(emptyList<JSONObject>()) }
    var submit by remember(field, query) { mutableStateOf(false) }
    var editing by rememberSaveable(field) { mutableStateOf(false) }
    val currentQuery = query
    val currentField = field
    LaunchedEffect(currentField, currentQuery, model.busy) {
        if (model.busy) return@LaunchedEffect
        if (currentQuery.isNotBlank()) delay(100)
        val input = JSONObject().put("field", currentField).put("query", currentQuery).toString()
        model.background(emptyList(), { runtime -> runtime.menuRead("thingsWhen", input) }) { reply, _ ->
            calendar = reply
            if (query == currentQuery && field == currentField) results = reply.menuObjects("suggestions")
        }
    }
    fun choose(value: JSONObject) {
        if (!enabled) return
        apply(JSONObject().put("field", field).put("value", value))
        dismiss()
    }
    LaunchedEffect(submit, results) {
        if (submit) results.firstOrNull()?.let { choose(it.getJSONObject("value")) }
    }
    fun choice(kind: String) = JSONObject().put("kind", kind)
    fun chooseDay(iso: String) = choose(choice("day").put("day", iso))
    ModalBottomSheet(onDismissRequest = dismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.cardBg) {
        Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp)
            .padding(bottom = 16.dp).testTag("dates-sheet")) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for (id in listOf("startTime", "dueDate")) {
                    val active = field == id
                    Box(Modifier.weight(1f).clip(Corners.controlShape).background(if (active) c.filterBg else c.cardBg)
                        .clickable(role = Role.RadioButton) { field = id }.semantics { selected = active }
                        .heightIn(min = 48.dp).padding(horizontal = 4.dp).testTag("dates-$id"), contentAlignment = Alignment.Center) {
                        Text(t(if (id == "startTime") "things.when" else "things.deadline"), style = rnText(16, 600), color = if (active) c.tint else c.text)
                    }
                }
                IconButton(onClick = dismiss, modifier = Modifier.size(48.dp)) { Icon(Lucide.X, t("common.close"), tint = c.secondaryText) }
            }
            val hint = t("things.typeDate")
            ModalInput(query, hint, hint, Modifier.padding(vertical = 4.dp).heightIn(min = 48.dp), enabled,
                onDone = { submit = query.isNotBlank() }) { if (it.length <= 200) query = it }
            for (row in results) ScheduleAction(row.getString("title"), enabled, icon = Lucide.Calendar) { choose(row.getJSONObject("value")) }
            calendar?.let { options ->
                val today = options.getString("today")
                val tonight = evening || day == today && clock != null && clock >= options.getString("eveningFrom")
                if (whenTab) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    ScheduleAction(t("quickDate.today"), enabled, Modifier.weight(1f), day == today && !tonight, Lucide.Sun) { chooseDay(today) }
                    ScheduleAction(t("things.evening"), enabled, Modifier.weight(1f), tonight, Lucide.Moon) { choose(choice("evening")) }
                }
                MonthGrid(day, today, enabled, options.getInt("weekStart"), ::chooseDay)
                if (whenTab) {
                    ScheduleAction(t("status.someday"), enabled, active = someday, icon = Lucide.CircleArrowUp) { choose(choice("someday")) }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        ScheduleAction(if (clock == null) t("things.reminder") else t("calendar.changeTime") + " " + clock, enabled, Modifier.weight(1f), clock != null, Lucide.Bell) { editing = true }
                        if (clock != null && day != null) IconButton(onClick = { choose(choice("dateOnly").put("day", day)) }, enabled = enabled) {
                            Icon(Lucide.X, t("taskEdit.dateOnly"), tint = c.secondaryText)
                        }
                    }
                    if (editing) {
                        val reminderDay = results.firstOrNull()?.getJSONObject("value")?.menuText("day") ?: day ?: today
                        ScheduleClock(clock, { editing = false }, if (evening) "19:00" else "09:00") {
                            editing = false
                            choose(choice("clock").put("day", reminderDay).put("time", it))
                        }
                    }
                }
            }
            ScheduleAction(t("things.clear"), enabled, icon = Lucide.X) { choose(choice("anytime")) }
            advanced(whenTab)
        }
    }
}

@Composable
internal fun ScheduleAction(label: String, enabled: Boolean, modifier: Modifier = Modifier, active: Boolean = false,
                           icon: ImageVector? = null, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    val color = if (active) c.tint else c.text
    Row(modifier.fillMaxWidth().clip(Corners.controlShape).background(if (active) c.filterBg else c.cardBg)
        .clickable(enabled, role = Role.Button, onClick = onClick).semantics { selected = active }
        .heightIn(min = 48.dp).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        icon?.let { Icon(it, null, tint = color, modifier = Modifier.size(18.dp)) }
        Text(label, color = color, style = rnText(16, 500))
    }
}

@Composable
internal fun MonthGrid(day: String?, today: String, enabled: Boolean, weekStart: Int = 1, pick: (String) -> Unit) {
    val c = LocalTheme.current.colors
    val locale = Locale.ENGLISH
    val (year, month) = pickerStart(day ?: today) ?: return
    var offset by rememberSaveable(day) { mutableIntStateOf(0) }
    val first = remember(year, month, offset) { GregorianCalendar(year, month + offset, 1, 12, 0) }
    val lead = (first.get(DAY_OF_WEEK) - SUNDAY - weekStart + 7) % 7
    val count = first.getActualMaximum(DAY_OF_MONTH)
    val formats = remember(locale) { listOf("LLLL yyyy", "EEE", "EEEE d MMMM yyyy").map { SimpleDateFormat(it, locale) } }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(formats[0].format(first.time).replaceFirstChar { it.titlecase(locale) }, style = rnText(17, 600),
            color = c.text, modifier = Modifier.weight(1f).padding(start = 8.dp))
        IconButton(onClick = { offset-- }) { Icon(Lucide.ChevronLeft, t("calendar.prevMonth"), tint = c.text) }
        IconButton(onClick = { offset++ }) { Icon(Lucide.ChevronRight, t("calendar.nextMonth"), tint = c.text) }
    }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val cursor = (first.clone() as GregorianCalendar).apply { add(DAY_OF_MONTH, -lead) }
        val width = maxOf(maxWidth, 336.dp)
        Column(Modifier.horizontalScroll(rememberScrollState()).width(width)) {
            Row {
                repeat(7) {
                    Box(Modifier.weight(1f).heightIn(min = 24.dp), contentAlignment = Alignment.Center) {
                        Text(formats[1].format(cursor.time).take(2), color = c.secondaryText, style = rnText(12, 500))
                    }
                    cursor.add(DAY_OF_MONTH, 1)
                }
            }
            cursor.timeInMillis = first.timeInMillis
            repeat((lead + count + 6) / 7) { week ->
                Row {
                    repeat(7) { column ->
                        val number = week * 7 + column - lead + 1
                        if (number !in 1..count) Spacer(Modifier.weight(1f)) else {
                            val iso = cursor.iso()
                            val description = formats[2].format(cursor.time)
                            val chosen = day == iso
                            val current = iso == today
                            val spoken = if (current) t("quickDate.today") + ", " + description else description
                            Box(Modifier.weight(1f).clickable(enabled, role = Role.Button) { pick(iso) }
                                .semantics { contentDescription = spoken; selected = chosen }.heightIn(min = 48.dp), contentAlignment = Alignment.Center) {
                                Box(Modifier.clip(CircleShape).background(if (chosen) c.tint else c.cardBg)
                                    .then(if (current) Modifier.rnBorder(1.dp, c.tint, CircleShape) else Modifier)
                                    .sizeIn(minWidth = 38.dp, minHeight = 38.dp), contentAlignment = Alignment.Center) {
                                    Text(number.toString(), style = rnText(15, if (chosen || current) 700 else 400),
                                        color = if (chosen) c.onTint else if (current) c.tint else c.text)
                                }
                            }
                            cursor.add(DAY_OF_MONTH, 1)
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun ScheduleClock(clock: String?, dismiss: () -> Unit, suggested: String = "09:00", apply: (String) -> Unit) {
    val c = LocalTheme.current.colors
    val (h, m) = pickerClock(clock ?: suggested)
    var hour by rememberSaveable { mutableIntStateOf(h) }
    var minute by rememberSaveable { mutableIntStateOf(m) }
    Dialog(onDismissRequest = dismiss) {
        Column(Modifier.width(300.dp).clip(Corners.floatingShape).background(c.cardBg).padding(18.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = dismiss) { Icon(Lucide.X, t("common.cancel"), tint = c.secondaryText) }
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                    Text(pickedTime(hour, minute), color = c.text, style = rnText(26, 600))
                }
                IconButton(onClick = { apply(pickedTime(hour, minute)) }) { Icon(Lucide.Check, t("common.done"), tint = c.success) }
            }
            Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                ClockColumn("hour", 24, hour) { hour = it }
                ClockColumn("minute", 60, minute) { minute = it }
            }
        }
    }
}

@Composable
private fun RowScope.ClockColumn(tag: String, count: Int, value: Int, select: (Int) -> Unit) {
    val c = LocalTheme.current.colors
    val state = rememberLazyListState((value - 2).coerceAtLeast(0))
    val label = t(if (tag == "hour") "things.hours" else "things.minutes")
    LazyColumn(Modifier.weight(1f).heightIn(max = 240.dp).clip(Corners.controlShape).background(c.inputBg)
        .testTag("schedule-$tag"), state = state) {
        items(count) { n ->
            Box(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(Corners.controlShape)
                .then(if (n == value) Modifier.background(c.tint) else Modifier)
                .clickable(role = Role.RadioButton) { select(n) }.semantics { contentDescription = "$label $n"; selected = n == value }, contentAlignment = Alignment.Center) {
                Text(n.toString().padStart(2, '0'), style = rnText(18, 600), color = if (n == value) c.onTint else c.text)
            }
        }
    }
}

@Composable
internal fun ScheduleDayDialog(start: String, dismiss: () -> Unit, pick: (String) -> Unit) {
    val c = LocalTheme.current.colors
    Dialog(onDismissRequest = dismiss) {
        Column(Modifier.clip(Corners.floatingShape).background(c.cardBg).verticalScroll(rememberScrollState()).padding(12.dp)) {
            MonthGrid(start.takeIf { pickerStart(it) != null }, remember { GregorianCalendar().iso() }, true) {
                dismiss()
                pick(it)
            }
        }
    }
}

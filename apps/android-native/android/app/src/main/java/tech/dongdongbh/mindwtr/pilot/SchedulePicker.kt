package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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

// Every picker (date, status, project, area, section, tags, contexts) is this bottom sheet with the same header.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PickerSheet(title: String, dismiss: () -> Unit, clear: (() -> Unit)? = null, canClear: Boolean = true,
                         modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val c = LocalTheme.current.colors
    ModalBottomSheet(onDismissRequest = dismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.cardBg) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 24.dp).then(modifier)) {
            PickerHeader(title, canClear, clear, dismiss)
            content()
        }
    }
}

private fun GregorianCalendar.iso() = pickedDay(get(YEAR), get(MONTH), get(DAY_OF_MONTH))

internal fun scheduleDays(today: GregorianCalendar): List<String> {
    val day = today.clone() as GregorianCalendar
    val monday = 7 - (day.get(DAY_OF_WEEK) + 5) % 7
    return listOf(day.iso(), day.apply { add(DAY_OF_MONTH, 1) }.iso(), day.apply { add(DAY_OF_MONTH, monday - 1) }.iso())
}

@Composable
internal fun SchedulePicker(day: String?, clock: String?, enabled: Boolean, pick: (String) -> Unit,
                            setTime: (String) -> Unit, clearTime: () -> Unit) {
    val c = LocalTheme.current.colors
    val dates = remember { scheduleDays(GregorianCalendar()) }
    val shape = Corners.controlShape
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        listOf("quickDate.today", "quickDate.tomorrow", "quickDate.nextWeek").forEachIndexed { index, label ->
            val selected = dates.indexOf(day) == index
            Box(Modifier.weight(1f).clip(shape).background(if (selected) c.tint else c.inputBg)
                .clickable(enabled, role = Role.Button) { if (day != dates[index]) pick(dates[index]) }
                .semantics { this.selected = selected }.heightIn(min = 42.dp), contentAlignment = Alignment.Center) {
                Text(t(label), color = if (selected) c.onTint else c.text, style = rnText(14, 600))
            }
        }
    }
    MonthGrid(day, dates.first(), enabled, pick)
    var editing by rememberSaveable { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(top = 8.dp).clip(shape).background(c.inputBg), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).clickable(enabled && day != null, role = Role.Button) { editing = true }
            .heightIn(min = 48.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Lucide.Clock, null, tint = c.secondaryText, modifier = Modifier.size(18.dp))
            Text(t("calendar.time"), color = if (day == null) c.secondaryText else c.text, style = rnText(16, 500),
                modifier = Modifier.weight(1f).padding(start = 10.dp))
            Text(clock ?: "– – : – –", color = if (clock == null) c.secondaryText else c.tint, style = rnText(16, 600))
        }
        if (clock != null) IconButton(onClick = clearTime, enabled = enabled) {
            Icon(Lucide.X, t("taskEdit.dateOnly"), tint = c.danger, modifier = Modifier.size(18.dp))
        }
    }
    if (editing) ScheduleClock(clock, { editing = false }) { editing = false; setTime(it) }
}

@Composable
private fun MonthGrid(day: String?, today: String, enabled: Boolean, pick: (String) -> Unit) {
    val c = LocalTheme.current.colors
    val locale = Labels.language?.let { Locale.forLanguageTag(it) } ?: Locale.getDefault()
    val (year, month) = pickerStart(day ?: today) ?: return
    var offset by rememberSaveable(day) { mutableIntStateOf(0) }
    val first = remember(year, month, offset) { GregorianCalendar(year, month + offset, 1, 12, 0) }
    val lead = (first.get(DAY_OF_WEEK) + 5) % 7
    val count = first.getActualMaximum(DAY_OF_MONTH)
    val formats = remember(locale) { listOf("LLLL yyyy", "EEE", "EEEE d MMMM yyyy").map { SimpleDateFormat(it, locale) } }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(formats[0].format(first.time).replaceFirstChar { it.titlecase(locale) }, style = rnText(17, 600),
            color = c.text, modifier = Modifier.weight(1f).padding(start = 8.dp))
        IconButton(onClick = { offset-- }) { Icon(Lucide.ChevronLeft, t("calendar.prevMonth"), tint = c.text) }
        IconButton(onClick = { offset++ }) { Icon(Lucide.ChevronRight, t("calendar.nextMonth"), tint = c.text) }
    }
    val cursor = (first.clone() as GregorianCalendar).apply { add(DAY_OF_MONTH, -lead) }
    Row {
        repeat(7) {
            Box(Modifier.weight(1f).heightIn(min = 28.dp), contentAlignment = Alignment.Center) {
                Text(formats[1].format(cursor.time), color = c.secondaryText, style = rnText(12, 500))
            }
            cursor.add(DAY_OF_MONTH, 1)
        }
    }
    cursor.timeInMillis = first.timeInMillis
    repeat((lead + count + 6) / 7) { week ->
        Row {
            repeat(7) { column ->
                val number = week * 7 + column - lead + 1
                Box(Modifier.weight(1f).height(42.dp), contentAlignment = Alignment.Center) {
                    if (number in 1..count) {
                        val iso = cursor.iso()
                        val description = formats[2].format(cursor.time)
                        val selected = day == iso
                        Box(Modifier.size(40.dp).clip(CircleShape).background(when (iso) {
                            day -> c.tint
                            today -> c.filterBg
                            else -> c.cardBg
                        }).clickable(enabled, role = Role.Button) { if (!selected) pick(iso) }
                            .semantics { contentDescription = description; this.selected = selected }, contentAlignment = Alignment.Center) {
                            Text(number.toString(), style = rnText(15, if (selected || iso == today) 700 else 400),
                                color = if (selected) c.onTint else if (iso == today) c.tint else c.text)
                        }
                        cursor.add(DAY_OF_MONTH, 1)
                    }
                }
            }
        }
    }
}

@Composable
internal fun ScheduleClock(clock: String?, dismiss: () -> Unit, apply: (String) -> Unit) {
    val c = LocalTheme.current.colors
    val (h, m) = pickerClock(clock ?: "09:00")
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
    LazyColumn(Modifier.weight(1f).heightIn(max = 240.dp).clip(Corners.controlShape).background(c.inputBg)
        .testTag("schedule-$tag"), state = state) {
        items(count) { n ->
            Box(Modifier.fillMaxWidth().height(48.dp).clip(Corners.controlShape)
                .then(if (n == value) Modifier.background(c.tint) else Modifier)
                .clickable(role = Role.RadioButton) { select(n) }.semantics { selected = n == value }, contentAlignment = Alignment.Center) {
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

internal fun pickedDayToday(): String = scheduleDays(GregorianCalendar()).first()

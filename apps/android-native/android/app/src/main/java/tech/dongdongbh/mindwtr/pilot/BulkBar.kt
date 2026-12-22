package tech.dongdongbh.mindwtr.pilot

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject


internal val BulkBarRoom = 132.dp


@Composable
internal fun bulkRoom(model: InboxViewModel): Dp = if (shownBulk(model) != null) BulkBarRoom else 0.dp

private fun shownBulk(model: InboxViewModel): JSONObject? = with(model.menu) { bulkView?.takeIf { bulkList == "project" || bulkList in BULK_LISTS } }


@Composable
internal fun BoxScope.BulkBar(model: InboxViewModel) {
    val bulk = shownBulk(model)
    var shown by remember { mutableStateOf(bulk) }
    if (bulk != null) shown = bulk
    val moves = motionOn()
    AnimatedVisibility(bulk != null, Modifier.align(Alignment.BottomCenter),
        enter = if (moves) slideInVertically(Motion.spec(Motion.SLOW)) { it / 2 } + fadeIn(Motion.spec(Motion.BASE)) else EnterTransition.None,
        exit = if (moves) slideOutVertically(Motion.spec(Motion.BASE)) { it / 2 } + fadeOut(Motion.spec(Motion.FAST)) else ExitTransition.None) {
        shown?.let { BulkCard(model, it, live = bulk != null) }
    }
}


@Composable
private fun BulkCard(model: InboxViewModel, bulk: JSONObject, live: Boolean) = with(model.menu) {
    val theme = LocalTheme.current
    val c = theme.colors
    var schedule by remember { mutableStateOf<JSONObject?>(null) }
    schedule?.takeIf { live }?.let { target ->
        SchedulePicker(model, "", "", false, false, idle, { schedule = null }, apply = { choice ->
            command("taskDatesSave", JSONObject(target.toString()).put("schedule", choice))
        })
    }
    val bar = bulk.getJSONObject("bar")
    val shape = Corners.floatingShape
    val enabled = { control: JSONObject -> live && idle && control.getBoolean("enabled") }

    Column(Modifier.padding(start = 12.dp, end = 12.dp, bottom = LocalDockInset.current + 8.dp).widthIn(max = 520.dp).fillMaxWidth()
        .shadow(12.dp, shape, ambientColor = Color.Black.copy(alpha = 0.10f), spotColor = Color.Black.copy(alpha = 0.14f))
        .clip(shape).background(theme.glassFallback).rnBorder(1.dp, theme.glassBorder, shape)
        .semantics { isTraversalGroup = true; traversalIndex = -1f }
        .pointerInput(Unit) { detectTapGestures { } }.padding(horizontal = 6.dp, vertical = 4.dp)) {
        Row(Modifier.fillMaxWidth().padding(start = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(bar.getString("countLabel"), style = rnText(13, 600), color = c.text, modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite })
            bulkBusy?.takeIf { model.busy }?.let { running ->
                CircularProgressIndicator(Modifier.size(16.dp), color = c.tint, strokeWidth = 2.dp)
                Text(bulk.getJSONObject("labels").getJSONObject("busy").optString(running, bar.getString("busyLabel")), style = rnText(11, 500), color = c.secondaryText)
            }
            val range = bar.getJSONObject("range")
            if (range.getBoolean("active")) BarButton(range.getString("label"), enabled(range), c.tint, c.onTint, selected = true) { bulkRange() }
            val exit = bar.getJSONObject("exit")
            BulkExitButton(exit.getString("accessibilityLabel"), live && exit.getBoolean("enabled") && !model.busy) { bulkList?.let(::endBulk) }
        }
        Row(Modifier.fillMaxWidth()) {
            bar.optJSONObject("organize")?.let { organize ->
                BulkSlot(Lucide.Calendar, t("taskEdit.when"), enabled(organize)) {
                    schedule = JSONObject().apply {
                        bulk.optJSONObject("selectAll")?.let { put("list", bulkList).put("selectAll", it) }
                            ?: put("revisions", bulk.getJSONObject("taskRevisions"))
                    }
                }
                BulkSlot(Lucide.ArrowRight, t("things.move"), enabled(organize)) { openOrganize("picker", "project") }
            }
            BulkSlot(Lucide.Tag, t("taskEdit.tagsLabel"), enabled(bar.getJSONObject("addTag"))) { keepDialog(JSONObject().put("kind", "bulkTag").put("text", "")) }
            val delete = bar.getJSONObject("delete")
            BulkSlot(Lucide.Trash2, delete.getString("label"), enabled(delete)) { bulkDelete() }
            BulkSlot(Lucide.MoreHorizontal, t("common.more"), live && idle) { openDialog("bulkMore") }
        }
    }
}


@Composable
private fun RowScope.BulkSlot(icon: ImageVector, label: String, enabled: Boolean, action: () -> Unit) {
    val c = LocalTheme.current.colors
    Column(Modifier.weight(1f).heightIn(min = 52.dp).clip(Corners.controlShape).clickable(enabled = enabled, role = Role.Button, onClick = action)
        .fade(if (enabled) 1f else 0.5f).padding(vertical = 6.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Icon(icon, null, tint = c.text, modifier = Modifier.size(22.dp))
        Text(label, style = rnText(11, 500, 13).compact(), color = c.secondaryText, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 3.dp))
    }
}


@Composable
fun BulkMoreSheet(model: InboxViewModel) = with(model.menu) {
    val bulk = bulkView ?: return
    val bar = bulk.getJSONObject("bar")
    val on = { control: JSONObject? -> control?.takeIf { it.getBoolean("enabled") } }
    OverflowSheet(model, bar.getString("countLabel"), buildList {
        if (bulkList == "project") {
            if (model.project?.controls?.optBoolean("hasReorderTargets") == true && !model.projectDetails.customSort) {
                add(OverflowAction(t("projects.reorderTasks"), Lucide.ArrowUpDown) { endBulk("project"); model.projectDetails.toggleReorder() })
            }
        } else if (bulk.getInt("selectedCount") < bulk.getInt("selectableCount")) {
            add(OverflowAction(bulk.getJSONObject("labels").getString("selectAll"), Lucide.ListChecks) { bulkSelectAll() })
        }
        on(bar.getJSONObject("range"))?.let { add(OverflowAction(it.getString("label"), Lucide.ListTodo, selected = it.getBoolean("active")) { bulkRange() }) }
        for (option in bar.menuObjects("statuses")) on(option)?.let {
            add(OverflowAction(it.getString("accessibilityLabel"), Lucide.ArrowRight) {
                bulkAction(JSONObject().put("type", "moveTasks").put("status", it.getString("status")), "move")
            })
        }
        on(bar.optJSONObject("moveToSection"))?.let {
            add(OverflowAction(it.getString("label"), Lucide.Folder) {
                bulk.optJSONObject("moveToSection")?.let { move -> openMove(move.getJSONArray("taskIds").ids(), move.getJSONObject("taskRevisions")) }
            })
        }
        on(bar.optJSONObject("organize"))?.let { add(OverflowAction(it.getString("label"), Lucide.ClipboardCheck) { openOrganize() }) }
        on(bar.optJSONObject("removeTag"))?.let { add(OverflowAction(it.getString("label"), Lucide.Tag) { openRemoveTag() }) }
    })
}


@Composable
internal fun BulkExitButton(label: String, enabled: Boolean, onExit: () -> Unit) {
    val c = LocalTheme.current.colors
    Box(Modifier.fade(if (enabled) 1f else 0.5f).size(48.dp).clip(CircleShape)
        .clearAndSetSemantics { contentDescription = label; role = Role.Button; if (enabled) onClick { onExit(); true } else disabled() }
        .clickable(enabled = enabled, onClick = onExit), contentAlignment = Alignment.Center) {
        Box(Modifier.size(32.dp).clip(CircleShape).background(c.filterBg), contentAlignment = Alignment.Center) {
            Icon(Lucide.X, null, tint = c.secondaryText, modifier = Modifier.size(16.dp))
        }
    }
}


@Composable
internal fun BarButton(label: String, enabled: Boolean, background: Color, color: Color, description: String = label, selected: Boolean? = null,
                      weight: Int = 600, icon: ImageVector? = null, action: () -> Unit) {
    Row(Modifier.fade(if (enabled) 1f else 0.5f).clip(Corners.controlShape).background(background)
        .clearAndSetSemantics {
            contentDescription = description; role = Role.Button
            selected?.let { this.selected = it }
            if (enabled) onClick { action(); true } else disabled()
        }
        .clickable(enabled = enabled, onClick = action).padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        icon?.let { Icon(it, null, tint = color, modifier = Modifier.size(14.dp)) }
        Text(label, style = rnText(12, weight), color = color)
    }
}


@Composable
fun AddTagDialog(model: InboxViewModel, open: JSONObject) = with(model.menu) {
    val text = bulkView?.getJSONObject("addTag") ?: return
    val c = LocalTheme.current.colors
    val typed = open.optString("text")
    val canSave = idle && typed.isNotBlank()
    ModalCard(model) {
        Text(text.getString("title"), style = rnText(16, 700), color = c.text, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().semantics { heading() })
        ModalInput(typed, text.getString("placeholder"), text.getString("placeholder")) { keepDialog(JSONObject(open.toString()).put("text", it)) }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.End)) {
            TextAction(text.getString("cancelLabel"), c.secondaryText, true) { keepDialog(null) }
            TextAction(text.getString("saveLabel"), c.tint, canSave) {
                bulkAction(JSONObject().put("type", "editTaskTokens").put("field", "tags").put("mode", "add").put("values", JSONArray(listOf(typed))), "addTag")
            }
        }
    }
}


@Composable
private fun ModalCard(model: InboxViewModel, content: @Composable () -> Unit) {
    val theme = LocalTheme.current
    val close = t("common.close")
    Box(Modifier.fillMaxSize().windowScrim(theme.pickerScrim).clickable(role = Role.Button) { model.menu.keepDialog(null) }
        .semantics { contentDescription = close }.windowImePadding().padding(20.dp), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 360.dp).fillMaxWidth().clip(Corners.controlShape).background(theme.colors.cardBg)
            .pointerInput(Unit) { detectTapGestures { } }.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
    }
}

@Composable
private fun TextAction(label: String, color: Color, enabled: Boolean, action: () -> Unit) {
    Text(label, style = rnText(14, 600), color = color, modifier = Modifier.heightIn(min = 44.dp)
        .clearAndSetSemantics { contentDescription = label; role = Role.Button; if (enabled) onClick { action(); true } else disabled() }
        .clickable(enabled = enabled, onClick = action).fade(if (enabled) 1f else 0.5f).padding(horizontal = 12.dp, vertical = 12.dp))
}


@Composable
internal fun ModalInput(value: String, placeholder: String, description: String, modifier: Modifier = Modifier, enabled: Boolean = true, onDone: (() -> Unit)? = null,
                       onChange: (String) -> Unit) {
    val c = LocalTheme.current.colors
    val shape = Corners.controlShape
    BasicTextField(value, onChange, enabled = enabled, singleLine = true, textStyle = rnText(14, 400).copy(color = c.text), cursorBrush = SolidColor(c.tint),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = onDone?.let { done -> KeyboardActions(onDone = { done() }) } ?: KeyboardActions.Default,
        modifier = modifier.fillMaxWidth().semantics { contentDescription = description },
        decorationBox = { inner ->
            Box(Modifier.heightIn(min = 42.dp).clip(shape).background(c.inputBg).rnBorder(1.dp, c.border, shape).padding(horizontal = 12.dp, vertical = 8.dp),
                contentAlignment = Alignment.CenterStart) {
                if (value.isEmpty()) Text(placeholder, style = rnText(14, 400), color = c.secondaryText)
                inner()
            }
        })
}


@Composable
fun OrganizeDialog(model: InboxViewModel, open: JSONObject) = with(model.menu) {
    val organize = bulkView?.optJSONObject("organize") ?: return
    val theme = LocalTheme.current
    val c = theme.colors
    val locked = !idle
    val close = organize.getString("closeLabel")
    BoxWithConstraints(Modifier.fillMaxSize().windowScrim(theme.pickerScrim).clickable(role = Role.Button) { if (!model.busy) keepDialog(null) }
        .semantics { contentDescription = close }.padding(WindowInsets.ime.asPaddingValues()).padding(20.dp), contentAlignment = Alignment.Center) {
        val shape = Corners.controlShape
        Column(Modifier.widthIn(max = 440.dp).fillMaxWidth().heightIn(max = maxHeight * 0.86f).clip(shape)
            .background(c.cardBg).rnBorder(1.dp, c.border, shape).pointerInput(Unit) { detectTapGestures { } }) {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(Lucide.ClipboardCheck, null, tint = c.tint, modifier = Modifier.size(18.dp))
                Column(Modifier.weight(1f)) {
                    Text(organize.getString("title"), style = rnText(16, 700), color = c.text, modifier = Modifier.semantics { heading() })
                    Text(organize.getString("subtitle"), style = rnText(12, 400, 16), color = c.secondaryText, modifier = Modifier.padding(top = 2.dp))
                }
                Box(Modifier.size(32.dp).clearAndSetSemantics { contentDescription = close; role = Role.Button; if (!model.busy) onClick { keepDialog(null); true } else disabled() }
                    .clickable(enabled = !model.busy) { keepDialog(null) }, contentAlignment = Alignment.Center) {
                    Icon(Lucide.X, null, tint = c.secondaryText, modifier = Modifier.size(20.dp))
                }
            }
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 14.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Section(organize.getString("statusLabel")) {
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (status in organize.menuObjects("statuses")) OrganizeChip(status.getString("label"), status.getBoolean("selected"), !locked) {
                            organizeEdit(status.getJSONObject("edit"))
                        }
                    }
                }
                organize.optJSONObject("priority")?.let { priority ->
                    Section(priority.getString("label")) {
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            for (option in priority.menuObjects("options")) OrganizeChip(option.getString("label"), option.getBoolean("selected"), !locked) {
                                organizeEdit(option.getJSONObject("edit"))
                            }
                        }
                    }
                }
                organize.optJSONObject("estimate")?.let { estimate ->
                    Section(estimate.getString("label")) {
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            for (option in estimate.menuObjects("options")) OrganizeChip(option.getString("label"), option.getBoolean("selected"), !locked) {
                                organizeEdit(option.getJSONObject("edit"))
                            }
                        }
                        estimate.optJSONObject("custom")?.let { custom ->
                            ModalInput(open.optString("typed:estimateText", custom.getString("value")), custom.getString("placeholder"), custom.getString("label"), enabled = !locked) {
                                organizeType("estimateText", it.take(100))
                            }
                        }
                    }
                }
                for (name in listOf("project", "area")) {
                    val picker = organize.getJSONObject(name)
                    Section(picker.getString("label")) {
                        PickerRow(picker.getString("accessibilityLabel"), picker.getString("value"), !locked && !picker.optBoolean("disabled")) { organizePicker(name) }
                    }
                }
                organize.optJSONObject("person")?.let { person ->
                    Section(person.getString("label")) {
                        ModalInput(open.optString("typed:delegateWho", person.getString("value")), person.getString("placeholder"), person.getString("label"), enabled = !locked) {
                            organizeType("delegateWho", it.take(500))
                        }
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            for (option in person.menuObjects("options")) OrganizeChip(option.getString("label"), option.getBoolean("selected"), !locked) {
                                organizePerson(option.getJSONObject("edit"))
                            }
                            for (suggestion in person.menuObjects("suggestions")) OrganizeChip(suggestion.getString("name"), false, !locked) {
                                organizePerson(suggestion.getJSONObject("edit"))
                            }
                        }
                    }
                }
                for (date in organize.menuObjects("dates")) DateField(model, open, date, locked)
                for (name in listOf("contexts", "tags")) {
                    val tokens = organize.getJSONObject(name)
                    Section(tokens.getString("label")) {
                        ModalInput(open.optString("typed:$name", tokens.getString("value")), tokens.getString("placeholder"), tokens.getString("label"), enabled = !locked) { organizeType(name, it) }
                    }
                }
                if (open.optBoolean("validation")) Text(organize.getString("validationMessage"), style = rnText(12, 600), color = c.danger,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive })
            }
            Row(Modifier.fillMaxWidth().rnBorderTop(c.border).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
                verticalAlignment = Alignment.CenterVertically) {
                val cancel = organize.getString("cancelLabel")
                Text(cancel, style = rnText(14, 700), color = c.secondaryText, modifier = Modifier.heightIn(min = 40.dp)
                    .clearAndSetSemantics { contentDescription = cancel; role = Role.Button; if (!model.busy) onClick { keepDialog(null); true } else disabled() }
                    .clickable(enabled = !model.busy) { keepDialog(null) }.padding(horizontal = 12.dp, vertical = 10.dp))
                val apply = organize.getString("applyLabel")

                val canApply = !locked && (bulkView?.let { it.optInt("selectedCount", it.optJSONArray("selectedIds")?.length() ?: 0) } ?: 0) > 0
                Row(Modifier.fade(if (canApply) 1f else 0.6f).heightIn(min = 40.dp).clip(Corners.controlShape).background(theme.filledBg)
                    .clearAndSetSemantics { contentDescription = apply; role = Role.Button; if (canApply) onClick { organizeApply(); true } else disabled() }
                    .clickable(enabled = canApply) { organizeApply() }.padding(horizontal = 14.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (model.busy && bulkBusy == "organize") CircularProgressIndicator(Modifier.size(16.dp), color = theme.filledText, strokeWidth = 2.dp)
                    Text(apply, style = rnText(14, 700), color = theme.filledText)
                }
            }
        }
        open.menuText("picker")?.let { OrganizePicker(model, open, it) }
        open.menuText("datePicker")?.let { field ->
            organize.menuObjects("dates").firstOrNull { it.getString("field") == field }?.let { date ->
                DayPickerDialog(date.getString("pickerStart"), { dialog?.let { keepDialog(JSONObject(it.toString()).apply { remove("datePicker") }) } }) { day ->
                    organizeDate(field, JSONObject().put("type", "setText").put("field", field).put("value", day))
                }
            }
        }
    }
}

@Composable
private fun Section(label: String, content: @Composable () -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(label.uppercase(), style = rnText(12, 700), color = LocalTheme.current.colors.secondaryText)
    content()
}


@Composable
private fun OrganizeChip(label: String, selected: Boolean, enabled: Boolean, action: () -> Unit) {
    val c = LocalTheme.current.colors
    Box(Modifier.fade(if (enabled) 1f else 0.45f).heightIn(min = 34.dp).clip(Corners.controlShape).background(if (selected) c.tint else c.filterBg).rnBorder(1.dp, if (selected) c.tint else c.border, Corners.controlShape)
        .clearAndSetSemantics { contentDescription = label; role = Role.Button; this.selected = selected; if (enabled) onClick { action(); true } else disabled() }
        .clickable(enabled = enabled, onClick = action).padding(horizontal = 12.dp, vertical = 7.dp), contentAlignment = Alignment.Center) {
        Text(label, style = rnText(12, 700), color = if (selected) c.onTint else c.text)
    }
}


@Composable
private fun PickerRow(description: String, value: String, enabled: Boolean, action: () -> Unit) {
    val c = LocalTheme.current.colors
    val shape = Corners.controlShape
    Row(Modifier.fade(if (enabled) 1f else 0.5f).fillMaxWidth().heightIn(min = 42.dp).clip(shape).background(c.inputBg).rnBorder(1.dp, c.border, shape)
        .clearAndSetSemantics { contentDescription = description; role = Role.Button; if (enabled) onClick { action(); true } else disabled() }
        .clickable(enabled = enabled, onClick = action).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(value, style = rnText(14, 600), color = if (enabled) c.text else c.secondaryText, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Icon(Lucide.ChevronRight, null, tint = c.secondaryText, modifier = Modifier.size(18.dp))
    }
}


@Composable
private fun DateField(model: InboxViewModel, open: JSONObject, date: JSONObject, locked: Boolean) = with(model.menu) {
    val c = LocalTheme.current.colors
    val field = date.getString("field")
    val label = date.getString("label")
    var editing by remember(field) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label.uppercase(), style = rnText(12, 700), color = c.secondaryText)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            val shown = open.menuText("typed:$field") ?: date.getString(if (editing) "value" else "displayValue")
            ModalInput(shown, date.getString("placeholder"), label, Modifier.weight(1f).onFocusChanged { editing = it.isFocused }) { organizeType(field, it) }
            val calendar = date.getString("calendarAccessibilityLabel")
            val shape = Corners.controlShape
            val openCalendar = { keepDialog(JSONObject(open.toString()).put("datePicker", field)) }
            Box(Modifier.size(44.dp).clip(shape).background(c.inputBg).rnBorder(1.dp, c.border, shape)
                .clearAndSetSemantics { contentDescription = calendar; role = Role.Button; if (!locked) onClick { openCalendar(); true } else disabled() }
                .clickable(enabled = !locked) { openCalendar() }, contentAlignment = Alignment.Center) {
                Icon(Lucide.Calendar, null, tint = c.secondaryText, modifier = Modifier.size(18.dp))
            }
        }
        Row(Modifier.padding(end = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for (chip in date.menuObjects("quickDates")) {
                val on = chip.getBoolean("selected")
                val spoken = chip.getString("accessibilityLabel")
                val pick = { organizeDate(field, chip.getJSONObject("edit")) }
                Box(Modifier.weight(1f).widthIn(min = 44.dp).heightIn(min = 44.dp).clip(Corners.controlShape).background(if (on) c.tint else c.filterBg).rnBorder(1.dp, if (on) c.tint else c.border, Corners.controlShape)
                    .clearAndSetSemantics { contentDescription = spoken; role = Role.Button; selected = on; if (!locked) onClick { pick(); true } else disabled() }
                    .clickable(enabled = !locked) { pick() }.padding(horizontal = 10.dp, vertical = 7.dp), contentAlignment = Alignment.Center) {
                    Text(chip.getString("label"), style = rnText(12, 600).compact(), color = if (on) c.onTint else c.secondaryText, textAlign = TextAlign.Center, maxLines = 2)
                }
            }
        }
    }
}


@Composable
private fun OrganizePicker(model: InboxViewModel, open: JSONObject, kind: String) = with(model.menu) {
    val theme = LocalTheme.current
    val c = theme.colors
    val picker = bulkView?.optJSONObject("picker")?.takeIf { it.getString("kind") == kind }
    val organize = bulkView?.optJSONObject("organize") ?: return
    val title = organize.getJSONObject(kind).getString("label")
    Box(Modifier.fillMaxSize().windowScrim(theme.pickerScrim).clickable(role = Role.Button) { organizePicker(null) }.padding(WindowInsets.ime.asPaddingValues()).padding(20.dp),
        contentAlignment = Alignment.Center) {
        val shape = Corners.controlShape
        Column(Modifier.widthIn(max = 440.dp).fillMaxWidth().heightIn(max = (LocalConfiguration.current.screenHeightDp * 0.8f).dp).clip(shape)
            .background(c.cardBg).rnBorder(1.dp, c.border, shape).pointerInput(Unit) { detectTapGestures { } }.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(title, style = rnText(17, 700), color = c.text, modifier = Modifier.semantics { heading() })
            val owed = model.failedAction?.takeIf { it.kind == "bulkCreate" }
            ModalInput(open.optString("query"), t("common.search"), "${t("common.search")} $title", Modifier.testTag("organize-picker-search"), enabled = owed == null,
                onDone = { if (idle) organizeSubmit() }) { organizeQuery(it) }
            picker?.optJSONObject("create")?.let { create ->
                val label = create.getString("label")
                val spoken = create.getString("accessibilityLabel")
                val canCreate = (idle || (owed != null && !model.busy))
                val make = { organizeCreate(create.getString("name")) }
                Box(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .clearAndSetSemantics { contentDescription = spoken; role = Role.Button; testTag = "organize-create"; if (canCreate) onClick { make(); true } else disabled() }
                    .clickable(enabled = canCreate) { make() }.padding(horizontal = 4.dp, vertical = 8.dp), contentAlignment = Alignment.CenterStart) {
                    if (model.busy && open.optBoolean("creating")) CircularProgressIndicator(Modifier.size(18.dp), color = c.tint, strokeWidth = 2.dp)
                    else Text(label, style = rnText(15, 400), color = c.tint, maxLines = 2)
                }
            }
            if (open.optBoolean("createFailed") || owed != null) {
                Text(organize.getJSONObject("createFailed").getString(kind), style = rnText(15, 400), color = c.danger,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive }.testTag("organize-create-failed"))
            }
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                for (item in picker?.menuObjects("items").orEmpty()) {
                    val on = item.getBoolean("selected")
                    val label = item.getString("label")
                    val choose = { organizePicker(null); item.optJSONObject("edit")?.let { organizeEdit(it) } }
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .clearAndSetSemantics { contentDescription = label; role = Role.Button; selected = on; if (idle) onClick { choose(); true } else disabled() }
                        .clickable(enabled = idle) { choose() }.padding(horizontal = 4.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(label, style = rnText(15, 400), color = c.text, maxLines = 2, modifier = Modifier.weight(1f))
                        if (on) Icon(Lucide.Check, null, tint = c.tint, modifier = Modifier.size(18.dp))
                    }
                }
            }
            Text(t("common.cancel"), style = rnText(15, 400), color = c.secondaryText, modifier = Modifier.align(Alignment.End).heightIn(min = 44.dp)
                .clickable(role = Role.Button) { organizePicker(null) }.padding(horizontal = 12.dp, vertical = 12.dp))
        }
    }
}

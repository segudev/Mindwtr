package tech.dongdongbh.mindwtr.pilot

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.json.JSONObject

/** A sheet that is one search field over one list. The field's placeholder names the sheet. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SearchSheet(title: String, dismiss: () -> Unit, query: String, onQuery: (String) -> Unit, tag: String, submit: () -> Unit,
                         done: Boolean = false, rows: LazyListScope.() -> Unit) {
    val theme = LocalTheme.current
    val c = theme.colors
    // The list keeps its tallest height, so the sheet does not jump while a search narrows it.
    var tallest by remember { mutableIntStateOf(0) }
    val minHeight = with(LocalDensity.current) { tallest.toDp() }
    val scroll = rememberLazyListState()
    ModalBottomSheet(onDismissRequest = dismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.cardBg) {
        Column(Modifier.fillMaxWidth().semantics { paneTitle = title }.padding(horizontal = 12.dp)) {
            Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = if (done) 0.dp else 4.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                val spoken = "${t("common.search")}, $title"
                BasicTextField(query, { if (it.length <= 500) onQuery(it) }, singleLine = true,
                    textStyle = rnText(16, 400, 22).copy(color = c.text), cursorBrush = SolidColor(c.tint),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { submit() }),
                    modifier = Modifier.weight(1f).semantics { contentDescription = spoken }.testTag(tag),
                    decorationBox = { field ->
                        Row(Modifier.clip(Corners.controlShape).background(c.filterBg)
                            .then(if (theme.isEink || theme.isDark) Modifier.rnBorder(1.dp, c.border, Corners.controlShape) else Modifier)
                            .heightIn(min = 48.dp).padding(start = 12.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Lucide.Search, null, tint = c.secondaryText, modifier = Modifier.size(18.dp))
                            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                                if (query.isEmpty()) Text(title, style = rnText(16, 400, 22), color = c.secondaryText, modifier = Modifier.clearAndSetSemantics {})
                                field()
                            }
                            if (query.isNotEmpty()) IconButton({ onQuery("") }, Modifier.size(48.dp)) {
                                Icon(Lucide.X, t("common.clear"), tint = c.secondaryText, modifier = Modifier.size(18.dp))
                            }
                        }
                    })
                if (done) IconButton(dismiss, Modifier.size(48.dp).testTag("picker-done")) { Icon(Lucide.Check, t("common.done"), tint = c.success) }
            }
            LazyColumn(Modifier.fillMaxWidth().weight(1f, fill = false).heightIn(max = 560.dp).heightIn(min = minHeight)
                .onSizeChanged { if (it.height > tallest) tallest = it.height }.padding(bottom = 12.dp), state = scroll, content = rows)
        }
    }
}

@Composable
internal fun SearchSheetRow(title: String, enabled: Boolean, tag: String, trailing: String?, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().clip(Corners.controlShape).clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        .testTag(tag).heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = rnText(16, 450, 22), color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        trailing?.let { Text(it, style = rnText(14, 500), color = c.secondaryText) }
    }
}

@Composable
internal fun NoMatches() = Text(t("common.noMatches"), style = rnText(16, 400, 22), color = LocalTheme.current.colors.secondaryText,
    modifier = Modifier.padding(12.dp).semantics { liveRegion = LiveRegionMode.Polite })

/** Where a task lives: an area, a project, or none. */
internal data class Destination(val kind: String, val id: String = "") {
    fun json(): JSONObject = JSONObject().put("kind", kind).apply { if (kind != "none") put("id", id) }

    companion object {
        val NONE = Destination("none")
        fun of(json: JSONObject) = Destination(json.getString("kind"), json.optString("id"))
    }
}

internal data class DestinationChoice(val destination: Destination, val title: String, val area: String? = null, val icon: String? = null,
                                      val color: String? = null, val project: ProjectRow? = null, val deferred: Boolean = false) {
    val key get() = "${destination.kind}:${destination.id}"
}

internal data class DestinationChoices(val projects: List<DestinationChoice>, val areas: List<DestinationChoice>) {
    val all get() = projects + areas

    fun matching(query: String): DestinationChoices {
        val needle = query.trim()
        return if (needle.isEmpty()) this
        else DestinationChoices(projects.filter { it.title.contains(needle, ignoreCase = true) }, areas.filter { it.title.contains(needle, ignoreCase = true) })
    }

    /** What the keyboard's Done picks: a title that starts with the query wins over one that only contains it. */
    fun best(query: String): DestinationChoice? = matching(query).all.minByOrNull { if (it.title.startsWith(query.trim(), ignoreCase = true)) 0 else 1 }

    /** Projects under their area's name: those without an area first, deferred ones last under [later]. */
    fun projectGroups(later: String): List<Pair<String?, List<DestinationChoice>>> =
        projects.filter { !it.deferred }.groupBy { it.area }.toList() + listOf(later to projects.filter { it.deferred }).filter { it.second.isNotEmpty() }
}

/** Projects without an area first, then in the order of the areas, then the deferred ones. */
internal fun destinationChoices(picker: JSONObject): DestinationChoices {
    val areas = picker.menuObjects("areas").map {
        DestinationChoice(Destination("area", it.getString("id")), it.getString("name"), icon = it.menuText("icon"), color = it.menuText("color"))
    }
    val order = areas.withIndex().associate { (at, area) -> area.destination.id to at }
    val projects = picker.menuObjects("projects").map { row ->
        val project = row.getJSONObject("project").projectRow()
        val at = row.menuText("areaId")?.let(order::get)
        (at ?: -1) to DestinationChoice(Destination("project", project.id), project.title, at?.let { areas[it].title }, project.icon, project.color, project, row.getBoolean("deferred"))
    }
    return DestinationChoices(projects.sortedWith(compareBy({ it.second.deferred }, { it.first })).map { it.second }, areas)
}

private const val SHORT_LIST = 3

/** The few choices an inline picker shows. "More..." has to hide at least two, or it is no shorter than showing them all. */
internal fun <T> shortList(all: List<T>, recent: List<String>, key: (T) -> String, current: T? = null): List<T> {
    if (all.size <= SHORT_LIST + 1) return all
    val top = (recent.mapNotNull { wanted -> all.find { key(it).equals(wanted, ignoreCase = true) } } + all).distinct().take(SHORT_LIST)
    return if (current == null || current in top) top else top.dropLast(1) + current
}

/** Kept per kind, so a run of tags does not push out the projects. */
internal fun recentPicks(recent: List<String>, picked: String): List<String> =
    (listOf(picked) + recent.filterNot { it.equals(picked, ignoreCase = true) }).groupBy { it.substringBefore(':') }.flatMap { it.value.take(8) }

@Composable
private fun PickBadge(text: String, selected: Boolean, enabled: Boolean, tag: String, round: Boolean, fill: Color, spoken: String = text, weight: Int = 500,
                      leading: @Composable (Color?) -> Unit = {}, onClick: () -> Unit) {
    val theme = LocalTheme.current
    val c = theme.colors
    val shape = if (round) RoundedCornerShape(18.dp) else Corners.controlShape
    val ink = if (selected) theme.filledText else c.text
    Box(Modifier.heightIn(min = 48.dp).clip(shape)
        .clickable(enabled = enabled, onClickLabel = if (selected) t("common.clear") else null, role = Role.Button, onClick = onClick)
        .testTag(tag).semantics { contentDescription = spoken; this.selected = selected }, contentAlignment = Alignment.Center) {
        Row(Modifier.clip(shape).background(if (selected) theme.filledBg else fill)
            .then(if (!selected && (fill == Color.Transparent || theme.isEink)) Modifier.rnBorder(1.dp, c.border, shape) else Modifier)
            .heightIn(min = 36.dp).padding(horizontal = 12.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
            leading(ink.takeIf { selected })
            Text(text, style = rnText(14, weight, 19), color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            if (selected) Icon(Lucide.X, null, tint = ink, modifier = Modifier.size(14.dp))
        }
    }
}

private const val AREA_WEIGHT = 650

private fun MindwtrTheme.areaFill(choice: DestinationChoice) =
    if (isEink) colors.filterBg else (identityColorOrNull(choice.color) ?: colors.secondaryText).copy(alpha = 0.15f)

/** What tells one place from another: a project's progress and icon, or an area's icon. [ink] replaces its own color on a filled badge. */
@Composable
private fun DestinationMark(choice: DestinationChoice, ink: Color? = null) {
    val theme = LocalTheme.current
    val color = ink ?: theme.identityColorOrNull(choice.color) ?: theme.colors.secondaryText
    if (choice.project != null) {
        ProjectPie(choice.project, 16.dp, ink)
        ItemIcon(choice.icon, color, 16.dp)
    } else ItemIcon(choice.icon, color, 16.dp) { Box(Modifier.size(8.dp).background(color, CircleShape)) }
}

/** The picker's entry for [place], read again whenever the place changes. Null until the first read, and for a place no task can move to. */
@Composable
private fun placeChoice(model: InboxViewModel, place: Destination): DestinationChoice? {
    val loaded = model.destinations?.second
    val set = place.id.isNotEmpty()
    // A read asked for while a write runs is dropped, so the first one waits for the write to end.
    val waiting = set && loaded == null && model.busy
    LaunchedEffect(place, waiting) { if (set && !waiting) model.readDestinations(null) }
    return if (!set || loaded == null) null else remember(loaded, place) { destinationChoices(loaded).all.find { it.destination == place } }
}

/** The mark of the current place, the same as on its badge in the picker. A place that is still loading keeps its space free. */
@Composable
internal fun PlaceMark(model: InboxViewModel, place: Destination, tint: Color) = PlaceMark(model, place, placeChoice(model, place), tint)

@Composable
private fun PlaceMark(model: InboxViewModel, place: Destination, choice: DestinationChoice?, tint: Color) = when {
    choice != null -> DestinationMark(choice)
    place.id.isNotEmpty() && model.destinations == null -> Spacer(Modifier.size(16.dp))
    else -> Icon(Lucide.Folder, null, tint = tint, modifier = Modifier.size(16.dp))
}

/** The chip that says where a task is and opens the picker. It looks like the place's badge in that picker. */
@Composable
internal fun DestinationChip(model: InboxViewModel, place: Destination, value: String, enabled: Boolean, tag: String, expanded: Boolean, open: () -> Unit) {
    val theme = LocalTheme.current
    val choice = placeChoice(model, place)
    val area = choice?.takeIf { it.project == null }
    val color = if (value.isBlank()) theme.colors.secondaryText else theme.colors.text
    TaskBadge(Lucide.Folder, t("task.destination"), value, color, enabled, tag, expanded, fill = area?.let(theme::areaFill),
        weight = if (area != null) AREA_WEIGHT else 500, leading = { PlaceMark(model, place, choice, color) }, open = open)
}

/** A project is an outlined pill with its progress; an area is a block in its own color. */
@Composable
private fun DestinationBadge(choice: DestinationChoice, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    if (choice.project != null) PickBadge(choice.title, selected, enabled, "destination-project", round = true, fill = Color.Transparent,
        spoken = listOfNotNull("${t("taskEdit.projectLabel")}: ${choice.title}", choice.area).joinToString(", "),
        leading = { ink -> DestinationMark(choice, ink) }, onClick = onClick)
    else PickBadge(choice.title, selected, enabled, "destination-area", round = false, weight = AREA_WEIGHT,
        fill = LocalTheme.current.areaFill(choice), spoken = "${t("taskEdit.areaLabel")}: ${choice.title}",
        leading = { ink -> DestinationMark(choice, ink) }, onClick = onClick)
}

@Composable
private fun TagBadge(token: String, selected: Boolean, enabled: Boolean, onClick: () -> Unit) =
    PickBadge(token, selected, enabled, "tag-badge", round = true, fill = LocalTheme.current.colors.filterBg, onClick = onClick)

@Composable
private fun NewTagBadge(token: String, enabled: Boolean, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    PickBadge(token, false, enabled, "tag-create", round = true, fill = Color.Transparent, spoken = "${t("common.add")}: $token",
        leading = { Icon(Lucide.PlusPlain, null, tint = c.tint, modifier = Modifier.size(16.dp)) }, onClick = onClick)
}

@Composable
private fun MoreBadge(onClick: () -> Unit) {
    Box(Modifier.heightIn(min = 48.dp).clip(Corners.controlShape).clickable(role = Role.Button, onClick = onClick).testTag("picker-more")
        .padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
        Text("${t("common.more")}...", style = rnText(14, 500, 19), color = LocalTheme.current.colors.secondaryText)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Badges(content: @Composable () -> Unit) =
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) { content() }

@Composable
private fun PickerHeading(title: String) = Text(title, style = rnText(12, 600, 16), color = LocalTheme.current.colors.secondaryText,
    modifier = Modifier.padding(start = 2.dp, top = 8.dp).semantics { heading() })

/** The place under a row of chips where the open chip's picker unfolds. [open] names the picker, or null for none. */
@Composable
internal fun PickerPanel(open: String?, modifier: Modifier = Modifier, content: @Composable (picker: String, live: Boolean) -> Unit) {
    val c = LocalTheme.current.colors
    val moves = motionOn()
    AnimatedContent(open, modifier.fillMaxWidth(), transitionSpec = {
        if (!moves) (EnterTransition.None togetherWith ExitTransition.None).using(null)
        else (fadeIn(Motion.spec(Motion.BASE)) togetherWith fadeOut(Motion.spec(Motion.FAST))).using(SizeTransform { _, _ -> Motion.spec(Motion.SLOW) })
    }, label = "picker-panel") { picker ->
        if (picker == null) return@AnimatedContent Spacer(Modifier.fillMaxWidth())
        val reveal = remember { BringIntoViewRequester() }
        var height by remember { mutableIntStateOf(0) }
        LaunchedEffect(height) {
            if (height == 0) return@LaunchedEffect
            if (moves) delay(Motion.SLOW.toLong())
            reveal.bringIntoView()
        }
        // A panel that is fading out no longer takes taps: a second tap on a badge would undo the first.
        Column(Modifier.fillMaxWidth().bringIntoViewRequester(reveal).onSizeChanged { height = it.height }
            .rnBorderTop(c.border).padding(top = 4.dp, bottom = 8.dp).testTag("picker-panel")) { content(picker, picker == open) }
    }
}

/** Load and pick, shared by the inline Destination picker and its "More..." sheet. A tap on the current place clears it. */
private class DestinationPicking(val choices: DestinationChoices, val selected: Destination?, val choose: (DestinationChoice) -> Unit)

@Composable
private fun destinationPicking(model: InboxViewModel, current: Destination?, taskId: String?, enabled: Boolean, pick: (Destination) -> Unit): DestinationPicking? {
    LaunchedEffect(taskId) { model.readDestinations(taskId) }
    val loaded = model.destinations?.takeIf { taskId == null || it.first == taskId } ?: return null
    val selected = current ?: loaded.second.optJSONObject("selected")?.let(Destination::of)
    return DestinationPicking(remember(loaded) { destinationChoices(loaded.second) }, selected) { choice ->
        if (enabled) {
            if (choice.destination != selected) model.pickedRecently(choice.key)
            pick(if (choice.destination == selected) Destination.NONE else choice.destination)
        }
    }
}

/** The inline Destination picker: the latest projects and areas as badges. One tap picks. */
@Composable
internal fun DestinationPanel(model: InboxViewModel, current: Destination?, enabled: Boolean, more: () -> Unit, pick: (Destination) -> Unit) {
    val picking = destinationPicking(model, current, null, enabled, pick) ?: return
    // The order holds while the panel is open, so a badge never moves under the finger.
    val recent = remember { model.pickRecents }
    @Composable fun section(title: String, all: List<DestinationChoice>) {
        if (all.isEmpty()) return
        val shown = shortList(all, recent, { it.key }, all.find { it.destination == picking.selected })
        PickerHeading(title)
        Badges {
            for (choice in shown) key(choice.key) { DestinationBadge(choice, choice.destination == picking.selected, enabled) { picking.choose(choice) } }
            if (shown.size < all.size) MoreBadge(more)
        }
    }
    section(t("nav.projects"), picking.choices.projects)
    section(t("areas.manage"), picking.choices.areas)
    if (picking.choices.all.isEmpty()) NoMatches()
}

/** Every destination, with a search. Pass [current], or a [taskId] to let core say where that task is. */
@Composable
internal fun DestinationPicker(model: InboxViewModel, current: Destination?, enabled: Boolean, dismiss: () -> Unit, taskId: String? = null,
                               pick: (Destination) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    val picking = destinationPicking(model, current, taskId, enabled) { dismiss(); pick(it) } ?: return
    val shown = remember(picking.choices, query) { picking.choices.matching(query) }
    val later = t("projects.deferredSection")
    val groups = remember(shown, later) { shown.projectGroups(later) }
    val projects = t("nav.projects")
    val areas = t("areas.manage")
    val badges = @Composable { choices: List<DestinationChoice> ->
        Badges { for (choice in choices) key(choice.key) { DestinationBadge(choice, choice.destination == picking.selected, enabled) { picking.choose(choice) } } }
    }
    SearchSheet(t("task.destination"), dismiss, query, { query = it }, "destination-search",
        submit = { if (query.isNotBlank()) picking.choices.best(query)?.takeIf { it.destination != picking.selected }?.let(picking.choose) }) {
        if (groups.isNotEmpty()) item(key = "projects") { SheetHeading(projects) }
        items(groups, key = { (area, choices) -> "group:$area:${choices.first().deferred}" }) { (area, choices) ->
            Column(Modifier.padding(horizontal = 4.dp)) {
                area?.let { PickerHeading(it) }
                badges(choices)
            }
        }
        if (shown.areas.isNotEmpty()) item(key = "areas") {
            SheetHeading(areas)
            Column(Modifier.padding(horizontal = 4.dp)) { badges(shown.areas) }
        }
        if (shown.all.isEmpty()) item(key = "no-matches") { NoMatches() }
    }
}

@Composable
private fun SheetHeading(title: String) = Text(title, style = sectionLabelStyle, color = LocalTheme.current.colors.text,
    modifier = Modifier.padding(start = 6.dp, top = 12.dp, bottom = 2.dp).semantics { heading() })

private fun bare(token: String) = token.trimStart('@', '#').trim()

/** What a typed tag means against the known ones. */
internal class TagSearch(query: String, known: List<String>) {
    private val name = bare(query.trim())
    val blank = name.isEmpty()
    val matches = if (blank) known else known.filter { bare(it).contains(name, ignoreCase = true) }
    private val exact = known.find { bare(it).equals(name, ignoreCase = true) }
    /** The tag this text would add, or null when it exists or cannot be one tag. */
    val fresh = "#$name".takeIf { !blank && exact == null && it.length <= 500 && !Regex("[,\"]|\\s[@#]").containsMatchIn(name) }
    val submitted = if (blank) null else exact ?: fresh
}

/** The inline Tags picker: the task's tags and the latest others as badges, then a field that filters them or adds a new one. */
@Composable
internal fun TagPanel(model: InboxViewModel, chosen: List<String>, known: List<String>, enabled: Boolean, more: () -> Unit, toggle: (String, Boolean) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    val c = LocalTheme.current.colors
    val focus = LocalFocusManager.current
    // Badges keep their place while the panel is open; one that is switched off here stays, so it can be switched back on.
    var touched by remember { mutableStateOf(emptyList<String>()) }
    val opened = remember { chosen }
    val rest = remember(known.isEmpty()) { known.distinctBy { it.lowercase() }.filter { token -> opened.none { it.equals(token, true) } } }
    val offered = remember(rest) { opened + shortList(rest, model.pickRecents.filter { it.startsWith("tag:") }.map { it.removePrefix("tag:") }, { it }) }
    val resting = (offered + touched + chosen).distinctBy { it.lowercase() }
    val all = (resting + known).distinctBy { it.lowercase() }
    val search = TagSearch(query, all)
    val shown = if (search.blank) resting else search.matches.take(6)
    fun press(token: String) {
        if (!enabled) return
        touched = touched + token
        toggle(token, token in chosen)
        query = ""
    }
    Badges {
        for (token in shown) key(token) { TagBadge(token, token in chosen, enabled) { press(token) } }
        search.fresh?.let { NewTagBadge(it, enabled) { press(it) } }
        if (shown.size < search.matches.size) MoreBadge(more)
        val hint = t("bulk.addTag")
        BasicTextField(query, { if (it.length <= 500) query = it }, singleLine = true, enabled = enabled,
            textStyle = rnText(15, 400, 20).copy(color = c.text), cursorBrush = SolidColor(c.tint),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = {
                val token = search.submitted
                if (token == null) focus.clearFocus() else if (token in chosen) query = "" else press(token)
            }),
            modifier = Modifier.width(150.dp).semantics { contentDescription = hint }.testTag("tag-input"),
            decorationBox = { field ->
                Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 6.dp), contentAlignment = Alignment.CenterStart) {
                    if (query.isEmpty()) Text(hint, style = rnText(15, 400, 20), color = c.secondaryText, modifier = Modifier.clearAndSetSemantics {})
                    field()
                }
            })
    }
}

/** Every tag, with a search. A tap applies at once and the sheet stays open; badges keep their place while it is open. */
@Composable
internal fun UniversalTagPicker(scope: String, chosen: List<String>, known: List<String>, locked: Boolean,
                                dismiss: () -> Unit, toggle: (String, Boolean) -> Unit) {
    var query by rememberSaveable(scope) { mutableStateOf("") }
    val opened = remember(scope) { chosen }
    var created by remember(scope) { mutableStateOf(emptyList<String>()) }
    val choices = remember(scope, created, chosen, known) { stableTagOrder(created, opened, chosen, known) }
    val search = TagSearch(query, choices)
    fun press(token: String) {
        if (locked) return
        if (token == search.fresh) created = listOf(token) + created
        toggle(token, token in chosen)
        query = ""
    }
    SearchSheet(t("taskEdit.tagsLabel"), dismiss, query, { query = it }, "$scope-tags", done = true, submit = {
        val token = search.submitted
        if (search.blank) dismiss() else if (token != null && token in chosen) query = "" else token?.let(::press)
    }) {
        item(key = "tags") {
            Column(Modifier.padding(horizontal = 4.dp)) {
                Badges {
                    search.fresh?.let { NewTagBadge(it, !locked) { press(it) } }
                    for (token in search.matches) key(token) { TagBadge(token, token in chosen, !locked) { press(token) } }
                }
                if (search.matches.isEmpty() && search.fresh == null) NoMatches()
            }
        }
    }
}

/** Tags created in this sheet first, then those chosen when it opened, then the rest. A toggle never moves a badge. */
internal fun stableTagOrder(created: List<String>, opened: List<String>, chosen: List<String>, known: List<String>): List<String> {
    val current = (chosen + known).mapTo(HashSet()) { it.lowercase() }
    return (created.filter { it.lowercase() in current } + opened + known + chosen).distinctBy { it.lowercase() }
}

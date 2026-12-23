package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.lazy.items
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.foundation.background
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import org.json.JSONArray
import org.json.JSONObject

data class ProjectRow(
    val id: String,
    val title: String,
    val status: String,

    val statusLabel: String,
    val isFocused: Boolean,
    val focusDisabled: Boolean,
    val activeTaskCount: Int,
    val nextActionTitle: String?,
    val focusedWithoutNextAction: Boolean,

    val projectRevision: String,
    val color: String? = null,
    val icon: String? = null,
    val pinned: Boolean = false,
    val fraction: Float = 0f,
    val progressLabel: String? = null,
    val deadline: ProjectDeadline? = null,
)
data class ProjectDeadline(val label: String, val exactLabel: String, val urgent: Boolean)
data class ProjectGroup(val areaId: String?, val areaName: String?, val areaColor: String?, val areaIcon: String?, val projects: List<ProjectRow>)


val PROJECT_BUCKETS = listOf("active" to "projects.activeSection", "deferred" to "projects.deferredSection", "archived" to "projects.closed")


const val ALL_PROJECT_TAGS = "__all__"
const val NO_PROJECT_TAGS = "__none__"


internal fun JSONObject.projectRow(): ProjectRow {
    val progress = getJSONObject("progress")
    return ProjectRow(getString("id"), getString("title"), getString("status"), getString("statusLabel"), getBoolean("isFocused"),
        getBoolean("focusDisabled"), getInt("activeTaskCount"), menuText("nextActionTitle"),
        getBoolean("focusedWithoutNextAction"), optString("projectRevision"),
        menuText("color"), menuText("icon"), optBoolean("pinned"),
        progress.getDouble("fraction").toFloat(), progress.getString("label").takeIf { progress.getInt("total") > 0 },
        optJSONObject("deadline")?.let { ProjectDeadline(it.getString("label"), it.getString("exactLabel"), it.getBoolean("urgent")) })
}


data class ProjectsView(val buckets: Map<String, List<ProjectGroup>>, val moves: Map<String, Pair<Boolean, Boolean>> = emptyMap(),
                        val tags: List<String> = emptyList(), val hasUntagged: Boolean = false) {
    fun title(id: String) = row(id)?.first?.title

    fun row(id: String): Pair<ProjectRow, ProjectGroup>? = buckets.values.firstNotNullOfOrNull { groups ->
        groups.firstNotNullOfOrNull { group -> group.projects.firstOrNull { it.id == id }?.let { it to group } }
    }

    companion object {
        fun parse(json: JSONObject): ProjectsView {
            check(json.getInt("version") == 1) { "Unsupported core contract" }
            return ProjectsView(PROJECT_BUCKETS.associate { (bucket, _) ->
                bucket to json.getJSONArray(bucket).let { groups ->
                    List(groups.length()) { index ->
                        groups.getJSONObject(index).let { group ->
                            val rows = group.getJSONArray("projects")
                            ProjectGroup(group.menuText("areaId"), group.menuText("areaName"), group.menuText("areaColor"), group.menuText("areaIcon"), List(rows.length()) { row ->
                                rows.getJSONObject(row).projectRow()
                            })
                        }
                    }
                }
            }, json.optJSONObject("moves")?.let { moves -> moves.keys().asSequence().associateWith { id ->
                moves.getJSONObject(id).let { it.getBoolean("up") to it.getBoolean("down") } } }.orEmpty(),
                json.optJSONObject("tagInventory")?.optJSONArray("values")?.let { values -> List(values.length()) { values.getString(it) } }.orEmpty(),
                json.optJSONObject("tagInventory")?.optBoolean("hasUntagged") == true)
        }
    }
}

sealed interface DetailItem {
    val key: String get() = when (this) { is DetailSection -> "$kind:$id"; is DetailTask -> "task:${row.id}" }
}

data class DetailSection(val kind: String, val id: String, val title: String, val count: Int, val collapsed: Boolean?,
                         val flowLabel: String?) : DetailItem
data class DetailTask(val row: TaskRow, val sequenceCue: String?, val externalReference: Boolean = false) : DetailItem


data class ProjectDetail(val revision: String, val projectId: String, val readOnly: Boolean, val total: Int, val items: List<DetailItem>,
                         val metadata: JSONObject? = null, val controls: JSONObject? = null,

                         val listFilters: JSONObject? = null, val drag: JSONObject? = null, val header: ProjectRow? = null) {

    fun append(window: JSONObject): ProjectDetail {
        val next = parse(window)
        check(next.revision == revision && next.projectId == projectId) { "Unexpected project window" }
        return next.copy(items = items + next.items, listFilters = listFilters ?: next.listFilters, drag = drag ?: next.drag)
    }

    companion object {
        fun parse(json: JSONObject): ProjectDetail {
            check(json.getInt("version") == 1) { "Unsupported core contract" }
            val items = json.getJSONArray("items")
            return ProjectDetail(json.getString("revision"), json.getString("projectId"), json.getBoolean("readOnly"),
                json.getInt("total"), header = json.getJSONObject("project").projectRow(), metadata = json.optJSONObject("metadata"),
                controls = json.optJSONObject("controls"), drag = json.optJSONObject("drag"),
                listFilters = json.optJSONObject("filters")?.let { filters -> JSONObject().put("filters", filters).put("chips", json.optJSONArray("chips") ?: JSONArray())
                    .put("filterButtonLabel", json.optString("filterButtonLabel")).put("empty", json.opt("empty") ?: JSONObject.NULL) },
                items = List(items.length()) { index ->
                    items.getJSONObject(index).let { item ->
                        if (item.getString("type") == "section") {
                            DetailSection(item.getString("kind"), item.getString("id"), item.getString("title"), item.getInt("count"),
                                if (item.isNull("collapsed")) null else item.getBoolean("collapsed"), item.menuText("flowLabel"))
                        } else {
                            DetailTask(item.getJSONObject("row").taskRow(), item.menuText("sequenceCue"), item.optBoolean("externalReference"))
                        }
                    }
                })
        }
    }
}


@Composable
fun ProjectsTab(model: InboxViewModel, modifier: Modifier) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner) {
        owner.repeatOnLifecycle(Lifecycle.State.RESUMED) { model.refreshProjects() }
    }

    ReadAgainAt(model.project?.takeIf { model.openProjectId != null }?.let { open -> clockReadAt(open.items.map { (it as? DetailTask)?.row }) }) {
        model.refreshProjects()
    }
    if (model.openProjectId == null) PullToSync(model, modifier) { ProjectList(model, Modifier.fillMaxSize()) }
    else ProjectPage(model, modifier)
}


private fun projectTagLabel(value: String) = when (value) {
    NO_PROJECT_TAGS -> t("projects.noTags")
    "" -> t("projects.emptyTag")
    else -> value
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProjectTagChips(model: InboxViewModel) {
    val c = LocalTheme.current.colors
    val shown = model.projects
    val options = listOf(ALL_PROJECT_TAGS to t("projects.allTags")) + shown?.tags.orEmpty().map { it to projectTagLabel(it) } +
        (if (shown?.hasUntagged == true) listOf(NO_PROJECT_TAGS to t("projects.noTags")) else emptyList())
    FlowRow(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((value, label) in options) {
            val on = model.projectTagFilter == value
            Box(Modifier.clip(Corners.controlShape).background(if (on) c.tint else c.cardBg).rnBorder(1.dp, if (on) c.tint else c.border, Corners.controlShape)
                .clearAndSetSemantics {
                    contentDescription = label; role = Role.Button; selected = on; testTag = "projects-tag-filter-option"
                    onClick { model.chooseProjectTag(value); true }
                }
                .clickable(role = Role.Button) { model.chooseProjectTag(value) }.padding(horizontal = 10.dp, vertical = 6.dp)) {
                Text(label, style = rnText(12, 600), color = if (on) c.onTint else c.text)
            }
        }
    }
}


@Composable
private fun ProjectList(model: InboxViewModel, modifier: Modifier) = with(model) {
    val c = LocalTheme.current.colors
    Column(modifier) {
        Column(Modifier.fillMaxWidth().rnBorderBottom(c.border).padding(start = 16.dp, end = 16.dp, top = 16.dp).testTag("projects-list-controls")) {
            AddProjectField(model)
            val active = projectTagFilter != ALL_PROJECT_TAGS
            val heading = if (active) "${t("projects.tagFilter")}: ${projectTagLabel(projectTagFilter)}" else t("projects.tagFilter")
            val action = t(if (projectTagFilterOpen) "filters.hide" else "filters.show")
            Column(Modifier.fillMaxWidth().testTag("projects-tag-filter-section"),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(Modifier.weight(1f).heightIn(min = 44.dp)
                        .clearAndSetSemantics {
                            contentDescription = "$heading, $action"; role = Role.Button; selected = active; testTag = "projects-tag-filter-toggle"
                            onClick { toggleProjectTagFilter(); true }
                        }
                        .clickable(role = Role.Button, onClick = ::toggleProjectTagFilter),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(heading, style = rnText(12, 600), color = if (active) c.tint else c.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f))
                        Text(action, style = rnText(12, 600), color = c.secondaryText, maxLines = 1, textAlign = TextAlign.End,
                            modifier = Modifier.widthIn(min = 48.dp))
                    }
                }
                if (projectTagFilterOpen) ProjectTagChips(model)
            }
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 12.dp + LocalDockInset.current)) {
            if (projects != null && PROJECT_BUCKETS.all { (bucket, _) -> projects?.buckets?.get(bucket).isNullOrEmpty() }) item(key = "empty") {
                Text(t("projects.empty"), style = rnText(16, 400), color = c.secondaryText, textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(48.dp))
            }
            var first = true
            for ((bucket, heading) in PROJECT_BUCKETS) {
                val groups = projects?.buckets?.get(bucket).orEmpty()
                if (groups.isEmpty()) continue
                val collapsible = bucket != "active"
                val open = !collapsible || (if (bucket == "deferred") projectsView.showDeferred else projectsView.showArchived)
                val ruled = !first
                first = false
                item(key = "bucket:$bucket") {
                    val toggleLabel = t(if (open) "markdown.collapse" else "markdown.expand")
                    val title = t(heading)

                    Row(
                        rowMotion().fillMaxWidth().then(if (collapsible) Modifier.padding(top = 6.dp) else Modifier).then(if (ruled) Modifier.rnBorderTop(c.border) else Modifier)
                            .clearAndSetSemantics {
                                text = AnnotatedString(title)
                                heading()
                                if (collapsible) onClick(label = toggleLabel) { toggle(bucket); true }
                            }
                            .then(if (collapsible) Modifier.clickable(onClickLabel = toggleLabel) { toggle(bucket) } else Modifier)
                            .padding(top = if (collapsible) 14.dp else 8.dp, bottom = if (collapsible) 10.dp else 8.dp, start = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(title, style = sectionLabelStyle, color = c.secondaryText, modifier = Modifier.weight(1f))
                        if (collapsible) FoldChevron(open, c.secondaryText, 16.dp)
                    }
                }
                if (!open) continue
                for (group in groups) {

                    val areaKey = group.areaId ?: "no-area"
                    val folded = areaKey in projectsView.collapsedAreas
                    item(key = "area:$bucket:${group.areaId}") { Box(rowMotion()) { AreaHeader(model, group, areaKey, folded) } }
                    if (!folded) for (row in group.projects) item(key = "project:${row.id}") {
                        val (up, down) = projects?.moves?.get(row.id) ?: (false to false)
                        Box(rowMotion()) { ProjectRowItem(model, row, group.projects.map { it.id }, up, down) }
                    }
                }
            }
        }
    }
}


@Composable
private fun AreaHeader(model: InboxViewModel, group: ProjectGroup, areaKey: String, folded: Boolean) {
    val c = LocalTheme.current.colors
    val area = group.areaName ?: t("projects.noArea")
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        val icon = group.areaIcon
        val dot = LocalTheme.current.identityColorOrNull(group.areaColor)
        var picking by remember { mutableStateOf(false) }
        val areaId = group.areaId
        if (areaId != null || icon != null || dot != null) Box(Modifier.padding(end = 6.dp).size(32.dp).clip(CircleShape)
            .then(if (areaId != null) Modifier.clickable(enabled = model.writable && !model.busy, role = Role.Button) { picking = true }
                .semantics { contentDescription = t("areas.iconPickerTitle") }.testTag("area-icon-$areaId") else Modifier),
            contentAlignment = Alignment.Center) {
            ItemIcon(icon, dot ?: c.secondaryText, 18.dp) {
                if (dot != null) Box(Modifier.size(8.dp).clip(CircleShape).background(dot).rnBorder(1.dp, c.border, CircleShape))
            }
        }
        if (picking && areaId != null) IconPickerSheet(t("areas.iconPickerTitle"), icon, { picking = false }) { model.setItemIcon("area", areaId, it) }
        Box(Modifier.weight(1f).heightIn(min = 48.dp).then(if (areaId != null) Modifier.clip(Corners.controlShape)
            .clickable(enabled = model.menu.idle, role = Role.Button) { model.menu.openArea(areaId) } else Modifier).semantics { heading() },
            contentAlignment = Alignment.CenterStart) {
            Text(area, style = sectionLabelStyle, color = c.secondaryText, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        FoldButton(!folded, area) { model.toggleArea(areaKey) }
    }
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AddProjectField(model: InboxViewModel, field: Modifier = Modifier) = with(model) {
    val c = LocalTheme.current.colors
    val areas = areaFilter?.areas.orEmpty()
    val chosen = projectAreaId ?: areaFilter?.soleArea ?: ""
    val retrying = failedAction?.kind == "createProject"
    val canAdd = writable && !busy && projectDraft.isNotBlank() &&
        (failedAction == null || failedAction == createProjectAction(chosen))
    val placeholder = t("projects.addPlaceholder")
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            val shape = Corners.controlShape
            BasicTextField(
                value = projectDraft, onValueChange = model::editProjectDraft, singleLine = true,
                enabled = writable && !busy && !retrying, textStyle = rnText(16, 400).copy(color = c.text),
                cursorBrush = SolidColor(c.tint),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { if (canAdd) createProject(chosen) }),
                modifier = field.weight(1f).semantics { contentDescription = placeholder },
                decorationBox = { input ->
                    Box(Modifier.clip(shape).background(c.inputBg).rnBorder(1.dp, c.border, shape).padding(horizontal = 12.dp, vertical = 12.dp)) {
                        if (projectDraft.isEmpty()) Text(placeholder, style = rnText(16, 400), color = c.secondaryText, maxLines = 1)
                        input()
                    }
                },
            )
            val add = t("projects.add")
            Box(
                Modifier.fade(if (canAdd) 1f else 0.5f).padding(start = 8.dp).size(46.dp).clip(Corners.controlShape).background(c.tint)
                    .clickable(enabled = canAdd, role = Role.Button) { createProject(chosen) }
                    .semantics { contentDescription = add },
                contentAlignment = Alignment.Center,
            ) { Icon(Lucide.PlusMedium, null, tint = c.onTint, modifier = Modifier.size(22.dp)) }
        }
        if (projectDraft.isNotBlank() && areas.isNotEmpty()) {
            FlowRow(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                AreaChip(t("projects.noArea"), chosen == "", !retrying) { chooseProjectArea("") }
                for (area in areas) AreaChip(area.label, chosen == area.id, !retrying) { chooseProjectArea(area.id) }
            }
        }
    }
}


@Composable
private fun AreaChip(label: String, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    Text(label, style = rnText(12, 600), color = if (selected) c.onTint else c.text,
        modifier = Modifier.clip(Corners.controlShape).background(if (selected) c.tint else c.cardBg).rnBorder(1.dp, if (selected) c.tint else c.border, Corners.controlShape)
            .selectable(selected = selected, enabled = enabled, role = Role.Button, onClick = onClick).padding(horizontal = 10.dp, vertical = 6.dp))
}


@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ProjectRowItem(model: InboxViewModel, row: ProjectRow, order: List<String>, canMoveUp: Boolean, canMoveDown: Boolean) = with(model) {
    val theme = LocalTheme.current
    val c = theme.colors
    val count = "${row.activeTaskCount} ${t("common.tasks")}"

    val moves = listOfNotNull("up".takeIf { canMoveUp }?.let { it to t("projects.moveUp") }, "down".takeIf { canMoveDown }?.let { it to t("projects.moveDown") })
    val canAct = writable && !busy && failedAction == null
    var moveMenu by remember { mutableStateOf(false) }
    val move = { direction: String -> moveMenu = false; projectDetails.move(row.id, direction, order) }
    val movable = row.status != "archived"
    val areaLabel = t("projects.areaLabel")
    if (moveMenu) ThemedAlert(row.title, null, moves.map { (direction, label) -> AlertButton(label, "default") { move(direction) } } +
        AlertButton(t("common.cancel"), "cancel") { moveMenu = false }) { moveMenu = false }
    Row(
        Modifier.fillMaxWidth().padding(bottom = 6.dp).clip(Corners.controlShape).background(c.cardBg)
            .heightIn(min = 52.dp).padding(start = 12.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)
            .combinedClickable(enabled = canAct, role = Role.Button, onLongClick = if (moves.isEmpty()) null else ({
                moveMenu = true
            })) { keepProjectReturn(null); openProject(row.id) }
            .semantics { row.spokenState()?.let { stateDescription = it }; customActions = moves.map { (direction, label) -> CustomAccessibilityAction(label) { if (canAct) move(direction); canAct } } +
                listOfNotNull(CustomAccessibilityAction(areaLabel) { if (canAct) openAreaMove(row.id); canAct }.takeIf { movable }) }
            .testTag("project-row-open-${row.id}")) {
            Row(Modifier.padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                val accent = theme.identityColorOrNull(row.color) ?: c.secondaryText
                ProjectPie(row, 18.dp)
                ItemIcon(row.icon, accent, 18.dp)
                Text(row.title, style = rnText(16, 500), color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false))
                if (row.pinned) Icon(remember { projectIcon("pinned") }, t("nav.pinnedProjects"), tint = accent, modifier = Modifier.size(15.dp))
                DeadlineFlag(row.deadline)
            }
            if (row.nextActionTitle != null) {
                Text("↳ ${row.nextActionTitle}", style = rnText(12, 400), color = c.secondaryText, maxLines = 1, overflow = TextOverflow.Ellipsis)
            } else if (row.focusedWithoutNextAction) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Lucide.TriangleAlert, null, tint = theme.attention, modifier = Modifier.size(12.dp))
                    Text(t("projects.noNextAction"), style = rnText(12, 400), color = theme.attention, modifier = Modifier.padding(start = 4.dp))
                }
            } else {
                val color = when (row.status) {
                    "active" -> c.tint
                    "waiting" -> theme.projectWaiting
                    "someday" -> theme.projectSomeday
                    else -> c.secondaryText
                }
                Text(row.statusLabel, style = rnText(12, 400), color = color)
            }
        }
        if (movable) {
            val more = "${t("common.more")}: ${row.title}"
            Box(Modifier.size(44.dp).clickable(enabled = canAct, role = Role.Button) { openProjectMenu(row.id) }
                .semantics { contentDescription = more }.testTag("project-row-menu-${row.id}"), contentAlignment = Alignment.Center) {
                Icon(Lucide.MoreHorizontal, null, tint = c.secondaryText, modifier = Modifier.size(18.dp))
            }
        }
        Text("${row.activeTaskCount}", style = rnText(12, 600, 16), color = c.secondaryText, textAlign = TextAlign.End,
            modifier = Modifier.padding(start = 8.dp).widthIn(min = 20.dp).semantics { contentDescription = count })
        val disabled = row.focusDisabled && !row.isFocused
        val enabled = !disabled && writable && !busy && (failedAction == null || failedAction == projectFocusAction(row.id, !row.isFocused, row.projectRevision))
        val label = t(if (row.isFocused) "projects.removeFromFocus" else "projects.addToFocus")
        FocusStar(row.isFocused, disabled, 18, Modifier.padding(end = 4.dp).size(44.dp)
            .clickable(enabled = enabled, role = Role.Button) {
                setProjectFocus(row.id, !row.isFocused, row.projectRevision)
            }
            .semantics { contentDescription = label; selected = row.isFocused; if (disabled) disabled() })
    }
}


/** Every list of projects can offer Move to Area, so its picker follows the request and not the screen. */
internal fun projectOverlaysShown(screen: Screen, openProjectId: String?, areaMove: Boolean) = areaMove || openProjectId == null && screen == Screen.Projects

@Composable
fun ProjectListOverlays(model: InboxViewModel) = with(model) {
    projectMenu?.let { id ->
        val found = projects?.row(id)
        if (found == null) { LaunchedEffect(id) { openProjectMenu(null) }; return@let }
        val (row, group) = found
        val (up, down) = projects?.moves?.get(id) ?: (false to false)
        val order = group.projects.map { it.id }
        val enabled = writable && !busy && failedAction == null
        PickerCard(row.title, { openProjectMenu(null) }, "project-row-menu-sheet") {
            if (up) AreaRow(t("projects.moveUp"), null, enabled = enabled, tag = "project-menu-move-up") { openProjectMenu(null); projectDetails.move(id, "up", order) }
            if (down) AreaRow(t("projects.moveDown"), null, enabled = enabled, tag = "project-menu-move-down") { openProjectMenu(null); projectDetails.move(id, "down", order) }
            if (row.status != "archived") AreaRow(t("projects.areaLabel"), null, enabled = enabled, tag = "project-menu-area") { openAreaMove(id) }
        }
    }
    areaMove?.let { (projectId, options) ->
        val enabled = writable && !busy && failedAction == null
        PickerCard(t("projects.areaLabel"), ::closeAreaMove, "project-area-move-sheet") {
            AreaRow(t("areas.new"), null, muted = true, enabled = enabled, tag = "project-area-move-new") { openNewArea(projectId) }
            AreaRow(options.getString("noAreaLabel"), null, enabled = enabled, tag = "project-area-move-none") { moveToArea(null) }
            Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                for (area in options.menuObjects("areas")) AreaRow(area.getString("label"), area, enabled = enabled, tag = "project-area-picker-${area.getString("id")}") { moveToArea(area) }
            }
        }
    }
}

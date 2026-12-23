package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.SavedStateHandle
import org.json.JSONObject

internal fun projectEntries(rows: List<DetailItem>, projectId: String): List<DragEntry<DetailItem?>> = buildList {
    val open = "project:$projectId"
    var list: String? = open
    var group = "main"
    val headed = rows.any { it is DetailSection && it.kind == "section" }
    if (headed && rows.first() !is DetailTask) add(DragEntry("target:main", null, DropRow("target:main", open, group), temporary = true))
    // Later shows only headings that hold a Later to-do: the others are there as a destination, while one is in the hand.
    val headings = rows.filterIsInstance<DetailSection>().filter { it.kind == "section" }
    val filled = rows.mapNotNullTo(HashSet()) { (it as? DetailSection)?.takeIf { row -> row.kind == "later-section" }?.id }
    val empty = ArrayDeque<DetailSection>()
    fun addEmpty(until: String? = null) {
        val end = if (until == null) headings.size else headings.indexOfFirst { it.id == until }
        while (empty.isNotEmpty() && headings.indexOf(empty.first()) < end) {
            val heading = empty.removeFirst().copy(kind = "later-section", count = 0, collapsed = null, flowLabel = null)
            add(DragEntry(heading.key, heading, DropRow(heading.key, "later:$projectId", "section:${heading.id}"), temporary = true))
        }
    }
    for (entry in rows) {
        if (entry is DetailSection) addEmpty(entry.id.takeIf { entry.kind == "later-section" })
        if (entry is DetailSection && entry.kind == "later" && entry.collapsed == false) headings.filterTo(empty) { it.id !in filled }
        val row = when (entry) {
            is DetailTask -> list?.let { DropRow(entry.key, it, group, entry.row.id) }
            is DetailSection -> {
                group = if (entry.kind == "later") "main" else "section:${entry.id}"
                list = when (entry.kind) { "section" -> open; "later", "later-section" -> "later:$projectId"; else -> null }
                if (entry.kind == "section") DropRow(entry.key, "headings:$projectId", "main", entry.id, open, group)
                else list?.let { DropRow(entry.key, it, group) }
            }
        }
        val task = (entry as? DetailTask)?.row
        add(DragEntry(entry.key, entry, row, task, revision = task?.taskRevision ?: (entry as? DetailSection)?.title))
    }
    addEmpty()
}

@Composable
internal fun ProjectPage(model: InboxViewModel, modifier: Modifier) = with(model) {
    val c = LocalTheme.current.colors
    val detail = project?.takeIf { it.projectId == openProjectId }
    val completable = detail?.readOnly == false
    val bulkParams = detail?.takeIf { !it.readOnly }?.let { shown ->
        JSONObject().put("projectId", shown.projectId).put("showCompleted", shown.controls?.optBoolean("showCompleted") == true)
            .put("showLater", shown.controls?.optBoolean("showLater") == true)
            .put("collapsedSectionIds", shown.controls?.optJSONArray("collapsedSectionIds"))
            .put("filters", shown.listFilters?.optJSONObject("filters")?.optJSONObject("state") ?: JSONObject()).put("filterSheetOpen", false)
    }
    BackHandler(enabled = failedAction == null) { backFromProject() }
    BackHandler(enabled = menu.projectBulk != null && failedAction == null) { if (menu.dialog != null) menu.backInDialog() else menu.endBulk("project") }
    LaunchedEffect(openProjectId) { projectDetails.follow(openProjectId); projectDetails.readSort() }
    LaunchedEffect(detail, busy) { if (detail != null && !busy) projectDetails.read() }
    LaunchedEffect(bulkParams?.toString(), detail?.revision) { menu.followProjectBulk(bulkParams) }
    DisposableEffect(Unit) {
        menu.projectShown = true
        onDispose { menu.projectShown = false; projectDetails.closeOverlays() }
    }
    val id = openProjectId ?: return@with
    val listState = remember(id) {
        val (index, offset) = projectScroll.position(id)
        LazyListState(index, offset)
    }
    DisposableEffect(listState) {
        onDispose { projectScroll.keep(id, listState.firstVisibleItemIndex, listState.firstVisibleItemScrollOffset) }
    }
    ProjectScroll(model, detail, listState)
    val scrolled by remember(listState) { derivedStateOf { listState.firstVisibleItemIndex > 0 } }
    Column(modifier.navigationBarsPadding().background(c.bg)) {
        ProjectToolbar(model, detail, titled = scrolled)
        val rows = lingering(model, detail?.projectId, detail?.items.orEmpty(), DetailItem::key, { (it as? DetailTask)?.row }, loaded = detail != null)
        val entries = remember(rows, detail?.projectId) { detail?.let { projectEntries(rows, it.projectId) }.orEmpty() }
        val source = detail?.let { shown ->
            DragSource(shown, shown.revision, "project:${shown.projectId}", shown.drag?.optBoolean("manual") == true, shown.drag?.optBoolean("cross") == true,
                menu.projectBulkView.takeIf { menu.projectBulk != null }, shown.drag.creates(),
                { id -> bulkParams?.let { menu.projectBulkTap(id, it) } }, menu::slideSelection)
        }
        BoxWithConstraints(Modifier.weight(1f)) {
            val side = maxOf(12.dp, (maxWidth - 640.dp) / 2)
            PullToSync(model, Modifier.background(c.bg).imePadding()) {
                DragList(model, source, entries, Modifier.fillMaxSize().cardList(model),
                    PaddingValues(start = side, end = side, top = 4.dp, bottom = 88.dp + bulkRoom(model)), listState, before = {
                    openProjectId?.let { id ->
                        item(key = "project-title") { OwnFieldScroll { ProjectTitle(model, id, detail) } }
                        item(key = "project-notes") { OwnFieldScroll { ProjectNotes(model, id, detail?.readOnly != false) } }
                        if (detail != null) item(key = "project-facts") { ProjectFacts(model, detail) }
                    }
                }, after = {
                    val filtered = (detail?.listFilters?.optJSONObject("filters")?.optInt("activeCount") ?: 0) > 0
                    detail?.listFilters?.optJSONObject("empty")?.takeIf { rows.none { it is DetailTask } && (filtered || rows.isEmpty()) }?.let { empty ->
                        item(key = "empty") {
                            val clear = empty.optJSONObject("action")?.optJSONObject("filterEdit")
                            IconEmptyState(Lucide.Folder, empty.getString("message"), empty.optString("hint").ifEmpty { null }, empty.menuText("actionLabel")) {
                                clear?.let(projectDetails::filterEdit)
                            }
                        }
                    }
                    if (detail != null && detail.items.size < detail.total) item(key = "more") {
                        Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
                            PillButton(t("common.more"), onClick = model::loadMoreProject, enabled = writable && !busy && failedAction == null)
                        }
                    }
                }) { entry ->
                    when (entry) {
                        null -> Spacer(Modifier.height(32.dp))
                        is DetailSection -> ProjectSectionEntry(model, entry, completable)
                        is DetailTask -> {
                            val actions = menu.projectBulkRow(entry.row, bulkParams, readOnly = !completable || entry.externalReference)
                            val blocked = entry.externalReference && (!completable || menu.projectBulk != null)
                            TaskCardSlot(model, entry.key, entry.row, actions, completable = completable && !blocked) { task, open ->
                                TaskRowItem(model, task, status = if (blocked) RowStatus.Hidden else RowStatus.Icon, completable = completable && !blocked,
                                    available = entry.sequenceCue == "available", actions = actions, open = open, blocked = blocked)
                            }
                        }
                    }
                }
            }
            if (completable && menu.projectBulk == null && taskCard.open == null) {
                PlusButton(model, t("nav.addTask"), Modifier.align(Alignment.BottomEnd).padding(16.dp).size(64.dp).testTag("project-add-task-button"),
                    width = 64.dp, height = 64.dp, shadow = 3.dp, enabled = writable && failedAction == null) { openProjectId?.let { openProjectCapture(it) } }
            }
            PlusInbox(model)
            BulkBar(model)
        }
    }
}

internal class ProjectScrollPositions(private val saved: SavedStateHandle) {
    fun position(id: String): Pair<Int, Int> =
        saved.get<IntArray>("projectScroll:$id")?.let { it[0] to it[1] } ?: (0 to 0)

    fun keep(id: String, index: Int, offset: Int) {
        saved["projectScroll:$id"] = intArrayOf(index, offset)
    }
}

internal class HighlightPages {
    private var requested = -1
    fun more(loaded: Int, total: Int): Boolean {
        if (loaded >= total || loaded <= requested) return false
        requested = loaded
        return true
    }
}

@Composable
private fun ProjectScroll(model: InboxViewModel, detail: ProjectDetail?, listState: LazyListState) = with(model) {
    var scrolledTo by remember(listState) { mutableStateOf<String?>(null) }
    val pages = remember(listState, highlightTaskId, projectShowLater) { HighlightPages() }
    LaunchedEffect(highlightTaskId, detail, busy, failedAction) {
        if (busy || failedAction != null) return@LaunchedEffect
        val id = highlightTaskId ?: run { scrolledTo = null; return@LaunchedEffect }
        val items = detail?.items ?: return@LaunchedEffect
        if (scrolledTo == id || !isHighlighted(id)) return@LaunchedEffect
        val entry = items.indexOfFirst { it is DetailTask && it.row.id == id }
        if (entry < 0) {
            if (pages.more(items.size, detail.total)) loadMoreProject()
            else if (items.size == detail.total && !projectShowLater && items.any { it is DetailSection && it.kind == "later" }) toggleProjectLater()
            return@LaunchedEffect
        }
        scrolledTo = id
        val after = items.size - entry + (if (items.size < detail.total) 1 else 0)
        listState.animateScrollToItem(maxOf(0, listState.layoutInfo.totalItemsCount - after))
    }
}

@Composable
private fun ProjectToolbar(model: InboxViewModel, detail: ProjectDetail?, titled: Boolean) = with(model) {
    val progress = rememberProgress(titled, Motion.FAST)
    val shown by remember(titled) { derivedStateOf { titled || progress() > 0f } }
    Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        HeaderCircleButton(Ionicons.ChevronBack, t("common.back"), failedAction == null) { backFromProject() }
        if (shown) Text(detail?.header?.title.orEmpty(), style = rnText(16, 600), color = LocalTheme.current.colors.text, maxLines = 1,
            overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
            modifier = Modifier.weight(1f).padding(horizontal = 8.dp).graphicsLayer { alpha = progress() }.clearAndSetSemantics { })
        else Spacer(Modifier.weight(1f))
        QuickFindButton(model)
        Box(Modifier.testTag("project-actions-menu-button")) {
            HeaderCircleButton(Lucide.MoreHorizontal, t("projects.actionsLabel"), writable && detail != null && failedAction == null) { projectDetails.openActions() }
        }
    }
}

@Composable
private fun ProjectSectionEntry(model: InboxViewModel, entry: DetailSection, completable: Boolean) = with(model) {
    val c = LocalTheme.current.colors
    val enabled = !busy && failedAction == null
    when (entry.kind) {
        "section" -> ProjectHeading(entry, enabled, if (completable && writable) ({ projectDetails.openHeading(entry.id) }) else null) { toggleProjectSection(entry.id) }
        "later" -> FoldRow(entry, enabled, "project-later-heading", rnText(15, 600), c.secondaryText, Modifier.fillMaxWidth().padding(top = 16.dp)) { toggleProjectLater() }
        "logged" -> Text(entry.title, style = rnText(14, 500), color = c.secondaryText, modifier = Modifier.fillMaxWidth().padding(top = 16.dp)
            .heightIn(min = 48.dp).clip(Corners.controlShape).clickable(enabled = enabled, role = Role.Button) { showProjectCompleted(entry.collapsed == true) }
            .testTag("project-logged-row").padding(horizontal = 8.dp, vertical = 14.dp))
        else -> Text(entry.title, style = rnText(13, 600), color = c.secondaryText,
            modifier = Modifier.fillMaxWidth().semantics { heading() }.padding(start = 8.dp, end = 8.dp, top = 12.dp, bottom = 4.dp))
    }
}

@Composable
private fun ProjectHeading(entry: DetailSection, enabled: Boolean, menu: (() -> Unit)?, toggle: () -> Unit) {
    val c = LocalTheme.current.colors
    Column(Modifier.fillMaxWidth().padding(top = 16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            FoldRow(entry, enabled, "project-section-heading-${entry.id}", rnText(17, 700, 23), c.text, Modifier.weight(1f), toggle)
            if (menu != null) {
                val label = "${t("projects.actionsLabel")} ${entry.title}"
                IconButton(onClick = menu, enabled = enabled, modifier = Modifier.size(48.dp).semantics { contentDescription = label }
                    .testTag("project-section-menu-${entry.id}")) {
                    Icon(Lucide.MoreHorizontal, null, tint = c.secondaryText, modifier = Modifier.size(20.dp))
                }
            }
        }
        Box(Modifier.fillMaxWidth().padding(horizontal = 8.dp).height(1.dp).background(c.border))
    }
}

@Composable
private fun FoldRow(entry: DetailSection, enabled: Boolean, tag: String, style: TextStyle, color: Color, modifier: Modifier, toggle: () -> Unit) {
    val c = LocalTheme.current.colors
    val folded = entry.collapsed == true
    val state = t(if (folded) "markdown.expand" else "markdown.collapse")
    val moves = LocalDragActions.current?.moves.orEmpty()
    val spoken = listOfNotNull(entry.title, entry.flowLabel, entry.count.toString()).joinToString(" · ")
    Row(modifier.heightIn(min = 48.dp).clip(Corners.controlShape)
        .clearAndSetSemantics {
            text = AnnotatedString(spoken); heading(); role = Role.Button; stateDescription = state; testTag = tag; customActions = moves
            if (enabled) onClick { toggle(); true } else disabled()
        }
        .clickable(enabled = enabled, onClick = toggle).padding(horizontal = 8.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(entry.title, style = style, color = color, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        entry.flowLabel?.let { Text(it, style = rnText(12, 500), color = c.secondaryText, maxLines = 1) }
        if (folded) Text(entry.count.toString(), style = rnText(13, 500), color = c.secondaryText)
        FoldChevron(!folded, c.secondaryText, 15.dp)
    }
}

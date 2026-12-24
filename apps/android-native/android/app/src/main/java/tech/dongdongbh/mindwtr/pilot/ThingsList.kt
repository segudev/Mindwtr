package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import org.json.JSONObject

private class ThingsEntry(
    val key: String,
    val heading: JSONObject? = null,
    val event: JSONObject? = null,
    val item: MenuItem? = null,
    val day: String? = null,
    val project: ProjectRow? = null,
)

private fun thingsEntries(page: MenuPage) = buildList {
    for (group in page.thingsGroups) {
        val id = group.getString("id")
        if (group.getString("kind") != "main") add(ThingsEntry("heading:$id", heading = group))
        if (group.getString("kind") == "later") page.view.optJSONObject("area")?.menuObjects("laterProjects").orEmpty().map { it.projectRow() }
            .forEach { add(ThingsEntry("project:${it.id}", project = it)) }
        group.menuObjects("events").forEachIndexed { index, event ->
            add(ThingsEntry("event:$id:$index", event = event))
        }
        val start = group.getInt("start")
        val end = minOf(start + group.getInt("count"), page.items.size)
        var lastDay: String? = null
        for (index in start until end) {
            val item = page.items[index]
            val day = item.json.menuText("day")
            add(ThingsEntry(item.key, item = item, day = day?.takeUnless { it == lastDay }))
            lastDay = day
        }
    }
}

@Composable
internal fun ThingsList(
    model: InboxViewModel, modifier: Modifier, emptyIcon: ImageVector,
    projects: List<ProjectRow> = emptyList(),
    groupHeading: @Composable (JSONObject) -> Unit,
) = with(model.menu) {
    val owner = LocalLifecycleOwner.current
    val current = list
    LaunchedEffect(owner, current) {
        owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            if (page != null || !model.busy || screen == null) whenIdle { if (current == list) refresh() }
            if (current in THINGS_AGENDA) calendarFeed("things")
        }
    }
    val shown = page
    ReadAgainAt(shown?.let { clockReadAt(it.items.map { item -> item.row }, it.view) }) {
        whenIdle { if (current == list) refresh() }
    }
    BackHandler(enabled = screen == null && model.failedAction == null && (dialog != null || shown?.bulk != null)) {
        if (dialog != null) backInDialog() else list?.let(::endBulk)
    }
    val entries = remember(shown) { shown?.let(::thingsEntries).orEmpty() }
    val rows = lingering(model, list, entries, ThingsEntry::key, { it.item?.row }, loaded = shown != null) { it.heading != null }
    val name = shown?.let { if (it.list == "area") "area:" + it.params.optString("areaId") else it.list }.orEmpty()
    val draggable = remember(rows, shown, projects) {
        buildList {
            val area = shown?.params?.optString("areaId").orEmpty()
            fun addProject(entry: ThingsEntry, list: String) =
                add(DragEntry(entry.key, entry, DropRow(entry.key, "$list:$area", "area:$area", entry.project!!.id), revision = entry.project.projectRevision))
            projects.forEach { addProject(ThingsEntry("project:${it.id}", project = it), "projects") }
            fun placeholder(group: String, title: String) {
                val key = "target:$group"
                val heading = JSONObject().put("kind", group).put("title", title).put("collapsed", false).put("id", group)
                add(DragEntry(key, ThingsEntry(key, heading = heading), DropRow(key, name, group), temporary = true))
            }
            if (name == "today" && rows.none { it.item?.json?.menuText("groupId") == "main" }) placeholder("main", t("things.agenda"))
            for (entry in rows) {
                if (entry.project != null) { addProject(entry, "laterProjects"); continue }
                val heading = entry.heading
                val row = when {
                    heading != null && heading.getString("kind") != "month" -> DropRow(entry.key, name, heading.getString("id"))
                    entry.item != null -> entry.item.dragRow(name)
                    else -> null
                }
                add(DragEntry(entry.key, entry, row, entry.item?.row))
            }
            if (name == "today" && rows.none { it.heading?.getString("id") == "evening" }) placeholder("evening", t("things.evening"))
        }
    }
    val c = LocalTheme.current.colors
    Box(modifier) {
        PullToSync(model, Modifier.fillMaxSize()) {
            DragList(model, shown?.let { dragSource(it, name) }, draggable, Modifier.fillMaxSize().cardList(model), padding = PaddingValues(bottom = (if (screen == null) 16.dp + LocalDockInset.current else PlusRoom) + bulkRoom(model)), before = {
                if (shown == null) return@DragList
                // On a tab, the top bar carries the title.
                if (screen != null) item(key = "title") {
                    Text(shown.view.getString("title"), style = pageTitleStyle, color = c.text,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).semantics { heading() })
                }
                if (rows.isEmpty() && projects.isEmpty()) item(key = "empty") { IconEmptyState(emptyIcon, t("things.empty"), null) }
            }, after = {
                if (shown != null && shown.items.size < shown.total) item(key = "more") { MoreRow(model) }
            }) { entry ->
                Box(Modifier.padding(horizontal = if (entry.project != null) 8.dp else 12.dp)) {
                    when {
                        entry.key.startsWith("target:") -> Text(entry.heading!!.getString("title"), style = sectionLabelStyle,
                            color = c.secondaryText, modifier = Modifier.fillMaxWidth().padding(12.dp))
                        entry.heading != null -> groupHeading(entry.heading)
                        entry.event != null -> AgendaEvent(entry.event)
                        entry.project != null -> ProjectLine(entry.project, idle && shown?.bulk == null) { openProjects(entry.project.id) }
                        entry.item != null -> Column {
                            entry.day?.let { day ->
                                Text(day, style = sectionLabelStyle, color = c.secondaryText,
                                    modifier = Modifier.padding(start = 4.dp, top = 12.dp, bottom = 4.dp).semantics { heading() })
                            }
                            val row = entry.item.row
                            if (row == null) RepeatProjection(entry.item.json.getString("title"))
                            else TaskCardSlot(model, entry.key, row, bulkRow(row)) { task, open ->
                                TaskRowItem(model, task, actions = bulkRow(row), open = open)
                            }
                        }
                    }
                }
            }
        }
        BulkBar(model)
    }
}

@Composable
internal fun ThingsMenuTools(model: InboxViewModel) = with(model.menu) {
    Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        HeaderCircleButton(Ionicons.ChevronBack, t("common.back"), model.failedAction == null) { closeScreen() }
        Spacer(Modifier.weight(1f))
        QuickFindButton(model)
        if (screen == MenuScreen.Area) OverflowTrigger(plain = true, enabled = idle && page?.view?.isNull("area") == false) { openDialog("areaActions") }
        else AreaTrigger(model, compact = true)
    }
}

private fun MenuModel.plusAction(model: InboxViewModel, group: JSONObject): CustomAccessibilityAction? {
    val shown = page?.takeIf { idle && it.bulk == null } ?: return null
    val source = dragSource(shown, if (shown.list == "area") "area:" + shown.params.optString("areaId") else shown.list)
    val id = group.getString("id").takeIf { it in source.create } ?: return null
    return CustomAccessibilityAction(t("viewSections.addTask").replace("{section}", group.getString("title"))) {
        model.openPlacedCapture(placeRequest(source.list, source.revision, id, null, false))
        true
    }
}

@Composable
internal fun ThingsHeading(model: InboxViewModel, group: JSONObject, content: @Composable RowScope.() -> Unit) {
    val c = LocalTheme.current.colors
    val open = !group.getBoolean("collapsed")
    val toggle = t(if (open) "markdown.collapse" else "markdown.expand")
    val enabled = model.menu.idle && model.menu.page?.bulk == null
    val project = group.getString("kind") == "project"
    val canFold = group.getString("kind") != "day" || !open || group.getInt("count") > 0 || group.getJSONArray("events").length() > 0
    val fold = Modifier.clickable(enabled = enabled, role = Role.Button, onClickLabel = toggle) {
        model.menu.toggleGroup(group.getString("id"))
    }
    val add = model.menu.plusAction(model, group)
    Row(Modifier.fillMaxWidth().foldMotion().then(if (canFold && !project) fold else Modifier)
        .then(if (add == null || project) Modifier else Modifier.semantics(mergeDescendants = true) { customActions = listOf(add) })
        .heightIn(min = 48.dp).padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        content()
        if (canFold) Box(Modifier.then(if (project) fold.semantics {
            contentDescription = "$toggle ${group.getString("title")}"
            if (add != null) customActions = listOf(add)
        } else Modifier).size(48.dp), contentAlignment = Alignment.Center) {
            FoldChevron(open, c.secondaryText, 16.dp)
        }
    }
}

@Composable
private fun AgendaEvent(event: JSONObject) {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 5.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(event.getString("time"), style = rnText(14, 500, 20), color = c.secondaryText, modifier = Modifier.widthIn(min = 68.dp, max = 120.dp))
        Text(event.getString("title"), style = rnText(15, 400, 20), color = c.secondaryText, modifier = Modifier.weight(1f))
    }
}

@Composable
private fun RepeatProjection(title: String) {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 10.dp).semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Icon(Lucide.Repeat, t("things.projection"), tint = c.secondaryText, modifier = Modifier.size(16.dp))
        Text(title, style = rnText(16, 400, 22), color = c.secondaryText)
    }
}

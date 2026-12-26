package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import org.json.JSONObject

internal val HOME_ICONS = mapOf(
    "inbox" to Lucide.Inbox, "today" to Lucide.Sun, "upcoming" to Lucide.CalendarDays, "anytime" to Lucide.Layers,
    "someday" to Lucide.CirclePause, "logbook" to Lucide.CheckCircle2, "focus" to Lucide.Target,
    "waiting" to Lucide.Clock, "review" to Lucide.ClipboardCheck, "calendar" to Lucide.Calendar,
    "projects" to Lucide.Folder, "search" to Lucide.Search, "trash" to Lucide.Trash2,
    "settings" to Lucide.Settings2,
)

private class HomeArea(val json: JSONObject, val projects: List<ProjectRow>) {
    val id: String = json.getString("id")
}

private class HomeContent(view: JSONObject) {
    private val unfiled = view.menuObjects("projects").map { it.projectRow() }
    private val filed = view.menuObjects("areas").map { area -> HomeArea(area, area.menuObjects("projects").map { it.projectRow() }) }
    val lists = view.menuObjects("lists")
    val views = view.menuObjects("views")
    val utilities = view.menuObjects("utilities")
    val counts: JSONObject = view.getJSONObject("counts")
    val pinned = (unfiled + filed.flatMap { it.projects }).filter { it.pinned }
    val projects = unfiled.filterNot { it.pinned }
    val areas = filed.map { area -> HomeArea(area.json, area.projects.filterNot { it.pinned }) }
}

private class HomeEntry(val project: ProjectRow? = null, val area: HomeArea? = null)

private fun homeEntries(content: HomeContent, folded: Set<String>) = buildList {
    fun project(row: ProjectRow, group: String) {
        val key = "project:" + row.id
        add(DragEntry(key, HomeEntry(project = row), DropRow(key, "projects", group, row.id), revision = row.projectRevision))
    }
    if (content.projects.isEmpty()) add(DragEntry("unfiled", HomeEntry(), DropRow("unfiled", "projects", "main"), temporary = true))
    content.projects.forEach { project(it, "main") }
    for (area in content.areas) {
        val key = "area:" + area.id
        add(DragEntry(key, HomeEntry(area = area), DropRow(key, "areas", "main", area.id, "projects", key), revision = area.json.getString("name")))
        if (area.id !in folded) area.projects.forEach { project(it, key) }
    }
}

@Composable
internal fun HomeScreen(model: InboxViewModel, scroll: LazyListState, modifier: Modifier) = with(model.menu) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner) { owner.repeatOnLifecycle(Lifecycle.State.RESUMED) { readMore() } }
    val home = more
    ReadAgainAt(home?.let { clockReadAt(emptyList(), it.view) }) { readMore() }
    val content = remember(home) { home?.let { HomeContent(it.view) } }
    var folded by remember { mutableStateOf(GroupCollapse.axis(prefs, "home", "area", 200).ids().toSet()) }
    var adding by rememberSaveable { mutableStateOf(false) }
    BackHandler(enabled = adding && model.failedAction == null) { adding = false }
    val entries = remember(content, folded) { content?.let { homeEntries(it, folded) }.orEmpty() }
    PullToFind(model, modifier) {
        DragList(model, home?.let { DragSource(it.view, it.revision, "projects", manual = true, cross = true) }, entries, Modifier.fillMaxSize().imePadding(),
            PaddingValues(start = 8.dp, end = 8.dp, top = 8.dp, bottom = 16.dp + windowNavigationBottom()), scroll, before = {
            if (home == null || content == null) return@DragList
            for (list in content.lists) {
                val id = list.getString("id")
                if (id == "today" || id == "history") gap(id)
                item(key = "list:$id") { HomeDestination(model, list, content.counts.optJSONObject(id)) }
            }
            if (content.pinned.isNotEmpty()) {
                gap("pinned")
                items(content.pinned, key = { "pinned:" + it.id }) { HomeProject(model, it) }
            }
            if (content.projects.isNotEmpty()) gap("projects")
        }, after = {
            if (home == null || content == null) return@DragList
            gap("create")
            item(key = "new-project") {
                Column(rowMotion()) {
                    HomeRow(t("things.newProject"), Lucide.PlusPlain, true, quiet = true) { adding = !adding }
                    if (adding) {
                        val focus = remember { FocusRequester() }
                        LaunchedEffect(focus) { focus.requestFocus() }
                        Box(Modifier.padding(start = 8.dp, end = 8.dp, bottom = 12.dp)) { AddProjectField(model, Modifier.focusRequester(focus)) }
                    }
                }
            }
            item(key = "new-area") {
                Box(rowMotion()) { HomeRow(t("things.newArea"), Lucide.PlusPlain, idle, quiet = true) { model.openNewArea() } }
            }
            gap("views")
            items(content.views, key = { "view:" + it.getString("id") }) { Box(rowMotion()) { HomeDestination(model, it) } }
            gap("utilities")
            items(content.utilities, key = { "utility:" + it.getString("id") }) { Box(rowMotion()) { HomeDestination(model, it) } }
        }) { entry ->
            val area = entry.area
            when {
                entry.project != null -> HomeProject(model, entry.project)
                area != null -> Box(Modifier.padding(top = 8.dp)) {
                    val open = area.id !in folded
                    HomeAreaHeading(model, area, open) {
                        GroupCollapse.toggle(prefs, "home", "area", area.id)
                        folded = if (open) folded + area.id else folded - area.id
                    }
                }
                else -> HomeHeading(t("projects.noArea"))
            }
        }
    }
}

private fun LazyListScope.gap(name: String) = item(key = "gap:$name") { Spacer(Modifier.height(16.dp)) }

@Composable
private fun HomeProject(model: InboxViewModel, project: ProjectRow) =
    ProjectLine(project, model.menu.idle) { model.menu.openProjects(project.id) }

@Composable
private fun HomeHeading(label: String) {
    Text(label, style = sectionLabelStyle, color = LocalTheme.current.colors.secondaryText,
        modifier = Modifier.padding(start = 8.dp, top = 18.dp, bottom = 4.dp).semantics { heading() })
}

/** An area's own icon in its color, or a dot of that color. */
@Composable
internal fun AreaIcon(area: JSONObject, size: Dp) {
    val theme = LocalTheme.current
    val color = theme.identityColorOrNull(area.menuText("color")) ?: theme.colors.secondaryText
    Box(Modifier.size(size), contentAlignment = Alignment.Center) {
        ItemIcon(area.menuText("icon"), color, size) { Box(Modifier.size(size * 0.4f).background(color, CircleShape)) }
    }
}

@Composable
private fun HomeAreaHeading(model: InboxViewModel, area: HomeArea, open: Boolean, toggle: () -> Unit) {
    val c = LocalTheme.current.colors
    val name = area.json.getString("name")
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).clip(Corners.controlShape)
            .clickable(enabled = model.menu.idle, role = Role.Button) { model.menu.openArea(area.id) }.semantics { heading() }.dragActions()
            .heightIn(min = 48.dp).padding(horizontal = 8.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            AreaIcon(area.json, 20.dp)
            Text(name, style = rnText(16, 650, 22), color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (area.projects.isNotEmpty()) FoldButton(open, name, toggle)
    }
}

@Composable
private fun HomeDestination(model: InboxViewModel, item: JSONObject, count: JSONObject? = null) {
    val id = item.getString("id")
    HomeRow(item.getString("label"), HOME_ICONS.getValue(item.getString("icon")), model.menu.opens(id) && model.menu.idle,
        count?.getInt("count") ?: 0, count?.getInt("urgent") ?: 0) { model.menu.openTile(id) }
}

@Composable
private fun HomeRow(label: String, icon: ImageVector, enabled: Boolean, count: Int = 0, urgent: Int = 0, quiet: Boolean = false, open: () -> Unit) {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().clip(Corners.controlShape).clickable(enabled = enabled, role = Role.Button, onClick = open)
        .heightIn(min = 48.dp).padding(horizontal = 8.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = if (quiet) c.secondaryText else c.text, modifier = Modifier.size(20.dp))
        Text(label, style = rnText(16, 450, 22), color = if (quiet) c.secondaryText else c.text, modifier = Modifier.weight(1f),
            maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (urgent > 0) {
            val spoken = "$urgent ${t("things.dueCount")}"
            Box(Modifier.background(c.danger, CircleShape).defaultMinSize(minWidth = 24.dp, minHeight = 24.dp).padding(horizontal = 7.dp),
                contentAlignment = Alignment.Center) {
                Text("$urgent", style = rnText(14, 600), color = c.onTint, maxLines = 1, modifier = Modifier.semantics { contentDescription = spoken })
            }
        }
        if (count > 0) Text("$count", style = rnText(14, 500), color = c.secondaryText)
    }
}

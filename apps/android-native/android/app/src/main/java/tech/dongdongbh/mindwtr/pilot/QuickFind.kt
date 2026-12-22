package tech.dongdongbh.mindwtr.pilot

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.lifecycle.SavedStateHandle
import kotlinx.coroutines.delay
import org.json.JSONObject

internal class QuickFind(private val model: InboxViewModel, private val saved: SavedStateHandle) {
    var query by mutableStateOf(saved.get<String>("quickFind"))
        private set

    fun edit(value: String?) {
        query = value
        saved["quickFind"] = value
    }

    fun open() = if (model.taskCard.open != null) model.taskCard.close { edit("") } else edit("")
    fun close() = edit(null)

    private fun screen() = projectReturnText(ProjectReturn(model.screen, model.menu.screen))!!

    private val returns get() = saved.get<ArrayList<String>>("findReturns").orEmpty()

    fun clearReturns() { saved.remove<ArrayList<String>>("findReturns") }

    fun select(row: JSONObject): Unit = with(model) {
        if (!menu.idle) return
        val id = row.getString("id")
        val kind = row.getString("kind")
        close()
        when (kind) {
            "task" -> return openEditor(id)
            "search" -> return openSearch(SearchState(query = id))
            "tag" -> return openSearch(SearchState(filters = row.getJSONObject("filters")))
        }

        if (kind == "area" && menu.screen == MenuScreen.Area && id == menu.own("area").menuText("id")) return
        if (kind == "project" && id == openProjectId) return
        val origin = screen()
        val previous = returns
        val back = JSONObject().put("from", origin).put("project", openProjectId)
            .put("projectReturn", projectReturnText(projectReturn)).put("history", menu.historyTab)
            .put("area", menu.own("area").menuText("id")).put("areaFrom", saved.get<String>("areaFrom"))
        val project = id.takeIf { kind == "project" }
        if (openProjectId != null && openProjectId != project) closeProject()
        when (kind) {
            "project" -> menu.openProjects(id)
            "area" -> menu.openArea(id)
            "list" -> menu.openTile(if (id == "logbook") "history" else id)
        }
        val destination = screen()
        if (origin == destination && back.menuText("project") == project &&
            back.menuText("area") == menu.own("area").menuText("id") && back.getString("history") == menu.historyTab) return
        back.put("to", destination).put("targetProject", project)
        saved["findReturns"] = ArrayList(previous + back.toString())
    }

    fun back(): Boolean = with(model) {
        val stack = returns
        val back = stack.lastOrNull()?.let(::JSONObject) ?: return false
        if (back.getString("to") != screen() || back.menuText("targetProject") != openProjectId) return false
        val from = projectReturnOf(back.getString("from")) ?: return false
        if (openProjectId != null) closeProject()
        if (from.menu == MenuScreen.Area) {
            menu.editOwn("area") { put("id", back.getString("area")) }
            saved["areaFrom"] = back.menuText("areaFrom")
        }
        menu.returnTo(from)
        if (from.menu == MenuScreen.History) menu.showTab(back.getString("history"))
        keepProjectReturn(projectReturnOf(back.menuText("projectReturn")))
        back.menuText("project")?.let(::openProject)
        saved["findReturns"] = ArrayList(stack.dropLast(1))
        true
    }
}

internal class QuickFindResults {
    private val replies = ReplyGuard()
    private var accepted: ReplyGuard.Ticket? by mutableStateOf(null)
    var rows by mutableStateOf(emptyList<JSONObject>())
        private set
    var count by mutableStateOf("")
        private set
    var failed by mutableStateOf(false)
        private set

    fun request() = replies.ticket("quickFind")
    fun ready(ticket: ReplyGuard.Ticket) = accepted == ticket && !failed

    fun receive(ticket: ReplyGuard.Ticket, view: JSONObject?) {
        if (!replies.current(ticket)) return
        accepted = ticket
        failed = view == null
        rows = view?.menuObjects("rows").orEmpty()
        count = view?.getString("countLabel").orEmpty()
    }
}

@Composable
internal fun QuickFindButton(model: InboxViewModel) {
    HeaderCircleButton(Lucide.Search, t("things.search"), model.menu.idle, model.quickFind::open)
}

@Composable
internal fun QuickFindOverlay(model: InboxViewModel) {
    val find = model.quickFind
    val query = find.query ?: return
    val theme = LocalTheme.current
    val c = theme.colors
    Dialog(onDismissRequest = find::close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        window?.setDimAmount(0f)
        if (!motionOn()) window?.setWindowAnimations(0)
        Box(Modifier.fillMaxSize().background(theme.scrim).systemBarsPadding().imePadding(), contentAlignment = Alignment.TopCenter) {
            Box(Modifier.matchParentSize().pointerInput(find) { detectTapGestures { find.close() } })
            val shape = Corners.floatingShape
            Column(Modifier.padding(12.dp).widthIn(max = 540.dp).fillMaxWidth().heightIn(max = 600.dp)
                .clip(shape).background(c.cardBg).rnBorder(1.dp, c.border, shape)) {
                QuickFindPanel(model, query)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.QuickFindPanel(model: InboxViewModel, query: String) {
    val find = model.quickFind
    val results = remember { QuickFindResults() }
    var attempt by remember { mutableIntStateOf(0) }
    val ticket = remember(query, attempt) { results.request() }
    val idle = model.menu.idle
    val ready = idle && results.ready(ticket)
    val rows = results.rows
    val scroll = rememberLazyListState()
    var active by remember(query) { mutableIntStateOf(0) }
    var submitted by remember(query) { mutableStateOf(false) }
    LaunchedEffect(ticket, idle) {
        if (!idle || results.ready(ticket)) return@LaunchedEffect
        if (query.isNotEmpty()) delay(75)
        model.background(emptyList(), { runtime ->
            runCatching { runtime.menuRead("quickFind", JSONObject().put("query", query).toString()) }.getOrNull()
        }) { view, _ -> results.receive(ticket, view) }
    }
    LaunchedEffect(ready, submitted, active) {
        if (!ready) return@LaunchedEffect
        if (submitted) rows.getOrNull(active)?.let(find::select)
        else if (active < rows.lastIndex) scroll.scrollToItem(active)
    }
    var announcement by remember { mutableStateOf("") }
    LaunchedEffect(ticket, ready) {
        if (ready) {
            delay(450)
            announcement = results.count
        }
    }
    val c = LocalTheme.current.colors
    val label = t("things.search")
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val imeVisible = WindowInsets.isImeVisible
    var keyboardOpened by remember { mutableStateOf(false) }
    LaunchedEffect(imeVisible) {
        if (imeVisible) keyboardOpened = true
        else if (keyboardOpened) find.close()
    }
    LaunchedEffect(Unit) {
        focus.requestFocus()
        keyboard?.show()
    }
    Row(Modifier.fillMaxWidth().rnBorderBottom(c.border).padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Lucide.Search, announcement.ifBlank { null }, tint = c.secondaryText,
            modifier = Modifier.size(20.dp).semantics { liveRegion = LiveRegionMode.Polite })
        BasicTextField(query, { if (it.length <= 2000) find.edit(it) }, singleLine = true,
            textStyle = taskTitleStyle.copy(color = c.text), cursorBrush = SolidColor(c.tint),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { active = 0; submitted = true }),
            modifier = Modifier.weight(1f).focusRequester(focus).semantics { contentDescription = label }.onPreviewKeyEvent {
                if (it.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when (it.key) {
                    Key.Escape -> find.close()
                    Key.Enter, Key.NumPadEnter -> submitted = true
                    Key.DirectionDown, Key.DirectionUp -> if (ready && rows.isNotEmpty()) {
                        active = (active + rows.size + if (it.key == Key.DirectionDown) 1 else -1) % rows.size
                    }
                    else -> return@onPreviewKeyEvent false
                }
                true
            }, decorationBox = { field ->
                Box(Modifier.fillMaxWidth().heightIn(min = 48.dp), contentAlignment = Alignment.CenterStart) {
                    if (query.isEmpty()) Text(label, style = taskTitleStyle, color = c.secondaryText, modifier = Modifier.clearAndSetSemantics {})
                    field()
                }
            })
        HeaderCircleButton(Lucide.X, t("common.cancel"), onClick = find::close)
    }
    if (results.failed) {
        Text(t("common.retry"), style = sectionLabelStyle, color = c.tint,
            modifier = Modifier.fillMaxWidth().clickable(role = Role.Button) { attempt++ }.heightIn(min = 48.dp).padding(16.dp))
    }
    if (rows.isEmpty()) return
    LazyColumn(Modifier.weight(1f, fill = false).fillMaxWidth(), state = scroll) {
        itemsIndexed(rows.dropLast(1), key = { _, row -> row.getString("kind") + ":" + row.getString("id") }) { index, row ->
            FindResult(row, active == index, ready) { find.select(row) }
        }
    }
    Box(Modifier.rnBorderTop(c.border)) {
        FindResult(rows.last(), active == rows.lastIndex, ready) { find.select(rows.last()) }
    }
}

@Composable
private fun FindResult(row: JSONObject, active: Boolean, enabled: Boolean, open: () -> Unit) {
    val theme = LocalTheme.current
    val c = theme.colors
    val title = row.getString("title")
    val subtitle = row.getString("subtitle")
    val kind = row.getString("kind")
    val label = row.getString("kindLabel")
    val project = remember(row) { row.optJSONObject("project")?.projectRow() }
    val finished = row.optBoolean("finished")
    val spoken = listOfNotNull(title, label, subtitle.takeIf { it.isNotBlank() }, project?.progressLabel,
        t("status.done").takeIf { finished }).distinct().joinToString(", ")
    val highlight = if (!active) Modifier else Modifier.background(theme.focusRowBg).rnBorder(1.dp, c.tint, Corners.controlShape)
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp).clip(Corners.controlShape).then(highlight)
        .clearAndSetSemantics {
            contentDescription = spoken
            role = Role.Button
            selected = active
            if (enabled) onClick { open(); true } else disabled()
        }.clickable(enabled = enabled, role = Role.Button, onClick = open)
        .heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        if (project != null) ProjectPie(project, 20.dp)
        else {
            val icon = when (kind) {
                "task" -> if (finished) Lucide.CheckCircle2 else Lucide.Circle
                "list" -> HOME_ICONS.getValue(row.getString("id"))
                "tag" -> Lucide.Tag
                "area" -> Lucide.Layers
                else -> Lucide.Search
            }
            Icon(icon, null, tint = c.secondaryText, modifier = Modifier.size(20.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(title, style = taskTitleStyle, color = if (finished) c.secondaryText else c.text)
            if (subtitle.isNotBlank() && (kind == "task" || kind == "project")) {
                Text(subtitle, style = rnText(13, 400, 18), color = c.secondaryText)
            }
        }
    }
}

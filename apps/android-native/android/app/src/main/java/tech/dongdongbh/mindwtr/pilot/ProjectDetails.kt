package tech.dongdongbh.mindwtr.pilot

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.role
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import org.json.JSONObject
import java.util.UUID
import android.util.Log
import org.json.JSONArray
import tech.dongdongbh.mindwtr.pilot.core.CoreHost
import android.os.Handler
import android.os.Looper


val PROJECT_DETAIL_MENU_KINDS = setOf("projectEdit")
val PROJECT_DETAIL_KINDS = PROJECT_DETAIL_MENU_KINDS + setOf("projectCalendarReferenceCommit")


internal val PROJECT_STATUSES = listOf("active" to "status.active", "waiting" to "status.waiting", "someday" to "status.someday")


data class SectionDraft(val sectionId: String?, val title: String, val place: JSONObject? = null)


class ProjectDetailsModel(private val shell: InboxViewModel) : FilterSheetHost {

    var projectId by mutableStateOf<String?>(null); private set
    var picker by mutableStateOf<String?>(null)

    var raw by mutableStateOf<JSONObject?>(null); private set
    var notesFullscreen by mutableStateOf(false)

    private val drafts = mutableMapOf<String, Pair<ProjectText, ProjectText>>()
    private var title by mutableStateOf(ProjectText())
    private var notes by mutableStateOf(ProjectText())
    val titleDraft get() = title.draft
    val notesDraft get() = notes.draft
    fun typeTitle(text: String, stored: String) = title.type(text, stored)
    fun typeNotes(text: String) = notes.type(text, storedNotes())
    fun sawTitle(stored: String) = title.observe(stored)
    private fun storedTitle() = shell.project?.takeIf { it.projectId == projectId }?.header?.title

    var notesView by mutableStateOf<JSONObject?>(null); private set
    var areaPicker by mutableStateOf<JSONObject?>(null); private set
    var colorPicker by mutableStateOf<JSONObject?>(null)
    var colorStored by mutableStateOf<JSONObject?>(null); private set
    var tagPicker by mutableStateOf<JSONObject?>(null); private set
    var tagDraft by mutableStateOf("")

    var datePicker by mutableStateOf<Pair<String, JSONObject>?>(null); private set
    var repeatDraft by mutableStateOf<Pair<String, String>?>(null)
    var repeatError by mutableStateOf<String?>(null)
    var calendarStored by mutableStateOf<JSONObject?>(null); private set
    var calendarOptions by mutableStateOf<JSONObject?>(null); private set
    var calendarLoading by mutableStateOf(false); private set
    var calendarSaveFailed by mutableStateOf(false); private set
    var calendarPicker by mutableStateOf(false); private set
    var calendarQuery by mutableStateOf(""); private set
    private var calendarLoadedFor: String? = null

    var sections by mutableStateOf<JSONObject?>(null); private set
    var sectionDraft by mutableStateOf<SectionDraft?>(null)
    var sectionDelete by mutableStateOf<JSONObject?>(null)
    var sectionArchive by mutableStateOf<Pair<JSONObject, String>?>(null)
    var headingMenu by mutableStateOf<Pair<String, JSONObject>?>(null)
    var sectionMove by mutableStateOf<JSONObject?>(null); private set
    var sectionMoveId by mutableStateOf<String?>(null); private set
    var sectionMoveDestination by mutableStateOf<String?>(null); private set

    var actionsOpen by mutableStateOf(false)
    var actionConfirm by mutableStateOf<String?>(null)
    var completion by mutableStateOf<JSONObject?>(null)


    var listFilterState by mutableStateOf(JSONObject()); private set

    var listFilterSheet by mutableStateOf<JSONObject?>(null); private set

    private var tokenPages by mutableStateOf<Pair<String, List<JSONObject>>?>(null)
    override var pickerFound by mutableStateOf<JSONObject?>(null); private set
    private var filterTyped = 0

    fun keepFilters(state: JSONObject) { listFilterState = state }

    override val idle: Boolean get() = shell.writable && !shell.busy && shell.failedAction == null
    override val filterRevision: String? get() = shell.project?.revision
    private val listFilters: JSONObject? get() = shell.project?.listFilters

    override fun collection(name: String): List<JSONObject> {
        if (name != "tokens") return emptyList()
        tokenPages?.takeIf { it.first == filterRevision }?.let { return it.second }
        return listFilters?.getJSONObject("filters")?.optJSONObject("tokens")?.menuObjects("items").orEmpty()
    }

    override fun collectionTotal(name: String): Int =
        if (name == "tokens") listFilters?.getJSONObject("filters")?.optJSONObject("tokens")?.optInt("total") ?: 0 else 0


    fun openFilters() {
        actionsOpen = false
        listFilterSheet = JSONObject().put("kind", "filters")
        shell.refreshProjects()
    }

    override fun closeFilters() {
        listFilterSheet = null
        tokenPages = null
        pickerFound = null
    }

    override fun filterEdit(edit: JSONObject) {
        val type = edit.optString("type")
        if (type == "clear" || type == "setSearch" || type == "setLocation") {
            listFilterSheet?.let { listFilterSheet = JSONObject(it.toString()).apply { remove("typed:setSearch"); remove("typed:setLocation") } }
        }
        shell.editProjectFilters(edit)
    }

    override fun removeChip(action: JSONObject) { action.optJSONObject("filterEdit")?.let(::filterEdit) }


    override fun typeFilter(type: String, text: String) {
        listFilterSheet?.let { listFilterSheet = JSONObject(it.toString()).put("typed:$type", text) }
        val mine = ++filterTyped
        main.postDelayed({ if (mine == filterTyped) shell.editProjectFilters(JSONObject().put("type", type).put("value", text)) }, 200)
    }

    override fun toggleDisclosure(id: String) {
        val open = listFilterSheet ?: return
        listFilterSheet = JSONObject(open.toString()).put(id, !open.optBoolean(id))
    }

    override fun dialogPage(page: String?) {
        pickerFound = null
        listFilterSheet?.let { listFilterSheet = JSONObject(it.toString()).apply { remove("query"); if (page == null) remove("page") else put("page", page) } }
    }

    override fun pickerQuery(name: String, text: String) {
        listFilterSheet?.let { listFilterSheet = JSONObject(it.toString()).put("query", text) }
        val mine = ++filterTyped
        main.postDelayed({ if (mine == filterTyped) searchPicker(name, text) }, 200)
    }


    override fun searchPicker(name: String, query: String, depth: Int) {
        val revision = filterRevision ?: return
        if (name != "tokens" || query.isBlank()) { pickerFound = null; return }
        val read = tokenRead(query) ?: return
        shell.background(emptyList(), { runtime -> collectTokens(runtime, read, 0, depth) }) { (total, items), _ ->
            if (filterRevision == revision && listFilterSheet?.optString("query") == query) {
                pickerFound = JSONObject().put("name", name).put("query", query).put("revision", revision).put("total", total).put("items", JSONArray(items))
            }
        }
    }


    override fun loadCollection(name: String) {
        val revision = filterRevision ?: return
        if (name != "tokens") return
        val have = collection("tokens")
        val read = tokenRead("") ?: return
        shell.background(emptyList(), { runtime -> collectTokens(runtime, read, have.size, have.size + 100) }) { (_, items), _ ->
            if (filterRevision == revision) tokenPages = revision to (have + items)
        }
    }


    private fun tokenRead(query: String): JSONObject? {
        val id = projectId ?: return null
        return input(id).put("showCompleted", shell.projectShowCompleted).put("showLater", shell.projectShowLater)
            .put("collapsedSectionIds", shell.project?.controls?.getJSONArray("collapsedSectionIds"))
            .put("filters", listFilterState).put("picker", "tokens").put("query", query)
    }


    private fun collectTokens(runtime: CoreHost, read: JSONObject, offset: Int, depth: Int): Pair<Int, List<JSONObject>> {
        val items = ArrayList<JSONObject>()
        var revision: String? = null
        var total: Int
        do {
            val window = runtime.menuRead("projectDetailFilterOptions", JSONObject(read.toString()).put("offset", offset + items.size).put("limit", 100)
                .apply { revision?.let { put("revision", it) } }.toString())
            revision = window.getString("revision")
            total = window.getInt("total")
            val next = window.menuObjects("items")
            items += next
        } while (next.isNotEmpty() && offset + items.size < minOf(depth, total))
        return total to items
    }


    var sortOpen by mutableStateOf(false)
    var sort by mutableStateOf<JSONObject?>(null); private set

    var convertRow by mutableStateOf<JSONObject?>(null); private set

    var convert by mutableStateOf<JSONObject?>(null); private set
    var convertDestination by mutableStateOf<String?>(null); private set
    var convertTitle by mutableStateOf(""); private set

    var convertConfirm by mutableStateOf(false)

    private var convertExpected: String? = null

    private val answers = java.util.Collections.synchronizedMap(HashMap<String, (JSONObject) -> Unit>())

    private val refusals = java.util.Collections.synchronizedMap(HashMap<String, (String) -> Unit>())

    fun follow(id: String?) {
        if (id == projectId) return

        storeTyped()
        projectId?.let { previous ->
            if (titleDraft != null || notesDraft != null) drafts[previous] = title to notes
        }
        val fields = id?.let(drafts::remove)
        title = fields?.first ?: ProjectText()
        notes = fields?.second ?: ProjectText()
        replies.close()
        projectId = id
        raw = null; notesFullscreen = false
        notesView = null; areaPicker = null; colorPicker = null; colorStored = null; tagPicker = null; tagDraft = ""; datePicker = null
        repeatDraft = null; repeatError = null
        calendarStored = null; calendarOptions = null; calendarLoading = false; calendarSaveFailed = false
        calendarPicker = false; calendarQuery = ""; calendarLoadedFor = null
        sections = null; sectionDraft = null; sectionDelete = null; sectionMove = null; sectionMoveId = null; sectionMoveDestination = null
        convertRow = null; convert = null; convertConfirm = false
        closeSheets(); sortOpen = false; sort = null
        resetFilters()
    }


    fun resetFilters() { listFilterState = JSONObject(); listFilterSheet = null; tokenPages = null; pickerFound = null }

    private fun input(id: String) = JSONObject().put("projectId", id)


    private val replies = ReplyGuard()


    fun read() {
        val id = projectId ?: return
        val ticket = replies.ticket("raw")
        shell.background(emptyList(), { runtime ->
            JSONObject().put("status", runtime.menuRead("projectStatusOptions", input(id).toString()))
                .put("flow", runtime.menuRead("projectFlowOptions", input(id).toString()))
                .put("notes", runtime.menuRead("projectNotesOptions", input(id).toString()))
                .put("repeat", runtime.menuRead("projectRepeatOptions", input(id).toString()))
        }) { reply, mine ->

            if (!replies.current(ticket) || !shell.fresh(mine, InboxViewModel.Part.ProjectDetails)) return@background
            raw = reply
            repeatDraft?.let { (count, unit) -> if (repeatError == null && !projectRepeatDirty(count, unit, savedRepeat(reply.getJSONObject("repeat")))) repeatDraft = null }

            notes.observe(storedNotes())
        }
    }

    fun storedNotes(): String = raw?.getJSONObject("notes")?.getJSONObject("project")?.menuText("supportNotes").orEmpty()
    fun status(): String? = raw?.getJSONObject("status")?.getJSONObject("project")?.getString("status")
    fun flow(): JSONObject? = raw?.getJSONObject("flow")?.getJSONObject("project")
    fun flowMode(): String? = raw?.getJSONObject("flow")?.menuText("flowMode")
    fun repeat(): JSONObject? = raw?.optJSONObject("repeat")
    fun shownRepeat(stored: JSONObject): Pair<String, String> = repeatDraft ?: savedRepeat(stored)

    fun typeRepeat(count: String? = null, unit: String? = null) {
        val stored = repeat() ?: return
        val (shownCount, shownUnit) = shownRepeat(stored)
        repeatError = null
        repeatDraft = (count ?: shownCount) to (unit ?: shownUnit)
    }

    fun saveRepeat() {
        val stored = repeat() ?: return
        val (count, unit) = shownRepeat(stored)
        val fields = projectRepeatEdit(count, unit, stored.getInt("maxCount")) ?: run { repeatError = "projects.repeatInvalidInterval"; return }
        repeatError = null
        edit(projectId, "repeat", answer = { picker = null; read() }, refused = { message ->
            repeatError = if (message == "PROJECT_REPEAT_TASK_RECURRENCE") "projects.repeatTaskConflict" else "projects.repeatSaveFailed"
        }) { put("count", fields.get("count")).put("unit", fields.get("unit")) }
    }


    fun readNotes() {
        val id = projectId ?: return
        val text = notesDraft ?: storedNotes()
        val ticket = replies.ticket("notes")
        shell.background(emptyList(), { runtime ->
            runtime.menuRead("projectNotesPreview", input(id).put("text", text).toString())
        }) { reply, _ -> if (replies.current(ticket)) notesView = reply }
    }


    fun openAreas() = choices("projectAreaOptions", JSONObject()) { areaPicker = it }

    fun readColor() {
        val id = projectId ?: return
        val ticket = replies.ticket("color")
        shell.background(emptyList(), { it.menuRead("projectAreaOptions", input(id).toString()) }) { reply, _ ->
            if (replies.current(ticket) && projectId == id) colorStored = reply
        }
    }
    fun closeAreas() { areaPicker = null }
    fun openColors() = choices("projectAreaOptions", JSONObject()) { colorPicker = it }


    fun openTags() { tagDraft = ""; choices("projectTagsOptions", JSONObject()) { tagPicker = it } }
    fun readTags() {
        val id = projectId ?: return
        if (tagPicker == null) return
        val ticket = replies.ticket("tags")
        shell.background(emptyList(), { it.menuRead("projectTagsOptions", input(id).toString()) }) { reply, _ -> if (replies.current(ticket) && tagPicker != null) tagPicker = reply }
    }
    fun closeTags() { tagPicker = null }

    fun readCalendarReference() {
        val id = projectId ?: return
        val ticket = replies.ticket("calendarReference")
        shell.background(emptyList(), { it.menuRead("projectCalendarReferenceOptions", input(id).put("summary", true).toString()) }) { reply, _ ->
            if (!replies.current(ticket) || projectId != id) return@background
            calendarStored = reply
            val stored = storedCalendarReference(reply)
            if (stored != null && stored != calendarLoadedFor) loadCalendarFeed(null)
        }
    }

    private fun loadCalendarFeed(query: String?, retried: Boolean = false) {
        val id = projectId ?: return
        calendarLoadedFor = storedCalendarReference(calendarStored)
        if (query == null) calendarLoading = true
        var applied = false
        var failure: String? = null
        val ticket = replies.ticket("calendarFeed")
        val request = input(id).apply { if (query != null) put("query", query) }.toString()
        shell.background(emptyList(), { runtime -> runCatching { runtime.menuRead("projectCalendarReferenceOptions", request) } }, always = {
            if (replies.current(ticket)) {
                calendarLoading = false
                if (!applied) calendarLoadedFor = null
                if (rerunsCalendarFeed(failure, query, retried)) shell.menu.whenIdle {
                    if (replies.current(ticket) && projectId == id) loadCalendarFeed(null, retried = true)
                }
            }
        }) { result, _ ->
            result.onFailure { Log.w(CoreHost.TAG, "Project calendar read failed ${failureForLog(it)}"); failure = it.message }
            val reply = result.getOrNull() ?: return@background
            if (!replies.current(ticket) || projectId != id || (query != null && calendarQuery != query)) return@background
            calendarOptions = reply
            applied = true
        }
    }

    fun openCalendarReference() {
        calendarSaveFailed = false
        calendarQuery = ""
        calendarPicker = !calendarPicker
        if (calendarPicker) loadCalendarFeed(null)
    }
    fun searchCalendarReference(query: String) {
        calendarQuery = query.take(1000)
        loadCalendarFeed(calendarQuery)
    }

    fun closeCalendarReference() { calendarPicker = false }
    fun setCalendarReference(value: JSONObject?) {
        val options = (if (value == null) calendarStored else calendarOptions) ?: return
        val id = projectId ?: return
        if (!idle || options.getJSONObject("project").getString("id") != id || !options.getBoolean("canEdit")) return
        val expected = JSONObject(options.getJSONObject("project").toString()).apply { remove("id") }
        val requestId = UUID.randomUUID().toString()
        val request = JSONObject().put("requestId", requestId).put("projectId", id).put("value", value ?: JSONObject.NULL)
            .put("expected", expected).put("pickerId", options.getString("pickerId"))
        val failed = { calendarSaveFailed = true; readCalendarReference() }
        calendarSaveFailed = false
        shell.perform { runtime ->
            val preparation = try { runtime.prepareProjectCalendarReference(request.toString()) } catch (failure: Exception) {
                shell.ui(failed)
                if (failure.message.orEmpty().startsWith("SAVE_FAILED")) throw failure
                Log.w(CoreHost.TAG, "Project calendar reference prepare refused ${failureForLog(failure)}")
                return@perform
            }
            shell.ui {
                when (preparation.getString("kind")) {
                    "prepared" -> {
                        answers[requestId] = { calendarPicker = false; readCalendarReference() }
                        refusals[requestId] = { failed() }
                        writes.add(FailedAction("projectCalendarReferenceCommit", requestId, preparation.getString("envelope")))
                        pump()
                    }
                    "noop" -> { calendarPicker = false; readCalendarReference() }
                    else -> failed()
                }
            }
        }
    }

    fun openDate(field: String) = choices("projectDateOptions", JSONObject().put("field", field)) { datePicker = field to it }
    fun closeDate() { datePicker = null }

    fun openSections() = afterCard { choices("projectSectionOrderOptions", JSONObject()) { sections = it } }
    fun readSections() {
        val id = projectId ?: return
        if (sections == null) return
        val ticket = replies.ticket("sections")
        shell.background(emptyList(), { it.menuRead("projectSectionOrderOptions", input(id).toString()) }) { reply, _ -> if (replies.current(ticket) && sections != null) sections = reply }
    }
    fun closeSections() { sections = null; sectionDraft = null; sectionDelete = null; sectionArchive = null; headingMenu = null }

    fun openHeading(sectionId: String) = afterCard { choices("projectSectionOrderOptions", JSONObject()) { headingMenu = sectionId to it } }


    fun closeOverlays() {
        replies.close()
        areaPicker = null; colorPicker = null; tagPicker = null; datePicker = null; calendarPicker = false; notesFullscreen = false; closeSectionMove(); closeSheets()
    }

    private fun closeSheets() { actionsOpen = false; actionConfirm = null; completion = null; picker = null; closeSections() }


    private fun choices(read: String, extra: JSONObject, show: (JSONObject) -> Unit) {
        val id = projectId ?: return
        storeTyped()
        actionsOpen = false
        val ticket = replies.ticket("picker")
        shell.menu.whenIdle {
            shell.background(emptyList(), { it.menuRead(read, JSONObject(extra.toString()).put("projectId", id).toString()) }) { options, _ ->
                if (replies.current(ticket)) show(options)
            }
        }
    }


    fun commitTitle() = commitText(title, "title")

    private fun commitText(field: ProjectText, kind: String) {
        val id = projectId ?: return
        val change = field.submit(trim = kind == "title") ?: return
        edit(id, kind, answer = { reply ->
            field.answered(change, reply.optString("outcome") != "blocked")
            if (projectId == id) {
                if (kind == "title") storedTitle()?.let(field::observe) else raw?.let { field.observe(storedNotes()) }
            }
        }, refused = { message ->
            field.answered(change, false)
            shell.showToast(t("common.error"), message, "error")
        }) {
            put("base", change.base)
            put(if (kind == "title") "title" else "text", change.text)
        }
    }


    private fun afterCard(run: () -> Unit) {
        val id = projectId ?: return
        shell.taskCard.close { if (projectId == id && shell.openProjectId == id) run() }
    }

    fun lifecycle(action: String) = afterCard {
        storeTyped()
        actionsOpen = false; actionConfirm = null; completion = null
        edit(projectId, "lifecycle", refused = { message -> shell.showToast(t("common.error"), if (action == "cancel") t("projects.cancelFailed") else message, "error") }) {
            put("action", action)
        }
    }


    fun complete() = afterCard {
        storeTyped()
        actionsOpen = false
        val id = projectId ?: return@afterCard
        val ticket = replies.ticket("completion")
        shell.menu.whenIdle {
            readCompletion(id) { reply ->
                if (!replies.current(ticket)) return@readCompletion
                if (reply.isNull("confirm")) lifecycle("complete") else completion = reply
            }
        }
    }

    private fun readCompletion(projectId: String, done: (JSONObject) -> Unit) =
        shell.background(emptyList(), { runtime -> runtime.menuRead("weeklyProjectCompletion", JSONObject().put("projectId", projectId).toString()) }) { reply, _ ->
            reply.optJSONObject("completion")?.let(done)
        }

    fun askCompleteFromReview(projectId: String) {
        readCompletion(projectId) { completion ->
            if (completion.isNull("confirm")) completeFromReview(projectId)
            else shell.menu.keepDialog(JSONObject(completion.toString()).put("kind", WEEKLY_COMPLETE_DIALOG))
        }
    }

    fun completeFromReview(projectId: String) {
        dismissReviewCompletion()
        shell.menu.editOwn("weekly") { put("keepProjectsStep", true) }
        edit(projectId, "lifecycle", refused = { message -> shell.showToast(t("common.error"), message, "error") }) { put("action", "complete") }
    }

    fun dismissReviewCompletion() { if (shell.menu.dialog?.optString("kind") == WEEKLY_COMPLETE_DIALOG) shell.menu.keepDialog(null) }


    fun openActions() {
        storeTyped()
        actionsOpen = true
        readConvert("convertRow", null, storedTitle().orEmpty()) { convertRow = it.getJSONObject("row") }
    }

    private fun readConvert(kind: String, destination: String?, title: String, done: (JSONObject) -> Unit) {
        val id = projectId ?: return
        val ticket = replies.ticket(kind)
        val query = input(id).put("destinationId", destination ?: JSONObject.NULL).put("title", title).toString()
        shell.background(emptyList(), { runtime -> runtime.menuRead("projectToSectionOptions", query) }) { reply, _ -> if (replies.current(ticket)) done(reply) }
    }


    fun startConvert() = afterCard {
        storeTyped()
        actionsOpen = false
        convertDestination = null; convertConfirm = false
        convertTitle = titleDraft?.trim()?.ifEmpty { null } ?: storedTitle().orEmpty()
        readConvert("convert", null, convertTitle) { convert = it }
    }

    fun pickDestination(id: String) {
        convertDestination = id
        readConvert("convert", id, convertTitle) { convert = it }
    }

    fun typeConvertTitle(text: String) {
        convertTitle = text
        readConvert("convert", convertDestination, text) { convert = it }
    }

    fun closeConvert() { convert = null; convertConfirm = false }


    fun confirmConvert(preview: JSONObject) {
        convertExpected = preview.getString("token")
        convertConfirm = true
    }


    internal fun storeTyped() {
        commitTitle()
        commitNotes()
    }


    fun convertNow() = afterCard {
        val id = projectId ?: return@afterCard
        val destination = convertDestination ?: return@afterCard
        val expected = convertExpected ?: return@afterCard
        val title = convertTitle
        closeConvert()
        var convertId = ""
        val failed = { message: String -> shell.showToast(t("common.notice"), message, "error") }
        convertId = edit(id, "toSection", refused = failed, answer = { reply ->
            val done = reply.optJSONObject("reply") ?: return@edit
            shell.openProject(done.getString("destinationProjectId"))
            shell.showToast(done.getString("title"), done.getString("message"), "success", done.getString("undoLabel")) {
                edit(id, "toSectionUndo", refused = failed, answer = { undone -> undone.optJSONObject("reply")?.let { shell.openProject(it.getString("sourceProjectId")) } }) {
                    put("convertRequestId", convertId)
                }
            }
        }) { put("destinationProjectId", destination).put("title", title).put("expected", expected) } ?: return@afterCard
    }


    fun readSort() {
        val id = projectId ?: return
        val ticket = replies.ticket("sort")
        shell.background(emptyList(), { runtime -> runtime.menuRead("projectTaskSortOptions", input(id).toString()) }) { reply, _ ->
            if (replies.current(ticket)) sort = reply
        }
    }

    fun chooseSort(sortBy: String) {
        storeTyped()
        sortOpen = false
        edit(projectId, "sort", answer = { readSort() }) { put("sortBy", sortBy) }
    }


    fun duplicate() = afterCard {
        storeTyped()
        actionsOpen = false
        edit(projectId, "duplicate", refused = { shell.showToast(t("common.notice"), t("projects.duplicateFailed"), "error") }, answer = { reply ->
            reply.optJSONObject("reply")?.let { copy -> shell.openProject(copy.getString("id")); shell.showToast(t("common.done"), copy.getString("message"), "success") }
        })
    }


    fun delete() = afterCard {
        actionsOpen = false; actionConfirm = null
        val id = projectId ?: return@afterCard
        var deleteId = ""
        deleteId = edit(id, "delete", refused = { shell.showToast(t("common.notice"), t("projects.deleteFailed"), "error") }, answer = { reply ->
            val deletion = reply.optJSONObject("reply")?.optJSONObject("deletion") ?: return@edit
            if (shell.openProjectId == id) shell.closeProject()
            shell.showToast(t("common.notice"), deletion.getString("message"), "info", deletion.getString("undoLabel"), 5_200) {
                edit(id, "deleteUndo", refused = { shell.showToast(t("common.notice"), t("projects.restoreFailed"), "error") }) { put("deleteRequestId", deleteId) }
            }
        }) ?: return@afterCard
    }

    fun setStatus(status: String) {
        picker = null
        edit(projectId, "status") { put("status", status) }
    }


    fun setFlowMode(mode: String) {
        picker = null
        val fields = flowModeEdit(flowMode(), mode) ?: return
        edit(projectId, "flowMode") { for (name in fields.keys()) put(name, fields.get(name)) }
    }


    fun setSectionFlow(sectionId: String, shownSequential: Boolean) =
        edit(projectId, "sectionFlow") { put("sectionId", sectionId).put("sequential", !shownSequential) }

    fun setScope(scope: String) {
        picker = null
        edit(projectId, "scope") { put("scope", scope) }
    }


    fun move(projectId: String, direction: String, order: List<String>) =
        edit(projectId, "move", refused = { shell.showToast(t("common.notice"), t("projects.moveProjectFailed"), "error") }) {
            put("direction", direction).put("order", JSONArray(order))
        }


    fun moveToArea(projectId: String, area: JSONObject?) =
        edit(projectId, "area", refused = { shell.showToast(t("common.error"), t("projects.moveProjectFailed"), "error") }) {
            put("areaId", area?.getString("id") ?: JSONObject.NULL)
        }


    fun setArea(area: JSONObject?) {
        areaPicker = null
        edit(projectId, "area") { put("areaId", area?.getString("id") ?: JSONObject.NULL) }
    }

    fun setColor(color: String?) {
        colorPicker = null
        edit(projectId, "color") { put("colorOverride", color ?: JSONObject.NULL) }
    }


    fun setTag(tag: String, present: Boolean) {
        if (tag.isBlank()) return
        edit(projectId, "tag") { put("tag", tag).put("present", present) }
    }


    fun addTag(tag: String) {
        setTag(tag, present = true)
    }


    fun commitNotes() {
        if (raw != null) notes.observe(storedNotes())
        commitText(notes, "notes")
    }

    fun setDate(field: String, day: String?, opened: String? = null) {
        datePicker = null
        edit(projectId, "date") { put("field", field).put("value", day ?: JSONObject.NULL).put("opened", opened ?: JSONObject.NULL) }
    }

    fun saveSection() {
        val draft = sectionDraft ?: return
        val title = draft.title.trim()
        if (title.isEmpty()) return
        sectionDraft = null
        if (draft.place != null) shell.menu.command("headingCreate", JSONObject().put("title", title).put("place", draft.place))
        else if (draft.sectionId == null) edit(projectId, "sectionCreate") { put("title", title) }
        else edit(projectId, "sectionRename") { put("sectionId", draft.sectionId).put("title", title) }
    }

    fun archiveHeading(sectionId: String, revision: String) = afterCard {
        sectionArchive = null
        edit(projectId, "sectionArchive") { put("sectionId", sectionId).put("revision", revision) }
    }

    fun deleteSection(sectionId: String) = afterCard {
        sectionDelete = null
        edit(projectId, "sectionDelete") { put("sectionId", sectionId) }
    }


    fun moveSection(sectionId: String, direction: String, options: JSONObject) {
        val order = JSONArray(options.menuObjects("sections").map { it.getString("id") })
        edit(projectId, "sectionMove") { put("sectionId", sectionId).put("direction", direction).put("order", order) }
    }

    private fun readSectionMove(sectionId: String, destination: String?) {
        val id = projectId ?: return
        val ticket = replies.ticket("sectionMoveToProject")
        val query = input(id).put("sectionId", sectionId).put("destinationId", destination ?: JSONObject.NULL).toString()
        shell.background(emptyList(), { runtime -> runtime.menuRead("projectSectionMoveToProjectOptions", query) }) { reply, _ ->
            if (replies.current(ticket)) sectionMove = reply
        }
    }

    fun startSectionMove(sectionId: String) = afterCard {
        sectionMoveId = sectionId
        sectionMoveDestination = null
        readSectionMove(sectionId, null)
    }

    fun pickSectionMoveDestination(destinationId: String) {
        val sectionId = sectionMoveId ?: return
        sectionMoveDestination = destinationId
        readSectionMove(sectionId, destinationId)
    }

    fun closeSectionMove() {
        sectionMove = null
        sectionMoveId = null
        sectionMoveDestination = null
    }

    fun moveSectionToProjectNow() = afterCard {
        val id = projectId ?: return@afterCard
        val sectionId = sectionMoveId ?: return@afterCard
        val destination = sectionMoveDestination ?: return@afterCard
        val expected = sectionMove?.optJSONObject("preview")?.menuText("token") ?: return@afterCard
        closeSectionMove()
        closeSections()
        var moveId = ""
        val failed = { message: String -> shell.showToast(t("common.notice"), message, "error") }
        moveId = edit(id, "sectionMoveToProject", refused = failed, answer = { reply ->
            val done = reply.optJSONObject("reply") ?: return@edit
            shell.showToast(done.getString("title"), done.getString("message"), "success", done.getString("undoLabel")) {
                edit(id, "sectionMoveToProjectUndo", refused = failed) {
                    put("sectionId", sectionId).put("moveRequestId", moveId)
                }
            }
        }) { put("sectionId", sectionId).put("destinationProjectId", destination).put("expected", expected) } ?: return@afterCard
    }

    fun convertSectionToProject(sectionId: String) = afterCard {
        val id = projectId ?: return@afterCard
        closeSectionMove()
        closeSections()
        var convertId = ""
        val failed = { message: String -> shell.showToast(t("common.notice"), message, "error") }
        convertId = edit(id, "sectionToProject", refused = failed, answer = { reply ->
            val done = reply.optJSONObject("reply") ?: return@edit
            shell.showToast(done.getString("title"), done.getString("message"), "success", done.getString("undoLabel")) {
                edit(id, "sectionToProjectUndo", refused = failed) {
                    put("sectionId", sectionId).put("convertRequestId", convertId)
                }
            }
        }) { put("sectionId", sectionId) } ?: return@afterCard
    }

    private val main = Handler(Looper.getMainLooper())
    private val writes = WriteQueue<FailedAction> { action, done -> start(action, done) }
    private var pumping = false


    private fun edit(projectId: String?, kind: String, answer: ((JSONObject) -> Unit)? = null, refused: ((String) -> Unit)? = null,
                     fields: JSONObject.() -> Unit = {}): String? {
        val id = projectId ?: return null
        val requestId = UUID.randomUUID().toString()
        answer?.let { answers[requestId] = it }
        refused?.let { refusals[requestId] = it }
        val json = projectEdit(requestId, id, kind, JSONObject().apply(fields)).toString()
        runCatching { checkNotNull(shell.coreHost()).journalAhead("projectEdit", json) }
            .onFailure { Log.e(CoreHost.TAG, "Native Android project edit not journaled ahead ${failureForLog(it)}") }
        writes.add(FailedAction("projectEdit", requestId, json))
        pump()
        return requestId
    }


    private fun pump() {
        writes.pump()
        if (!writes.waiting || pumping) return
        pumping = true
        main.postDelayed({ pumping = false; pump() }, 250)
    }


    private fun start(action: FailedAction, done: () -> Unit): Boolean {
        if (shell.busy || shell.failedAction != null) return false
        return shell.tryPerform(action, finished = done) { runtime -> answered(action, sent(runtime, action)) }
    }


    private fun send(action: FailedAction) = shell.perform(action) { runtime -> answered(action, sent(runtime, action)) }


    private fun sent(runtime: CoreHost, action: FailedAction): JSONObject = try {
        if (action.kind == "projectCalendarReferenceCommit") runtime.commitProjectCalendarReference(action.title)
        else runtime.menuCommand(action.kind, action.title)
    } catch (failure: Exception) {
        val message = failure.message.orEmpty()
        if (message.startsWith("STALE_REVISION")) {
            answers.remove(action.id)
            refusals.remove(action.id)?.let { refused -> shell.ui { refused(message.substringAfter(": ")) } }
        }
        throw failure
    }


    private fun answered(action: FailedAction, reply: JSONObject) {
        shell.acknowledged(action)
        refusals.remove(action.id)

        answers.remove(action.id)?.let { answer -> shell.ui { shell.menu.whenIdle { answer(reply) } } }
    }

    fun retry(action: FailedAction) = send(action)
}


internal fun projectColorValue(options: JSONObject?, projectId: String, useAreaColor: String): String? =
    options?.takeIf { it.getJSONObject("project").getString("id") == projectId }
        ?.let { if (it.isNull("colorOverride")) useAreaColor else it.getString("colorOverride") }


@Composable
internal fun ProjectCalendarReference(model: InboxViewModel, projectId: String, archived: Boolean) = with(model.projectDetails) {
    val c = LocalTheme.current.colors
    LaunchedEffect(projectId, model.project?.revision, model.busy) { if (!model.busy) readCalendarReference() }
    val ours = { options: JSONObject? -> options?.takeIf { it.getJSONObject("project").getString("id") == projectId } }
    val stored = ours(calendarStored)
    val reference = stored?.optJSONObject("current")
    val loaded = ours(calendarOptions)
    val refreshed = loaded?.takeIf { reference != null && storedCalendarReference(it) == storedCalendarReference(stored) }
    val enabled = idle && !archived
    val shape = Corners.controlShape
    Column(Modifier.fillMaxWidth().testTag("project-calendar-reference").padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (stored != null && reference != null) {
            val shown = refreshed ?: stored
            val details = shown.getJSONObject("current")
            Text(t("projects.calendarScheduled"), style = rnText(12, 400), color = c.secondaryText)
            Text(details.getString("title"), style = rnText(14, 400), color = c.text, modifier = Modifier.testTag("project-calendar-title"))
            Text("${shown.getString("currentDateLabel")} · ${reference.getString("sourceName")}", style = rnText(12, 400), color = c.secondaryText,
                modifier = Modifier.testTag("project-calendar-date"))
            when (refreshed?.getString("status")) {
                null -> "projects.calendarLastKnown"
                "elapsed" -> "projects.calendarElapsed"
                "unavailable" -> "projects.calendarUnavailable"
                else -> null
            }?.let { Text(t(it), style = rnText(12, 400), color = c.secondaryText, modifier = Modifier.testTag("project-calendar-status")) }
        }
        CalendarButton(t(if (reference == null) "projects.calendarLink" else "projects.calendarReplace"), enabled, c.tint, "project-calendar-link") { openCalendarReference() }
        if (reference != null) CalendarButton(t("projects.calendarUnlink"), enabled, c.tint, "project-calendar-unlink") { setCalendarReference(null) }
        if (calendarPicker) CalendarPicker(model, loaded, enabled)
        if (calendarSaveFailed) Text(t("projects.calendarSaveFailed"), style = rnText(14, 400), color = c.danger,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive }.testTag("project-calendar-save-failed"))
    }
}

@Composable
private fun CalendarPicker(model: InboxViewModel, options: JSONObject?, enabled: Boolean) = with(model.projectDetails) {
    val c = LocalTheme.current.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(t("projects.calendarHelp"), style = rnText(12, 400), color = c.secondaryText)
        Text(t("projects.calendarWindow"), style = rnText(12, 400), color = c.text)
        BasicTextField(calendarQuery, ::searchCalendarReference, singleLine = true,
            textStyle = rnText(14, 400).copy(color = c.text), cursorBrush = SolidColor(c.tint),
            modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).clip(Corners.controlShape)
                .background(c.inputBg).rnBorder(1.dp, c.border, Corners.controlShape).padding(horizontal = 10.dp, vertical = 12.dp)
                .semantics { contentDescription = t("common.search") }.testTag("project-calendar-search"),
            decorationBox = { field -> Box { if (calendarQuery.isEmpty()) Text(t("common.search"), style = rnText(14, 400), color = c.secondaryText); field() } })
        val candidates = if (calendarLoading) emptyList() else options?.menuObjects("candidates").orEmpty()
        if (options != null && !calendarLoading && options.optInt("total") > candidates.size)
            Text(t("projects.calendarLimit"), style = rnText(12, 400), color = c.secondaryText)
        when {
            calendarLoading -> t("common.loading")
            options != null && !options.getBoolean("available") && candidates.isNotEmpty() ->
                t("settings.deviceCalendars") + " · " + t("settings.calendarMobile.failedToLoadEvents")
            options == null || !options.getBoolean("available") -> t("projects.calendarLoadFailed")
            candidates.isEmpty() -> t(if (calendarQuery.isNotBlank()) "common.noMatches" else "projects.calendarEmpty")
            else -> null
        }?.let { Text(it, style = rnText(14, 400), color = c.secondaryText, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("project-calendar-picker-status")) }
        if (candidates.isNotEmpty()) Column(Modifier.heightIn(max = 260.dp).verticalScroll(rememberScrollState())) {
            val labels = options!!.getJSONArray("candidateDateLabels")
            for ((index, reference) in candidates.withIndex()) Column(Modifier.fillMaxWidth().fade(if (enabled) 1f else 0.5f)
                .clickable(enabled = enabled, role = Role.Button) { setCalendarReference(reference) }
                .testTag("project-calendar-event-$index").padding(vertical = 12.dp)) {
                Text(reference.getString("title"), style = rnText(14, 400), color = c.text)
                Text("${labels.getString(index)} · ${reference.getString("sourceName")}", style = rnText(12, 400), color = c.secondaryText)
            }
        }
        CalendarButton(t("common.cancel"), !model.busy, c.text, "project-calendar-cancel") { closeCalendarReference() }
    }
}

@Composable
private fun CalendarButton(label: String, enabled: Boolean, color: Color, tag: String, onClick: () -> Unit) {
    val shape = Corners.controlShape
    Text(label, style = rnText(14, 400), color = color, modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).fade(if (enabled) 1f else 0.5f).clip(shape)
        .rnBorder(1.dp, LocalTheme.current.colors.border, shape).clickable(enabled = enabled, role = Role.Button, onClick = onClick).testTag(tag).padding(10.dp))
}


// Between the click handler and the drawn control, so compact icons and chips keep their size.
internal fun Modifier.projectTarget() = sizeIn(minWidth = 48.dp, minHeight = 48.dp).wrapContentSize()

@Composable
internal fun NotesFullscreen(model: InboxViewModel, title: String, follow: (JSONObject) -> Unit) = with(model.projectDetails) {
    val c = LocalTheme.current.colors
    var editing by remember { mutableStateOf(true) }
    val close = { commitNotes(); notesFullscreen = false }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Column(Modifier.fillMaxSize().background(c.bg).systemBarsPadding().imePadding().semantics { testTagsAsResourceId = true }.testTag("project-notes-fullscreen")) {
            Box(Modifier.fillMaxWidth().heightIn(min = 56.dp).hairline(c.border, top = false).padding(horizontal = 16.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
                val collapse = t("markdown.collapse")
                Box(Modifier.align(Alignment.CenterStart).clickable(role = Role.Button, onClick = close).semantics { contentDescription = collapse }.projectTarget(),
                    contentAlignment = Alignment.Center) { Icon(Ionicons.Close, null, tint = c.text, modifier = Modifier.size(24.dp)) }
                Text(title.ifEmpty { t("project.notes") }, style = rnText(15, 600), color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 60.dp).semantics { heading() })
                val modeLabel = t(if (editing) "markdown.preview" else "markdown.edit")
                val shape = Corners.controlShape
                Box(Modifier.align(Alignment.CenterEnd).clickable(role = Role.Button) { editing = !editing }.semantics { contentDescription = modeLabel }
                    .projectTarget().size(40.dp, 34.dp).clip(shape).background(c.cardBg).rnBorder(1.dp, c.border, shape),
                    contentAlignment = Alignment.Center) { Icon(if (editing) Lucide.Eye else Lucide.Pencil, null, tint = c.tint, modifier = Modifier.size(18.dp)) }
            }

            val draft = remember { MarkdownDraft(notesDraft ?: storedNotes()) }
            draft.sync(notesDraft ?: storedNotes())
            val store = { text: String -> typeNotes(text) }
            if (editing) {
                val shape = Corners.controlShape

                MarkdownInput(draft, store, raw != null && model.failedAction == null, t("projects.notesPlaceholder"), t("project.notes"),
                    rnText(16, 400, 24).copy(color = c.text), Modifier.padding(16.dp).fillMaxWidth().weight(1f).testTag("project-notes-input"),
                    { field -> Box(Modifier.fillMaxSize().clip(shape).background(c.inputBg).rnBorder(1.dp, c.border, shape).padding(16.dp)) { field() } },
                    onBlur = { if (editing && notesFullscreen) commitNotes() }, assist = rememberMarkdownAssist(model, pairs = true, null))
                MarkdownToolbar(model, draft, store)
            }
            else {
                LaunchedEffect(model.project, notesDraft, model.busy) { if (!model.busy) readNotes() }
                val shape = Corners.controlShape
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp)) {
                    Box(Modifier.fillMaxWidth().heightIn(min = 120.dp).clip(shape).background(c.filterBg).rnBorder(1.dp, c.border, shape).padding(16.dp)) {
                        notesView?.let { MarkdownBlocks(it.menuObjects("blocks"), it.getJSONObject("markdownLabels"), follow = follow) }
                    }
                }
            }
        }
    }
}


@Composable
internal fun SmallButton(label: String, enabled: Boolean, tag: String? = null, color: Color = LocalTheme.current.colors.tint,
                         modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    val shape = Corners.controlShape
    Text(label, style = rnText(12, 700), color = color, modifier = modifier.fade(if (enabled) 1f else 0.5f)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick).then(if (tag != null) Modifier.testTag(tag) else Modifier)
        .projectTarget().clip(shape).background(c.cardBg).rnBorder(1.dp, c.border, shape).padding(horizontal = 10.dp, vertical = 6.dp))
}


@Composable
internal fun AreaRow(label: String, area: JSONObject?, muted: Boolean = false, enabled: Boolean = true, tag: String? = null, pick: () -> Unit) {
    val c = LocalTheme.current.colors
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).rnBorderBottom(c.border).clickable(enabled = enabled, role = Role.Button, onClick = pick)
        .semantics { contentDescription = label }.then(if (tag != null) Modifier.testTag(tag) else Modifier).padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (area != null) Box(Modifier.padding(end = 8.dp).size(10.dp).clip(CircleShape).background(LocalTheme.current.identityColorOrNull(area.menuText("color")) ?: c.tint))
        Text(label, style = rnText(14, 600), color = if (muted) c.secondaryText else c.text)
    }
}


@Composable
private fun Overlay(dismiss: () -> Unit, outsideCloses: Boolean, content: @Composable () -> Unit) {
    BackHandler(onBack = dismiss)
    Box(Modifier.fillMaxSize().background(LocalTheme.current.pickerScrim).then(if (outsideCloses) Modifier.pointerInput(Unit) { detectTapGestures { dismiss() } }
        else Modifier.pointerInput(Unit) { detectTapGestures { } }).imePadding().padding(20.dp).semantics { testTagsAsResourceId = true },
        contentAlignment = Alignment.Center) { content() }
}


@Composable
internal fun PickerCard(title: String, dismiss: () -> Unit, tag: String, done: () -> Unit = dismiss, content: @Composable () -> Unit) =
    PickerSheet(title, dismiss, modifier = Modifier.testTag(tag), done = done) { content() }


@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProjectDetailsDialogs(model: InboxViewModel) = with(model.projectDetails) {
    val c = LocalTheme.current.colors
    LaunchedEffect(model.project, model.busy) { if (!model.busy) { readTags(); readSections() } }
    areaPicker?.let { options ->
        PickerCard(t("projects.areaLabel"), ::closeAreas, "project-area-sheet") {
            projectId?.let { id -> AreaRow(t("areas.new"), null, muted = true, tag = "project-area-new") { closeAreas(); model.openNewArea(id) } }
            AreaRow(options.getString("noAreaLabel"), null) { setArea(null) }
            Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                for (area in options.menuObjects("areas")) AreaRow(area.getString("label"), area) { setArea(area) }
            }
        }
    }
    colorPicker?.let { options ->
        PickerCard(t("projects.color"), { colorPicker = null }, "project-color-sheet") {
            TextButton(onClick = { setColor(null) }, enabled = !model.busy,
                modifier = Modifier.semantics { selected = options.isNull("colorOverride") }.testTag("project-color-area")) {
                Text(t("projects.useAreaColor"))
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val colors = options.getJSONArray("colors")
                for (index in 0 until colors.length()) {
                    val color = colors.getString(index)
                    val chosen = options.optString("colorOverride") == color
                    Box(Modifier.size(48.dp).clickable(enabled = !model.busy, role = Role.Button) { setColor(color) }
                        .semantics { contentDescription = t("projects.color") + ": " + color; selected = chosen }
                        .testTag("project-color-" + color), contentAlignment = Alignment.Center) {
                        Box(Modifier.size(30.dp).clip(CircleShape).background(coreColorOrNull(color) ?: c.tint)
                            .rnBorder(if (chosen) 3.dp else 1.dp, if (chosen) c.text else c.border, CircleShape))
                        if (chosen) Text("✓", color = c.text, style = rnText(16, 600))
                    }
                }
            }
        }
    }
    tagPicker?.let { options ->
        val focus = LocalFocusManager.current
        PickerCard(t("taskEdit.tagsLabel"), ::closeTags, "project-tag-sheet") {
            val current = options.getJSONObject("project").getJSONArray("tagIds").let { list -> List(list.length()) { list.getString(it) } }
            val shape = Corners.controlShape
            Row(Modifier.padding(top = 10.dp).fillMaxWidth().clip(shape).background(c.inputBg).rnBorder(1.dp, c.border, shape).padding(start = 8.dp),
                verticalAlignment = Alignment.CenterVertically) {
                val label = t("taskEdit.tagsLabel")
                BasicTextField(tagDraft, { tagDraft = it }, singleLine = true, textStyle = rnText(14, 400).copy(color = c.text), cursorBrush = SolidColor(c.tint),

                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
                    modifier = Modifier.weight(1f).padding(vertical = 8.dp).semantics { contentDescription = label }.testTag("project-tag-input"),
                    decorationBox = { field -> Box { if (tagDraft.isEmpty()) Text(label, style = rnText(14, 400), color = c.secondaryText); field() } })
                val add = t("common.add")
                Text("+", style = rnText(16, 700), color = c.tint, modifier = Modifier.drawBehind { drawLine(c.border, Offset(0f, 0f), Offset(0f, size.height), 1.dp.toPx()) }.clickable(role = Role.Button) { addTag(tagDraft); tagDraft = "" }
                    .semantics { contentDescription = add }.testTag("project-tag-add").projectTarget().padding(horizontal = 10.dp, vertical = 8.dp))
            }
            FlowRow(Modifier.padding(top = 12.dp).heightIn(max = 360.dp).verticalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (tag in options.getJSONArray("suggestions").let { list -> List(list.length()) { list.getString(it) } }) {
                    val on = tag in current
                    Text(tag, style = rnText(12, 600), color = c.text, modifier = Modifier
                        .clickable(enabled = !model.busy, role = Role.Button) { setTag(tag, present = !on) }.semantics { selected = on }
                        .projectTarget().clip(Corners.controlShape).background(if (on) c.filterBg else c.cardBg).rnBorder(1.dp, c.border, Corners.controlShape)
                        .padding(horizontal = 10.dp, vertical = 6.dp))
                }
            }
        }
    }
    datePicker?.let { (field, options) ->
        val picker = options.getJSONObject("picker")
        val (_, label, suffix) = PROJECT_DATE_FIELDS.first { it.first == field }
        val set = model.project?.metadata?.optBoolean("has${suffix}Date") == true
        PickerSheet(t(label), ::closeDate, clear = { setDate(field, null) }, canClear = set) {
            MonthGrid(if (set) picker.getString("date") else null, options.getString("today"), idle, options.getInt("weekStart")) { day ->
                setDate(field, day, if (field == "reviewAt") picker.getString("instant") else null)
            }
        }
    }
    sections?.let { options -> SectionManager(model, options) }
    if (actionsOpen) ProjectMenuSheet(model)
    projectId?.let { ProjectMenuPickers(model, it) }
    headingMenu?.let { (sectionId, options) -> ProjectHeadingSheet(model, sectionId, options) }
    sectionDraft?.let { ProjectSectionEditor(model, it) }
    sectionArchive?.let { (section, revision) ->
        ThemedAlert(section.getString("title"), t("things.archiveHeadingConfirm"), listOf(
            AlertButton(t("common.cancel"), "cancel") { sectionArchive = null },
            AlertButton(t("things.archiveHeading"), "destructive") { archiveHeading(section.getString("id"), revision) },
        )) { sectionArchive = null }
    }
    sectionDelete?.let { section ->
        ThemedAlert(section.getString("title"), t("projects.deleteSectionConfirm"), listOf(
            AlertButton(t("common.cancel"), "cancel") { sectionDelete = null },
            AlertButton(t("common.delete"), "destructive") { deleteSection(section.getString("id")) },
        )) { sectionDelete = null }
    }
    completion?.let { asked ->
        ThemedAlert(asked.getString("title"), asked.getString("confirm"), listOf(
            AlertButton(t("common.cancel"), "cancel") { completion = null },
            AlertButton(t("projects.complete"), "default") { lifecycle("complete") },
        )) { completion = null }
    }

    listFilterSheet?.let { open ->
        model.project?.listFilters?.let { view ->
            BackHandler { if (open.has("page")) dialogPage(null) else closeFilters() }
            FilterSheet(this, view, open)
        }
    }
    if (sortOpen) sort?.let { options ->
        BackHandler { sortOpen = false }
        ChoiceModal(model, options.getString("label"), options.menuObjects("choices").map { choice ->
            Choice(choice.getString("label"), choice.getBoolean("selected"), sortIcon(choice.getString("id"))) { chooseSort(choice.getString("id")) }
        }, dismiss = { sortOpen = false })
    }
    convert?.let { options -> ConvertSheet(model, options) }
    sectionMove?.let { options -> SectionMoveSheet(model, options) }
    actionConfirm?.let { action ->

        val cancel = action == "cancel"
        val confirm = t(if (cancel) "projects.cancel" else "common.delete")
        ThemedAlert(t(if (cancel) "projects.cancelConfirmTitle" else "projects.title"), t(if (cancel) "projects.cancelConfirmBody" else "projects.deleteConfirm"), listOf(
            AlertButton(t("common.cancel"), "cancel") { actionConfirm = null },
            AlertButton(confirm, "destructive") { if (cancel) lifecycle("cancel") else delete() },
        )) { actionConfirm = null }
    }
}


@Composable
private fun ConvertSheet(model: InboxViewModel, options: JSONObject) = with(model.projectDetails) {
    val c = LocalTheme.current.colors
    val words = options.getJSONObject("words")
    val preview = options.optJSONObject("preview")
    val idle = !model.busy && model.failedAction == null
    Overlay(::closeConvert, outsideCloses = false) {
        val shape = Corners.controlShape
        Column(Modifier.widthIn(max = 420.dp).fillMaxWidth().heightIn(max = (LocalConfiguration.current.screenHeightDp * 0.85f).dp).clip(shape)
            .background(c.cardBg).rnBorder(1.dp, c.border, shape).pointerInput(Unit) { detectTapGestures { } }.padding(16.dp).testTag("project-convert-sheet")) {
            Text(words.getString("title"), style = rnText(16, 700), color = c.text, modifier = Modifier.padding(bottom = 12.dp).semantics { heading() })
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                options.menuText("sequentialNote")?.let { Text(it, style = rnText(14, 400), color = c.secondaryText) }
                if (!convertConfirm) {
                    Text(words.getString("destination"), style = rnText(14, 400), color = c.text, modifier = Modifier.padding(bottom = 8.dp))
                    for (destination in options.menuObjects("destinations")) {
                        val on = destination.getString("id") == convertDestination
                        Text(destination.getString("title"), style = rnText(14, 400), color = if (on) c.tint else c.text, modifier = Modifier.fillMaxWidth()
                            .selectable(on, enabled = idle, role = Role.RadioButton) { pickDestination(destination.getString("id")) }.heightIn(min = 48.dp).padding(vertical = 10.dp))
                    }
                    val nameLabel = words.getString("sectionName")
                    Text(nameLabel, style = rnText(14, 400), color = c.text, modifier = Modifier.padding(top = 12.dp, bottom = 4.dp))
                    val inputShape = Corners.controlShape
                    BasicTextField(convertTitle, ::typeConvertTitle, enabled = idle, singleLine = true, textStyle = rnText(16, 400).copy(color = c.text),
                        cursorBrush = SolidColor(c.tint), modifier = Modifier.fillMaxWidth().clip(inputShape).background(c.inputBg).rnBorder(1.dp, c.border, inputShape)
                            .padding(horizontal = 12.dp, vertical = 10.dp).semantics { contentDescription = nameLabel }.testTag("project-convert-name"))
                }
                preview?.let { shown ->
                    val lines = shown.getJSONArray("lines")
                    Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(lines.getString(0), style = rnText(14, 400), color = c.text)
                        if (convertConfirm) Text(shown.getString("named"), style = rnText(14, 400), color = c.text)
                        for (index in 1 until lines.length()) {

                            if (index == lines.length() - 4) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(12.dp).clip(CircleShape).background(LocalTheme.current.identityColorOrNull(shown.menuText("color")) ?: Color.Transparent).rnBorder(1.dp, c.border, CircleShape))
                                Text(lines.getString(index), style = rnText(14, 400), color = c.secondaryText)
                            } else Text(lines.getString(index), style = rnText(14, 400), color = c.secondaryText)
                        }
                    }
                }
                options.menuText("blocked")?.let { Text(it, style = rnText(14, 400), color = c.danger, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
            }
            Row(Modifier.fillMaxWidth().padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.End)) {
                val next = convertConfirm || (preview != null && convertTitle.isNotBlank())
                ConvertButton(words.getString(if (convertConfirm) "back" else "cancel"), idle) { if (convertConfirm) convertConfirm = false else closeConvert() }
                ConvertButton(words.getString(if (convertConfirm) "convert" else "next"), idle && next, "project-convert-next") {
                    if (convertConfirm) convertNow() else preview?.let(::confirmConvert)
                }
            }
        }
    }
}


@Composable
private fun ConvertButton(label: String, enabled: Boolean, tag: String? = null, onClick: () -> Unit) {
    Text(label, style = rnText(14, 700), color = LocalTheme.current.colors.text, modifier = Modifier.fade(if (enabled) 1f else 0.5f).clip(Corners.controlShape)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick).then(if (tag != null) Modifier.testTag(tag) else Modifier)
        .projectTarget().padding(horizontal = 10.dp, vertical = 8.dp))
}

@Composable
private fun SectionMoveSheet(model: InboxViewModel, options: JSONObject) = with(model.projectDetails) {
    val c = LocalTheme.current.colors
    val words = options.getJSONObject("words")
    val preview = options.optJSONObject("preview")
    val destinations = options.menuObjects("destinations")
    val idle = !model.busy && model.failedAction == null
    Overlay(::closeSectionMove, outsideCloses = false) {
        val shape = Corners.controlShape
        Column(Modifier.widthIn(max = 420.dp).fillMaxWidth().heightIn(max = (LocalConfiguration.current.screenHeightDp * 0.85f).dp).clip(shape)
            .background(c.cardBg).rnBorder(1.dp, c.border, shape).pointerInput(Unit) { detectTapGestures { } }.padding(16.dp).testTag("project-section-move-sheet")) {
            Text(words.getString("title"), style = rnText(16, 700), color = c.text, modifier = Modifier.padding(bottom = 12.dp).semantics { heading() })
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                if (destinations.isEmpty()) {
                    Text(words.getString("noDestinations"), style = rnText(14, 400), color = c.secondaryText)
                } else {
                    Text(words.getString("destination"), style = rnText(14, 400), color = c.text, modifier = Modifier.padding(bottom = 8.dp))
                    for (destination in destinations) {
                        val destId = destination.getString("id")
                        val on = destId == sectionMoveDestination
                        Text(destination.getString("title"), style = rnText(14, 400), color = if (on) c.tint else c.text, modifier = Modifier.fillMaxWidth()
                            .selectable(on, enabled = idle, role = Role.RadioButton) { pickSectionMoveDestination(destId) }
                            .heightIn(min = 48.dp).padding(vertical = 10.dp).testTag("project-section-move-dest-$destId"))
                    }
                }
                preview?.let { shown ->
                    Text(shown.getString("summary"), style = rnText(14, 400), color = c.secondaryText, modifier = Modifier.padding(top = 12.dp))
                }
            }
            Row(Modifier.fillMaxWidth().padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.End)) {
                ConvertButton(words.getString("cancel"), idle) { closeSectionMove() }
                ConvertButton(words.getString("move"), idle && preview != null, "project-section-move-confirm") { moveSectionToProjectNow() }
            }
        }
    }
}


@Composable
private fun SectionManager(model: InboxViewModel, options: JSONObject) = with(model.projectDetails) {
    val theme = LocalTheme.current
    val c = theme.colors
    val canManage = options.getJSONObject("project").getString("status") != "archived"
    val idle = !model.busy && model.failedAction == null
    val title = t("projects.sectionsLabel")
    Overlay(::closeSections, outsideCloses = false) {
        val shape = Corners.floatingShape
        Column(Modifier.widthIn(max = 420.dp).fillMaxWidth().clip(shape).background(c.cardBg).rnBorder(1.dp, c.border, shape)
            .pointerInput(Unit) { detectTapGestures { } }.padding(16.dp).testTag("project-section-manager"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, style = rnText(16, 800), color = c.text, modifier = Modifier.weight(1f).semantics { heading() })
                val cancel = t("common.cancel")
                Box(Modifier.size(48.dp).clickable(role = Role.Button, onClick = ::closeSections).semantics { contentDescription = cancel },
                    contentAlignment = Alignment.Center) { Icon(Ionicons.Close, null, tint = c.secondaryText, modifier = Modifier.size(20.dp)) }
            }
            if (canManage) {
                val addShape = Corners.controlShape
                Row(Modifier.fillMaxWidth().clickable(enabled = idle, role = Role.Button) { sectionDraft = SectionDraft(null, "") }
                    .testTag("project-section-add-button").projectTarget().fillMaxWidth().heightIn(min = 42.dp).fade(if (idle) 1f else 0.5f).clip(addShape).background(theme.filledBg)
                    .padding(horizontal = 12.dp, vertical = 9.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                    Icon(SettingsIonicons.Add, null, tint = theme.filledText, modifier = Modifier.size(16.dp))
                    Text(t("projects.addSection"), style = rnText(14, 800), color = theme.filledText, modifier = Modifier.padding(start = 6.dp))
                }
            }
            val rows = options.menuObjects("sections")
            if (rows.isEmpty()) {
                val emptyShape = Corners.controlShape
                Text(t("common.none"), style = rnText(13, 400), color = c.secondaryText, modifier = Modifier.fillMaxWidth().clip(emptyShape).background(c.filterBg)
                    .rnBorder(1.dp, c.border, emptyShape).padding(horizontal = 12.dp, vertical = 10.dp))
            } else {
                val listShape = Corners.controlShape
                Column(Modifier.fillMaxWidth().heightIn(max = 280.dp).clip(listShape).background(c.inputBg).rnBorder(1.dp, c.border, listShape)
                    .verticalScroll(rememberScrollState()).padding(vertical = 2.dp)) {
                    for (section in rows) {
                        val id = section.getString("id")
                        val name = section.getString("title")
                        Column(Modifier.fillMaxWidth().rnBorderBottom(c.border).padding(horizontal = 10.dp, vertical = 9.dp).testTag("project-section-row-$id"),
                            verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text(name, style = rnText(14, 700), color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(end = 10.dp))
                                if (canManage) {
                                    for ((direction, icon, key) in listOf(Triple("up", SettingsIonicons.ChevronUp, "projects.moveUp"), Triple("down", SettingsIonicons.ChevronDown, "projects.moveDown"))) {
                                        val can = section.getBoolean(if (direction == "up") "canMoveUp" else "canMoveDown") && idle
                                        val label = "${t(key)}: $name"
                                        val iconShape = Corners.controlShape
                                        Box(Modifier.clickable(enabled = can, role = Role.Button) { moveSection(id, direction, options) }.semantics { contentDescription = label }
                                            .testTag("project-section-move-$direction-$id").projectTarget().size(30.dp).fade(if (can) 1f else 0.4f)
                                            .clip(iconShape).background(c.cardBg).rnBorder(1.dp, c.border, iconShape), contentAlignment = Alignment.Center) {
                                            Icon(icon, null, tint = c.secondaryText, modifier = Modifier.size(16.dp))
                                        }
                                    }
                                }
                            }
                            if (canManage) {
                                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                                    if (!section.isNull("sequential")) {
                                        val sequential = section.getBoolean("sequential")
                                        val shown = t(if (sequential) "projects.sequential" else "projects.parallel")
                                        val label = "${t("projects.sequenceMode")}: $name"
                                        SmallButton(shown, idle, "project-section-flow-$id", color = c.secondaryText,
                                            Modifier.semantics { contentDescription = label; stateDescription = shown }) { setSectionFlow(id, sequential) }
                                    }
                                    SmallButton(t("common.edit"), idle, "project-section-edit-$id") { sectionDraft = SectionDraft(id, name) }
                                    SmallButton(t("projects.moveSectionToProject"), idle, "project-section-move-project-$id") { startSectionMove(id) }
                                    SmallButton(t("projects.convertSectionToProject"), idle, "project-section-convert-project-$id") { convertSectionToProject(id) }
                                    SmallButton(t("things.archiveHeading"), idle, "project-section-archive-$id") { sectionArchive = section to options.getString("revision") }
                                    SmallButton(t("common.delete"), idle, "project-section-delete-$id", color = c.danger) { sectionDelete = section }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}


internal class WriteQueue<T>(private val start: (T, () -> Unit) -> Boolean) {
    private val items = ArrayDeque<T>()
    private var running = false


    val waiting: Boolean get() = !running && items.isNotEmpty()

    fun add(item: T) {
        items.addLast(item)
        pump()
    }

    fun pump() {
        if (running) return
        val next = items.removeFirstOrNull() ?: return
        running = true
        if (!start(next) { running = false; pump() }) {
            running = false
            items.addFirst(next)
        }
    }
}


internal class ProjectText {
    class Change(val base: String, val text: String)
    var draft by mutableStateOf<String?>(null); private set
    private var base: String? = null
    private var pending: Change? = null

    fun type(text: String, stored: String) {
        if (draft == null) base = stored
        draft = text
    }

    fun observe(stored: String) {
        if (pending == null && draft == stored && base == stored) {
            draft = null
            base = null
        }
    }

    fun submit(trim: Boolean): Change? {
        val text = draft?.let { if (trim) it.trim() else it } ?: return null
        val from = pending?.text ?: base ?: return null
        if (trim && text.isEmpty() || text == from) return null
        draft = text
        return Change(from, text).also { pending = it }
    }

    fun answered(change: Change, saved: Boolean) {
        if (pending !== change) return
        pending = null
        if (saved) base = change.text
    }
}


internal fun rerunsCalendarFeed(failure: String?, query: String?, retried: Boolean): Boolean =
    query == null && !retried && failure?.startsWith("STALE_REVISION") == true


internal fun storedCalendarReference(options: JSONObject?): String? =
    options?.optJSONObject("project")?.optJSONObject("calendarReference")?.toString()


internal class ReplyGuard {
    data class Ticket(val session: Int, val kind: String, val number: Int)

    private var session = 0
    private var issued = 0
    private val newest = HashMap<String, Int>()

    fun ticket(kind: String): Ticket = Ticket(session, kind, ++issued).also { newest[kind] = it.number }

    fun current(ticket: Ticket): Boolean = ticket.session == session && newest[ticket.kind] == ticket.number

    fun close() { session += 1 }
}


internal val PROJECT_FLOW_MODES = listOf("parallel" to "projects.parallel", "sequential" to "projects.sequential", "perSection" to "projects.perSection")


internal fun flowModeEdit(shown: String?, picked: String): JSONObject? = if (shown == picked) null else JSONObject().put("mode", picked)


internal fun savedRepeat(stored: JSONObject): Pair<String, String> =
    (if (stored.isNull("count")) "" else stored.getInt("count").toString()) to (stored.menuText("unit") ?: "month")


internal fun projectRepeatDirty(count: String, unit: String, saved: Pair<String, String>): Boolean =
    count.trim() != saved.first || (count.trim().isNotEmpty() && unit != saved.second)


internal fun projectRepeatEdit(count: String, unit: String, maxCount: Int): JSONObject? {
    val typed = count.trim()
    if (typed.isEmpty()) return JSONObject().put("count", JSONObject.NULL).put("unit", JSONObject.NULL)
    val number = typed.takeIf { text -> text.all { it in '0'..'9' } }?.toIntOrNull()?.takeIf { it in 1..maxCount } ?: return null
    return JSONObject().put("count", number).put("unit", unit)
}


internal fun projectEdit(requestId: String, projectId: String, kind: String, fields: JSONObject): JSONObject =
    JSONObject().put("requestId", requestId).put("projectId", projectId).put("kind", kind).apply {
        for (name in fields.keys()) put(name, fields.get(name))
    }


internal fun guideLink(label: String, tint: Color, open: () -> Unit) =
    buildAnnotatedString { withLink(LinkAnnotation.Clickable("guide", TextLinkStyles(SpanStyle(color = tint))) { open() }) { append(label) } }



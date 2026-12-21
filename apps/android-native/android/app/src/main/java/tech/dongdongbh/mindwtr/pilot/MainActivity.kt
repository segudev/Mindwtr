package tech.dongdongbh.mindwtr.pilot

import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeStyle
import dev.chrisbanes.haze.HazeTint
import dev.chrisbanes.haze.hazeEffect
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.runtime.getValue
import android.content.Intent
import android.content.IntentSender
import android.os.Build
import android.os.Bundle
import android.window.SplashScreenView
import androidx.activity.compose.BackHandler
import androidx.activity.compose.ReportDrawnWhen
import androidx.activity.compose.setContent
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.absolutePadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.semantics.text
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.zIndex
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import tech.dongdongbh.mindwtr.pilot.core.CalendarPermissionPrompt
import tech.dongdongbh.mindwtr.pilot.core.MicrophonePermissionPrompt
import tech.dongdongbh.mindwtr.pilot.core.VoiceCapture
import tech.dongdongbh.mindwtr.pilot.core.GmailConsentPrompt
import tech.dongdongbh.mindwtr.pilot.core.DropboxAuthorization


class MainActivity : FragmentActivity() {
    private val model: InboxViewModel by viewModels()

    internal val credential = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        model.lock.answered(if (it.resultCode == RESULT_OK) null else "cancelled")
    }

    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    private val calendarPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { CalendarPermissionPrompt.answered() }
    private val askCalendar: (Array<String>) -> Unit = { calendarPermission.launch(it) }
    private val microphonePermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { MicrophonePermissionPrompt.answered(it) }
    private val askMicrophone: () -> Unit = { microphonePermission.launch(android.Manifest.permission.RECORD_AUDIO) }

    private val gmailPicker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        GmailConsentPrompt.answered("picker", it.resultCode, it.data)
    }
    private val gmailConsent = registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) {
        GmailConsentPrompt.answered("consent", it.resultCode, it.data)
    }
    private val pickGmail: (Intent) -> Unit = { gmailPicker.launch(it) }
    private val consentGmail: (IntentSender) -> Unit = { gmailConsent.launch(IntentSenderRequest.Builder(it).build()) }

    @OptIn(ExperimentalComposeUiApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {


        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        splash.setOnExitAnimationListener { provider ->
            lifecycleScope.launch {
                snapshotFlow { model.holdSplash() }.first { !it }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) (provider.view as SplashScreenView).remove() else provider.remove()
            }
        }
        CalendarPermissionPrompt.launcher = askCalendar
        MicrophonePermissionPrompt.launcher = askMicrophone
        GmailConsentPrompt.picker = pickGmail
        GmailConsentPrompt.consent = consentGmail


        lifecycle.addObserver(LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_DESTROY && CalendarPermissionPrompt.launcher === askCalendar) {
                CalendarPermissionPrompt.launcher = null
                if (isFinishing) CalendarPermissionPrompt.answered()
            }
            if (event == Lifecycle.Event.ON_DESTROY && MicrophonePermissionPrompt.launcher === askMicrophone) {
                MicrophonePermissionPrompt.launcher = null
                if (isFinishing) MicrophonePermissionPrompt.answered(false)
            }

            if (event == Lifecycle.Event.ON_STOP && !isChangingConfigurations) { VoiceCapture.recorder?.leave(); model.voice.left() }
            if (event == Lifecycle.Event.ON_DESTROY && GmailConsentPrompt.picker === pickGmail) {
                GmailConsentPrompt.picker = null
                GmailConsentPrompt.consent = null
            }
        })
        model.attach()


        fullyDrawnReporter.addOnReportDrawnListener(model::contentShown)

        if (savedInstanceState == null && !dropboxRedirect(intent)) model.entries.receive(intent)
        setContent {

            val banners = remember { FailureBannerSlot<FailureBannerContent>() }


            ReportDrawnWhen { model.firstContentReady() }


            MindwtrTheme(if (model.loading) null else ThemeChoice.current) { AppLockGate(model) { CompositionLocalProvider(LocalFailureBanners provides banners) { with(model) {
                val theme = LocalTheme.current
                val c = theme.colors
                LaunchedEffect(c.bg, theme.isDark) { window.applySystemBars(c.bg.toArgb(), theme.isDark) }

                LaunchedEffect(entries.head, entries.blocked) { entries.pump() }

                LaunchedEffect(loading) {
                    if (!loading && askNotifications()) notificationPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS)
                }
                LaunchedEffect(leaveApp) { if (leaveApp) { leftApp(); moveTaskToBack(true) } }
                val modal = captureModal.open
                val open = editor
                val flow = processing?.takeUnless { it.hidden }
                val searching = search
                val listed = menu.screen


                Column(Modifier.fillMaxSize().then(if (Workspace.sandbox) Modifier.sandboxTop() else Modifier)) {
                    SandboxBanner(model)
                    Box(Modifier.weight(1f)) {
                        if (modal != null && writable) CaptureModalScreen(model, modal)
                        else if (open != null && writable) Box(Modifier.fillMaxSize()) {
                            TaskEditorScreen(model, open)

                            ToastCard(model, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().imePadding().padding(bottom = 16.dp))
                        }
                        else if (flow != null && writable) ProcessInboxScreen(model, flow)
                        else if (searching != null && writable) SearchScreen(model, searching)
                        else if (listed != null && writable) MenuScreenHost(model, listed)
                        else Column(

                            Modifier.fillMaxSize().background(if (screen == Screen.Projects && openProjectId != null) c.cardBg else c.bg).windowInsetsPadding(WindowInsets.systemBars.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
                                .semantics { testTagsAsResourceId = true },
                        ) {
                            if (loading) {

                                if (slowStart) CircularProgressIndicator(Modifier.padding(24.dp))
                            } else if (!writable) {

                                Text(error.orEmpty(), color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("boot-failure").padding(24.dp))
                            } else {
                                val adaptive = rememberAdaptiveWindow()
                                val hazeState = rememberHazeState()
                                val railed = adaptive.isExpanded
                                val navigation = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
                                val sheetFrame = moreSheetFrame(adaptive, tabBarHeight(navigation).value)?.let { it.copy(left = it.left - adaptive.insets.left) }
                                Box(Modifier.weight(1f)) {
                                    val quick = screen == Screen.Projects && menu.quickView != "projects"
                                    val projectOpen = screen == Screen.Projects && openProjectId != null && !quick
                                    Row(Modifier.fillMaxSize()) {
                                        if (railed && !projectOpen) TabRail(model, adaptive)
                                        Column(Modifier.weight(1f)) {
                                            // Inbox and Focus fold search into their own title rows, so they need no bar above them.
                                            if (!projectOpen && screen != Screen.Inbox && screen != Screen.Focus) TopBar(model, t(if (screen == Screen.Projects) menu.quickLabel else screen.label))

                                            error?.let { message ->
                                                FailureBanner(message) {
                                                    if (failedAction == null) RetryButton({ refresh() }, !busy, "read-retry")
                                                    else OwedRetry(model)
                                                }
                                            }
                                            Box(Modifier.weight(1f)) {
                                                // The dock floats over the list: content runs underneath and shows through the frost glass.
                                                val docked = !railed && !projectOpen
                                                val dockInset = if (docked) tabBarHeight(navigation) else 0.dp
                                                Box(Modifier.fillMaxSize()) {

                                                    Box(Modifier.fillMaxSize().hazeSource(hazeState).background(c.bg)
                                                        .then(if (quick) Modifier.padding(bottom = dockInset) else Modifier).then(if (tabContentNeedsNavigationBarPadding(railed, projectOpen)) Modifier.navigationBarsPadding() else Modifier).clipToBounds()) {
                                                        CompositionLocalProvider(LocalDockInset provides if (quick) 0.dp else dockInset) {
                                                            when (screen) {
                                                                Screen.Inbox -> InboxList(model, Modifier.fillMaxSize())
                                                                Screen.Focus -> FocusList(model, Modifier.fillMaxSize())
                                                                Screen.Projects -> if (quick) QuickList(model, Modifier.fillMaxSize()) else ProjectsTab(model, Modifier.fillMaxSize())
                                                            }
                                                        }

                                                        if (menu.sheet && !railed) {
                                                            // Keep the last destination tappable above the floating dock.
                                                            Box(Modifier.fillMaxSize().padding(bottom = if (quick || sheetFrame != null) 0.dp else dockInset)) {
                                                                CompositionLocalProvider(LocalMoreSheetFrame provides sheetFrame) { MoreSheet(model) }
                                                            }
                                                        }
                                                    }
                                                    if (docked) Box(Modifier.align(Alignment.BottomStart).then(adaptive.foregroundFrame.takeIf { adaptive.activeFeature?.vertical == true }
                                                        ?.let { pane -> Modifier.absolutePadding(left = (pane.x - adaptive.insets.left).dp).width(pane.width.dp) } ?: Modifier)) { TabBar(model, hazeState) }
                                                }

                                                Box(Modifier.fillMaxSize().navigationBarsPadding()) {

                                                    if (capture == null && !railed) ToastCard(model, Modifier.align(Alignment.BottomCenter).padding(bottom = tabToastBottomAboveNavigationBar(projectOpen)))
                                                    capture?.let { CapturePopup(model, it) }
                                                    if (areaSheet) AreaSheet(model)

                                                    if (quick || screen == Screen.Inbox) MenuDialogs(model)
                                                    if (screen == Screen.Focus) FocusDialogs(model)
                                                    if (quick && menu.list == "calendar") CalendarSheets(model)
                                                    StatusMenu(model)
                                                }
                                            }
                                        }
                                    }
                                    if (menu.sheet && railed) CompositionLocalProvider(LocalMoreSheetFrame provides sheetFrame) { MoreSheet(model) }
                                    if (capture == null && railed) Box(Modifier.fillMaxSize().navigationBarsPadding()) {
                                        ToastCard(model, Modifier.align(Alignment.BottomCenter).padding(bottom = tabToastBottomAboveNavigationBar(railed)))
                                    }
                                }
                            }
                        }
                    }
                }

                FailureBannerHost(banners)

                LinkCopyAlert()

                if (writable && screen == Screen.Focus && modal == null && open == null && flow == null && searching == null && listed == null) PomodoroPicker(model)

                if (writable) AttachmentOverlays(model)

                if (writable && openProjectId != null && projectDetails.projectId == openProjectId) ProjectDetailsDialogs(model)

                if (writable && screen == Screen.Projects && openProjectId != null && menu.screen == null && menu.projectBulk != null && menu.projectShown) MenuDialogs(model)

                if (writable) NextActionPrompt(model)

                if (writable && screen == Screen.Projects && openProjectId == null) ProjectListOverlays(model)

                if (writable) newArea?.let { NewAreaSheet(model, it) }

                if (writable) CompletedAtFlow(model)

                if (writable) StartupPromptOverlays(model)

                if (writable) SandboxEntryConfirmation(model)

                SandboxSwitchingOverlay(model)
            } } } }
        }
    }


    override fun onResume() {
        super.onResume()
        model.appState("active")
        DropboxAuthorization.current?.resumed()
    }


    override fun onPause() {
        super.onPause()
        if (!isChangingConfigurations) model.appState("background")
        DropboxAuthorization.current?.left()
    }


    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (!dropboxRedirect(intent)) model.entries.receive(intent)
    }


    private fun dropboxRedirect(intent: Intent) = intent.action == Intent.ACTION_VIEW && DropboxAuthorization.current?.redirected(intent.dataString) == true
}


fun Modifier.hairline(color: Color, top: Boolean) = drawBehind {

    drawRect(color, Offset(0f, if (top) 0f else size.height - 1f), Size(size.width, 1f))
}


fun Modifier.bottomBorder(color: Color) = drawBehind {
    val width = 1.dp.toPx()
    drawRect(color, Offset(0f, size.height - width), Size(size.width, width))
}


@Composable
private fun TopBar(model: InboxViewModel, title: String) {
    val c = LocalTheme.current.colors
    // The shared tab header, as on Focus and Inbox: the large title at 16dp, then the area lens and the tool capsule.
    Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).background(c.bg)
        .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal)).padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        // Inbox and Focus carry their own large heading, so the bar stays a quiet utility strip there.
        val titled = model.screen != Screen.Inbox && model.screen != Screen.Focus
        Box(Modifier.weight(1f)) {
            if (titled) Text(title, style = pageTitleStyle, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.semantics { heading() })
        }
        // Inbox stays global and has its own area chips, so the area lens lives on the other tabs.
        if (model.screen != Screen.Inbox) AreaTrigger(model, compact = true)
        ToolCapsule { HeaderButton(Lucide.Search, t("search.title"), false, null, model.failedAction == null) { model.openSearch() } }
    }
}


@Composable
fun HeaderCircleButton(icon: ImageVector, label: String, enabled: Boolean = true, onClick: () -> Unit) {
    val c = LocalTheme.current.colors
    Box(Modifier.size(48.dp).clickable(enabled = enabled, role = Role.Button, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center) {
        Box(Modifier.size(38.dp).clip(CircleShape).background(c.filterBg), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = c.text, modifier = Modifier.size(19.dp))
        }
    }
}


class FailureBannerSlot<T> {
    private val entries = mutableStateListOf<T>()
    val shown: T? get() = entries.lastOrNull()

    fun put(entry: T): () -> Unit {
        entries.add(entry)
        return { entries.removeAll { it === entry } }
    }
}


class FailureBannerContent(message: String, action: @Composable RowScope.() -> Unit) {
    var message by mutableStateOf(message)
    var action by mutableStateOf(action)
}

val LocalFailureBanners = staticCompositionLocalOf<FailureBannerSlot<FailureBannerContent>?> { null }


@Composable
fun FailureBanner(message: String, action: @Composable RowScope.() -> Unit) {
    val slot = LocalFailureBanners.current ?: return FailureBannerCard(message, action)
    val content = remember { FailureBannerContent(message, action) }
    SideEffect { content.message = message; content.action = action }
    DisposableEffect(slot, content) { val remove = slot.put(content); onDispose(remove) }
}


@Composable
fun FailureBannerHost(slot: FailureBannerSlot<FailureBannerContent>) {
    val shown = slot.shown ?: return
    Box(Modifier.fillMaxWidth().zIndex(100f).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top))
        .semantics { testTagsAsResourceId = true; isTraversalGroup = true; traversalIndex = -1f }) {
        FailureBannerCard(shown.message, shown.action)
    }
}

@Composable
private fun FailureBannerCard(message: String, action: @Composable RowScope.() -> Unit) {
    val c = LocalTheme.current.colors

    val shape = Corners.floatingShape
    Row(
        Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 8.dp)
            .shadow(8.dp, shape).clip(shape).background(c.cardBg).rnBorder(1.dp, c.danger, shape)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Lucide.TriangleAlert, null, tint = c.danger, modifier = Modifier.size(20.dp))
        Text(message, style = rnText(14, 400, 19), color = c.text,
            modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Assertive })
        action()
    }
}


@Composable
fun RetryButton(onClick: () -> Unit, enabled: Boolean, tag: String? = null) {
    val theme = LocalTheme.current
    val c = theme.colors
    val shape = Corners.controlShape
    val press = remember { MutableInteractionSource() }
    val pressed by press.collectIsPressedAsState()
    Box(Modifier.fade(if (!enabled) 0.65f else if (pressed) 0.82f else 1f).heightIn(min = 40.dp).clip(shape).background(c.tint)
        .clickable(press, null, enabled = enabled, role = Role.Button, onClick = onClick)
        .then(if (tag != null) Modifier.testTag(tag) else Modifier).padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
        Text(t("common.retry"), style = rnText(14, 600), color = theme.onAction)
    }
}


@Composable
fun OwedRetry(model: InboxViewModel) {
    if (model.failedAction != null) RetryButton(model::retryOwed, !model.busy, "owed-retry")
}


@Composable
private fun tabToastBottomAboveNavigationBar(noTabBar: Boolean): Dp {
    val navigation = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
    return (if (noTabBar) rnToastBottom(navigation) else rnTabToastBottom(navigation)) - navigation
}

internal fun tabContentNeedsNavigationBarPadding(railed: Boolean, projectOpen: Boolean): Boolean = railed && !projectOpen

internal fun tabBarHeight(navigation: Dp): Dp = 66.dp + if (navigation >= 20.dp) navigation - 12.dp else 0.dp

internal fun rnTabToastBottom(navigation: Dp): Dp = tabBarHeight(navigation) + 12.dp

private fun quickIcon(quick: String) = when (quick) { "review" -> Lucide.ClipboardCheck; "contexts" -> Lucide.Circle; "calendar" -> Lucide.Calendar; else -> Lucide.Folder }

@Composable
private fun TabBar(model: InboxViewModel, hazeState: HazeState) {
    val theme = LocalTheme.current
    val c = theme.colors
    val quick = model.menu.quickView

    val navigation = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
    val inset = if (navigation >= 20.dp) navigation - 12.dp else 0.dp
    val shape = Corners.floatingShape
    val glass = HazeStyle(backgroundColor = c.bg, tint = HazeTint(theme.glass), blurRadius = 24.dp, noiseFactor = 0f, fallbackTint = HazeTint(theme.glassFallback))
    // A floating frost-glass dock: the list scrolls underneath, every tab labelled, the open one washed.
    Box(Modifier.fillMaxWidth().height(66.dp + inset).padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = inset + 6.dp)) {
        CompositionLocalProvider(LocalDock provides true) {
            Row(Modifier.fillMaxSize().shadow(12.dp, shape, ambientColor = Color.Black.copy(alpha = 0.10f), spotColor = Color.Black.copy(alpha = 0.14f))
                .clip(shape).hazeEffect(hazeState, glass).rnBorder(1.dp, theme.glassBorder, shape).padding(horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                // Two equal halves keep capture centred.
                Row(Modifier.weight(2f).fillMaxHeight(), verticalAlignment = Alignment.CenterVertically) {
                    TabItem(model, Screen.Focus, Lucide.Target)
                    TabItem(model, Screen.Inbox, Lucide.Inbox)
                }
                CaptureButton(model)
                Row(Modifier.weight(2f).fillMaxHeight(), verticalAlignment = Alignment.CenterVertically) {
                    TabItem(model, Screen.Projects, quickIcon(quick), model.menu.quickLabel)
                    MenuTab(model)
                }
            }
        }
    }
}


internal val LocalDock = staticCompositionLocalOf { false }

/** Height of the floating dock over the tab content; scrolling lists pad their end by it so the last row clears the glass. */
internal val LocalDockInset = staticCompositionLocalOf { 0.dp }


/** One dock slot: icon over its label, always both, the open tab's icon sitting in a tinted pill. */
@Composable
internal fun RowScope.DockSlot(active: Boolean, label: String, onClick: () -> Unit, icon: @Composable (Color) -> Unit) {
    val theme = LocalTheme.current
    val c = theme.colors
    val color = if (active) c.tabIconSelected else c.tabIconDefault
    val press = remember { MutableInteractionSource() }
    val pressed by press.collectIsPressedAsState()
    Column(Modifier.weight(1f).fillMaxHeight().fade(if (pressed) 0.4f else 1f).selectable(active, press, null, role = Role.Tab, onClick = onClick)
        .semantics { contentDescription = label }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Box(Modifier.height(28.dp).width(48.dp).clip(Corners.controlShape).background(if (active) theme.tintWash else Color.Transparent),
            contentAlignment = Alignment.Center) { icon(color) }
        // Capped at the compact scale so a five-slot dock never cuts a label short at large text sizes.
        Text(label, style = rnText(11, if (active) 600 else 500, 13).compact(), color = color, maxLines = 1, softWrap = false,
            modifier = Modifier.padding(top = 2.dp).clearAndSetSemantics { })
    }
}


@Composable
private fun TabRail(model: InboxViewModel, adaptive: AdaptiveWindow) {
    val c = LocalTheme.current.colors
    val navigation = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
    val pane = adaptive.navigationFrame.takeIf { adaptive.activeFeature?.vertical == false }
    Column(Modifier.width(adaptive.navigationWidth.dp)
        .then(pane?.let { Modifier.padding(top = (it.y - adaptive.insets.top).dp).height(it.height.dp) } ?: Modifier.fillMaxHeight())
        .background(c.cardBg).railEdge(c.border).padding(start = 8.dp, end = 8.dp, bottom = 16.dp + if (pane == null) navigation else 0.dp)
        .testTag("tab-rail"), verticalArrangement = Arrangement.Bottom) {
        RailSlot(2.dp) { TabItem(model, Screen.Focus, Lucide.Target) }
        RailSlot(2.dp) { TabItem(model, Screen.Inbox, Lucide.Inbox) }
        RailSlot(6.dp) { CaptureButton(model) }
        RailSlot(2.dp) { TabItem(model, Screen.Projects, quickIcon(model.menu.quickView), model.menu.quickLabel) }
        RailSlot(2.dp) { MenuTab(model) }
    }
}


@Composable
private fun RailSlot(barLift: Dp, item: @Composable RowScope.() -> Unit) {
    Row(Modifier.fillMaxWidth().height(64.dp).offset(y = barLift), verticalAlignment = Alignment.CenterVertically, content = item)
}


private fun Modifier.railEdge(color: Color) = drawBehind {
    drawRect(color, Offset(if (layoutDirection == LayoutDirection.Ltr) size.width - 1f else 0f, 0f), Size(1f, size.height))
}


@Composable
private fun RowScope.TabItem(model: InboxViewModel, tab: Screen, icon: ImageVector, label: String = tab.label) = with(model) {
    val c = LocalTheme.current.colors
    val active = screen == tab && !menu.sheet
    val color = if (active) c.tabIconSelected else c.tabIconDefault
    if (LocalDock.current) {
        DockSlot(active, t(label), { menu.closeSheet(); if (tab == Screen.Focus) menu.focusControls.openMainFocus(); show(tab) }) {
            Icon(icon, null, tint = it, modifier = Modifier.size(22.dp))
        }
        return@with
    }
    Column(
        Modifier.weight(1f).fillMaxHeight().rnTabPress(active) { menu.closeSheet(); if (tab == Screen.Focus) menu.focusControls.openMainFocus(); show(tab) },
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        Icon(icon, null, tint = color, modifier = Modifier.size(if (active) 26.dp else 24.dp).fade(if (active) 1f else RN_TAB_ICON_IDLE))
        Text(t(label), style = rnText(10, if (active) 700 else 600, 12), color = color, maxLines = 1,
            overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
    }
}


@Composable
internal fun Modifier.rnTabPress(selected: Boolean, onClick: () -> Unit): Modifier {
    val press = remember { MutableInteractionSource() }
    val pressed by press.collectIsPressedAsState()
    return offset(y = (-2).dp).fade(if (pressed) 0.2f else 1f).selectable(selected, press, null, role = Role.Tab, onClick = onClick)
        .focusHoverHighlight(press, Corners.controlShape)
}


internal const val RN_TAB_ICON_IDLE = 0.64f


@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun RowScope.CaptureButton(model: InboxViewModel) {
    val theme = LocalTheme.current
    val dock = LocalDock.current
    val shape = if (dock) CircleShape else RoundedCornerShape(theme.captureRadius)

    val label = t(if (model.voice.defaultAudio) "quickAdd.audioCaptureLabel" else "nav.addTask")
    Box(

        Modifier.weight(1f).fillMaxHeight().combinedClickable(role = Role.Button,
            onLongClick = { model.menu.closeSheet(); model.openCapture(AutoRecord.OPPOSITE) }) { model.menu.closeSheet(); model.openCapture(AutoRecord.DEFAULT) }
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.offset(y = if (dock) 0.dp else (-6).dp).size(if (dock) 44.dp else 48.dp, if (dock) 44.dp else 38.dp).shadow(if (dock) 0.dp else 3.dp, shape).clip(shape).background(theme.colors.tint),
            contentAlignment = Alignment.Center) {
            Icon(Lucide.Plus, null, tint = theme.colors.onTint, modifier = Modifier.size(28.dp))
        }
    }
}


@Composable
fun PillButton(label: String, filled: Boolean = false, onClick: () -> Unit, enabled: Boolean, description: String? = null) {
    val c = LocalTheme.current.colors
    Box(
        Modifier.fade(if (enabled) 1f else 0.5f).widthIn(min = if (filled) 104.dp else 0.dp).heightIn(min = if (filled) 48.dp else 40.dp).clip(Corners.controlShape)
            .then(if (filled) Modifier.background(c.tint) else Modifier.rnBorder(1.dp, c.text, Corners.controlShape))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .then(if (description != null) Modifier.semantics { contentDescription = description } else Modifier)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = rnText(if (filled) 15 else 13, 700), color = if (filled) c.onTint else c.text)
    }
}


@Composable
fun EmptyState(message: String, hint: String?, action: String? = null, onAction: () -> Unit = {}) {
    val c = LocalTheme.current.colors
    val shape = Corners.controlShape
    Column(
        Modifier.fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 36.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(message, style = rnText(15, 600), color = c.text, textAlign = TextAlign.Center,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        hint?.let { Text(it, style = rnText(13, 400), color = c.secondaryText, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 8.dp)) }
        action?.let { Box(Modifier.padding(top = 16.dp)) { PillButton(it, onClick = onAction, enabled = true) } }
    }
}


@Composable
fun SectionTitle(title: String, count: Int?, modifier: Modifier = Modifier, note: String? = null, trailing: @Composable () -> Unit = {}) {
    val c = LocalTheme.current.colors
    val spoken = listOfNotNull(title, note, count?.toString()).joinToString(" · ")
    Row(modifier.clearAndSetSemantics { text = AnnotatedString(spoken); heading() }, verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = sectionLabelStyle, color = c.secondaryText, maxLines = 2,
            overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))

        note?.let { Text(it, style = rnText(11, 600), color = c.secondaryText, modifier = Modifier.padding(start = 8.dp)) }
        count?.let { Text(it.toString(), style = rnText(13, 400), color = c.secondaryText, modifier = Modifier.padding(start = 10.dp)) }
        Spacer(Modifier.weight(1f))
        trailing()
    }
}

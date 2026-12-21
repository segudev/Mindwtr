package tech.dongdongbh.mindwtr.pilot

import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.inset
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject
import kotlin.math.roundToInt


@Immutable
data class ThemeColors(
    val bg: Color, val cardBg: Color, val taskItemBg: Color, val text: Color, val secondaryText: Color, val icon: Color,
    val border: Color, val tint: Color, val onTint: Color, val tabIconDefault: Color, val tabIconSelected: Color,
    val inputBg: Color, val danger: Color, val success: Color, val warning: Color, val filterBg: Color,
)


private fun rgb(hex: String): Color {
    require(hex.length == 7 && hex[0] == '#') { "Unsupported color $hex" }
    return Color(0xFF000000 or hex.substring(1).toLong(16))
}

private fun rgba(red: Int, green: Int, blue: Int, alpha: Float) = Color(red, green, blue, (alpha * 255).roundToInt())


private fun palette(vararg hex: String): ThemeColors = hex.map(::rgb).let { c ->
    ThemeColors(c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7], c[8], c[9], c[10], c[11], c[12], c[13], c[14], c[15])
}

// One fixed design system: "Ink". Neutral grays, no brand hue. The accent (tint) is the ink itself,
// so selection and active state read through contrast, not color. Only danger/warning/success carry a hue.
private val LIGHT = palette("#FAFAFA", "#FFFFFF", "#FAFAFA", "#171717", "#525252", "#525252", "#EBEBEB", "#262626",
    "#FAFAFA", "#767676", "#171717", "#F2F2F2", "#B4524A", "#4F7A5E", "#8A6630", "#F0F0F0")
private val DARK = palette("#0C0C0C", "#161616", "#0C0C0C", "#EDEDED", "#A3A3A3", "#A3A3A3", "#1F1F1F", "#E5E5E5",
    "#0C0C0C", "#858585", "#EDEDED", "#161616", "#D9857C", "#8DB59A", "#C9A36B", "#1A1A1A")

private val TERTIARY_LIGHT = rgb("#767676")
private val TERTIARY_DARK = rgb("#858585")
private val STRONG_LINE_LIGHT = rgb("#D9D9D9")
private val STRONG_LINE_DARK = rgb("#2E2E2E")


object ThemeChoice {
    class Reply(val mode: String, val preset: String, val material: Boolean, val scheme: String?,
                val statusLight: Map<String, StatusColors>, val statusDark: Map<String, StatusColors>, val priority: Map<String, Color>)


    var current by mutableStateOf<Reply?>(null)
        private set

    private fun palette(json: JSONObject): Map<String, StatusColors> = json.keys().asSequence().associateWith { status ->
        json.getJSONObject(status).let { StatusColors(coreColor(it.getString("bg")), coreColor(it.getString("text")), coreColor(it.getString("border"))) }
    }

    fun load(json: JSONObject) {
        val status = json.getJSONObject("status")
        val priority = json.getJSONObject("priority")
        current = Reply(
            json.getString("mode"), json.getString("preset"), json.getBoolean("material"), if (json.isNull("scheme")) null else json.getString("scheme"),
            palette(status.getJSONObject("light")), palette(status.getJSONObject("dark")),
            priority.keys().asSequence().associateWith { rgb(priority.getString(it)) },
        )
    }
}


@Immutable
data class StatusColors(val bg: Color, val text: Color, val border: Color)


fun coreColorOrNull(hex: String?): Color? {
    val digits = hex?.takeIf { it.startsWith("#") }?.substring(1) ?: return null
    if (digits.any { it.digitToIntOrNull(16) == null }) return null
    return when (digits.length) {
        3 -> Color(0xFF000000 or digits.map { "$it$it" }.joinToString("").toLong(16))
        6 -> Color(0xFF000000 or digits.toLong(16))
        8 -> Color((digits.substring(6).toLong(16) shl 24) or digits.substring(0, 6).toLong(16))
        else -> null
    }
}

private fun coreColor(hex: String): Color = requireNotNull(coreColorOrNull(hex)) { "Unsupported color $hex" }


private const val THUMB_IMAGE = 250f / 255f


@Immutable
class RnSwitchProps(val trackOff: Color, val trackOn: Color, val thumbOff: Color? = null, val thumbOn: Color? = null)


@Immutable
class MindwtrTheme(val colors: ThemeColors, val isDark: Boolean, val isMaterial: Boolean, private val statuses: Map<String, StatusColors>, private val priorities: Map<String, Color>,
                   val isEink: Boolean = false, focusTintAlpha: Float = 0.10f, val preset: String? = null) {

    fun identityColorOrNull(hex: String?): Color? = coreColorOrNull(hex)?.let(::einkSafe)

    fun einkSafe(color: Color): Color = if (isEink) Color.Black else color

    fun status(value: String): StatusColors = statuses[value] ?: StatusColors(colors.filterBg, colors.secondaryText, colors.border)

    fun priority(value: String?): Color? = value?.let(priorities::get)

    // Flat rows, one control radius, twice that for floating surfaces. See Corners.
    val rowRadius = 0.dp
    val captureRadius = Corners.control

    val tertiaryText = if (isDark) TERTIARY_DARK else TERTIARY_LIGHT
    val strongLine = if (isDark) STRONG_LINE_DARK else STRONG_LINE_LIGHT

    // Frost glass for surfaces that float above content (nav bar, menus, bulk bars).
    val glass = if (isDark) rgba(22, 22, 22, 0.62f) else rgba(250, 250, 250, 0.70f)
    val glassFallback = if (isDark) rgba(22, 22, 22, 0.94f) else rgba(250, 250, 250, 0.95f)
    val glassBorder = if (isDark) rgba(255, 255, 255, 0.08f) else rgba(0, 0, 0, 0.08f)

    val star = colors.warning
    val attention = colors.warning

    val context = colors.secondaryText
    val tag = colors.secondaryText
    val metaAmber = colors.warning

    val projectWaiting = colors.warning
    val projectSomeday = tertiaryText

    val onAction = colors.onTint

    fun onActionSurface(fill: Color): Color = if (fill.luminance() > 0.42f) rgb("#0C0C0C") else rgb("#FAFAFA")

    val transparent = rgba(0, 0, 0, 0f)

    val scrim = rgba(0, 0, 0, 0.35f)

    val menuScrim = rgba(0, 0, 0, 0.5f)

    val pickerScrim = rgba(0, 0, 0, 0.45f)

    val divider = colors.border


    val filledBg = colors.tint
    val filledText = colors.onTint

    val processWash = colors.tint.copy(alpha = 0.08f)

    val starWash = star.copy(alpha = 0x22 / 255f)
    val dangerWash = colors.danger.copy(alpha = 0x1A / 255f)
    val tintTrack = colors.tint.copy(alpha = 0.30f)


    private val inkSwitch = RnSwitchProps(strongLine, colors.tint, if (isDark) rgb("#A3A3A3") else rgb("#FFFFFF"), colors.onTint)

    val settingsSwitch = inkSwitch

    val generalSwitch = inkSwitch

    val referenceSwitch = inkSwitch


    fun switchThumb(on: Boolean, enabled: Boolean, systemDark: Boolean): Color = when {
        !enabled -> tertiaryText
        on -> colors.onTint
        else -> if (isDark) rgb("#A3A3A3") else rgb("#FFFFFF")
    }


    fun switchThumbShade(color: Color): Color =
        Color(red = color.red * THUMB_IMAGE, green = color.green * THUMB_IMAGE, blue = color.blue * THUMB_IMAGE, alpha = color.alpha)

    val focusRowBg = if (isEink) colors.taskItemBg else colors.tint.copy(alpha = focusTintAlpha).compositeOver(colors.taskItemBg)
    val focusRowBorderWidth = if (isEink) 2.dp else 1.dp

    val availableBg = wash(colors.tint, 0.04f, 0.06f)
    val availableBorder = colors.border

    val sheetScrim = rgba(0, 0, 0, 0.36f)
    val overflowScrim = rgba(0, 0, 0, 0.28f)

    val tintWash = colors.tint.copy(alpha = 0.08f)

    val waitingStat = colors.warning
    val somedayStat = tertiaryText
    val gray = tertiaryText

    val restoreAction = colors.text
    val deleteAction = colors.danger

    val trashRestore = colors.success

    val chipBadge = if (isDark) rgba(255, 255, 255, 0.10f) else rgba(0, 0, 0, 0.06f)

    val reviewProgress = colors.text
    val railCurrent = colors.tint.copy(alpha = 0.08f)
    val railDone = colors.success.copy(alpha = 0x1A / 255f)
    val railDoneBorder = colors.success.copy(alpha = 0x66 / 255f)

    val promptScrim = rgba(0, 0, 0, 0.5f)

    fun tone(value: String?): Color? = when (value) { "success" -> colors.success; "warning" -> colors.warning; "danger" -> colors.danger; else -> null }

    fun wash(color: Color, light: Float, dark: Float): Color = color.copy(alpha = if (isDark) dark else light)


    val manageButton = colors.text
    val swatchBorder = if (isDark) colors.border else rgba(0, 0, 0, 0.12f)
    val swatchSelected = colors.text
    val settingsScrim = rgba(0, 0, 0, 0.4f)

    val settingsLink = colors.text

    val exportAction = colors.text

    val feedbackScrim = rgba(0, 0, 0, 0.42f)

    val analyticsSwitch = inkSwitch

    val feedbackSwitch = inkSwitch
    val settingsCheck = colors.text

    val captureSave = colors.tint
    val nowLine = colors.danger
    val blockText = onActionSurface(colors.tint)
    val composerScrim = rgba(0, 0, 0, 0.55f)

    val alertScrim = rgba(0, 0, 0, 0.58f)

    val announcementScrim = rgba(0, 0, 0, 0.42f)

    val onboardingScrim = rgba(0, 0, 0, 0.68f)

    fun calendarTone(value: String?, source: Color? = null): Color? = when (value) {
        "tint" -> colors.tint; "danger" -> colors.danger; "secondary" -> colors.secondaryText; "text" -> colors.text; "input" -> colors.inputBg
        "source" -> source ?: colors.secondaryText; else -> null
    }

    fun columnTone(value: String): Color = when (value) {
        "tint" -> colors.tint; "warning" -> colors.warning; "secondaryText" -> colors.secondaryText; "success" -> colors.success; else -> colors.text
    }
}


fun Modifier.fade(alpha: Float): Modifier = graphicsLayer { this.alpha = alpha }


internal val ICON_MASK = rgb("#000000")


// The stored theme only decides light or dark now; every former preset and Material variant maps onto Ink.
fun mindwtrTheme(reply: ThemeChoice.Reply?, systemDark: Boolean): MindwtrTheme {
    val dark = reply?.scheme?.let { it == "dark" } ?: systemDark
    val colors = if (dark) DARK else LIGHT
    return MindwtrTheme(colors, dark, false, inkStatuses(colors, dark), inkPriorities(colors, dark), focusTintAlpha = if (dark) 0.10f else 0.06f)
}

private fun inkStatuses(c: ThemeColors, dark: Boolean): Map<String, StatusColors> {
    val neutral = StatusColors(c.filterBg, c.secondaryText, c.border)
    return mapOf(
        "inbox" to neutral, "reference" to neutral, "archived" to neutral,
        "next" to StatusColors(c.filterBg, c.text, if (dark) STRONG_LINE_DARK else STRONG_LINE_LIGHT),
        "waiting" to StatusColors(c.warning.copy(alpha = 0.10f).compositeOver(c.bg), c.warning, c.warning.copy(alpha = 0.30f)),
        "someday" to StatusColors(c.filterBg, if (dark) TERTIARY_DARK else TERTIARY_LIGHT, c.border),
        "done" to StatusColors(c.success.copy(alpha = 0.10f).compositeOver(c.bg), c.success, c.success.copy(alpha = 0.30f)),
    )
}

private fun inkPriorities(c: ThemeColors, dark: Boolean): Map<String, Color> =
    mapOf("urgent" to c.danger, "high" to c.warning, "medium" to c.secondaryText, "low" to if (dark) TERTIARY_DARK else TERTIARY_LIGHT)

val LocalTheme = staticCompositionLocalOf { mindwtrTheme(null, false) }


@Composable
fun MindwtrTheme(reply: ThemeChoice.Reply?, content: @Composable () -> Unit) {
    val theme = mindwtrTheme(reply, isSystemInDarkTheme())
    val c = theme.colors
    val base = if (theme.isDark) darkColorScheme() else lightColorScheme()
    val scheme = base.copy(
        primary = c.tint, onPrimary = c.onTint, primaryContainer = c.filterBg, onPrimaryContainer = c.text,
        secondaryContainer = c.filterBg, onSecondaryContainer = c.text,
        background = c.bg, onBackground = c.text, surface = c.cardBg, onSurface = c.text,
        surfaceVariant = c.inputBg, onSurfaceVariant = c.secondaryText, outline = c.border, outlineVariant = c.border,
        error = c.danger, surfaceContainerLowest = c.cardBg, surfaceContainerLow = c.cardBg, surfaceContainer = c.cardBg,
        surfaceContainerHigh = c.cardBg, surfaceContainerHighest = c.inputBg,
    )
    CompositionLocalProvider(LocalTheme provides theme) { MaterialTheme(colorScheme = scheme, content = content) }
}


fun Modifier.rnBorder(width: Dp, color: Color, shape: Shape): Modifier = border(width, color, shape).padding(width)

fun selectedOptionBorder(selected: Boolean): Dp = if (selected) 2.dp else 1.dp


@Composable
fun Modifier.focusHoverHighlight(source: InteractionSource, shape: Shape): Modifier {
    val focused by source.collectIsFocusedAsState()
    val hovered by source.collectIsHoveredAsState()
    val theme = LocalTheme.current
    return drawWithContent {
        if (hovered) drawOutline(shape.createOutline(size, layoutDirection, this), theme.tintWash)
        drawContent()
        if (focused) {
            val ring = 2.dp.toPx()
            inset(ring / 2) { drawOutline(shape.createOutline(size, layoutDirection, this), theme.colors.tint, style = Stroke(ring)) }
        }
    }
}


fun Modifier.rnBorderBottom(color: Color): Modifier = drawBehind {
    drawRect(color, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx()))
}.padding(bottom = 1.dp)


// A content group without a box: hairlines above and below, no fill, no corners.
@Composable
fun Modifier.flatCard(): Modifier = LocalTheme.current.colors.border.let { rnBorderTop(it).rnBorderBottom(it) }


fun Modifier.rnBorderTop(color: Color): Modifier = drawBehind {
    drawRect(color, Offset.Zero, Size(size.width, 1.dp.toPx()))
}.padding(top = 1.dp)


// Corner tokens. Controls (buttons, chips, inputs) use 6dp; surfaces that float above content use twice that.
object Corners {
    val control = 6.dp
    val floating = 12.dp
    val controlShape = RoundedCornerShape(control)
    val floatingShape = RoundedCornerShape(floating)
    val sheetShape = RoundedCornerShape(topStart = floating, topEnd = floating)
}


const val COMPACT_TEXT_MAX_SCALE = 1.2f


fun compactFontFactor(fontScale: Float, maxScale: Float = COMPACT_TEXT_MAX_SCALE): Float = if (fontScale <= maxScale) 1f else maxScale / fontScale


@Composable
fun TextStyle.compact(): TextStyle = compact(LocalDensity.current)

fun TextStyle.compact(density: Density): TextStyle {
    val factor = compactFontFactor(density.fontScale)
    val size = if (factor == 1f) fontSize else fontSize * factor
    val line = if (lineHeight.isSp) with(density) { (lineHeight.toDp().value / size.toDp().value).em } else lineHeight

    return copy(fontSize = size, lineHeight = line, lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None))
}


internal val editorTitleStyle = rnText(23, 600, 30, -0.45f)
internal val pageTitleStyle = rnText(30, 700, 38, -0.75f)
internal val sectionLabelStyle = rnText(15, 600, 21, -0.15f)
internal val taskTitleStyle = rnText(16, 450, 22, -0.1f)

// Geist for UI text, Geist Mono for counts, dates and durations. Missing scripts fall back to the system font.
val Geist = FontFamily(
    Font(R.font.geist_light, FontWeight.Light),
    Font(R.font.geist_regular, FontWeight.Normal),
    Font(R.font.geist_italic, FontWeight.Normal, FontStyle.Italic),
    Font(R.font.geist_medium, FontWeight.Medium),
    Font(R.font.geist_semibold, FontWeight.SemiBold),
    Font(R.font.geist_bold, FontWeight.Bold),
)

val GeistMono = FontFamily(
    Font(R.font.geist_mono_regular, FontWeight.Normal),
    Font(R.font.geist_mono_medium, FontWeight.Medium),
)

// The type scale was written for a heavier system font: Geist reads sleeker one step lighter at display weights.
internal fun inkWeight(weight: Int): Int = when {
    weight >= 800 -> 700
    weight >= 700 -> 600
    else -> weight
}

fun rnText(size: Int, weight: Int, lineHeight: Int? = null, letterSpacing: Float = 0f) = TextStyle(
    fontFamily = Geist, fontSize = size.sp, fontWeight = FontWeight(inkWeight(weight)),
    lineHeight = lineHeight?.sp ?: TextUnit.Unspecified, letterSpacing = letterSpacing.sp,

    lineHeightStyle = if (lineHeight == null) null else LineHeightStyle(LineHeightStyle.Alignment.Proportional, LineHeightStyle.Trim.None),
    platformStyle = if (lineHeight == null) PlatformTextStyle(includeFontPadding = true) else null,
)

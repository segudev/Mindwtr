package tech.dongdongbh.mindwtr.pilot

import android.graphics.Paint
import android.graphics.Bitmap
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextPainter
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.random.Random


internal enum class DoneEffect { Burst, Wave, Dust }

/** Deals every effect once before any returns, and never the same one twice in a row. */
internal class DoneDeck(private val random: Random = Random.Default) {
    private val left = ArrayDeque<DoneEffect>()
    private var last: DoneEffect? = null

    fun next(): DoneEffect {
        if (left.isEmpty()) {
            left += DoneEffect.entries.shuffled(random)
            if (left.first() == last) left += left.removeFirst()
        }
        return left.removeFirst().also { last = it }
    }
}

private val deck = DoneDeck()

private const val WAVE_START = 130f
private const val WAVE_STEP = 16f
private const val WAVE_HOP = 360f
private const val DUST_START = 250f
private const val DUST_SWEEP = 210f
private const val DUST_LIFE = 250f
private const val DUST_SHADES = 6

/** One run of an effect on one row. [clock] is in milliseconds. */
internal class DonePlay(val effect: DoneEffect) {
    var clock by mutableFloatStateOf(0f)
    var layout: TextLayoutResult? = null
    private var letters: List<Letter>? = null
    private var grains: Grains? = null

    fun length(): Float = when (effect) {
        DoneEffect.Burst -> 700f
        DoneEffect.Wave -> WAVE_START + WAVE_STEP * (layout?.layoutInput?.text?.length ?: 0) + WAVE_HOP
        DoneEffect.Dust -> DUST_START + DUST_SWEEP + DUST_LIFE
    }

    fun letters(text: TextLayoutResult) = letters ?: lettersOf(text).also { letters = it }
    fun grains(text: TextLayoutResult, step: Float) = grains ?: grainsOf(text, step).also { grains = it }

    /** The circle grows a little past its size, then settles. */
    fun pop(): Float {
        val t = (clock / 300f).coerceAtMost(1f) - 1f
        return 1f + 3.2f * t * t * t + 2.2f * t * t
    }

    /** What sits around the title fades while the title turns to dust. */
    fun around(): Float = if (effect == DoneEffect.Dust) 1f - ((clock - DUST_START) / DUST_SWEEP).coerceIn(0f, 1f) else 1f
}

/** Plays when [on] turns true while the row is shown, not when a ticked row comes back into view. */
@Composable
internal fun rememberDonePlay(id: String, on: Boolean, title: () -> TextLayoutResult?): DonePlay? {
    val before = remember(id) { booleanArrayOf(on) }
    var play by remember(id) { mutableStateOf<DonePlay?>(null) }
    val moves = motionOn()
    LaunchedEffect(id, on, moves) {
        val starts = on && !before[0] && moves
        before[0] = on
        play = null
        if (!starts) return@LaunchedEffect
        val next = DonePlay(deck.next()).also { it.layout = title() }
        play = next
        val length = next.length()
        animate(0f, length, animationSpec = tween(length.toInt(), easing = LinearEasing)) { value, _ -> next.clock = value }
    }
    return play
}


/** Drawn around the row's circle: rays for [DoneEffect.Burst], a ring for [DoneEffect.Wave]. */
internal fun Modifier.doneSpark(play: DonePlay?, ink: Color, star: Color, success: Color): Modifier =
    if (play == null || play.effect == DoneEffect.Dust) this else drawBehind {
        if (play.effect == DoneEffect.Wave) {
            val t = (play.clock - 60f) / 520f
            if (t <= 0f || t >= 1f) return@drawBehind
            val eased = 1f - (1f - t) * (1f - t)
            drawCircle(ink, (10f + 13f * eased).dp.toPx(), alpha = 0.8f * (1f - eased), style = Stroke(1.5.dp.toPx()))
            return@drawBehind
        }
        val t = (play.clock - 70f) / 620f
        if (t <= 0f || t >= 1f) return@drawBehind
        val out = (t * 2f).coerceAtMost(1f).let { 1f - (1f - it) * (1f - it) * (1f - it) }
        val size = if (t < 0.5f) 0.4f + 0.6f * out else 2f - 2f * t
        repeat(10) { index ->
            val angle = (index * 36 + 18) * PI.toFloat() / 180f
            val way = Offset(cos(angle), sin(angle))
            val color = when (index % 3) { 0 -> star; 1 -> ink; else -> success }
            if (index % 2 == 0) {
                val from = 10f + 6f * out
                drawLine(color, center + way * from.dp.toPx(), center + way * (from + 6f * size).dp.toPx(), 2.dp.toPx() * size, StrokeCap.Round)
            } else drawCircle(color, 2.dp.toPx() * size, center + way * (10f + 8f * out).dp.toPx())
        }
    }

/** Moves the letters of the title for [DoneEffect.Wave] and scatters them for [DoneEffect.Dust]. */
internal fun Modifier.doneTitle(play: DonePlay?, color: Color, rtl: Boolean): Modifier {
    val text = play?.layout
    if (text == null || play.effect == DoneEffect.Burst) return this
    return drawWithContent { if (play.effect == DoneEffect.Wave) drawWave(play, text, rtl) else drawDust(play, text, color, rtl) }
}


internal class Letter(val line: Int, val left: Float, val right: Float)

/** The letters in the order the eye sees them, left to right on each line. */
private fun lettersOf(text: TextLayoutResult): List<Letter> = (0 until text.lineCount).flatMap { line ->
    (text.getLineStart(line) until text.getLineEnd(line, visibleEnd = true)).map(text::getBoundingBox)
        .filter { it.width > 0f }.map { Letter(line, it.left, it.right) }.sortedBy { it.left }
}

internal fun waveLift(clock: Float, index: Int): Float {
    val t = (clock - WAVE_START - index * WAVE_STEP) / WAVE_HOP
    return if (t <= 0f || t >= 1f) 0f else sin(PI.toFloat() * t)
}

private fun ContentDrawScope.drawWave(play: DonePlay, text: TextLayoutResult, rtl: Boolean) {
    val letters = play.letters(text)
    val clock = play.clock
    if (letters.isEmpty() || clock <= WAVE_START || clock >= play.length()) return drawContent()
    val hop = 6.dp.toPx()
    var first = 0
    for ((line, row) in letters.groupBy { it.line }) {
        val top = text.getLineTop(line)
        val bottom = text.getLineBottom(line)
        fun slice(left: Float, right: Float, lift: Float) = translate(top = -hop * lift) {
            clipRect(left, top, right, bottom) { this@drawWave.drawContent() }
        }
        // Letters at rest are drawn together, so only the few in the air cost a draw each.
        var rest = 0f
        row.forEachIndexed { at, letter ->
            val lift = waveLift(clock, first + if (rtl) row.lastIndex - at else at)
            if (lift > 0f) {
                if (letter.left > rest) slice(rest, letter.left, 0f)
                slice(letter.left, letter.right, lift)
                rest = letter.right
            }
        }
        if (rest < size.width) slice(rest, size.width, 0f)
        first += row.size
    }
}


internal class Grains(val left: Float, val right: Float, val x: FloatArray, val y: FloatArray, val drift: FloatArray, val life: FloatArray) {
    val points = Array(DUST_SHADES) { FloatArray(x.size * 2) }
    val counts = IntArray(DUST_SHADES)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.SQUARE }
}

private fun grainsOf(text: TextLayoutResult, step: Float): Grains {
    val width = text.size.width.coerceAtLeast(1)
    val height = text.size.height.coerceAtLeast(1)
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    TextPainter.paint(Canvas(bitmap.asImageBitmap()), text)
    val pixels = IntArray(width * height).also { bitmap.getPixels(it, 0, width, 0, 0, width, height) }
    bitmap.recycle()
    val xs = ArrayList<Float>()
    val ys = ArrayList<Float>()
    var y = 0f
    while (y < height) {
        var x = 0f
        while (x < width) {
            if (pixels[y.toInt() * width + x.toInt()] ushr 24 > 90) { xs += x; ys += y }
            x += step
        }
        y += step
    }
    val lines = 0 until text.lineCount
    return Grains(lines.minOfOrNull(text::getLineLeft) ?: 0f, lines.maxOfOrNull(text::getLineRight) ?: 0f,
        xs.toFloatArray(), ys.toFloatArray(), FloatArray(xs.size) { Random.nextFloat() }, FloatArray(xs.size) { Random.nextFloat() })
}

private fun ContentDrawScope.drawDust(play: DonePlay, text: TextLayoutResult, color: Color, rtl: Boolean) {
    val clock = play.clock - DUST_START
    if (clock <= 0f) return drawContent()
    if (clock >= DUST_SWEEP + DUST_LIFE) return
    val grains = play.grains(text, 1.5.dp.toPx())
    val span = (grains.right - grains.left).coerceAtLeast(1f)
    val swept = span * (clock / DUST_SWEEP)
    if (clock < DUST_SWEEP) {
        if (rtl) clipRect(right = grains.right - swept) { this@drawDust.drawContent() }
        else clipRect(left = grains.left + swept) { this@drawDust.drawContent() }
    }
    grains.counts.fill(0)
    val dp = 1.dp.toPx()
    val way = if (rtl) -1f else 1f
    for (i in grains.x.indices) {
        val along = if (rtl) grains.right - grains.x[i] else grains.x[i] - grains.left
        val t = (clock - along / span * DUST_SWEEP) / (130f + 120f * grains.life[i])
        if (t < 0f || t >= 1f) continue
        val shade = (t * DUST_SHADES).toInt()
        val at = grains.counts[shade]
        grains.points[shade][at] = grains.x[i] + way * t * t * (14f + 26f * grains.life[i]) * dp
        grains.points[shade][at + 1] = grains.y[i] + (6f * t * t - t * (4f + 20f * grains.drift[i])) * dp
        grains.counts[shade] = at + 2
    }
    val canvas = drawContext.canvas.nativeCanvas
    for (shade in 0 until DUST_SHADES) {
        val fade = 1f - shade / DUST_SHADES.toFloat()
        grains.paint.color = color.copy(alpha = color.alpha * 0.8f * fade).toArgb()
        grains.paint.strokeWidth = (0.8f + 0.7f * fade) * dp
        canvas.drawPoints(grains.points[shade], 0, grains.counts[shade], grains.paint)
    }
}

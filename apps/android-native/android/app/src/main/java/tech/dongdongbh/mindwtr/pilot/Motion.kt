package tech.dongdongbh.mindwtr.pilot

import android.animation.ValueAnimator
import android.content.Context
import android.os.Build
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.TweenSpec
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection


internal object Motion {
    const val FAST = 120
    const val BASE = 170
    const val SLOW = 220
    const val LINGER = 1500L
    private val Ease = CubicBezierEasing(0.25f, 0.8f, 0.25f, 1f)

    fun <T> spec(duration: Int): TweenSpec<T> = tween(duration, easing = Ease)
}


@Composable
internal fun motionOn(): Boolean = !LocalTheme.current.isEink && animatorsOn(LocalContext.current)

private fun animatorsOn(context: Context): Boolean =
    if (Build.VERSION.SDK_INT >= 26) ValueAnimator.areAnimatorsEnabled()
    else Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f


@Composable
internal fun LazyItemScope.rowMotion(): Modifier =
    if (motionOn()) Modifier.animateItem(Motion.spec(Motion.BASE), Motion.spec(Motion.SLOW), Motion.spec(Motion.FAST)) else Modifier


@Composable
internal fun Modifier.foldMotion(): Modifier = if (motionOn()) animateContentSize(Motion.spec(Motion.SLOW)) else this


@Composable
internal fun rememberProgress(on: Boolean, duration: Int = Motion.BASE): () -> Float {
    val target = if (on) 1f else 0f
    var value by remember { mutableFloatStateOf(target) }
    var settled by remember { mutableFloatStateOf(target) }
    if (!motionOn()) return { target }
    if (settled != target) LaunchedEffect(target) {
        settled = Float.NaN
        animate(value, target, animationSpec = Motion.spec(duration)) { next, _ -> value = next }
        settled = target
    }
    return { value }
}


@Composable
internal fun FoldChevron(open: Boolean, tint: Color, size: Dp, modifier: Modifier = Modifier) {
    val turn = rememberProgress(!open)
    val quarter = if (LocalLayoutDirection.current == LayoutDirection.Rtl) 90f else -90f
    Icon(Lucide.ChevronDown, null, tint = tint, modifier = modifier.size(size).graphicsLayer { rotationZ = quarter * turn() })
}


internal enum class Haptic { Complete, Select, Threshold, Lift, Drop }

internal fun View.haptic(kind: Haptic) {
    val sdk = Build.VERSION.SDK_INT
    performHapticFeedback(when (kind) {
        Haptic.Complete -> if (sdk >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
        Haptic.Select -> HapticFeedbackConstants.LONG_PRESS
        Haptic.Threshold -> if (sdk >= 34) HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE else HapticFeedbackConstants.CLOCK_TICK
        Haptic.Lift -> if (sdk >= 34) HapticFeedbackConstants.DRAG_START else HapticFeedbackConstants.LONG_PRESS
        Haptic.Drop -> if (sdk >= 30) HapticFeedbackConstants.GESTURE_END else HapticFeedbackConstants.CLOCK_TICK
    })
}

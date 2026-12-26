package tech.dongdongbh.mindwtr.pilot

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.unit.Velocity
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class ListPullTest {
    @Test
    fun onlyUnconsumedDragsCanArmAnActionAndReversingCancelsIt() = runBlocking {
        var opened = 0
        var haptics = 0
        val pull = ListPull(60f, { haptics++ }) { opened++ }
        val drag = NestedScrollSource.UserInput
        val down = Offset(0f, 90f)
        assertEquals(Offset.Zero, pull.onPostScroll(down, Offset.Zero, drag))
        assertEquals(Offset.Zero, pull.onPostScroll(Offset.Zero, down, NestedScrollSource.SideEffect))
        assertEquals(Offset.Zero, pull.onPreScroll(-down, drag))
        pull.onPostScroll(Offset.Zero, down, drag)
        pull.onPreFling(Velocity.Zero)
        pull.onPostScroll(Offset.Zero, down, drag)
        pull.onPostScroll(Offset.Zero, down, drag)
        pull.onPreFling(Velocity.Zero)
        assertEquals(2, haptics)
        pull.onPostScroll(Offset.Zero, down, drag)
        assertEquals(Offset(0f, -90f), pull.onPreScroll(Offset(0f, -120f), drag))
        pull.onPreFling(Velocity.Zero)
        assertEquals(2, opened)
    }
}

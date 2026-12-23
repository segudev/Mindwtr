package tech.dongdongbh.mindwtr.pilot

import org.junit.Assert.assertEquals
import org.junit.Test

class RowSwipeTest {
    private fun offset(dragged: Float, right: Boolean = true, left: Boolean = true) = swipeOffset(dragged, 100f, right, left)

    @Test fun theRowFollowsTheFingerThenResists() {
        assertEquals(60f, offset(60f), 0f)
        assertEquals(-60f, offset(-60f), 0f)
        assertEquals(135f, offset(200f), 0.01f)
        assertEquals(-135f, offset(-200f), 0.01f)
    }

    @Test fun aSideWithoutAnActionDoesNotMove() {
        assertEquals(0f, offset(200f, right = false), 0f)
        assertEquals(0f, offset(-200f, left = false), 0f)
    }

    @Test fun onlyAFullSwipeRunsAndSlidingBackCancels() {
        assertEquals(0, swipeSide(offset(99f), 100f))
        assertEquals(1, swipeSide(offset(100f), 100f))
        assertEquals(-1, swipeSide(offset(-150f), 100f))
        assertEquals(0, swipeSide(offset(150f - 80f), 100f))
    }

    @Test fun aRowSwipeStartsOnlyOnItsLeadingPart() {
        assertEquals(listOf(true, true, false, false), listOf(0f, 500f, 600f, 990f).map { startsRowSwipe(it, 1000, rtl = false) })
        assertEquals(listOf(false, false, true, true), listOf(0f, 400f, 500f, 990f).map { startsRowSwipe(it, 1000, rtl = true) })
    }
}

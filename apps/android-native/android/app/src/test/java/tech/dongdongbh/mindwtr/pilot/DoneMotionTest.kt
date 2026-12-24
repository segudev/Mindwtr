package tech.dongdongbh.mindwtr.pilot

import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DoneMotionTest {
    @Test fun everyEffectPlaysBeforeOneReturnsAndNoneRepeats() {
        repeat(50) { seed ->
            val deck = DoneDeck(Random(seed))
            val dealt = List(30) { deck.next() }
            dealt.chunked(3).forEach { assertEquals(DoneEffect.entries.toSet(), it.toSet()) }
            dealt.zipWithNext().forEach { (one, next) -> assertNotEquals(one, next) }
        }
    }

    @Test fun lettersStartAndEndTheWaveAtRest() {
        assertEquals(0f, waveLift(0f, 0), 0f)
        assertTrue(waveLift(310f, 0) > 0.99f)
        assertEquals(0f, waveLift(310f, 20), 0f)
        assertEquals(0f, waveLift(490f, 0), 0f)
    }

    @Test fun theCircleSettlesAtItsSize() {
        val play = DonePlay(DoneEffect.Burst)
        assertEquals(0f, play.pop(), 0.001f)
        play.clock = 170f
        assertTrue(play.pop() > 1f)
        play.clock = 700f
        assertEquals(1f, play.pop(), 0f)
    }
}

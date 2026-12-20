package tech.dongdongbh.mindwtr.pilot

import java.util.GregorianCalendar
import org.junit.Assert.assertEquals
import org.junit.Test

class SchedulePickerTest {
    @Test fun mondayGoesToFollowingMondayAcrossYearBoundary() {
        val today = GregorianCalendar(2026, 11, 28)
        assertEquals(listOf("2026-12-28", "2026-12-29", "2027-01-04"), scheduleDays(today))
        assertEquals(28, today.get(GregorianCalendar.DAY_OF_MONTH))
    }

    @Test fun sundayHasTwoShortcutsPointingToMonday() {
        assertEquals(listOf("2026-03-29", "2026-03-30", "2026-03-30"), scheduleDays(GregorianCalendar(2026, 2, 29)))
    }
}

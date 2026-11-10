package ac.cn.tlaic.keeco.trusted

import android.icu.text.SimpleDateFormat
import android.icu.util.GregorianCalendar
import android.icu.util.TimeZone
import android.icu.util.ULocale
import java.util.Date
import java.util.Locale

/** QuickJS lacks Intl. Preserve the named IANA zone and use its rules at the requested instant. */
internal object PersonalWallTime {
    private val zones by lazy {
        TimeZone.getAvailableIDs().filterNot { it == "Etc/Unknown" }
            .associateBy { it.lowercase(Locale.ROOT) }
    }
    private val offsetPattern = Regex("""([+-])([01][0-9]|2[0-3])(?::?([0-5][0-9]))?""")

    private fun resolve(name: String): TimeZone? {
        // ICU otherwise maps an unknown identifier to GMT.
        zones[name.lowercase(Locale.ROOT)]?.let { return TimeZone.getTimeZone(it) }
        val offset = offsetPattern.matchEntire(name) ?: return null
        val (sign, hours, minutes) = offset.destructured
        val total = (hours.toInt() * 60 + (minutes.toIntOrNull() ?: 0)) * 60_000
        val offsetMillis = if (sign == "-") -total else total
        return TimeZone.getTimeZone("GMT$sign$hours:" + minutes.ifEmpty { "00" })
            .takeIf { it.rawOffset == offsetMillis }
    }

    fun at(name: String?, epochMs: Number?): String? {
        if (name == null || name.length !in 1..100 || epochMs == null) return null
        val millis = epochMs.toDouble()
        if (!millis.isFinite() || millis !in -8.64e15..8.64e15) return null
        val zone = resolve(name) ?: return null
        val calendar = GregorianCalendar(zone, ULocale.ROOT).apply {
            gregorianChange = Date(Long.MIN_VALUE)
        }
        return SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", ULocale.ROOT).apply {
            this.calendar = calendar
        }.format(Date(millis.toLong()))
    }
}

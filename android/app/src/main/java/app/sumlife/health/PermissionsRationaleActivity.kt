package app.sumlife.health

import android.os.Bundle
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import app.sumlife.R

/**
 * Required by Health Connect: explains which data Sumlife reads and why (shown from the
 * Health Connect permission screen and Android's privacy dashboard).
 */
class PermissionsRationaleActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        title = getString(R.string.health_rationale_title)
        val padding = (16 * resources.displayMetrics.density).toInt()
        val text = TextView(this).apply {
            text = getString(R.string.health_rationale_text)
            textSize = 16f
            setPadding(padding, padding, padding, padding)
        }
        setContentView(ScrollView(this).apply { addView(text) })
    }
}

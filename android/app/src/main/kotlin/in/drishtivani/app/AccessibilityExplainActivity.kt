package `in`.drishtivani.app

import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat

/**
 * Plain-language explanation of the optional accessibility service, shown before the user is
 * sent to system settings (Play policy requires a prominent disclosure before enabling it).
 */
class AccessibilityExplainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_accessibility_explain)
        ViewCompat.setAccessibilityHeading(findViewById<TextView>(R.id.explainTitle), true)
        findViewById<Button>(R.id.openAccessibilitySettings).setOnClickListener {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
        findViewById<Button>(R.id.notNow).setOnClickListener { finish() }
    }
}

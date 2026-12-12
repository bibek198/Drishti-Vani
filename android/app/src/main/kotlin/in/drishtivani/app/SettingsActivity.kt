package `in`.drishtivani.app

import android.content.Intent
import android.os.Bundle
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.widget.doAfterTextChanged
import com.google.android.material.materialswitch.MaterialSwitch
import `in`.drishtivani.app.service.DrishtiService
import `in`.drishtivani.app.service.TriggerRouter
import `in`.drishtivani.app.settings.AppPermission
import `in`.drishtivani.app.settings.EmergencyContact
import `in`.drishtivani.app.settings.EmergencyContactsCodec
import `in`.drishtivani.app.settings.SettingsStore

/**
 * The only screen: built for TalkBack. Every control is a large (>= 64 dp) native widget with a
 * spoken label, sections are marked as headings for heading navigation, and results are
 * announced through a polite live region instead of toasts.
 */
class SettingsActivity : AppCompatActivity() {
    private lateinit var settings: SettingsStore
    private lateinit var status: TextView
    private lateinit var serviceButton: Button
    private lateinit var permissionsText: TextView
    private lateinit var appSettingsButton: Button
    private lateinit var contactsList: LinearLayout
    private var askedOnce = false

    private val permissionRequest = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val missing = AppPermission.missing(this)
        announce(
            if (missing.isEmpty()) getString(R.string.perm_all_granted)
            else getString(R.string.perm_still_missing, missing.joinToString { getString(it.label) }),
        )
        // If Android will no longer show the dialog, the only way forward is app settings.
        val blocked = missing.any { !shouldShowRequestPermissionRationale(it.permission) }
        appSettingsButton.visibility = if (blocked && askedOnce) View.VISIBLE else View.GONE
        askedOnce = true
        refresh()
    }

    // ACTION_PICK on the phone table grants one-off read access to the chosen row: no READ_CONTACTS.
    private val contactPicker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val uri = result.data?.data ?: return@registerForActivityResult
        contentResolver.query(uri, arrayOf(Phone.DISPLAY_NAME, Phone.NUMBER), null, null, null)?.use { c ->
            if (!c.moveToFirst()) return@use
            val contact = EmergencyContact(c.getString(0).orEmpty(), c.getString(1).orEmpty())
            val updated = EmergencyContactsCodec.add(settings.contacts, contact)
            if (updated == null) {
                announce(getString(R.string.contact_add_failed, EmergencyContactsCodec.MAX_CONTACTS))
            } else {
                settings.contacts = updated
                announce(getString(R.string.contact_added, updated.last().name))
            }
        }
        renderContacts()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_settings)
        settings = SettingsStore(this)

        status = findViewById(R.id.status)
        serviceButton = findViewById(R.id.serviceButton)
        permissionsText = findViewById(R.id.permissionsText)
        appSettingsButton = findViewById(R.id.appSettingsButton)
        contactsList = findViewById(R.id.contactsList)

        listOf(R.id.headingService, R.id.headingPermissions, R.id.headingContacts, R.id.headingLanguage, R.id.headingMore)
            .forEach { ViewCompat.setAccessibilityHeading(findViewById(it), true) }

        serviceButton.setOnClickListener { toggleService() }
        findViewById<Button>(R.id.grantButton).setOnClickListener { requestPermissions() }
        appSettingsButton.setOnClickListener { startActivity(AppPermission.appSettingsIntent(this)) }
        findViewById<Button>(R.id.addContactButton).setOnClickListener {
            contactPicker.launch(Intent(Intent.ACTION_PICK, Phone.CONTENT_URI))
        }
        findViewById<Button>(R.id.testSosButton).setOnClickListener { confirmTestSos() }
        findViewById<Button>(R.id.accessibilityButton).setOnClickListener {
            startActivity(Intent(this, AccessibilityExplainActivity::class.java))
        }
        findViewById<EditText>(R.id.userName).apply {
            setText(settings.userName)
            doAfterTextChanged { settings.userName = it?.toString().orEmpty() }
        }
        findViewById<MaterialSwitch>(R.id.cameraSwitch).apply {
            isChecked = settings.cameraPerception
            setOnCheckedChangeListener { _, checked -> settings.cameraPerception = checked }
        }
        buildLanguageChoices()
        renderContacts()
    }

    override fun onResume() {
        super.onResume()
        // Restore the service the user left on (e.g. after the process was killed).
        if (settings.serviceWanted && !TriggerRouter.isServiceRunning && AppPermission.MICROPHONE.isGranted(this)) {
            DrishtiService.start(this)
        }
        refresh()
    }

    private fun toggleService() {
        if (TriggerRouter.isServiceRunning) {
            settings.serviceWanted = false
            DrishtiService.stop(this)
            announce(getString(R.string.service_stopped))
        } else {
            if (!AppPermission.MICROPHONE.isGranted(this)) {
                announce(getString(R.string.service_needs_mic))
                requestPermissions()
                return
            }
            settings.serviceWanted = true
            DrishtiService.start(this)
            announce(getString(R.string.service_started))
        }
        // The service attaches to the router in onCreate, which runs after this returns.
        serviceButton.postDelayed({ refresh() }, 300)
    }

    private fun requestPermissions() {
        val missing = AppPermission.missing(this)
        if (missing.isEmpty()) {
            announce(getString(R.string.perm_all_granted))
            return
        }
        // Explain first, in one dialog TalkBack reads top to bottom, then show the system prompts.
        AlertDialog.Builder(this)
            .setTitle(R.string.perm_dialog_title)
            .setMessage(missing.joinToString("\n\n") { "${getString(it.label)}: ${getString(it.reason)}" })
            .setPositiveButton(R.string.perm_dialog_continue) { _, _ ->
                permissionRequest.launch(AppPermission.requestStrings(missing))
            }
            .setNegativeButton(R.string.perm_dialog_later, null)
            .show()
    }

    private fun confirmTestSos() {
        if (settings.contacts.isEmpty()) {
            announce(getString(R.string.test_sos_no_contacts))
            return
        }
        AlertDialog.Builder(this)
            .setTitle(R.string.test_sos_title)
            .setMessage(R.string.test_sos_message)
            .setPositiveButton(R.string.test_sos_confirm) { _, _ ->
                DrishtiService.testSos(this)
                announce(getString(R.string.test_sos_started))
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun buildLanguageChoices() {
        val group = findViewById<RadioGroup>(R.id.languageGroup)
        SettingsStore.LANGUAGES.entries.forEachIndexed { index, (tag, label) ->
            val button = RadioButton(this).apply {
                id = View.generateViewId()
                text = label
                textSize = 20f
                minHeight = resources.getDimensionPixelSize(R.dimen.touch_target)
                isChecked = tag == settings.languageTag
                setOnCheckedChangeListener { _, checked -> if (checked) settings.languageTag = tag }
            }
            group.addView(button, index)
        }
    }

    private fun renderContacts() {
        contactsList.removeAllViews()
        val contacts = settings.contacts
        if (contacts.isEmpty()) {
            contactsList.addView(TextView(this).apply {
                text = getString(R.string.contacts_empty)
                textSize = 18f
            })
            return
        }
        for (contact in contacts) {
            val row = layoutInflater.inflate(R.layout.item_contact, contactsList, false)
            row.findViewById<TextView>(R.id.contactLabel).text = getString(R.string.contact_row, contact.name, contact.number)
            row.findViewById<Button>(R.id.removeButton).apply {
                contentDescription = getString(R.string.contact_remove_desc, contact.name)
                setOnClickListener {
                    settings.contacts = settings.contacts.filterNot { it.number == contact.number }
                    announce(getString(R.string.contact_removed, contact.name))
                    renderContacts()
                }
            }
            contactsList.addView(row)
        }
    }

    private fun refresh() {
        val running = TriggerRouter.isServiceRunning
        serviceButton.setText(if (running) R.string.service_stop else R.string.service_start)
        val missing = AppPermission.missing(this)
        permissionsText.text = if (missing.isEmpty()) {
            getString(R.string.perm_all_granted)
        } else {
            getString(R.string.perm_missing_list, missing.joinToString { getString(it.label) })
        }
    }

    /** Spoken by TalkBack through the live region, and visible for sighted helpers. */
    private fun announce(message: String) {
        status.text = message
    }
}

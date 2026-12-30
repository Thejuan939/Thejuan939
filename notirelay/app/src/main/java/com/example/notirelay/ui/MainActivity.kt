package com.example.notirelay.ui

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.example.notirelay.core.Prefs
import com.example.notirelay.core.RelayManager
import com.example.notirelay.databinding.ActivityMainBinding
import com.example.notirelay.service.NotiListenerService
import com.example.notirelay.service.RelayForegroundService
import com.example.notirelay.transport.Transport

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding

    private val stateListener: (Transport.State) -> Unit = { state ->
        runOnUiThread { renderState(state) }
    }

    private val requestPostNotifications =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { /* no-op */ }

    // Pide los permisos Bluetooth (Android 12+) y, si se conceden, arranca.
    private val requestBluetoothPerms =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            if (result.values.all { it }) {
                launchService()
            } else {
                Toast.makeText(
                    this,
                    "El transporte Bluetooth necesita los permisos de Bluetooth cercano.",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        binding.roleReceiver.isChecked = true

        // Reflejar el transporte guardado.
        when (Prefs.getTransportType(this)) {
            Prefs.TransportType.WIFI -> binding.transportWifi.isChecked = true
            Prefs.TransportType.BLUETOOTH -> binding.transportBluetooth.isChecked = true
        }

        binding.btnStart.setOnClickListener { onStart() }
        binding.btnStop.setOnClickListener { onStop() }
        binding.btnNotificationAccess.setOnClickListener { openNotificationAccessSettings() }
        binding.btnAppFilter.setOnClickListener {
            startActivity(Intent(this, AppFilterActivity::class.java))
        }
        binding.btnHistory.setOnClickListener {
            startActivity(Intent(this, HistoryActivity::class.java))
        }

        binding.transportGroup.setOnCheckedChangeListener { _, _ ->
            Prefs.setTransportType(this, selectedTransport())
        }
    }

    override fun onResume() {
        super.onResume()
        RelayManager.addStateListener(stateListener)
        updateButtons()
        updateAccessHint()
    }

    override fun onPause() {
        super.onPause()
        RelayManager.removeStateListener(stateListener)
    }

    private fun selectedTransport(): Prefs.TransportType =
        if (binding.transportBluetooth.isChecked)
            Prefs.TransportType.BLUETOOTH else Prefs.TransportType.WIFI

    private fun selectedRole(): Transport.Role =
        if (binding.roleSender.isChecked) Transport.Role.SENDER else Transport.Role.RECEIVER

    private fun onStart() {
        val role = selectedRole()

        // El emisor necesita acceso a las notificaciones del sistema.
        if (role == Transport.Role.SENDER && !hasNotificationAccess()) {
            Toast.makeText(
                this,
                "Primero concede el acceso a notificaciones para el rol Emisor.",
                Toast.LENGTH_LONG
            ).show()
            openNotificationAccessSettings()
            return
        }

        // Android 13+: pedir permiso para mostrar notificaciones (lado receptor).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestPostNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        // Transporte Bluetooth: en Android 12+ requiere permisos en tiempo de ejecución.
        if (selectedTransport() == Prefs.TransportType.BLUETOOTH && !hasBluetoothPerms()) {
            requestBluetoothPerms.launch(bluetoothPerms())
            return
        }

        launchService()
    }

    private fun launchService() {
        val role = selectedRole()
        Prefs.setTransportType(this, selectedTransport())
        RelayForegroundService.start(this, role)
        updateButtons()
        Toast.makeText(
            this,
            "NotiRelay iniciado como ${roleLabel(role)} (${transportLabel()})",
            Toast.LENGTH_SHORT
        ).show()
    }

    private fun onStop() {
        RelayForegroundService.stop(this)
        RelayManager.stop()
        updateButtons()
        renderState(Transport.State.Idle)
    }

    private fun renderState(state: Transport.State) {
        val bt = selectedTransport() == Prefs.TransportType.BLUETOOTH
        binding.txtStatus.text = when (state) {
            Transport.State.Idle -> "Detenido"
            Transport.State.Searching ->
                if (bt) "🔎 Buscando receptor emparejado…" else "🔎 Buscando receptor en la red…"
            Transport.State.Advertising -> "📡 Esperando al emisor…"
            is Transport.State.Connected -> "✅ Conectado a ${state.peerName}"
            is Transport.State.Error -> "⚠️ ${state.message}"
        }
    }

    private fun updateButtons() {
        val running = RelayManager.running
        binding.btnStart.isEnabled = !running
        binding.btnStop.isEnabled = running
        binding.roleSender.isEnabled = !running
        binding.roleReceiver.isEnabled = !running
        binding.transportWifi.isEnabled = !running
        binding.transportBluetooth.isEnabled = !running
    }

    private fun updateAccessHint() {
        binding.txtAccessHint.text = if (hasNotificationAccess())
            "Acceso a notificaciones: concedido ✅"
        else
            "Acceso a notificaciones: NO concedido (necesario para el rol Emisor)"
    }

    private fun roleLabel(role: Transport.Role) =
        if (role == Transport.Role.SENDER) "Emisor" else "Receptor"

    private fun transportLabel() =
        if (selectedTransport() == Prefs.TransportType.BLUETOOTH) "Bluetooth" else "WiFi"

    // -------------------------------------------------------------------
    // Permiso especial de acceso a notificaciones
    // -------------------------------------------------------------------
    private fun hasNotificationAccess(): Boolean {
        val cn = ComponentName(this, NotiListenerService::class.java)
        val flat = Settings.Secure.getString(
            contentResolver, "enabled_notification_listeners"
        ) ?: return false
        return flat.split(":").any { ComponentName.unflattenFromString(it) == cn }
    }

    private fun openNotificationAccessSettings() {
        startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
    }

    // -------------------------------------------------------------------
    // Permisos de Bluetooth (Android 12+)
    // -------------------------------------------------------------------
    private fun bluetoothPerms(): Array<String> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_SCAN
            )
        } else {
            emptyArray()
        }

    private fun hasBluetoothPerms(): Boolean =
        bluetoothPerms().all {
            ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
        }
}

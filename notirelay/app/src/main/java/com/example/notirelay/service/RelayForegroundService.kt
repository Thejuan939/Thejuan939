package com.example.notirelay.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.example.notirelay.R
import com.example.notirelay.core.HistoryStore
import com.example.notirelay.core.Prefs
import com.example.notirelay.core.RelayManager
import com.example.notirelay.model.NotificationPayload
import com.example.notirelay.transport.Transport
import com.example.notirelay.ui.MainActivity
import kotlin.random.Random

/**
 * Servicio en primer plano que mantiene vivo el transporte mientras la app
 * no está en pantalla. Arranca el [RelayManager] con el rol solicitado y,
 * cuando actúa de RECEPTOR, re-publica cada notificación recibida como una
 * notificación local en este celular.
 */
class RelayForegroundService : Service() {

    private val receiveListener: (NotificationPayload) -> Unit = { payload ->
        HistoryStore.add(applicationContext, payload)
        showRelayedNotification(payload)
    }

    private val stateListener: (Transport.State) -> Unit = { state ->
        updateForegroundNotification(describe(state))
    }

    override fun onCreate() {
        super.onCreate()
        createChannels()
        RelayManager.addReceiveListener(receiveListener)
        RelayManager.addStateListener(stateListener)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val roleName = intent?.getStringExtra(EXTRA_ROLE) ?: Transport.Role.RECEIVER.name
        val role = runCatching { Transport.Role.valueOf(roleName) }
            .getOrDefault(Transport.Role.RECEIVER)

        startInForeground("Iniciando…")
        RelayManager.start(applicationContext, role)
        return START_STICKY
    }

    /**
     * Arranca en primer plano con el tipo de servicio adecuado. Para Bluetooth
     * (Android 14+) se usa CONNECTED_DEVICE solo si el permiso BLUETOOTH_CONNECT
     * está concedido; de lo contrario el sistema lanzaría una excepción.
     */
    private fun startInForeground(status: String) {
        val useBluetooth = Prefs.getTransportType(this) == Prefs.TransportType.BLUETOOTH
        val notification = buildForegroundNotification(status)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            val btGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
                ContextCompat.checkSelfPermission(
                    this, android.Manifest.permission.BLUETOOTH_CONNECT
                ) == PackageManager.PERMISSION_GRANTED
            if (useBluetooth && btGranted) {
                type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
            }
            startForeground(FG_ID, notification, type)
        } else {
            startForeground(FG_ID, notification)
        }
    }

    override fun onDestroy() {
        RelayManager.removeReceiveListener(receiveListener)
        RelayManager.removeStateListener(stateListener)
        RelayManager.stop()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    // -------------------------------------------------------------------
    // Notificación persistente del servicio en primer plano
    // -------------------------------------------------------------------
    private fun buildForegroundNotification(status: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val roleText = if (RelayManager.role == Transport.Role.SENDER) "Emisor" else "Receptor"
        return NotificationCompat.Builder(this, CHANNEL_FG)
            .setContentTitle("NotiRelay · $roleText")
            .setContentText(status)
            .setSmallIcon(R.drawable.ic_stat_relay)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun updateForegroundNotification(status: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(FG_ID, buildForegroundNotification(status))
    }

    private fun describe(state: Transport.State): String = when (state) {
        Transport.State.Idle -> "Detenido"
        Transport.State.Searching -> "Buscando receptor en la red…"
        Transport.State.Advertising -> "Esperando al emisor…"
        is Transport.State.Connected -> "Conectado a ${state.peerName}"
        is Transport.State.Error -> "Error: ${state.message}"
    }

    // -------------------------------------------------------------------
    // Re-publicación de notificaciones recibidas (rol RECEPTOR)
    // -------------------------------------------------------------------
    private fun showRelayedNotification(payload: NotificationPayload) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val title = buildString {
            append(payload.appLabel)
            if (payload.title.isNotBlank()) {
                append(" · ")
                append(payload.title)
            }
        }
        val body = buildString {
            if (payload.text.isNotBlank()) append(payload.text)
            append("\n— vía ${payload.sourceDevice}")
        }

        val notification = NotificationCompat.Builder(this, CHANNEL_RELAY)
            .setContentTitle(title)
            .setContentText(payload.text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setSmallIcon(R.drawable.ic_stat_relay)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()

        nm.notify(Random.nextInt(1000, Int.MAX_VALUE), notification)
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_FG, "Estado del servicio",
                    NotificationManager.IMPORTANCE_LOW
                )
            )
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_RELAY, "Notificaciones reenviadas",
                    NotificationManager.IMPORTANCE_HIGH
                )
            )
        }
    }

    companion object {
        const val EXTRA_ROLE = "extra_role"
        private const val FG_ID = 1001
        private const val CHANNEL_FG = "notirelay_fg"
        private const val CHANNEL_RELAY = "notirelay_relayed"

        fun start(context: Context, role: Transport.Role) {
            val intent = Intent(context, RelayForegroundService::class.java)
                .putExtra(EXTRA_ROLE, role.name)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, RelayForegroundService::class.java))
        }
    }
}

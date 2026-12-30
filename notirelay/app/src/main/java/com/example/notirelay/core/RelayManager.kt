package com.example.notirelay.core

import android.content.Context
import com.example.notirelay.model.NotificationPayload
import com.example.notirelay.transport.BluetoothTransport
import com.example.notirelay.transport.Transport
import com.example.notirelay.transport.WifiTransport

/**
 * Punto central que coordina el transporte, el rol activo y el estado.
 * Es un singleton para que el NotificationListenerService, el servicio en
 * primer plano y la UI compartan la misma instancia de transporte.
 */
object RelayManager {

    @Volatile
    var role: Transport.Role = Transport.Role.RECEIVER
        private set

    @Volatile
    var state: Transport.State = Transport.State.Idle
        private set

    @Volatile
    var running: Boolean = false
        private set

    private var transport: Transport? = null

    /** Listeners de UI para reflejar estado y notificaciones recibidas. */
    private val stateListeners = mutableListOf<(Transport.State) -> Unit>()
    private val receiveListeners = mutableListOf<(NotificationPayload) -> Unit>()

    fun addStateListener(l: (Transport.State) -> Unit) {
        stateListeners.add(l)
        l(state)
    }

    fun removeStateListener(l: (Transport.State) -> Unit) {
        stateListeners.remove(l)
    }

    fun addReceiveListener(l: (NotificationPayload) -> Unit) {
        receiveListeners.add(l)
    }

    fun removeReceiveListener(l: (NotificationPayload) -> Unit) {
        receiveListeners.remove(l)
    }

    @Volatile
    var transportType: Prefs.TransportType = Prefs.TransportType.WIFI
        private set

    @Synchronized
    fun start(context: Context, role: Transport.Role) {
        stop()
        this.role = role
        this.transportType = Prefs.getTransportType(context)
        val base: Transport = when (transportType) {
            Prefs.TransportType.WIFI -> WifiTransport(context)
            Prefs.TransportType.BLUETOOTH -> BluetoothTransport(context)
        }
        val t = base.apply {
            onState = { s ->
                state = s
                stateListeners.toList().forEach { it(s) }
            }
            onReceive = { payload ->
                receiveListeners.toList().forEach { it(payload) }
            }
        }
        transport = t
        running = true
        t.start(role)
    }

    @Synchronized
    fun stop() {
        transport?.stop()
        transport = null
        running = false
        state = Transport.State.Idle
        stateListeners.toList().forEach { it(state) }
    }

    /** Llamado por el NotificationListenerService cuando captura una notificación. */
    fun forward(payload: NotificationPayload) {
        if (running && role == Transport.Role.SENDER) {
            transport?.send(payload)
        }
    }
}

package com.example.notirelay.transport

import com.example.notirelay.model.NotificationPayload

/**
 * Abstracción del canal de comunicación entre los dos celulares.
 *
 * Hoy existe una única implementación: [WifiTransport] (sockets TCP sobre la
 * red local, con descubrimiento automático por NSD). Mañana se puede añadir
 * un BluetoothTransport que implemente esta misma interfaz sin tocar el resto
 * de la app (servicios, UI, modelo).
 */
interface Transport {

    /** Rol del dispositivo en esta sesión. */
    enum class Role { SENDER, RECEIVER }

    /** Estado del transporte, para reflejarlo en la UI. */
    sealed interface State {
        data object Idle : State
        data object Searching : State          // el emisor busca receptores
        data object Advertising : State        // el receptor se anuncia
        data class Connected(val peerName: String) : State
        data class Error(val message: String) : State
    }

    /** Arranca el transporte en el rol indicado. */
    fun start(role: Role)

    /** Detiene el transporte y libera recursos. */
    fun stop()

    /** Envía una notificación al peer. Solo tiene efecto en rol SENDER. */
    fun send(payload: NotificationPayload)

    /** Callback: cambió el estado de la conexión. */
    var onState: ((State) -> Unit)?

    /** Callback: llegó una notificación (solo en rol RECEIVER). */
    var onReceive: ((NotificationPayload) -> Unit)?
}

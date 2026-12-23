package com.example.notirelay.transport

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.util.Log
import com.example.notirelay.model.NotificationPayload
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.util.UUID
import java.util.concurrent.ConcurrentLinkedQueue

/**
 * Transporte sobre Bluetooth clásico (RFCOMM).
 *
 *  - RECEPTOR: abre un BluetoothServerSocket con un UUID fijo y espera una
 *    conexión entrante. Por cada línea JSON recibida reconstruye la notificación.
 *
 *  - EMISOR: recorre los dispositivos EMPAREJADOS buscando uno que acepte el
 *    UUID del servicio y abre un socket cliente RFCOMM.
 *
 * Requisitos: los dos celulares deben estar emparejados previamente en los
 * Ajustes de Bluetooth del sistema. El protocolo (una notificación = una línea
 * JSON terminada en '\n') es idéntico al de [WifiTransport].
 *
 * Permisos: en Android 12+ requiere BLUETOOTH_CONNECT (y BLUETOOTH_SCAN para
 * listar emparejados). La UI solicita estos permisos antes de iniciar.
 */
@SuppressLint("MissingPermission") // los permisos se piden en la UI antes de start()
class BluetoothTransport(context: Context) : Transport {

    private val adapter: BluetoothAdapter? =
        BluetoothAdapter.getDefaultAdapter()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override var onState: ((Transport.State) -> Unit)? = null
    override var onReceive: ((NotificationPayload) -> Unit)? = null

    private var role: Transport.Role? = null

    private var serverSocket: BluetoothServerSocket? = null
    private var clientSocket: BluetoothSocket? = null
    private var clientWriter: BufferedWriter? = null
    private val outbox = ConcurrentLinkedQueue<NotificationPayload>()
    private var senderJob: Job? = null

    override fun start(role: Transport.Role) {
        this.role = role
        if (adapter == null) {
            onState?.invoke(Transport.State.Error("Este dispositivo no tiene Bluetooth"))
            return
        }
        if (!adapter.isEnabled) {
            onState?.invoke(Transport.State.Error("Activa el Bluetooth y vuelve a iniciar"))
            return
        }
        when (role) {
            Transport.Role.RECEIVER -> startReceiver()
            Transport.Role.SENDER -> startSender()
        }
    }

    override fun stop() {
        runCatching { serverSocket?.close() }
        runCatching { clientWriter?.close() }
        runCatching { clientSocket?.close() }
        serverSocket = null
        clientSocket = null
        clientWriter = null
        senderJob?.cancel()
        scope.coroutineContext.cancel()
        onState?.invoke(Transport.State.Idle)
    }

    override fun send(payload: NotificationPayload) {
        if (role != Transport.Role.SENDER) return
        outbox.add(payload)
    }

    // ---------------------------------------------------------------------
    // RECEPTOR
    // ---------------------------------------------------------------------
    private fun startReceiver() {
        onState?.invoke(Transport.State.Advertising)
        scope.launch {
            try {
                val server = adapter!!.listenUsingRfcommWithServiceRecord(SERVICE_NAME, SERVICE_UUID)
                serverSocket = server
                while (scope.isActive) {
                    val socket = server.accept() // bloquea hasta una conexión
                    handleIncoming(socket)
                }
            } catch (e: Exception) {
                if (scope.isActive) {
                    Log.e(TAG, "Receiver error", e)
                    onState?.invoke(Transport.State.Error(e.message ?: "Error del receptor Bluetooth"))
                }
            }
        }
    }

    private fun handleIncoming(socket: BluetoothSocket) {
        scope.launch {
            val peer = deviceName(socket.remoteDevice)
            onState?.invoke(Transport.State.Connected(peer))
            try {
                val reader = BufferedReader(InputStreamReader(socket.inputStream))
                while (scope.isActive) {
                    val line = reader.readLine() ?: break
                    if (line.isBlank()) continue
                    NotificationPayload.fromJson(line)?.let { onReceive?.invoke(it) }
                }
            } catch (e: Exception) {
                Log.w(TAG, "Conexión Bluetooth cerrada: ${e.message}")
            } finally {
                runCatching { socket.close() }
                if (scope.isActive) onState?.invoke(Transport.State.Advertising)
            }
        }
    }

    // ---------------------------------------------------------------------
    // EMISOR
    // ---------------------------------------------------------------------
    private fun startSender() {
        onState?.invoke(Transport.State.Searching)
        senderJob = scope.launch {
            val paired: Set<BluetoothDevice> = runCatching { adapter!!.bondedDevices }
                .getOrDefault(emptySet())
            if (paired.isEmpty()) {
                onState?.invoke(
                    Transport.State.Error("No hay dispositivos emparejados. Empareja el receptor en Ajustes de Bluetooth.")
                )
                return@launch
            }

            // Intenta conectar a cada dispositivo emparejado hasta que uno acepte
            // el UUID del servicio (el receptor que tiene la app escuchando).
            for (device in paired) {
                if (!scope.isActive) return@launch
                val socket = runCatching {
                    device.createRfcommSocketToServiceRecord(SERVICE_UUID)
                }.getOrNull() ?: continue

                try {
                    runCatching { adapter!!.cancelDiscovery() }
                    socket.connect() // bloquea; lanza excepción si el device no ofrece el servicio
                    onConnected(socket, device)
                    return@launch
                } catch (e: Exception) {
                    Log.d(TAG, "No conectó a ${deviceName(device)}: ${e.message}")
                    runCatching { socket.close() }
                }
            }

            if (scope.isActive) {
                onState?.invoke(
                    Transport.State.Error("No se encontró un receptor NotiRelay entre los dispositivos emparejados.")
                )
            }
        }
    }

    private fun onConnected(socket: BluetoothSocket, device: BluetoothDevice) {
        clientSocket = socket
        val writer = BufferedWriter(OutputStreamWriter(socket.outputStream))
        clientWriter = writer
        onState?.invoke(Transport.State.Connected(deviceName(device)))

        scope.launch {
            try {
                while (scope.isActive && socket.isConnected) {
                    val payload = outbox.poll()
                    if (payload != null) {
                        writer.write(payload.toJson())
                        writer.write("\n")
                        writer.flush()
                    } else {
                        Thread.sleep(100)
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Error del emisor Bluetooth", e)
                clientSocket = null
                clientWriter = null
                if (scope.isActive) onState?.invoke(Transport.State.Searching)
            }
        }
    }

    private fun deviceName(device: BluetoothDevice): String =
        runCatching { device.name }.getOrNull() ?: device.address ?: "dispositivo"

    companion object {
        private const val TAG = "BluetoothTransport"
        private const val SERVICE_NAME = "NotiRelay"
        // UUID fijo del servicio RFCOMM. Debe ser idéntico en emisor y receptor.
        private val SERVICE_UUID: UUID =
            UUID.fromString("6f1b2c3d-4e5a-6b7c-8d9e-0f1a2b3c4d5e")
    }
}

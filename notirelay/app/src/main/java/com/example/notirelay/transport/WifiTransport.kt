package com.example.notirelay.transport

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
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
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentLinkedQueue

/**
 * Transporte sobre red local WiFi.
 *
 *  - RECEPTOR: abre un ServerSocket en un puerto libre y lo publica vía NSD
 *    (Network Service Discovery) con el tipo de servicio [SERVICE_TYPE].
 *    Queda escuchando conexiones entrantes y, por cada línea JSON recibida,
 *    reconstruye la notificación.
 *
 *  - EMISOR: usa NSD para descubrir automáticamente al receptor en la misma
 *    red, resuelve su IP/puerto y abre un socket cliente. Las notificaciones
 *    capturadas se encolan y se envían como líneas JSON.
 *
 * El protocolo es deliberadamente simple: una notificación = una línea de
 * texto JSON terminada en '\n'.
 */
class WifiTransport(context: Context) : Transport {

    private val appContext = context.applicationContext
    private val nsdManager = appContext.getSystemService(Context.NSD_SERVICE) as NsdManager

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override var onState: ((Transport.State) -> Unit)? = null
    override var onReceive: ((NotificationPayload) -> Unit)? = null

    private var role: Transport.Role? = null

    // --- Lado receptor ---
    private var serverSocket: ServerSocket? = null
    private var registrationListener: NsdManager.RegistrationListener? = null

    // --- Lado emisor ---
    private var discoveryListener: NsdManager.DiscoveryListener? = null
    private var clientSocket: Socket? = null
    private var clientWriter: BufferedWriter? = null
    private val outbox = ConcurrentLinkedQueue<NotificationPayload>()
    private var senderJob: Job? = null

    override fun start(role: Transport.Role) {
        this.role = role
        when (role) {
            Transport.Role.RECEIVER -> startReceiver()
            Transport.Role.SENDER -> startSender()
        }
    }

    override fun stop() {
        runCatching { registrationListener?.let { nsdManager.unregisterService(it) } }
        runCatching { discoveryListener?.let { nsdManager.stopServiceDiscovery(it) } }
        registrationListener = null
        discoveryListener = null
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
                val server = ServerSocket(0) // puerto libre asignado por el SO
                serverSocket = server
                registerService(server.localPort)

                while (scope.isActive && !server.isClosed) {
                    val socket = server.accept()
                    handleIncoming(socket)
                }
            } catch (e: Exception) {
                if (scope.isActive) {
                    Log.e(TAG, "Receiver error", e)
                    onState?.invoke(Transport.State.Error(e.message ?: "Error del receptor"))
                }
            }
        }
    }

    private fun handleIncoming(socket: Socket) {
        scope.launch {
            val peer = socket.inetAddress?.hostAddress ?: "desconocido"
            onState?.invoke(Transport.State.Connected(peer))
            try {
                val reader = BufferedReader(InputStreamReader(socket.getInputStream()))
                while (scope.isActive) {
                    val line = reader.readLine() ?: break
                    if (line.isBlank()) continue
                    NotificationPayload.fromJson(line)?.let { onReceive?.invoke(it) }
                }
            } catch (e: Exception) {
                Log.w(TAG, "Conexión entrante cerrada: ${e.message}")
            } finally {
                runCatching { socket.close() }
                if (scope.isActive) onState?.invoke(Transport.State.Advertising)
            }
        }
    }

    private fun registerService(port: Int) {
        val serviceInfo = NsdServiceInfo().apply {
            serviceName = SERVICE_NAME
            serviceType = SERVICE_TYPE
            setPort(port)
        }
        val listener = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(info: NsdServiceInfo) {
                Log.i(TAG, "Servicio NSD registrado: ${info.serviceName}")
            }

            override fun onRegistrationFailed(info: NsdServiceInfo, errorCode: Int) {
                onState?.invoke(Transport.State.Error("Fallo al anunciar el servicio ($errorCode)"))
            }

            override fun onServiceUnregistered(info: NsdServiceInfo) {}
            override fun onUnregistrationFailed(info: NsdServiceInfo, errorCode: Int) {}
        }
        registrationListener = listener
        nsdManager.registerService(serviceInfo, NsdManager.PROTOCOL_DNS_SD, listener)
    }

    // ---------------------------------------------------------------------
    // EMISOR
    // ---------------------------------------------------------------------
    private fun startSender() {
        onState?.invoke(Transport.State.Searching)
        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {
                Log.i(TAG, "Descubrimiento iniciado")
            }

            override fun onServiceFound(service: NsdServiceInfo) {
                if (service.serviceType.trimEnd('.') == SERVICE_TYPE.trimEnd('.') &&
                    service.serviceName.startsWith(SERVICE_NAME)
                ) {
                    resolveService(service)
                }
            }

            override fun onServiceLost(service: NsdServiceInfo) {
                Log.w(TAG, "Servicio perdido: ${service.serviceName}")
                if (scope.isActive) onState?.invoke(Transport.State.Searching)
            }

            override fun onDiscoveryStopped(serviceType: String) {}

            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                onState?.invoke(Transport.State.Error("No se pudo buscar receptores ($errorCode)"))
            }

            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
        }
        discoveryListener = listener
        nsdManager.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
    }

    private fun resolveService(service: NsdServiceInfo) {
        val resolveListener = object : NsdManager.ResolveListener {
            override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {
                Log.w(TAG, "Fallo al resolver ($errorCode)")
            }

            override fun onServiceResolved(info: NsdServiceInfo) {
                val host = info.host
                val port = info.port
                if (host != null && clientSocket == null) {
                    connectTo(host, port)
                }
            }
        }
        // En API 34+ resolveService está deprecado a favor de registerServiceInfoCallback,
        // pero resolveService sigue funcionando y mantiene compatibilidad con minSdk 24.
        @Suppress("DEPRECATION")
        nsdManager.resolveService(service, resolveListener)
    }

    private fun connectTo(host: InetAddress, port: Int) {
        senderJob?.cancel()
        senderJob = scope.launch {
            try {
                val socket = Socket(host, port)
                clientSocket = socket
                val writer = BufferedWriter(OutputStreamWriter(socket.getOutputStream()))
                clientWriter = writer
                onState?.invoke(Transport.State.Connected(host.hostAddress ?: "receptor"))

                // Bucle de envío: vacía la cola de salida continuamente.
                while (scope.isActive && !socket.isClosed) {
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
                Log.e(TAG, "Error del emisor", e)
                clientSocket = null
                clientWriter = null
                if (scope.isActive) {
                    onState?.invoke(Transport.State.Searching)
                }
            }
        }
    }

    companion object {
        private const val TAG = "WifiTransport"
        private const val SERVICE_TYPE = "_notirelay._tcp."
        private val SERVICE_NAME = "NotiRelay-" + (Build.MODEL ?: "device")
    }
}

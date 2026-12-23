package com.example.notirelay.model

import com.google.gson.Gson

/**
 * Representa una notificación capturada en el celular EMISOR y que se
 * reenvía al celular RECEPTOR. Se serializa a JSON para viajar por el
 * transporte (WiFi hoy, Bluetooth en el futuro).
 */
data class NotificationPayload(
    val appLabel: String,   // Nombre legible de la app origen (ej. "WhatsApp")
    val packageName: String,
    val title: String,
    val text: String,
    val postedAt: Long,     // timestamp en el emisor
    val sourceDevice: String // nombre del celular emisor
) {
    fun toJson(): String = gson.toJson(this)

    companion object {
        private val gson = Gson()

        fun fromJson(json: String): NotificationPayload? = try {
            gson.fromJson(json, NotificationPayload::class.java)
        } catch (e: Exception) {
            null
        }
    }
}

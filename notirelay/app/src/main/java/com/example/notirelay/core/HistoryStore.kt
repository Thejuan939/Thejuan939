package com.example.notirelay.core

import android.content.Context
import com.example.notirelay.model.NotificationPayload
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken

/**
 * Guarda el historial de notificaciones recibidas (lado RECEPTOR) en
 * SharedPreferences como una lista JSON, con un máximo de [MAX_ENTRIES].
 */
object HistoryStore {

    private const val FILE = "notirelay_history"
    private const val KEY = "entries"
    private const val MAX_ENTRIES = 200

    private val gson = Gson()
    private val listType = object : TypeToken<MutableList<NotificationPayload>>() {}.type

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun getAll(context: Context): List<NotificationPayload> {
        val json = prefs(context).getString(KEY, null) ?: return emptyList()
        return runCatching {
            gson.fromJson<MutableList<NotificationPayload>>(json, listType)
        }.getOrNull() ?: emptyList()
    }

    @Synchronized
    fun add(context: Context, payload: NotificationPayload) {
        val list = getAll(context).toMutableList()
        list.add(0, payload) // más reciente primero
        while (list.size > MAX_ENTRIES) {
            list.removeAt(list.size - 1)
        }
        prefs(context).edit().putString(KEY, gson.toJson(list, listType)).apply()
    }

    fun clear(context: Context) {
        prefs(context).edit().remove(KEY).apply()
    }
}

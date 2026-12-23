package com.example.notirelay.core

import android.content.Context

/**
 * Preferencias persistentes de la app: tipo de transporte y filtro de apps
 * del lado emisor. Simple wrapper sobre SharedPreferences.
 */
object Prefs {

    enum class TransportType { WIFI, BLUETOOTH }

    private const val FILE = "notirelay_prefs"
    private const val KEY_TRANSPORT = "transport_type"
    private const val KEY_FILTER_APPS = "filter_apps" // conjunto de packageName permitidos

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    // --- Tipo de transporte ---
    fun getTransportType(context: Context): TransportType {
        val name = prefs(context).getString(KEY_TRANSPORT, TransportType.WIFI.name)
        return runCatching { TransportType.valueOf(name!!) }.getOrDefault(TransportType.WIFI)
    }

    fun setTransportType(context: Context, type: TransportType) {
        prefs(context).edit().putString(KEY_TRANSPORT, type.name).apply()
    }

    // --- Filtro de apps (lado emisor) ---
    /**
     * Conjunto de packageName que SÍ se reenvían. Si está vacío, se reenvían
     * TODAS las apps (comportamiento por defecto).
     */
    fun getFilterApps(context: Context): Set<String> =
        prefs(context).getStringSet(KEY_FILTER_APPS, emptySet()) ?: emptySet()

    fun setFilterApps(context: Context, packages: Set<String>) {
        prefs(context).edit().putStringSet(KEY_FILTER_APPS, packages).apply()
    }

    /** ¿Debe reenviarse una notificación de este paquete? */
    fun isAppAllowed(context: Context, packageName: String): Boolean {
        val filter = getFilterApps(context)
        return filter.isEmpty() || filter.contains(packageName)
    }
}

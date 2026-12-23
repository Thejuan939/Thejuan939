package com.example.notirelay.ui

import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.drawable.Drawable
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.CheckBox
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.example.notirelay.R
import com.example.notirelay.core.Prefs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.lifecycle.lifecycleScope

/**
 * Pantalla donde el usuario (lado emisor) elige qué apps reenviar.
 * La selección se guarda en [Prefs]. Si no se marca ninguna, se reenvían todas.
 */
class AppFilterActivity : AppCompatActivity() {

    private data class AppItem(
        val label: String,
        val packageName: String,
        val icon: Drawable
    )

    private val items = mutableListOf<AppItem>()
    private val selected = mutableSetOf<String>()

    private lateinit var recycler: RecyclerView
    private lateinit var progress: View

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_app_filter)
        supportActionBar?.setDisplayHomeAsUpEnabled(true)

        recycler = findViewById(R.id.recycler)
        progress = findViewById(R.id.progress)
        recycler.layoutManager = LinearLayoutManager(this)

        selected.addAll(Prefs.getFilterApps(this))
        loadApps()
    }

    override fun onSupportNavigateUp(): Boolean {
        finish()
        return true
    }

    override fun onPause() {
        super.onPause()
        // Persistir la selección al salir.
        Prefs.setFilterApps(this, selected.toSet())
    }

    private fun loadApps() {
        lifecycleScope.launch {
            val loaded = withContext(Dispatchers.IO) { queryLaunchableApps() }
            items.clear()
            items.addAll(loaded)
            progress.visibility = View.GONE
            recycler.visibility = View.VISIBLE
            recycler.adapter = Adapter()
        }
    }

    private fun queryLaunchableApps(): List<AppItem> {
        val pm = packageManager
        val installed = pm.getInstalledApplications(PackageManager.GET_META_DATA)
        return installed
            .filter { info ->
                // Mostrar apps que el usuario puede abrir (tienen launcher) y las de
                // sistema con interfaz; excluir el propio paquete.
                info.packageName != packageName &&
                    pm.getLaunchIntentForPackage(info.packageName) != null
            }
            .map { info: ApplicationInfo ->
                AppItem(
                    label = pm.getApplicationLabel(info).toString(),
                    packageName = info.packageName,
                    icon = pm.getApplicationIcon(info)
                )
            }
            .sortedBy { it.label.lowercase() }
    }

    private inner class Adapter : RecyclerView.Adapter<Adapter.VH>() {
        inner class VH(view: View) : RecyclerView.ViewHolder(view) {
            val icon: ImageView = view.findViewById(R.id.appIcon)
            val name: TextView = view.findViewById(R.id.appName)
            val check: CheckBox = view.findViewById(R.id.appCheck)
        }

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
            val v = LayoutInflater.from(parent.context)
                .inflate(R.layout.item_app, parent, false)
            return VH(v)
        }

        override fun getItemCount() = items.size

        override fun onBindViewHolder(holder: VH, position: Int) {
            val item = items[position]
            holder.icon.setImageDrawable(item.icon)
            holder.name.text = item.label
            holder.check.isChecked = selected.contains(item.packageName)
            holder.itemView.setOnClickListener {
                if (selected.contains(item.packageName)) {
                    selected.remove(item.packageName)
                    holder.check.isChecked = false
                } else {
                    selected.add(item.packageName)
                    holder.check.isChecked = true
                }
            }
        }
    }
}

package com.example.notirelay.ui

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.example.notirelay.R
import com.example.notirelay.core.HistoryStore
import com.example.notirelay.model.NotificationPayload
import java.text.DateFormat
import java.util.Date

/**
 * Muestra el historial de notificaciones recibidas (lado receptor),
 * de la más reciente a la más antigua, con opción de limpiarlo.
 */
class HistoryActivity : AppCompatActivity() {

    private val items = mutableListOf<NotificationPayload>()
    private lateinit var recycler: RecyclerView
    private lateinit var txtEmpty: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_history)
        supportActionBar?.setDisplayHomeAsUpEnabled(true)

        recycler = findViewById(R.id.recycler)
        txtEmpty = findViewById(R.id.txtEmpty)
        recycler.layoutManager = LinearLayoutManager(this)
        recycler.adapter = Adapter()

        findViewById<Button>(R.id.btnClear).setOnClickListener {
            HistoryStore.clear(this)
            refresh()
        }
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    override fun onSupportNavigateUp(): Boolean {
        finish()
        return true
    }

    private fun refresh() {
        items.clear()
        items.addAll(HistoryStore.getAll(this))
        recycler.adapter?.notifyDataSetChanged()
        txtEmpty.visibility = if (items.isEmpty()) View.VISIBLE else View.GONE
        recycler.visibility = if (items.isEmpty()) View.GONE else View.VISIBLE
    }

    private inner class Adapter : RecyclerView.Adapter<Adapter.VH>() {
        private val dateFormat: DateFormat =
            DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT)

        inner class VH(view: View) : RecyclerView.ViewHolder(view) {
            val title: TextView = view.findViewById(R.id.histTitle)
            val text: TextView = view.findViewById(R.id.histText)
            val meta: TextView = view.findViewById(R.id.histMeta)
        }

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
            val v = LayoutInflater.from(parent.context)
                .inflate(R.layout.item_history, parent, false)
            return VH(v)
        }

        override fun getItemCount() = items.size

        override fun onBindViewHolder(holder: VH, position: Int) {
            val item = items[position]
            holder.title.text = buildString {
                append(item.appLabel)
                if (item.title.isNotBlank()) {
                    append(" · ")
                    append(item.title)
                }
            }
            holder.text.text = item.text
            holder.text.visibility = if (item.text.isBlank()) View.GONE else View.VISIBLE
            holder.meta.text = "${dateFormat.format(Date(item.postedAt))} · vía ${item.sourceDevice}"
        }
    }
}

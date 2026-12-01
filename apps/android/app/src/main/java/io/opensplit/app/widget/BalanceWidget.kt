package io.opensplit.app.widget

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import io.opensplit.app.MainActivity
import io.opensplit.app.core.Format
import io.opensplit.app.core.WidgetSnapshot
import io.opensplit.app.core.WidgetStore

/**
 * Home screen widget: what you owe and are owed. It reads the snapshot the app
 * writes after every refresh, so it needs no network and no token.
 */
class BalanceWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snapshot = WidgetStore.load(context)
        provideContent { Content(snapshot) }
    }

    @Composable
    private fun Content(snapshot: WidgetSnapshot?) {
        val banana = fixed(Color(0xFFFFD52E))
        val muted = fixed(Color(0xFF9A9AA3))
        val text = fixed(Color(0xFFF4F4F5))
        Column(
            modifier = GlanceModifier
                .fillMaxSize()
                .background(fixed(Color(0xFF111113)))
                .cornerRadius(22.dp)
                .padding(14.dp)
                .clickable(actionStartActivity(Intent(Intent.ACTION_VIEW, Uri.parse("opensplit://home")).setClassName("io.opensplit.app", MainActivity::class.java.name))),
        ) {
            Text("OpenSplit", style = TextStyle(color = banana, fontSize = 12.sp, fontWeight = FontWeight.Bold))
            Spacer(GlanceModifier.height(6.dp))
            val lines = snapshot?.lines?.take(2)
            when {
                snapshot == null -> Text("Open the app to see your balance.", style = TextStyle(color = muted, fontSize = 12.sp))
                lines.isNullOrEmpty() -> Text("All settled up", style = TextStyle(color = text, fontSize = 16.sp, fontWeight = FontWeight.Bold))
                else -> lines.forEach { line ->
                    Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Vertical.Bottom) {
                        Column(modifier = GlanceModifier.defaultWeight()) {
                            Text("You are owed", style = TextStyle(color = muted, fontSize = 10.sp))
                            Text(Format.money(line.owed, line.currency), style = TextStyle(color = fixed(Color(0xFF6BDB78)), fontSize = 15.sp, fontWeight = FontWeight.Bold))
                        }
                        Column(horizontalAlignment = Alignment.Horizontal.End) {
                            Text("You owe", style = TextStyle(color = muted, fontSize = 10.sp))
                            Text(Format.money(line.owe, line.currency), style = TextStyle(color = fixed(Color(0xFFFF7A59)), fontSize = 15.sp, fontWeight = FontWeight.Bold))
                        }
                    }
                }
            }
        }
    }

    private fun fixed(color: Color) = ColorProvider(day = color, night = color)

    companion object {
        /** Redraw every placed widget from the latest snapshot. */
        suspend fun refresh(context: Context) {
            runCatching { BalanceWidget().updateAll(context) }
        }
    }
}

class BalanceWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = BalanceWidget()
}

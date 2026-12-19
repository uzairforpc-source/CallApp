package com.trrn.relay.gateway

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import com.trrn.relay.data.AppPreferences
import com.trrn.relay.protocol.AppRole

/**
 * Automatically starts the Actual Phone gateway service after device reboot
 * or app update so the paired Actor iPhone can reconnect without manually
 * opening the Android app first.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val shouldStart = action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            action == "android.intent.action.QUICKBOOT_POWERON"
        if (!shouldStart) return

        val prefs = AppPreferences(context)
        if (prefs.getSelectedRole() != AppRole.GATEWAY) return

        runCatching {
            val svcIntent = Intent(context, GatewayForegroundService::class.java)
            ContextCompat.startForegroundService(context, svcIntent)
        }
    }
}

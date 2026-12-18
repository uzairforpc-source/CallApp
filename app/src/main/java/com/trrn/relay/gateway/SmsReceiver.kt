package com.trrn.relay.gateway

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow

data class InboundSmsEvent(
    val from: String,
    val body: String,
    val timestampMs: Long
)

object SmsEventBus {
    private val _events = MutableSharedFlow<InboundSmsEvent>(extraBufferCapacity = 16)
    val events = _events.asSharedFlow()

    fun emit(event: InboundSmsEvent) {
        _events.tryEmit(event)
    }
}

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)
        if (messages.isEmpty()) return

        val sender = messages.firstOrNull()?.originatingAddress ?: "Unknown"
        val body = messages.joinToString("") { it.messageBody.orEmpty() }
        SmsEventBus.emit(
            InboundSmsEvent(
                from = sender,
                body = body.take(160),
                timestampMs = System.currentTimeMillis()
            )
        )
    }
}

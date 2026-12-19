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

    @Volatile private var lastKey: String = ""
    @Volatile private var lastEmitMs: Long = 0L

    fun emit(event: InboundSmsEvent) {
        val normalizedBody = event.body.trim()
        val key = "${event.from.filter { it.isDigit() }.takeLast(10).ifEmpty { event.from }}|$normalizedBody"
        val now = System.currentTimeMillis()
        if (key == lastKey && now - lastEmitMs < 4_000L) {
            return
        }
        lastKey = key
        lastEmitMs = now
        _events.tryEmit(event)
    }
}

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)?.filterNotNull().orEmpty()
        if (messages.isEmpty()) return

        val sender = messages.firstOrNull()?.originatingAddress ?: "Unknown"
        val body = messages.joinToString("") { it.messageBody.orEmpty() }
        val ts = messages.firstOrNull()?.timestampMillis?.takeIf { it > 0L } ?: System.currentTimeMillis()
        SmsEventBus.emit(
            InboundSmsEvent(
                from = sender,
                body = body.take(1600),
                timestampMs = ts
            )
        )
    }
}

package com.trrn.relay.gateway

import android.telecom.Call
import android.telecom.InCallService
import com.trrn.relay.protocol.CallState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

object TelecomStateRegistry {
    private val _callState = MutableStateFlow(CallState.IDLE)
    val callState: StateFlow<CallState> = _callState.asStateFlow()

    private val _activeNumber = MutableStateFlow<String?>(null)
    val activeNumber: StateFlow<String?> = _activeNumber.asStateFlow()

    private var activeCall: Call? = null

    fun attachCall(call: Call) {
        activeCall = call
        _activeNumber.value = call.details?.handle?.schemeSpecificPart
        updateFromAndroidState(call.details?.state ?: Call.STATE_NEW)
        call.registerCallback(object : Call.Callback() {
            override fun onStateChanged(call: Call, state: Int) {
                updateFromAndroidState(state)
            }
        })
    }

    fun detachCall(call: Call) {
        if (activeCall == call) {
            activeCall = null
            _callState.value = CallState.ENDED
        }
    }

    fun hangupActiveCall() {
        activeCall?.disconnect()
    }

    fun forceState(state: CallState, number: String? = _activeNumber.value) {
        _activeNumber.value = number
        _callState.value = state
    }

    private fun updateFromAndroidState(androidState: Int) {
        _callState.value = when (androidState) {
            Call.STATE_DIALING, Call.STATE_CONNECTING -> CallState.DIALING
            Call.STATE_RINGING -> CallState.RINGING
            Call.STATE_ACTIVE -> CallState.ACTIVE
            Call.STATE_DISCONNECTED, Call.STATE_DISCONNECTING -> CallState.ENDED
            else -> CallState.IDLE
        }
    }
}

class TrrnInCallService : InCallService() {
    override fun onCallAdded(call: Call) {
        super.onCallAdded(call)
        TelecomStateRegistry.attachCall(call)
    }

    override fun onCallRemoved(call: Call) {
        super.onCallRemoved(call)
        TelecomStateRegistry.detachCall(call)
    }
}

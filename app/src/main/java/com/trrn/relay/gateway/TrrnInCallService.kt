package com.trrn.relay.gateway

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.telecom.Call
import android.telecom.InCallService
import android.telecom.TelecomManager
import com.trrn.relay.protocol.CallState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

object TelecomStateRegistry {
    private val _callState = MutableStateFlow(CallState.IDLE)
    val callState: StateFlow<CallState> = _callState.asStateFlow()

    private val _activeNumber = MutableStateFlow<String?>(null)
    val activeNumber: StateFlow<String?> = _activeNumber.asStateFlow()

    private val _callDirection = MutableStateFlow("out")
    val callDirection: StateFlow<String> = _callDirection.asStateFlow()

    private val _activeRequestId = MutableStateFlow<String?>(null)
    val activeRequestId: StateFlow<String?> = _activeRequestId.asStateFlow()

    @Volatile
    private var activeCall: Call? = null

    @Volatile
    private var lastCallStartMs: Long = 0L

    @Volatile
    private var lastHangupMs: Long = 0L

    @Volatile
    private var callbackRef: Call.Callback? = null

    fun attachCall(call: Call) {
        activeCall?.let { old ->
            callbackRef?.let { cb -> runCatching { old.unregisterCallback(cb) } }
        }
        activeCall = call
        val number = call.details?.handle?.schemeSpecificPart
        if (!number.isNullOrBlank()) {
            _activeNumber.value = number
        }
        val state = call.details?.state ?: Call.STATE_NEW
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            _callDirection.value = if (call.details?.callDirection == Call.Details.DIRECTION_INCOMING) "in" else "out"
        } else if (state == Call.STATE_RINGING) {
            _callDirection.value = "in"
        }
        lastCallStartMs = System.currentTimeMillis()
        updateFromAndroidState(state)
        val cb = object : Call.Callback() {
            override fun onStateChanged(call: Call, newState: Int) {
                if (activeCall == call) {
                    val updatedNum = call.details?.handle?.schemeSpecificPart
                    if (!updatedNum.isNullOrBlank()) {
                        _activeNumber.value = updatedNum
                    }
                    updateFromAndroidState(newState)
                }
            }
        }
        callbackRef = cb
        call.registerCallback(cb)
    }

    fun detachCall(call: Call) {
        if (activeCall == call) {
            callbackRef?.let { cb -> runCatching { call.unregisterCallback(cb) } }
            callbackRef = null
            activeCall = null
            _callState.value = CallState.ENDED
            _activeRequestId.value = null
        }
    }

    @SuppressLint("MissingPermission")
    fun answerIncomingCall() {
        runCatching {
            activeCall?.answer(android.telecom.VideoProfile.STATE_AUDIO_ONLY)
        }
    }

    @SuppressLint("MissingPermission")
    fun rejectIncomingCall(context: Context? = null) {
        val rejected = runCatching {
            val call = activeCall
            if (call != null) {
                call.reject(false, null)
                activeCall = null
                true
            } else {
                false
            }
        }.getOrDefault(false)

        if (!rejected && context != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            runCatching {
                val tm = context.getSystemService(TelecomManager::class.java)
                @Suppress("DEPRECATION")
                tm?.endCall()
            }
        }
        _callState.value = CallState.ENDED
        _activeRequestId.value = null
    }

    @SuppressLint("MissingPermission")
    fun hangupActiveCall(context: Context? = null, force: Boolean = false) {
        val now = System.currentTimeMillis()
        // Prevent duplicate accidental hangup / butt-dial bounce
        if (!force && now - lastHangupMs < 600L) return
        lastHangupMs = now

        val disconnectedViaInCall = runCatching {
            val call = activeCall
            if (call != null) {
                if (call.details?.state == Call.STATE_RINGING) {
                    call.reject(false, null)
                } else {
                    call.disconnect()
                }
                activeCall = null
                true
            } else {
                false
            }
        }.getOrDefault(false)

        if (!disconnectedViaInCall && context != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            runCatching {
                val tm = context.getSystemService(TelecomManager::class.java)
                @Suppress("DEPRECATION")
                tm?.endCall()
            }
        }
        _callState.value = CallState.ENDED
        _activeRequestId.value = null
    }

    fun prepareOutgoingCall(number: String, requestId: String?) {
        _activeNumber.value = number
        _callDirection.value = "out"
        _activeRequestId.value = requestId
        lastCallStartMs = System.currentTimeMillis()
        _callState.value = CallState.DIALING
    }

    fun forceState(state: CallState, number: String? = _activeNumber.value) {
        _activeNumber.value = number
        _callState.value = state
        if (state == CallState.IDLE || state == CallState.ENDED || state == CallState.FAILED) {
            _activeRequestId.value = null
        }
    }

    private fun updateFromAndroidState(androidState: Int) {
        _callState.value = when (androidState) {
            Call.STATE_DIALING, Call.STATE_CONNECTING -> CallState.DIALING
            Call.STATE_RINGING -> {
                _callDirection.value = "in"
                CallState.RINGING
            }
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

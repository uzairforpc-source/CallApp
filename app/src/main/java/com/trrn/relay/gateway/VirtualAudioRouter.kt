package com.trrn.relay.gateway

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioManager
import android.os.Build
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Keeps the Actual Android phone's earpiece, speaker, and physical microphone silent
 * during relayed calls (including pre-call carrier early media, operator voice replies,
 * ads, and ringback tones) WITHOUT blocking the cellular modem TX uplink used by the
 * Actor iPhone's microphone or zeroing captured downlink audio:
 * 1. Mutes the physical Android mic via AudioManager.isMicrophoneMute = true (does NOT
 *    call Telecom InCallService.setMuted(true), which kills modem TX uplink on Qualcomm/MTK).
 * 2. Zeroes STREAM_VOICE_CALL volume + root volume_voice_earpiece/speaker/headset.
 * 3. Optionally simulates a wired 3.5mm headphone plug (DEVICE_OUT_WIRED_HEADPHONE = 0x8,
 *    no mic) via AudioSystem.setDeviceConnectionState AND root ACTION_HEADSET_PLUG broadcast
 *    so Telecom diverts call audio away from the earpiece and SystemUI shows the plug icon
 *    on ROMs that permit protected broadcasts.
 * 4. Runs a 350ms watchdog during calls and cleanly restores everything on call end.
 */
class VirtualAudioRouter(
    private val context: Context,
    private val onDiagnostic: (String) -> Unit
) {
    private val audioManager = context.getSystemService(AudioManager::class.java)
    private val engaged = AtomicBoolean(false)
    private val virtualPlugActive = AtomicBoolean(false)
    private val headsetBroadcastSent = AtomicBoolean(false)
    private val rootShellBusy = AtomicBoolean(false)
    private var watchdogJob: Job? = null

    private var savedVoiceCallVolume: Int? = null
    private var savedRingVolume: Int? = null
    private var savedMicMuteState: Boolean? = null
    private var savedSpeakerphoneState: Boolean? = null
    private var savedSystemSettings: Map<String, String> = emptyMap()
    @Volatile private var savedTinymixValues: List<Pair<String, String>> = emptyList()
    @Volatile private var forceUseApplied: Boolean = false
    @Volatile private var tinymixApplied: Boolean = false

    @Volatile
    var lastRouteNote: String = "Normal phone audio"
        private set

    fun isVirtualPlugActive(): Boolean = virtualPlugActive.get() || headsetBroadcastSent.get()

    @SuppressLint("PrivateApi")
    fun engageSilence(
        scope: CoroutineScope,
        muteHardware: Boolean,
        enableVirtualHeadphone: Boolean,
        silenceIncomingRing: Boolean = false
    ) {
        if (!muteHardware) return
        val am = audioManager ?: return
        val firstEngage = engaged.compareAndSet(false, true)

        runCatching {
            if (firstEngage) {
                savedVoiceCallVolume = am.getStreamVolume(AudioManager.STREAM_VOICE_CALL)
                savedRingVolume = am.getStreamVolume(AudioManager.STREAM_RING)
                savedMicMuteState = am.isMicrophoneMute
                @Suppress("DEPRECATION")
                savedSpeakerphoneState = am.isSpeakerphoneOn
            }
            @Suppress("DEPRECATION")
            am.isSpeakerphoneOn = false
            TelecomStateRegistry.setSpeaker(false)
            val minVol = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                am.getStreamMinVolume(AudioManager.STREAM_VOICE_CALL)
            } else {
                0
            }
            runCatching { am.setStreamVolume(AudioManager.STREAM_VOICE_CALL, 0, 0) }
                .onFailure { runCatching { am.setStreamVolume(AudioManager.STREAM_VOICE_CALL, minVol, 0) } }
            runCatching { am.adjustStreamVolume(AudioManager.STREAM_VOICE_CALL, AudioManager.ADJUST_MUTE, 0) }
            if (silenceIncomingRing) {
                runCatching { am.setStreamVolume(AudioManager.STREAM_RING, 0, 0) }
                runCatching { am.adjustStreamVolume(AudioManager.STREAM_RING, AudioManager.ADJUST_MUTE, 0) }
            }
            // Zero device-specific voice call volume indices directly via AudioSystem (bypasses AudioManager minVol=1 clamp)
            setVoiceCallDeviceVolumeZero()
            // Disable ONLY the physical Android mic HAL input (do NOT call InCallService.setMuted(true)
            // because on Qualcomm/MTK modems that kills TX uplink including iPhone voice injection!)
            am.isMicrophoneMute = true
        }

        if (enableVirtualHeadphone && !virtualPlugActive.get()) {
            val plugged = setVirtualWiredHeadphoneConnected(true)
            if (plugged) {
                virtualPlugActive.set(true)
                TelecomStateRegistry.setWiredHeadsetRoute()
                lastRouteNote = "Virtual 3.5mm headphone active · Android mic off"
                onDiagnostic("Virtual 3.5mm headphone engaged (AudioSystem DEVICE_OUT_WIRED_HEADPHONE).")
            }
        } else if (!enableVirtualHeadphone && (virtualPlugActive.get() || headsetBroadcastSent.get())) {
            detachVirtualHeadphone(scope)
        }

        // Force AudioPolicyManager to send voice call audio to wired headphone (never earpiece/speaker)
        if (enableVirtualHeadphone && setForceUseCommunication(FORCE_HEADPHONES)) {
            forceUseApplied = true
        }
        setVoiceCallDeviceVolumeZero()

        if (firstEngage) {
            snapshotAndApplyRootAsync(scope, silenceIncomingRing, enableVirtualHeadphone)
        } else {
            applyRootSilenceAsync(scope, silenceIncomingRing)
        }

        ensureWatchdog(scope, muteHardware, enableVirtualHeadphone, silenceIncomingRing)
    }

    private fun ensureWatchdog(
        scope: CoroutineScope,
        muteHardware: Boolean,
        enableVirtualHeadphone: Boolean,
        silenceIncomingRing: Boolean
    ) {
        if (watchdogJob?.isActive == true) return
        watchdogJob = scope.launch(Dispatchers.IO) {
            var ticks = 0
            while (isActive && engaged.get()) {
                delay(350L)
                if (!engaged.get() || !muteHardware) break
                val am = audioManager ?: break
                var volumeJumped = false
                runCatching {
                    @Suppress("DEPRECATION")
                    if (am.isSpeakerphoneOn) am.isSpeakerphoneOn = false
                    if (!am.isMicrophoneMute) am.isMicrophoneMute = true
                    if (am.getStreamVolume(AudioManager.STREAM_VOICE_CALL) > 0) {
                        am.setStreamVolume(AudioManager.STREAM_VOICE_CALL, 0, 0)
                        am.adjustStreamVolume(AudioManager.STREAM_VOICE_CALL, AudioManager.ADJUST_MUTE, 0)
                        volumeJumped = true
                    }
                    if (silenceIncomingRing && am.getStreamVolume(AudioManager.STREAM_RING) > 0) {
                        am.setStreamVolume(AudioManager.STREAM_RING, 0, 0)
                        am.adjustStreamVolume(AudioManager.STREAM_RING, AudioManager.ADJUST_MUTE, 0)
                        volumeJumped = true
                    }
                    if (enableVirtualHeadphone && (virtualPlugActive.get() || headsetBroadcastSent.get())) {
                        TelecomStateRegistry.setWiredHeadsetRoute()
                        if (setForceUseCommunication(FORCE_HEADPHONES)) {
                            forceUseApplied = true
                        }
                    }
                    setVoiceCallDeviceVolumeZero()
                }
                ticks++
                // Only hit root shell when volume actually bounced up or every ~4.2s
                if (volumeJumped || ticks % 12 == 0) {
                    applyRootSilenceSync(silenceIncomingRing)
                }
            }
        }
    }

    fun restore(scope: CoroutineScope) {
        watchdogJob?.cancel()
        watchdogJob = null
        if (!engaged.compareAndSet(true, false)) {
            if (virtualPlugActive.get() || headsetBroadcastSent.get()) {
                detachVirtualHeadphone(scope)
            }
            return
        }

        detachVirtualHeadphone(scope)
        if (forceUseApplied) {
            setForceUseCommunication(FORCE_NONE)
            forceUseApplied = false
        }

        val am = audioManager
        val savedVoice = savedVoiceCallVolume
        val savedRing = savedRingVolume
        val savedMute = savedMicMuteState
        val savedSpeaker = savedSpeakerphoneState
        val savedSys = savedSystemSettings
        val savedMixer = savedTinymixValues
        val hadMixer = tinymixApplied

        runCatching {
            if (am != null) {
                runCatching { am.adjustStreamVolume(AudioManager.STREAM_VOICE_CALL, AudioManager.ADJUST_UNMUTE, 0) }
                savedVoice?.let {
                    runCatching { am.setStreamVolume(AudioManager.STREAM_VOICE_CALL, it, 0) }
                    restoreVoiceCallDeviceVolume(it)
                }
                savedRing?.let {
                    runCatching { am.adjustStreamVolume(AudioManager.STREAM_RING, AudioManager.ADJUST_UNMUTE, 0) }
                    runCatching { am.setStreamVolume(AudioManager.STREAM_RING, it, 0) }
                }
                runCatching { am.isMicrophoneMute = savedMute ?: false }
                @Suppress("DEPRECATION")
                if (savedSpeaker != null) {
                    am.isSpeakerphoneOn = savedSpeaker
                    TelecomStateRegistry.setSpeaker(savedSpeaker)
                }
            }
        }

        scope.launch(Dispatchers.IO) {
            runCatching {
                val cmd = buildString {
                    if (savedVoice != null) {
                        append("(cmd audio set-stream-volume 0 $savedVoice 0 2>/dev/null || ")
                        append("cmd media_session volume --stream 0 --set $savedVoice 2>/dev/null || ")
                        append("media volume --stream 0 --set $savedVoice 2>/dev/null); ")
                    }
                    if (savedRing != null) {
                        append("(cmd audio set-stream-volume 2 $savedRing 0 2>/dev/null || ")
                        append("cmd media_session volume --stream 2 --set $savedRing 2>/dev/null || ")
                        append("media volume --stream 2 --set $savedRing 2>/dev/null); ")
                    }
                    savedSys.forEach { (key, value) ->
                        append("settings put system $key $value 2>/dev/null; ")
                    }
                    if (hadMixer && savedMixer.isNotEmpty()) {
                        savedMixer.forEach { (name, value) ->
                            val safeName = name.replace("'", "'\"'\"'")
                            val safeVal = value.replace("'", "'\"'\"'")
                            append("tinymix '$safeName' '$safeVal' 2>/dev/null; ")
                        }
                    }
                }
                if (cmd.isNotBlank() && RootShell.hasRoot()) {
                    RootShell.exec(cmd)
                }
            }
        }

        savedVoiceCallVolume = null
        savedRingVolume = null
        savedMicMuteState = null
        savedSpeakerphoneState = null
        savedSystemSettings = emptyMap()
        savedTinymixValues = emptyList()
        tinymixApplied = false
        lastRouteNote = "Normal phone audio"
    }

    private fun detachVirtualHeadphone(scope: CoroutineScope) {
        if (virtualPlugActive.compareAndSet(true, false)) {
            setVirtualWiredHeadphoneConnected(false)
            onDiagnostic("Virtual 3.5mm headphone detached — normal audio restored.")
        }
        if (headsetBroadcastSent.compareAndSet(true, false)) {
            scope.launch(Dispatchers.IO) {
                if (RootShell.hasRoot()) {
                    RootShell.exec("am broadcast -a android.intent.action.HEADSET_PLUG --ei state 0 --ei microphone 0 --es name SimpleCall 2>/dev/null")
                }
            }
        }
    }

    private fun snapshotAndApplyRootAsync(
        scope: CoroutineScope,
        silenceIncomingRing: Boolean,
        enableVirtualHeadphone: Boolean
    ) {
        scope.launch(Dispatchers.IO) {
            if (!rootShellBusy.compareAndSet(false, true)) return@launch
            try {
                if (RootShell.hasRoot()) {
                    runCatching {
                        val keys = listOf(
                            "volume_voice_earpiece",
                            "volume_voice_speaker",
                            "volume_voice_headset",
                            "volume_ring_speaker"
                        )
                        val batchCmd = keys.joinToString("; ") { k -> "echo \"$k=\$(settings get system $k 2>/dev/null)\"" }
                        val res = RootShell.exec(batchCmd)
                        val snapshot = mutableMapOf<String, String>()
                        res.output.lines().forEach { line ->
                            val idx = line.indexOf('=')
                            if (idx > 0) {
                                val k = line.substring(0, idx).trim()
                                val v = line.substring(idx + 1).trim()
                                if (k in keys && v.isNotEmpty() && v != "null" && v.all { it.isDigit() }) {
                                    snapshot[k] = v
                                }
                            }
                        }
                        if (engaged.get()) {
                            savedSystemSettings = snapshot
                        }
                    }
                    // Snapshot & mute physical earpiece/speaker codec switches via tinymix (does not touch VOICE_CALL DSP capture)
                    if (engaged.get()) {
                        snapshotAndMuteHardwareOutputsViaTinymix()
                    }
                }
                if (engaged.get()) {
                    applyRootSilenceSync(silenceIncomingRing)
                    if (enableVirtualHeadphone) {
                        // Also send protected HEADSET_PLUG broadcast via persistent root shell so SystemUI/Telecom
                        // may show the headphone icon and route off the earpiece on supporting ROMs.
                        val bRes = if (RootShell.hasRoot()) {
                            RootShell.exec("am broadcast -a android.intent.action.HEADSET_PLUG --ei state 1 --ei microphone 0 --es name SimpleCall")
                        } else {
                            RootCommandResult(-1, "")
                        }
                        if (bRes.ok && bRes.output.contains("Broadcast completed")) {
                            headsetBroadcastSent.set(true)
                            TelecomStateRegistry.setWiredHeadsetRoute()
                        }
                        lastRouteNote = when {
                            virtualPlugActive.get() && headsetBroadcastSent.get() ->
                                "Virtual 3.5mm headphone active (audio + icon) · Android mic off"
                            virtualPlugActive.get() ->
                                "Virtual 3.5mm audio route active (no status icon on this ROM) · Android mic off"
                            headsetBroadcastSent.get() ->
                                "Virtual headset signal sent + root mute · Android mic off"
                            else ->
                                "Strict root + software mute (ROM blocks virtual 3.5mm jack) · Android mic off"
                        }
                        onDiagnostic(lastRouteNote)
                    } else {
                        lastRouteNote = "Strict root + software mute · Android mic off"
                    }
                }
            } finally {
                rootShellBusy.set(false)
            }
        }
    }

    private fun applyRootSilenceAsync(scope: CoroutineScope, silenceIncomingRing: Boolean) {
        scope.launch(Dispatchers.IO) {
            if (!rootShellBusy.compareAndSet(false, true)) return@launch
            try {
                applyRootSilenceSync(silenceIncomingRing)
            } finally {
                rootShellBusy.set(false)
            }
        }
    }

    private fun applyRootSilenceSync(silenceIncomingRing: Boolean) {
        runCatching {
            val cmd = buildString {
                append("(cmd audio set-stream-volume 0 0 0 2>/dev/null || ")
                append("cmd media_session volume --stream 0 --set 0 2>/dev/null || ")
                append("media volume --stream 0 --set 0 2>/dev/null); ")
                append("settings put system volume_voice_earpiece 0 2>/dev/null; ")
                append("settings put system volume_voice_speaker 0 2>/dev/null; ")
                append("settings put system volume_voice_headset 0 2>/dev/null")
                if (silenceIncomingRing) {
                    append("; (cmd audio set-stream-volume 2 0 0 2>/dev/null || ")
                    append("cmd media_session volume --stream 2 --set 0 2>/dev/null || ")
                    append("media volume --stream 2 --set 0 2>/dev/null); ")
                    append("settings put system volume_ring_speaker 0 2>/dev/null")
                }
            }
            if (RootShell.hasRoot()) {
                RootShell.exec(cmd)
            }
        }
    }

    @SuppressLint("PrivateApi")
    private fun setVirtualWiredHeadphoneConnected(connected: Boolean): Boolean {
        val state = if (connected) DEVICE_STATE_AVAILABLE else DEVICE_STATE_UNAVAILABLE
        val modernOk = runCatching {
            val audioSystemClass = Class.forName("android.media.AudioSystem")
            val attrClass = Class.forName("android.media.AudioDeviceAttributes")
            val ctor = attrClass.getConstructor(
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType,
                String::class.java
            )
            // ROLE_OUTPUT = 2, AudioDeviceInfo.TYPE_WIRED_HEADPHONES = 4
            val attrs = ctor.newInstance(2, 4, "")
            val method = audioSystemClass.getMethod(
                "setDeviceConnectionState",
                attrClass,
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType
            )
            val res = method.invoke(null, attrs, state, AUDIO_FORMAT_DEFAULT) as? Int ?: -1
            res == 0
        }.getOrDefault(false)
        if (modernOk) return true

        val legacy5Ok = runCatching {
            val audioSystemClass = Class.forName("android.media.AudioSystem")
            val method = audioSystemClass.getMethod(
                "setDeviceConnectionState",
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType,
                String::class.java,
                String::class.java,
                Int::class.javaPrimitiveType
            )
            val res = method.invoke(
                null,
                DEVICE_OUT_WIRED_HEADPHONE,
                state,
                "",
                "SimpleCallVirtualJack",
                AUDIO_FORMAT_DEFAULT
            ) as? Int ?: -1
            res == 0
        }.getOrDefault(false)
        if (legacy5Ok) return true

        return runCatching {
            val audioSystemClass = Class.forName("android.media.AudioSystem")
            val method = audioSystemClass.getMethod(
                "setDeviceConnectionState",
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType,
                String::class.java,
                String::class.java
            )
            val res = method.invoke(
                null,
                DEVICE_OUT_WIRED_HEADPHONE,
                state,
                "",
                "SimpleCallVirtualJack"
            ) as? Int ?: -1
            res == 0
        }.getOrDefault(false)
    }

    @SuppressLint("PrivateApi")
    private fun setForceUseCommunication(config: Int): Boolean {
        return runCatching {
            val audioSystemClass = Class.forName("android.media.AudioSystem")
            val method = audioSystemClass.getMethod(
                "setForceUse",
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType
            )
            val res = method.invoke(null, FOR_COMMUNICATION, config) as? Int ?: -1
            res == 0
        }.getOrDefault(false)
    }

    @SuppressLint("PrivateApi")
    private fun setVoiceCallDeviceVolumeZero() {
        runCatching {
            val audioSystemClass = Class.forName("android.media.AudioSystem")
            val method = audioSystemClass.getMethod(
                "setStreamVolumeIndex",
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType
            )
            for (device in VOICE_OUTPUT_DEVICES) {
                runCatching { method.invoke(null, AudioManager.STREAM_VOICE_CALL, 0, device) }
            }
        }
    }

    @SuppressLint("PrivateApi")
    private fun restoreVoiceCallDeviceVolume(index: Int) {
        runCatching {
            val audioSystemClass = Class.forName("android.media.AudioSystem")
            val method = audioSystemClass.getMethod(
                "setStreamVolumeIndex",
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType
            )
            for (device in VOICE_OUTPUT_DEVICES) {
                runCatching { method.invoke(null, AudioManager.STREAM_VOICE_CALL, index, device) }
            }
        }
    }

    /**
     * Conservatively mutes ONLY physical earpiece/speaker transducer switches via tinymix
     * (never muting modem DSP voice capture or telephony TX uplink) and saves exact original values
     * so every switch is restored cleanly when the call ends.
     */
    private fun snapshotAndMuteHardwareOutputsViaTinymix() {
        runCatching {
            if (!RootShell.hasRoot()) return
            val check = RootShell.exec("command -v tinymix 2>/dev/null")
            if (!check.ok || check.output.isBlank()) return

            val candidates = listOf(
                "EAR_S" to "0",
                "EAR Switch" to "0",
                "Earpiece Switch" to "0",
                "Receiver Switch" to "0",
                "Handset Switch" to "0",
                "RCV_AMP" to "0",
                "RCV Switch" to "0",
                "Speaker Switch" to "0",
                "SPK Switch" to "0",
                "SPK_AMP" to "0",
                "Ext_Speaker_Amp Switch" to "0",
                "Ext_Rec_Amp Switch" to "0",
                "Handset_PGA_GAIN" to "0",
                "Headset Volume" to "0",
                "Handset Volume" to "0",
                "Earpiece Volume" to "0",
                "Speaker Volume" to "0",
                "EAR_PA" to "0",
                "SPK_PA" to "0"
            )
            val saved = mutableListOf<Pair<String, String>>()
            val listRes = RootShell.exec("tinymix 2>/dev/null")
            if (!listRes.ok || listRes.output.isBlank()) return
            val availableLines = listRes.output.lines()

            val muteCmd = buildString {
                for ((ctrl, muteVal) in candidates) {
                    val tokenRegex = Regex("""^\d+\s+\S+\s+\d+\s+""" + Regex.escape(ctrl) + """(?:\s{2,}|\t+)(.+)$""")
                    val matchLine = availableLines.firstOrNull { line ->
                        tokenRegex.containsMatchIn(line.trim())
                    } ?: continue
                    val rawValuePart = tokenRegex.find(matchLine.trim())?.groupValues?.getOrNull(1)?.trim() ?: continue
                    // Handle BOOL ("On"/"Off"), INT ("12 (ds range 0->100)"), and ENUM (">Off On" or "Off On")
                    val currentToken = when {
                        rawValuePart.contains(">") -> {
                            Regex(""">([^\s]+)""").find(rawValuePart)?.groupValues?.getOrNull(1) ?: ""
                        }
                        rawValuePart.startsWith("On", ignoreCase = true) -> "On"
                        rawValuePart.startsWith("Off", ignoreCase = true) -> "Off"
                        else -> rawValuePart.substringBefore(' ').substringBefore(',').trim()
                    }
                    if (currentToken.isEmpty()) continue
                    val targetVal = when {
                        currentToken.equals("On", ignoreCase = true) -> "Off"
                        currentToken.equals("Off", ignoreCase = true) -> "Off"
                        currentToken.all { it.isDigit() } -> muteVal
                        else -> continue
                    }
                    if (!currentToken.equals(targetVal, ignoreCase = true)) {
                        saved.add(ctrl to currentToken)
                        val safeCtrl = ctrl.replace("'", "'\"'\"'")
                        append("tinymix '$safeCtrl' '$targetVal' 2>/dev/null; ")
                    }
                }
            }
            if (muteCmd.isNotBlank() && engaged.get()) {
                savedTinymixValues = saved
                RootShell.exec(muteCmd)
                tinymixApplied = true
                onDiagnostic("Muted ${saved.size} physical earpiece/speaker mixer controls (restored on call end).")
            }
        }
    }

    companion object {
        private const val DEVICE_OUT_EARPIECE = 0x1
        private const val DEVICE_OUT_SPEAKER = 0x2
        private const val DEVICE_OUT_WIRED_HEADSET = 0x4
        private const val DEVICE_OUT_WIRED_HEADPHONE = 0x8
        private val VOICE_OUTPUT_DEVICES = intArrayOf(
            DEVICE_OUT_EARPIECE,
            DEVICE_OUT_SPEAKER,
            DEVICE_OUT_WIRED_HEADSET,
            DEVICE_OUT_WIRED_HEADPHONE
        )
        private const val FOR_COMMUNICATION = 0
        private const val FORCE_NONE = 0
        private const val FORCE_HEADPHONES = 2
        private const val DEVICE_STATE_UNAVAILABLE = 0
        private const val DEVICE_STATE_AVAILABLE = 1
        private const val AUDIO_FORMAT_DEFAULT = 0
    }
}

package com.trrn.relay.gateway

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Process
import androidx.core.content.ContextCompat
import com.trrn.relay.protocol.AudioHalStatus
import com.trrn.relay.protocol.TrrnConstants
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

data class AudioCapabilityReport(
    val rootBinaryPresent: Boolean,
    val hasCaptureAudioOutput: Boolean,
    val hasModifyAudioRouting: Boolean,
    val telephonyOutputDevice: AudioDeviceInfo?,
    val halStatus: AudioHalStatus,
    val diagnosticMessage: String
)

/**
 * Gateway-side cellular audio bridge with bounded jitter smoothing:
 * - Captures cellular downlink/ringback audio using VOICE_CALL with VOICE_DOWNLINK fallback.
 * - Buffers incoming Actor mic PCM through a small jitter queue (2-frame pre-buffer, max 12 frames)
 *   and writes full frames cleanly to TYPE_TELEPHONY so audio never jerks or clips mid-word.
 */
class GatewayAudioBridge(
    private val context: Context,
    private val onDiagnostic: (String) -> Unit
) {
    private val audioManager = context.getSystemService(AudioManager::class.java)
    private val running = AtomicBoolean(false)
    private var captureJob: Job? = null
    private var playbackJob: Job? = null
    private var audioRecord: AudioRecord? = null
    private var audioTrack: AudioTrack? = null
    private val uplinkQueue = ArrayBlockingQueue<ByteArray>(12) // Max ~240ms jitter cap
    private val txFrameCount = AtomicLong(0)
    private val rxFrameCount = AtomicLong(0)
    private val nonZeroTxFrames = AtomicLong(0)
    private val consecutiveZeroFrames = AtomicLong(0)
    private val silentWarningLogged = AtomicBoolean(false)

    fun inspectCapabilities(): AudioCapabilityReport {
        val hasCapture = ContextCompat.checkSelfPermission(
            context,
            "android.permission.CAPTURE_AUDIO_OUTPUT"
        ) == PackageManager.PERMISSION_GRANTED
        val hasRouting = ContextCompat.checkSelfPermission(
            context,
            "android.permission.MODIFY_AUDIO_ROUTING"
        ) == PackageManager.PERMISSION_GRANTED

        val rootPresent = listOf(
            "/system/bin/su",
            "/system/xbin/su",
            "/sbin/su",
            "/data/adb/magisk"
        ).any { java.io.File(it).exists() }

        val telephonySink = audioManager?.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
            ?.firstOrNull { it.type == AudioDeviceInfo.TYPE_TELEPHONY }

        val status = when {
            !hasCapture || !hasRouting -> AudioHalStatus.NO_ROOT_PRIVILEGE
            telephonySink == null -> AudioHalStatus.UNSUPPORTED_TELEPHONY_SINK
            else -> AudioHalStatus.SUPPORTED
        }

        val diagnostic = when (status) {
            AudioHalStatus.SUPPORTED ->
                "HAL ready: VOICE_CALL capture permitted and TYPE_TELEPHONY sink (${telephonySink?.productName}) present."
            AudioHalStatus.UNSUPPORTED_TELEPHONY_SINK ->
                "Device HAL did not expose AudioDeviceInfo.TYPE_TELEPHONY output device. Uplink audio injection is device-dependent and unavailable on this HAL."
            AudioHalStatus.UNSUPPORTED_VOICE_CALL_SOURCE ->
                "Audio HAL rejected VOICE_CALL / VOICE_DOWNLINK capture source."
            AudioHalStatus.NO_ROOT_PRIVILEGE ->
                "Privileged permissions CAPTURE_AUDIO_OUTPUT / MODIFY_AUDIO_ROUTING not granted. Install Magisk priv-app module."
        }

        return AudioCapabilityReport(
            rootBinaryPresent = rootPresent,
            hasCaptureAudioOutput = hasCapture,
            hasModifyAudioRouting = hasRouting,
            telephonyOutputDevice = telephonySink,
            halStatus = status,
            diagnosticMessage = diagnostic
        )
    }

    @SuppressLint("MissingPermission")
    fun startBridge(
        scope: CoroutineScope,
        onCapturedPcmFrame: (ByteArray) -> Unit
    ): AudioCapabilityReport {
        stopBridge()
        val report = inspectCapabilities()
        onDiagnostic("Audio bridge capability check: ${report.halStatus} — ${report.diagnosticMessage}")

        if (report.halStatus == AudioHalStatus.NO_ROOT_PRIVILEGE) {
            return report
        }

        // 1. Setup jitter-tolerant AudioTrack routed to TYPE_TELEPHONY for smooth uplink injection (120ms buffer)
        val minTrackBuf = AudioTrack.getMinBufferSize(
            TrrnConstants.SAMPLE_RATE_HZ,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        ).coerceAtLeast(TrrnConstants.PCM_BYTES_PER_FRAME * 6)

        if (report.telephonyOutputDevice != null) {
            val track = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setSampleRate(TrrnConstants.SAMPLE_RATE_HZ)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .build()
                )
                .setBufferSizeInBytes(minTrackBuf)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                .build()

            val routed = track.setPreferredDevice(report.telephonyOutputDevice)
            if (!routed) {
                onDiagnostic("WARN: AudioTrack.setPreferredDevice(TYPE_TELEPHONY) returned false — releasing track to prevent internal speaker leak.")
                runCatching { track.release() }
            } else {
                onDiagnostic("AudioTrack routed to TYPE_TELEPHONY (${report.telephonyOutputDevice.id}, buf=${minTrackBuf}B).")
                track.play()
                audioTrack = track
            }
        } else {
            onDiagnostic("WARN: Skipping TYPE_TELEPHONY AudioTrack injection; HAL does not expose telephony output sink.")
        }

        // 2. Setup AudioRecord for VOICE_CALL -> VOICE_DOWNLINK fallback (80ms buffer)
        val minRecBuf = AudioRecord.getMinBufferSize(
            TrrnConstants.SAMPLE_RATE_HZ,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        ).coerceAtLeast(TrrnConstants.PCM_BYTES_PER_FRAME * 4)

        val candidateSources = listOf(
            MediaRecorder.AudioSource.VOICE_CALL,
            MediaRecorder.AudioSource.VOICE_DOWNLINK
        )

        var initializedRecord: AudioRecord? = null
        for (source in candidateSources) {
            val rec = runCatching {
                AudioRecord(
                    source,
                    TrrnConstants.SAMPLE_RATE_HZ,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    minRecBuf
                )
            }.getOrNull()

            if (rec != null && rec.state == AudioRecord.STATE_INITIALIZED) {
                initializedRecord = rec
                onDiagnostic("AudioRecord initialized using source=$source (16kHz mono 20ms).")
                break
            } else {
                rec?.release()
                onDiagnostic("AudioRecord source=$source failed to initialize on this device HAL.")
            }
        }

        if (initializedRecord == null) {
            onDiagnostic("ERROR: Both VOICE_CALL and VOICE_DOWNLINK capture failed. Downlink audio unavailable.")
            runCatching {
                audioTrack?.stop()
                audioTrack?.release()
            }
            audioTrack = null
            return report.copy(
                halStatus = AudioHalStatus.UNSUPPORTED_VOICE_CALL_SOURCE,
                diagnosticMessage = "HAL rejected VOICE_CALL and VOICE_DOWNLINK AudioRecord sources."
            )
        }

        audioRecord = initializedRecord
        uplinkQueue.clear()
        txFrameCount.set(0)
        rxFrameCount.set(0)
        nonZeroTxFrames.set(0)
        consecutiveZeroFrames.set(0)
        silentWarningLogged.set(false)
        running.set(true)
        initializedRecord.startRecording()

        captureJob = scope.launch(Dispatchers.IO) {
            runCatching { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO) }
            val frame = ByteArray(TrrnConstants.PCM_BYTES_PER_FRAME)
            while (isActive && running.get()) {
                val read = initializedRecord.read(frame, 0, frame.size)
                if (read == frame.size) {
                    val n = txFrameCount.incrementAndGet()
                    if (n == 1L) {
                        onDiagnostic("Capturing cellular call/ringback audio — streaming to Actor phone.")
                    }
                    var hasSignal = false
                    var i = 0
                    while (i + 1 < frame.size) {
                        val sample = ((frame[i + 1].toInt() shl 8) or (frame[i].toInt() and 0xFF)).toShort().toInt()
                        if (sample > 8 || sample < -8) {
                            hasSignal = true
                            break
                        }
                        i += 2
                    }
                    if (hasSignal) {
                        nonZeroTxFrames.incrementAndGet()
                        consecutiveZeroFrames.set(0)
                        silentWarningLogged.set(false)
                    } else {
                        val zeros = consecutiveZeroFrames.incrementAndGet()
                        if (zeros == 25L && silentWarningLogged.compareAndSet(false, true)) {
                            onDiagnostic("WARN: AudioRecord returned 25 consecutive silent frames — will restart when call becomes ACTIVE.")
                        }
                    }
                    onCapturedPcmFrame(frame.copyOf())
                }
            }
        }

        // Dedicated jitter-smoothed uplink writer (pre-buffers 2 frames = 40ms before writing full frames)
        val activeTrack = audioTrack
        if (activeTrack != null) {
            playbackJob = scope.launch(Dispatchers.IO) {
                runCatching { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO) }
                var primed = false
                while (isActive && running.get()) {
                    if (!primed && uplinkQueue.size < 2) {
                        kotlinx.coroutines.delay(15L)
                        continue
                    }
                    primed = true
                    val next = uplinkQueue.poll(60L, TimeUnit.MILLISECONDS)
                    if (next != null) {
                        runCatching {
                            activeTrack.write(next, 0, next.size, AudioTrack.WRITE_BLOCKING)
                        }
                    } else {
                        primed = false
                    }
                }
            }
        }

        return report
    }

    fun isCapturing(): Boolean = running.get() && captureJob?.isActive == true

    fun isCapturingNonZero(): Boolean = isCapturing() && nonZeroTxFrames.get() > 0L

    fun hasSilentCaptureWarning(): Boolean = isCapturing() && consecutiveZeroFrames.get() >= 25L

    fun writeRemoteUplinkPcm(pcmFrame: ByteArray) {
        if (!running.get() || audioTrack == null) return
        val n = rxFrameCount.incrementAndGet()
        if (n == 1L) {
            onDiagnostic("Receiving Actor mic audio over UDP.")
        }
        // Keep queue bounded without stalling the UDP receive thread
        if (!uplinkQueue.offer(pcmFrame)) {
            uplinkQueue.poll()
            uplinkQueue.offer(pcmFrame)
        }
    }

    fun stopBridge() {
        running.set(false)
        txFrameCount.set(0)
        rxFrameCount.set(0)
        nonZeroTxFrames.set(0)
        consecutiveZeroFrames.set(0)
        silentWarningLogged.set(false)
        uplinkQueue.clear()
        captureJob?.cancel()
        captureJob = null
        playbackJob?.cancel()
        playbackJob = null
        runCatching {
            audioRecord?.stop()
            audioRecord?.release()
        }
        audioRecord = null
        runCatching {
            audioTrack?.stop()
            audioTrack?.release()
        }
        audioTrack = null
    }
}

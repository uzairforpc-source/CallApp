package com.trrn.relay.protocol

import android.net.Uri
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

object TrrnConstants {
    const val WS_PORT = 47800
    const val UDP_PORT = 47804
    const val UDP_DISCOVERY_PORT = 47805
    const val MDNS_SERVICE_TYPE = "_trrn._tcp."
    const val PROTOCOL_VERSION = 1

    const val SAMPLE_RATE_HZ = 16000
    const val CHANNELS = 1
    const val FRAME_DURATION_MS = 20
    const val SAMPLES_PER_FRAME = 320
    const val PCM_BYTES_PER_FRAME = 640

    const val UDP_MAGIC: Short = 0x5452 // "TR"
    const val UDP_HEADER_SIZE = 12
    const val GCM_NONCE_SIZE = 12
    const val GCM_TAG_BITS = 128
}

enum class AppRole {
    GATEWAY,
    TERMINAL
}

enum class CallState {
    IDLE,
    DIALING,
    RINGING,
    ACTIVE,
    ENDED,
    FAILED
}

enum class AudioHalStatus {
    SUPPORTED,
    UNSUPPORTED_TELEPHONY_SINK,
    UNSUPPORTED_VOICE_CALL_SOURCE,
    NO_ROOT_PRIVILEGE
}

@Serializable
data class SimSlotInfo(
    val slotIndex: Int,
    val label: String,
    val carrier: String,
    val ready: Boolean,
    val signalBars: Int, // 0..4 Android signal bars
    val networkType: String = "",
    val accountId: String? = null
)

@Serializable
data class ContactEntry(
    val id: String,
    val name: String,
    val phone: String
)

@Serializable
data class CallLogEntry(
    val id: String,
    val number: String,
    val simSlot: Int = 0,
    val callType: String = "outgoing", // "incoming", "outgoing", "missed", "rejected"
    val durationSec: Int = 0,
    val timestampMs: Long = 0L,
    val timestamp: String = ""
)

@Serializable
data class SmsMessageEntry(
    val id: String,
    val address: String,
    val body: String,
    val direction: String, // "in" or "out"
    val timestamp: Long,
    val simSlot: Int = 0,
    val status: String = "sent", // "sending", "sent", "failed"
    val error: String? = null,
    val requestId: String? = null
)

@Serializable
data class PairingPayload(
    val deviceId: String,
    val deviceName: String,
    val ip: String,
    val port: Int,
    val token: String,
    val pin: String,
    val protocolVersion: Int = TrrnConstants.PROTOCOL_VERSION
) {
    fun toUriString(): String {
        return Uri.Builder()
            .scheme("trrn")
            .authority("pair")
            .appendQueryParameter("id", deviceId)
            .appendQueryParameter("name", deviceName)
            .appendQueryParameter("ip", ip)
            .appendQueryParameter("port", port.toString())
            .appendQueryParameter("token", token)
            .appendQueryParameter("pin", pin)
            .appendQueryParameter("v", protocolVersion.toString())
            .build()
            .toString()
    }

    companion object {
        fun parseUri(raw: String): Result<PairingPayload> {
            return runCatching {
                val uri = Uri.parse(raw.trim())
                require(uri.scheme == "trrn" && uri.host == "pair") {
                    "Unsupported QR scheme. Expected trrn://pair"
                }
                val id = uri.getQueryParameter("id").orEmpty()
                val ip = uri.getQueryParameter("ip").orEmpty()
                val token = uri.getQueryParameter("token").orEmpty()
                val pin = uri.getQueryParameter("pin").orEmpty()
                val port = uri.getQueryParameter("port")?.toIntOrNull() ?: TrrnConstants.WS_PORT
                val version = uri.getQueryParameter("v")?.toIntOrNull() ?: TrrnConstants.PROTOCOL_VERSION
                val name = uri.getQueryParameter("name") ?: "Trrn Gateway"
                require(id.isNotBlank() && ip.isNotBlank() && token.isNotBlank()) {
                    "Missing required pairing fields (id, ip, token)"
                }
                require(pin.matches(Regex("^\\d{6}$"))) {
                    "Invalid 6-digit pairing PIN"
                }
                PairingPayload(id, name, ip, port, token, pin, version)
            }
        }
    }
}

@Serializable
data class DiscoveredGateway(
    val deviceId: String,
    val deviceName: String,
    val ip: String,
    val port: Int = TrrnConstants.WS_PORT,
    val udpPort: Int = TrrnConstants.UDP_PORT,
    val protocolVersion: Int = TrrnConstants.PROTOCOL_VERSION,
    val simCarrier: String = "Unknown",
    val audioHalStatus: String = AudioHalStatus.SUPPORTED.name
)

@Serializable
data class SignalingEnvelope(
    val type: String,
    val protocolVersion: Int = TrrnConstants.PROTOCOL_VERSION,
    val deviceId: String? = null,
    val deviceName: String? = null,
    val role: String? = null,
    val token: String? = null,
    val pin: String? = null,
    val sessionToken: String? = null,
    val number: String? = null,
    val simSlot: Int? = null,
    val requestId: String? = null,
    val state: String? = null,
    val reason: String? = null,
    val code: String? = null,
    val message: String? = null,
    val udpPort: Int? = null,
    val sampleRate: Int? = null,
    val channels: Int? = null,
    val frameDurationMs: Int? = null,
    val encrypted: Boolean? = null,
    val seq: Long? = null,
    val timestamp: Long? = null,
    val from: String? = null,
    val to: String? = null,
    val body: String? = null,
    val preview: String? = null,
    val success: Boolean? = null,
    val contacts: List<ContactEntry>? = null,
    val messages: List<SmsMessageEntry>? = null,
    val smsMessage: SmsMessageEntry? = null,
    val callLogs: List<CallLogEntry>? = null,
    val direction: String? = null, // "in" or "out"
    val ussdCode: String? = null,
    val ssid: String? = null,
    val simReady: Boolean? = null,
    val simCarrier: String? = null,
    val simSlots: List<SimSlotInfo>? = null,
    val activeSimSlot: Int? = null,
    val rootGranted: Boolean? = null,
    val captureAudioOutput: Boolean? = null,
    val modifyAudioRouting: Boolean? = null,
    val audioHalStatus: String? = null,
    val audioDiagnostic: String? = null,
    val localIp: String? = null,
    val knownAddresses: List<String>? = null,
    val connectedTerminals: Int? = null,
    val activeNumber: String? = null
)

object TrrnJson {
    val codec = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        explicitNulls = false
    }

    fun encode(envelope: SignalingEnvelope): String = codec.encodeToString(envelope)
    fun decode(raw: String): SignalingEnvelope = codec.decodeFromString(raw)
}

object EmergencyGuard {
    private val emergencyNumbers = setOf(
        "911", "112", "999", "000", "110", "111", "118", "119",
        "100", "101", "102", "103", "104", "108", "190", "192", "193",
        "995", "997", "998"
    )

    fun sanitize(raw: String): String = raw.replace(Regex("[^\\d+*#]"), "")

    fun isUssdCode(raw: String): Boolean {
        val cleaned = sanitize(raw)
        return cleaned.length >= 3 && Regex("^[#*][\\d*#]+#$").matches(cleaned)
    }

    fun isEmergencyNumber(raw: String): Boolean {
        val digits = raw.replace(Regex("[^\\d]"), "")
        if (digits.isEmpty()) return false
        if (digits in emergencyNumbers) return true
        if (digits.length <= 5 && (digits.endsWith("911") || digits.endsWith("112") || digits.endsWith("999"))) {
            val prefix = digits.dropLast(3)
            return prefix in setOf("", "0", "1", "9", "01", "00")
        }
        return false
    }
}

object BackoffCalculator {
    fun nextDelayMs(attempt: Int, baseMs: Long = 1000L, maxMs: Long = 30000L): Long {
        val shift = attempt.coerceIn(0, 10)
        return (baseMs shl shift).coerceAtMost(maxMs)
    }
}

class UdpAudioCipher(authToken: String) {
    private val secretKey: SecretKeySpec
    private val secureRandom = SecureRandom()

    init {
        val digest = MessageDigest.getInstance("SHA-256").digest(authToken.toByteArray(Charsets.UTF_8))
        secretKey = SecretKeySpec(digest, "AES")
    }

    fun encryptFrame(pcmPayload: ByteArray, sequence: Int, timestampMs: Int): ByteArray {
        val nonce = ByteArray(TrrnConstants.GCM_NONCE_SIZE)
        secureRandom.nextBytes(nonce)

        val header = ByteBuffer.allocate(TrrnConstants.UDP_HEADER_SIZE)
            .putShort(TrrnConstants.UDP_MAGIC)
            .put(TrrnConstants.PROTOCOL_VERSION.toByte())
            .put(0x01.toByte())
            .putInt(sequence)
            .putInt(timestampMs)
            .array()

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey, GCMParameterSpec(TrrnConstants.GCM_TAG_BITS, nonce))
        cipher.updateAAD(header)
        val ciphertext = cipher.doFinal(pcmPayload)

        return ByteBuffer.allocate(header.size + nonce.size + ciphertext.size)
            .put(header)
            .put(nonce)
            .put(ciphertext)
            .array()
    }

    fun decryptFrame(packet: ByteArray, length: Int): Pair<Int, ByteArray>? {
        if (length < TrrnConstants.UDP_HEADER_SIZE + TrrnConstants.GCM_NONCE_SIZE + 16) return null
        val buf = ByteBuffer.wrap(packet, 0, length)
        val magic = buf.short
        val version = buf.get().toInt() and 0xFF
        val flags = buf.get().toInt() and 0xFF
        val sequence = buf.int
        buf.int // timestampMs

        if (magic != TrrnConstants.UDP_MAGIC || version != TrrnConstants.PROTOCOL_VERSION) {
            return null
        }

        val header = packet.copyOfRange(0, TrrnConstants.UDP_HEADER_SIZE)
        if ((flags and 0x01) == 0) {
            val raw = packet.copyOfRange(TrrnConstants.UDP_HEADER_SIZE, length)
            return sequence to raw
        }

        val nonce = ByteArray(TrrnConstants.GCM_NONCE_SIZE)
        buf.get(nonce)
        val encrypted = ByteArray(length - TrrnConstants.UDP_HEADER_SIZE - TrrnConstants.GCM_NONCE_SIZE)
        buf.get(encrypted)

        return runCatching {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(TrrnConstants.GCM_TAG_BITS, nonce))
            cipher.updateAAD(header)
            sequence to cipher.doFinal(encrypted)
        }.getOrNull()
    }
}

import Foundation
import CryptoKit

enum ActorConstants {
    static let wsPort: UInt16 = 47800
    static let udpPort: UInt16 = 47804
    static let udpDiscoveryPort: UInt16 = 47805
    static let mdnsServiceType = "_trrn._tcp"
    static let protocolVersion = 1
    static let sampleRate: Double = 16000
    static let frameDurationMs: Int = 20
    static let samplesPerFrame: Int = 320
    static let pcmBytesPerFrame: Int = 640
    static let udpMagic: UInt16 = 0x5452 // "TR"
    static let udpHeaderSize: Int = 12
    static let gcmNonceSize: Int = 12
    static let gcmTagSize: Int = 16
}

enum RemoteCallState: String, Codable {
    case idle = "IDLE"
    case dialing = "DIALING"
    case ringing = "RINGING"
    case active = "ACTIVE"
    case ended = "ENDED"
    case failed = "FAILED"
}

enum ActorConnectionState: Equatable {
    case disconnected
    case searching
    case foundNeedsPasscode
    case connecting
    case connected
    case reconnecting
    case wrongPasscode
}

struct SimSlotInfo: Codable, Identifiable, Equatable {
    var id: Int { slotIndex }
    let slotIndex: Int
    let label: String
    let carrier: String
    let ready: Bool
    let signalBars: Int // 0..4 Android signal bars
    let networkType: String?
    let accountId: String?

    static let defaults: [SimSlotInfo] = [
        SimSlotInfo(slotIndex: 0, label: "SIM 1", carrier: "SIM 1", ready: true, signalBars: 4, networkType: "LTE", accountId: nil),
        SimSlotInfo(slotIndex: 1, label: "SIM 2", carrier: "No SIM", ready: false, signalBars: 0, networkType: "", accountId: nil)
    ]
}

struct ContactEntry: Codable, Identifiable, Equatable {
    let id: String
    let name: String
    let phone: String
}

struct SmsMessageEntry: Codable, Identifiable, Equatable {
    let id: String
    let address: String
    let body: String
    let direction: String // "in" or "out"
    let timestamp: Int64
    let simSlot: Int
    var status: String? = "sent" // "sending", "sent", "failed"
    var error: String? = nil
    var requestId: String? = nil
}

struct RecentCallEntry: Codable, Identifiable, Equatable {
    let id: String
    let number: String
    let simSlot: Int
    let durationSec: Int
    let timestamp: String
    var callType: String? = "outgoing" // "incoming", "outgoing", "missed", "rejected"
    var timestampMs: Int64? = nil
}

struct UssdSessionState: Equatable {
    let code: String
    let status: String // "running", "menu", "response", "error", "cancelled"
    let message: String
    let simSlot: Int
    let requestId: String?
    var canReply: Bool = false
    var canCancel: Bool = false
}

struct SavedPeerConfig: Codable, Equatable {
    var deviceId: String
    var deviceName: String
    var authToken: String
    var knownAddresses: [String]
}

struct DetectedOtp: Identifiable, Equatable {
    let id: String
    let code: String
    let brand: String
    let sender: String
    let timestamp: Int64
    let copiedAutomatically: Bool
}

enum AppBadgeMode: String, CaseIterable, Identifiable {
    case combined = "combined"
    case messagesOnly = "messages_only"
    case off = "off"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .combined: return "Messages + Missed Calls"
        case .messagesOnly: return "Messages Only"
        case .off: return "Off"
        }
    }
}

enum RingtonePreset: String, CaseIterable, Identifiable {
    case classic = "classic"
    case marimba = "marimba"
    case chime = "chime"
    case pulse = "pulse"
    case systemDefault = "system_default"
    case custom = "custom"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .classic: return "Classic Dual-Tone"
        case .marimba: return "Marimba"
        case .chime: return "Crystal Chime"
        case .pulse: return "Soft Pulse"
        case .systemDefault: return "iPhone Default"
        case .custom: return "Custom Audio File"
        }
    }

    var soundFileName: String? {
        switch self {
        case .classic: return "trrn_ring.wav"
        case .marimba: return "trrn_ring_marimba.wav"
        case .chime: return "trrn_ring_chime.wav"
        case .pulse: return "trrn_ring_pulse.wav"
        case .systemDefault, .custom: return nil
        }
    }
}

enum SmsTonePreset: String, CaseIterable, Identifiable {
    case glass = "glass"
    case droplet = "droplet"
    case triTone = "tritone"
    case systemDefault = "system_default"
    case silent = "silent"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .glass: return "Glass Chime"
        case .droplet: return "Droplet"
        case .triTone: return "Tri-Tone"
        case .systemDefault: return "iPhone Default"
        case .silent: return "Silent"
        }
    }

    var soundFileName: String? {
        switch self {
        case .glass: return "trrn_sms.wav"
        case .droplet: return "trrn_sms_droplet.wav"
        case .triTone: return "trrn_sms_tritone.wav"
        case .systemDefault, .silent: return nil
        }
    }
}

enum IncomingVibratePattern: String, CaseIterable, Identifiable {
    case classic = "classic"
    case heartbeat = "heartbeat"
    case rapid = "rapid"
    case gentle = "gentle"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .classic: return "Classic"
        case .heartbeat: return "Heartbeat"
        case .rapid: return "Rapid"
        case .gentle: return "Gentle"
        }
    }

    var intervalSec: TimeInterval {
        switch self {
        case .classic: return 2.0
        case .heartbeat: return 1.8
        case .rapid: return 1.2
        case .gentle: return 2.6
        }
    }
}

struct IncomingReplyBubble: Identifiable, Equatable {
    let id: String
    let senderDisplay: String
    let address: String
    let body: String
    let simSlot: Int
    let timestamp: Int64
    let otpCode: String?
    let otpBrand: String?
}

struct SignalingEnvelope: Codable {
    var type: String
    var protocolVersion: Int? = ActorConstants.protocolVersion
    var deviceId: String? = nil
    var deviceName: String? = nil
    var role: String? = nil
    var token: String? = nil
    var pin: String? = nil
    var sessionToken: String? = nil
    var number: String? = nil
    var simSlot: Int? = nil
    var requestId: String? = nil
    var state: String? = nil
    var reason: String? = nil
    var code: String? = nil
    var message: String? = nil
    var udpPort: Int? = nil
    var sampleRate: Int? = nil
    var channels: Int? = nil
    var frameDurationMs: Int? = nil
    var encrypted: Bool? = nil
    var seq: Int64? = nil
    var timestamp: Int64? = nil
    var from: String? = nil
    var to: String? = nil
    var body: String? = nil
    var preview: String? = nil
    var success: Bool? = nil
    var contacts: [ContactEntry]? = nil
    var messages: [SmsMessageEntry]? = nil
    var smsMessage: SmsMessageEntry? = nil
    var callLogs: [RecentCallEntry]? = nil
    var direction: String? = nil // "in" or "out"
    var ussdCode: String? = nil
    var canReply: Bool? = nil
    var canCancel: Bool? = nil
    var ssid: String? = nil
    var simReady: Bool? = nil
    var simCarrier: String? = nil
    var simSlots: [SimSlotInfo]? = nil
    var activeSimSlot: Int? = nil
    var rootGranted: Bool? = nil
    var captureAudioOutput: Bool? = nil
    var modifyAudioRouting: Bool? = nil
    var audioHalStatus: String? = nil
    var audioDiagnostic: String? = nil
    var localIp: String? = nil
    var knownAddresses: [String]? = nil
    var connectedTerminals: Int? = nil
    var activeNumber: String? = nil
    var sinceTimestamp: Int64? = nil
    var isDelta: Bool? = nil
}

enum EmergencyGuard {
    private static let emergencyNumbers: Set<String> = [
        "911", "112", "999", "000", "110", "111", "118", "119",
        "100", "101", "102", "103", "104", "108", "190", "192", "193",
        "995", "997", "998"
    ]

    static func sanitize(_ raw: String) -> String {
        raw.filter { "0123456789+*#".contains($0) }
    }

    static func isUssdCode(_ raw: String) -> Bool {
        let cleaned = sanitize(raw)
        guard cleaned.count >= 3 else { return false }
        guard let first = cleaned.first, (first == "*" || first == "#"), cleaned.last == "#" else {
            return false
        }
        return true
    }

    static func isEmergencyNumber(_ raw: String) -> Bool {
        let digits = raw.filter(\.isNumber)
        guard !digits.isEmpty else { return false }
        if emergencyNumbers.contains(digits) { return true }
        if digits.count <= 5 && (digits.hasSuffix("911") || digits.hasSuffix("112") || digits.hasSuffix("999")) {
            let prefix = String(digits.dropLast(3))
            return ["", "0", "1", "9", "01", "00"].contains(prefix)
        }
        return false
    }
}

final class UdpAudioCipher {
    private let key: SymmetricKey

    init(authToken: String) {
        let hash = SHA256.hash(data: Data(authToken.utf8))
        self.key = SymmetricKey(data: hash)
    }

    func encryptFrame(pcmPayload: Data, sequence: UInt32, timestampMs: UInt32) -> Data? {
        var header = Data(capacity: ActorConstants.udpHeaderSize)
        var magicBE = ActorConstants.udpMagic.bigEndian
        var seqBE = sequence.bigEndian
        var tsBE = timestampMs.bigEndian
        header.append(Data(bytes: &magicBE, count: 2))
        header.append(UInt8(ActorConstants.protocolVersion))
        header.append(0x01)
        header.append(Data(bytes: &seqBE, count: 4))
        header.append(Data(bytes: &tsBE, count: 4))

        let nonce = AES.GCM.Nonce()
        guard let sealed = try? AES.GCM.seal(pcmPayload, using: key, nonce: nonce, authenticating: header) else {
            return nil
        }

        var packet = Data(capacity: ActorConstants.udpHeaderSize + ActorConstants.gcmNonceSize + sealed.ciphertext.count + ActorConstants.gcmTagSize)
        packet.append(header)
        packet.append(contentsOf: nonce)
        packet.append(sealed.ciphertext)
        packet.append(sealed.tag)
        return packet
    }

    func decryptFrame(_ packet: Data) -> (UInt32, Data)? {
        let minLength = ActorConstants.udpHeaderSize + ActorConstants.gcmNonceSize + ActorConstants.gcmTagSize
        guard packet.count >= minLength else { return nil }

        let magic = (UInt16(packet[0]) << 8) | UInt16(packet[1])
        let version = Int(packet[2])
        let flags = packet[3]
        guard magic == ActorConstants.udpMagic, version == ActorConstants.protocolVersion else { return nil }

        let sequence = (UInt32(packet[4]) << 24) | (UInt32(packet[5]) << 16) | (UInt32(packet[6]) << 8) | UInt32(packet[7])
        if (flags & 0x01) == 0 {
            return (sequence, packet.subdata(in: ActorConstants.udpHeaderSize..<packet.count))
        }

        let header = packet.subdata(in: 0..<ActorConstants.udpHeaderSize)
        let nonceStart = ActorConstants.udpHeaderSize
        let nonceEnd = nonceStart + ActorConstants.gcmNonceSize
        let tagStart = packet.count - ActorConstants.gcmTagSize
        guard tagStart > nonceEnd else { return nil }

        let nonceData = packet.subdata(in: nonceStart..<nonceEnd)
        let ciphertext = packet.subdata(in: nonceEnd..<tagStart)
        let tag = packet.subdata(in: tagStart..<packet.count)

        guard
            let nonce = try? AES.GCM.Nonce(data: nonceData),
            let sealedBox = try? AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag),
            let plaintext = try? AES.GCM.open(sealedBox, using: key, authenticating: header)
        else {
            return nil
        }

        return (sequence, plaintext)
    }
}

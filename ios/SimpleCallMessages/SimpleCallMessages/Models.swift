import Foundation

enum MessagesConstants {
    static let wsPort: UInt16 = 47800
    static let udpDiscoveryPort: UInt16 = 47805
    static let mdnsServiceType = "_trrn._tcp"
    static let protocolVersion = 1
    static let phoneAppScheme = "simplecallphone"
    static let messagesAppScheme = "simplecallmsg"
}

enum MessagesConnectionState: Equatable {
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
    let signalBars: Int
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
    var status: String? = "sent"
    var error: String? = nil
    var requestId: String? = nil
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
    let sender: String
    let senderAddress: String
    let messageBody: String
    let timestamp: Int64
    let simSlot: Int
    let copiedAutomatically: Bool
}

struct SignalingEnvelope: Codable {
    var type: String
    var protocolVersion: Int? = MessagesConstants.protocolVersion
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
    var simReady: Bool? = nil
    var simCarrier: String? = nil
    var simSlots: [SimSlotInfo]? = nil
    var localIp: String? = nil
    var knownAddresses: [String]? = nil
}

enum PhoneUtil {
    static func sanitize(_ raw: String) -> String {
        raw.filter { "0123456789+*#".contains($0) }
    }

    static func matchKey(_ raw: String) -> String {
        let digits = raw.filter(\.isNumber)
        if digits.count > 10 {
            return String(digits.suffix(10))
        }
        if !digits.isEmpty {
            return digits
        }
        return raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    static func isAlphanumericSender(_ raw: String) -> Bool {
        raw.rangeOfCharacter(from: .letters) != nil
    }
}

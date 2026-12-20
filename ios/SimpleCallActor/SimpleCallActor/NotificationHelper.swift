import Foundation
import UserNotifications
import AudioToolbox
import AVFoundation
import UIKit

final class NotificationHelper: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationHelper()

    static let incomingCallCategory = "TRRN_INCOMING_CALL"
    static let actionAnswer = "TRRN_ACTION_ANSWER"
    static let actionDecline = "TRRN_ACTION_DECLINE"

    static let smsMessageCategory = "TRRN_SMS_MESSAGE"
    static let actionReplySms = "TRRN_ACTION_REPLY_SMS"

    static let otpMessageCategory = "TRRN_OTP_MESSAGE"
    static let actionCopyOtp = "TRRN_ACTION_COPY_OTP"

    private static let ringtoneFileName = "trrn_ring.wav"

    var onAnswerFromNotification: (() -> Void)?
    var onDeclineFromNotification: (() -> Void)?
    var onReplySms: ((String, String, Int) -> Void)?
    var onOpenMessages: (() -> Void)?
    var onOpenRecents: (() -> Void)?

    private var ringPlayer: AVAudioPlayer?
    private var vibrateTimer: Timer?
    private var ringtoneWavData: Data?
    private var notificationRingtoneReady: Bool = false

    private override init() {
        super.init()
    }

    func configure() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self

        prepareRingtoneFileIfNeeded()

        // Incoming Call category with Accept & Decline buttons
        let answer = UNNotificationAction(
            identifier: Self.actionAnswer,
            title: "Accept",
            options: [.foreground]
        )
        let decline = UNNotificationAction(
            identifier: Self.actionDecline,
            title: "Decline",
            options: [.destructive]
        )
        let callCategory = UNNotificationCategory(
            identifier: Self.incomingCallCategory,
            actions: [answer, decline],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        // Distinct Text Message category with inline Reply input
        let reply = UNTextInputNotificationAction(
            identifier: Self.actionReplySms,
            title: "Reply",
            options: [],
            textInputButtonTitle: "Send",
            textInputPlaceholder: "Type a message..."
        )
        let smsCategory = UNNotificationCategory(
            identifier: Self.smsMessageCategory,
            actions: [reply],
            intentIdentifiers: [],
            options: []
        )

        let copyOtp = UNNotificationAction(
            identifier: Self.actionCopyOtp,
            title: "Copy Code",
            options: []
        )
        let otpCategory = UNNotificationCategory(
            identifier: Self.otpMessageCategory,
            actions: [copyOtp, reply],
            intentIdentifiers: [],
            options: []
        )

        center.setNotificationCategories([callCategory, smsCategory, otpCategory])
    }

    func requestAuthorization() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    func updateBadge(count: Int) {
        let safe = max(0, count)
        DispatchQueue.main.async {
            if #available(iOS 16.0, *) {
                UNUserNotificationCenter.current().setBadgeCount(safe) { _ in }
            } else {
                UIApplication.shared.applicationIconBadgeNumber = safe
            }
        }
    }

    // MARK: - True Looping Dual-Tone Phone Ringtone

    private func prepareRingtoneFileIfNeeded() {
        let data = ringtoneWavData ?? Self.generateClassicRingtoneWav(durationSec: 4.0)
        ringtoneWavData = data

        let fm = FileManager.default
        guard let libraryDir = fm.urls(for: .libraryDirectory, in: .userDomainMask).first else { return }
        let soundsDir = libraryDir.appendingPathComponent("Sounds", isDirectory: true)
        do {
            try fm.createDirectory(at: soundsDir, withIntermediateDirectories: true)
            let target = soundsDir.appendingPathComponent(Self.ringtoneFileName)
            if !fm.fileExists(atPath: target.path) {
                // Generate a fuller 12-second looping banner ringtone so lock-screen alerts actually ring
                let longWav = Self.generateClassicRingtoneWav(durationSec: 12.0)
                try longWav.write(to: target, options: .atomic)
            }
            notificationRingtoneReady = true
        } catch {
            notificationRingtoneReady = false
        }
    }

    /// Synthesizes a classic warm dual-tone telephone ringtone (440Hz + 480Hz, 1.8s ring / 2.2s pause)
    /// as 16-bit mono PCM WAV so fallback ringing sounds like a real phone call instead of a notification beep.
    private static func generateClassicRingtoneWav(durationSec: Double) -> Data {
        let sampleRate = 16000
        let totalSamples = Int(Double(sampleRate) * durationSec)
        let cycleSamples = sampleRate * 4 // 1.8s ring + 2.2s silence
        let ringSamples = Int(Double(sampleRate) * 1.8)
        let fadeSamples = Int(Double(sampleRate) * 0.04)

        var pcm = Data(capacity: totalSamples * 2)
        for i in 0..<totalSamples {
            let pos = i % cycleSamples
            var sampleVal: Double = 0
            if pos < ringSamples {
                let t = Double(i) / Double(sampleRate)
                let wave = 0.42 * sin(2.0 * .pi * 440.0 * t)
                    + 0.42 * sin(2.0 * .pi * 480.0 * t)
                    + 0.08 * sin(2.0 * .pi * 880.0 * t)
                // Gentle 16 Hz bell shimmer + smooth fade-in/out to avoid clicks
                let shimmer = 0.85 + 0.15 * sin(2.0 * .pi * 16.0 * t)
                let env: Double
                if pos < fadeSamples {
                    env = Double(pos) / Double(fadeSamples)
                } else if pos > ringSamples - fadeSamples {
                    env = Double(ringSamples - pos) / Double(fadeSamples)
                } else {
                    env = 1.0
                }
                sampleVal = wave * shimmer * env * 0.65
            }
            let clamped = max(-1.0, min(1.0, sampleVal))
            var int16 = Int16(clamped * 32767.0).littleEndian
            withUnsafeBytes(of: &int16) { pcm.append(contentsOf: $0) }
        }

        // Build standard 44-byte RIFF/WAVE header
        var header = Data(capacity: 44)
        let byteRate = UInt32(sampleRate * 2)
        let dataSize = UInt32(pcm.count)
        let chunkSize = UInt32(36) + dataSize

        header.append(contentsOf: "RIFF".utf8)
        appendLE(chunkSize, to: &header)
        header.append(contentsOf: "WAVE".utf8)
        header.append(contentsOf: "fmt ".utf8)
        appendLE(UInt32(16), to: &header)          // PCM subchunk size
        appendLE(UInt16(1), to: &header)           // PCM format
        appendLE(UInt16(1), to: &header)           // Mono
        appendLE(UInt32(sampleRate), to: &header)  // Sample rate
        appendLE(byteRate, to: &header)
        appendLE(UInt16(2), to: &header)           // Block align
        appendLE(UInt16(16), to: &header)          // Bits per sample
        header.append(contentsOf: "data".utf8)
        appendLE(dataSize, to: &header)

        var wav = Data(capacity: header.count + pcm.count)
        wav.append(header)
        wav.append(pcm)
        return wav
    }

    private static func appendLE<T: FixedWidthInteger>(_ value: T, to data: inout Data) {
        var v = value.littleEndian
        withUnsafeBytes(of: &v) { data.append(contentsOf: $0) }
    }

    func startRingtone() {
        stopRingtone()
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default, options: [.duckOthers])
        try? session.setActive(true)

        let wav = ringtoneWavData ?? Self.generateClassicRingtoneWav(durationSec: 4.0)
        ringtoneWavData = wav
        if let player = try? AVAudioPlayer(data: wav, fileTypeHint: AVFileType.wav.rawValue) {
            player.numberOfLoops = -1
            player.volume = 1.0
            player.prepareToPlay()
            player.play()
            ringPlayer = player
        }

        AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
        vibrateTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { _ in
            AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
        }
    }

    func stopRingtone() {
        ringPlayer?.stop()
        ringPlayer = nil
        vibrateTimer?.invalidate()
        vibrateTimer = nil
    }

    // MARK: - Distinct Call & Message Notifications

    func notifyIncomingCall(caller: String, simLabel: String) {
        let content = UNMutableNotificationContent()
        content.title = caller
        content.subtitle = "Incoming Call · \(simLabel)"
        content.body = "Tap Accept to answer or Decline to reject."
        if notificationRingtoneReady {
            content.sound = UNNotificationSound(named: UNNotificationSoundName(Self.ringtoneFileName))
        } else {
            content.sound = .default
        }
        content.categoryIdentifier = Self.incomingCallCategory
        content.interruptionLevel = .timeSensitive
        content.userInfo = ["route": "call"]

        let req = UNNotificationRequest(identifier: "incoming-call-active", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func clearIncomingCallNotification() {
        let center = UNUserNotificationCenter.current()
        center.removeDeliveredNotifications(withIdentifiers: ["incoming-call-active"])
        center.removePendingNotificationRequests(withIdentifiers: ["incoming-call-active"])
    }

    func notifyMissedCall(caller: String, simLabel: String, badgeCount: Int = 0) {
        let content = UNMutableNotificationContent()
        content.title = caller
        content.subtitle = "Missed Call · \(simLabel)"
        content.body = "Tap to view in Recents or call back."
        content.sound = .default
        content.threadIdentifier = "missed-calls"
        content.userInfo = ["route": "recents"]
        if badgeCount > 0 {
            content.badge = NSNumber(value: badgeCount)
        }

        let req = UNNotificationRequest(identifier: "missed-\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func notifySms(senderDisplay: String, senderAddress: String, body: String, simSlot: Int, badgeCount: Int = 0, otp: DetectedOtp? = nil) {
        let content = UNMutableNotificationContent()
        if let otp {
            content.title = "\(otp.brand) Code: \(otp.code)"
            content.subtitle = otp.copiedAutomatically ? "Copied to clipboard · SIM \(simSlot + 1)" : "Verification Code · SIM \(simSlot + 1)"
            content.categoryIdentifier = Self.otpMessageCategory
        } else {
            content.title = senderDisplay
            content.subtitle = "Text Message · SIM \(simSlot + 1)"
            content.categoryIdentifier = Self.smsMessageCategory
        }
        content.body = body
        content.sound = .default
        content.threadIdentifier = "sms-\(senderAddress)"
        content.interruptionLevel = .timeSensitive
        var info: [String: Any] = [
            "route": "messages",
            "address": senderAddress,
            "simSlot": simSlot
        ]
        if let otp {
            info["otpCode"] = otp.code
        }
        content.userInfo = info
        if badgeCount > 0 {
            content.badge = NSNumber(value: badgeCount)
        }

        let req = UNNotificationRequest(identifier: "sms-\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func notifySmsFailed(recipient: String) {
        let content = UNMutableNotificationContent()
        content.title = "Message Not Sent"
        content.subtitle = "Text Message Error"
        content.body = "Tap to retry sending to \(recipient)."
        content.sound = .default
        content.userInfo = ["route": "messages"]

        let req = UNNotificationRequest(identifier: "sms-fail-\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func notifyUssd(code: String, text: String) {
        let content = UNMutableNotificationContent()
        content.title = "Carrier Response"
        content.subtitle = "USSD \(code)"
        content.body = text
        content.sound = .default

        let req = UNNotificationRequest(identifier: "ussd-\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func notifyHotspotSignal(ssid: String) {
        let content = UNMutableNotificationContent()
        content.title = "Actual Phone Hotspot Ready"
        content.subtitle = ssid
        content.body = "Saved Wi-Fi unavailable. Join \"\(ssid)\" in iPhone Wi-Fi Settings (enable Auto-Join once) to reconnect."
        content.sound = .default
        content.interruptionLevel = .timeSensitive

        let req = UNNotificationRequest(identifier: "hotspot-signal-active", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    // Show banners even when app is open
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound, .badge])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        switch response.actionIdentifier {
        case Self.actionAnswer:
            onAnswerFromNotification?()
        case Self.actionDecline:
            onDeclineFromNotification?()
        case Self.actionCopyOtp:
            if let code = info["otpCode"] as? String, !code.isEmpty {
                DispatchQueue.main.async {
                    UIPasteboard.general.string = code
                }
            }
        case Self.actionReplySms:
            if let textResp = response as? UNTextInputNotificationResponse {
                let text = textResp.userText.trimmingCharacters(in: .whitespacesAndNewlines)
                let address = (info["address"] as? String) ?? ""
                let slot = (info["simSlot"] as? Int) ?? 0
                if !address.isEmpty && !text.isEmpty {
                    onReplySms?(address, text, slot)
                }
            }
        default:
            if let route = info["route"] as? String {
                if route == "messages" {
                    onOpenMessages?()
                } else if route == "recents" {
                    onOpenRecents?()
                }
            }
        }
        completionHandler()
    }
}

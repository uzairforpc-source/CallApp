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
    private static let smsSoundFileName = "trrn_sms.wav"
    private static let smsIconFileName = "trrn_sms_bubble.png"
    private static let otpIconFileName = "trrn_otp_shield.png"

    var onAnswerFromNotification: (() -> Void)?
    var onDeclineFromNotification: (() -> Void)?
    var onReplySms: ((String, String, Int) -> Void)?
    var onOpenMessages: ((String?) -> Void)?
    var onOpenRecents: (() -> Void)?

    private var ringPlayer: AVAudioPlayer?
    private var vibrateTimer: Timer?
    private var ringtoneWavData: Data?
    private var notificationRingtoneReady: Bool = false
    private var smsSoundReady: Bool = false
    private var smsIconMasterUrl: URL?
    private var otpIconMasterUrl: URL?

    private override init() {
        super.init()
    }

    func configure() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self

        prepareRingtoneFileIfNeeded()
        prepareSmsSoundAndIconsIfNeeded()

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

    // MARK: - Distinct SMS Chime & Green Bubble Notification Icon

    private func prepareSmsSoundAndIconsIfNeeded() {
        let fm = FileManager.default
        if let libraryDir = fm.urls(for: .libraryDirectory, in: .userDomainMask).first {
            let soundsDir = libraryDir.appendingPathComponent("Sounds", isDirectory: true)
            do {
                try fm.createDirectory(at: soundsDir, withIntermediateDirectories: true)
                let target = soundsDir.appendingPathComponent(Self.smsSoundFileName)
                if !fm.fileExists(atPath: target.path) {
                    let smsWav = Self.generateSmsChimeWav()
                    try smsWav.write(to: target, options: .atomic)
                }
                smsSoundReady = true
            } catch {
                smsSoundReady = false
            }
        }

        if let cacheDir = fm.urls(for: .cachesDirectory, in: .userDomainMask).first {
            let smsUrl = cacheDir.appendingPathComponent(Self.smsIconFileName)
            let otpUrl = cacheDir.appendingPathComponent(Self.otpIconFileName)
            if !fm.fileExists(atPath: smsUrl.path), let data = Self.renderBubbleThumbnailPng(isOtp: false) {
                try? data.write(to: smsUrl, options: .atomic)
            }
            if !fm.fileExists(atPath: otpUrl.path), let data = Self.renderBubbleThumbnailPng(isOtp: true) {
                try? data.write(to: otpUrl, options: .atomic)
            }
            smsIconMasterUrl = fm.fileExists(atPath: smsUrl.path) ? smsUrl : nil
            otpIconMasterUrl = fm.fileExists(atPath: otpUrl.path) ? otpUrl : nil
        }
    }

    /// Crisp two-note glass message chime (G5 -> C6) clearly distinct from the phone call ringtone.
    private static func generateSmsChimeWav() -> Data {
        let sampleRate = 16000
        let durationSec = 0.52
        let totalSamples = Int(Double(sampleRate) * durationSec)
        var pcm = Data(capacity: totalSamples * 2)

        for i in 0..<totalSamples {
            let t = Double(i) / Double(sampleRate)
            var sampleVal: Double = 0

            // Note 1: soft bell G5 (784 Hz)
            if t < 0.28 {
                let env = min(1.0, t / 0.008) * exp(-t * 14.0)
                let wave = 0.72 * sin(2.0 * .pi * 783.99 * t) + 0.22 * sin(2.0 * .pi * 1567.98 * t)
                sampleVal += wave * env * 0.42
            }
            // Note 2: brighter glass C6 (1046.5 Hz) starting at 0.11s
            if t >= 0.11 {
                let nt = t - 0.11
                let env = min(1.0, nt / 0.008) * exp(-nt * 10.5)
                let wave = 0.70 * sin(2.0 * .pi * 1046.50 * nt) + 0.25 * sin(2.0 * .pi * 2093.0 * nt)
                sampleVal += wave * env * 0.48
            }

            let clamped = max(-1.0, min(1.0, sampleVal))
            var int16 = Int16(clamped * 32767.0).littleEndian
            withUnsafeBytes(of: &int16) { pcm.append(contentsOf: $0) }
        }

        var header = Data(capacity: 44)
        let byteRate = UInt32(sampleRate * 2)
        let dataSize = UInt32(pcm.count)
        let chunkSize = UInt32(36) + dataSize
        header.append(contentsOf: "RIFF".utf8)
        appendLE(chunkSize, to: &header)
        header.append(contentsOf: "WAVE".utf8)
        header.append(contentsOf: "fmt ".utf8)
        appendLE(UInt32(16), to: &header)
        appendLE(UInt16(1), to: &header)
        appendLE(UInt16(1), to: &header)
        appendLE(UInt32(sampleRate), to: &header)
        appendLE(byteRate, to: &header)
        appendLE(UInt16(2), to: &header)
        appendLE(UInt16(16), to: &header)
        header.append(contentsOf: "data".utf8)
        appendLE(dataSize, to: &header)

        var wav = Data(capacity: header.count + pcm.count)
        wav.append(header)
        wav.append(pcm)
        return wav
    }

    private static func renderBubbleThumbnailPng(isOtp: Bool) -> Data? {
        let size = CGSize(width: 160, height: 160)
        let renderer = UIGraphicsImageRenderer(size: size)
        let image = renderer.image { ctx in
            let rect = CGRect(origin: .zero, size: size)
            let bgPath = UIBezierPath(roundedRect: rect, cornerRadius: 36)
            bgPath.addClip()

            let topColor = isOtp
                ? UIColor(red: 0.05, green: 0.56, blue: 0.34, alpha: 1.0)
                : UIColor(red: 0.30, green: 0.87, blue: 0.44, alpha: 1.0)
            let bottomColor = isOtp
                ? UIColor(red: 0.02, green: 0.38, blue: 0.24, alpha: 1.0)
                : UIColor(red: 0.12, green: 0.72, blue: 0.30, alpha: 1.0)

            let colorSpace = CGColorSpaceCreateDeviceRGB()
            if let gradient = CGGradient(
                colorsSpace: colorSpace,
                colors: [topColor.cgColor, bottomColor.cgColor] as CFArray,
                locations: [0.0, 1.0]
            ) {
                ctx.cgContext.drawLinearGradient(
                    gradient,
                    start: CGPoint(x: 80, y: 0),
                    end: CGPoint(x: 80, y: 160),
                    options: []
                )
            } else {
                bottomColor.setFill()
                bgPath.fill()
            }

            let symbolName = isOtp ? "lock.shield.fill" : "message.fill"
            let cfg = UIImage.SymbolConfiguration(pointSize: 78, weight: .bold)
            if let symbol = UIImage(systemName: symbolName, withConfiguration: cfg)?.withTintColor(.white, renderingMode: .alwaysOriginal) {
                let sSize = symbol.size
                let origin = CGPoint(x: (size.width - sSize.width) / 2.0, y: (size.height - sSize.height) / 2.0)
                symbol.draw(in: CGRect(origin: origin, size: sSize))
            }
        }
        return image.pngData()
    }

    private func makeSmsAttachment(isOtp: Bool) -> UNNotificationAttachment? {
        guard let master = isOtp ? otpIconMasterUrl : smsIconMasterUrl else { return nil }
        let tempUrl = FileManager.default.temporaryDirectory
            .appendingPathComponent("trrn-att-\(UUID().uuidString).png")
        do {
            try FileManager.default.copyItem(at: master, to: tempUrl)
            return try UNNotificationAttachment(
                identifier: isOtp ? "otp-icon" : "sms-icon",
                url: tempUrl,
                options: [UNNotificationAttachmentOptionsThumbnailHiddenKey: false]
            )
        } catch {
            try? FileManager.default.removeItem(at: tempUrl)
            return nil
        }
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
        if smsSoundReady {
            content.sound = UNNotificationSound(named: UNNotificationSoundName(Self.smsSoundFileName))
        } else {
            content.sound = .default
        }
        if let attachment = makeSmsAttachment(isOtp: otp != nil) {
            content.attachments = [attachment]
        }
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

    func notifyMissedSmsSummary(count: Int, latestSender: String, badgeCount: Int) {
        let content = UNMutableNotificationContent()
        content.title = "\(count) Unread Messages"
        content.body = "Latest from \(latestSender) and more arrived while disconnected."
        if smsSoundReady {
            content.sound = UNNotificationSound(named: UNNotificationSoundName(Self.smsSoundFileName))
        } else {
            content.sound = .default
        }
        content.badge = NSNumber(value: max(1, badgeCount))
        content.threadIdentifier = "messages-summary"
        content.interruptionLevel = .timeSensitive
        content.userInfo = ["route": "messages"]

        let req = UNNotificationRequest(identifier: "sms-missed-summary", content: content, trigger: nil)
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
                    let addr = info["address"] as? String
                    onOpenMessages?(addr)
                } else if route == "recents" {
                    onOpenRecents?()
                }
            }
        }
        completionHandler()
    }
}

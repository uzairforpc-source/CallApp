import Foundation
import UserNotifications
import UIKit

final class MessagesNotificationHelper: NSObject, UNUserNotificationCenterDelegate {
    static let shared = MessagesNotificationHelper()

    static let smsCategory = "TRRN_MSG_SMS"
    static let actionReply = "TRRN_MSG_REPLY"

    static let otpCategory = "TRRN_MSG_OTP"
    static let actionCopyOtp = "TRRN_MSG_COPY_OTP"

    var onReplySms: ((String, String, Int) -> Void)?
    var onOpenThread: ((String) -> Void)?
    var onCopyOtp: ((String) -> Void)?

    private override init() {
        super.init()
    }

    func configure() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self

        let replyAction = UNTextInputNotificationAction(
            identifier: Self.actionReply,
            title: "Reply",
            options: [],
            textInputButtonTitle: "Send",
            textInputPlaceholder: "Message..."
        )
        let smsCat = UNNotificationCategory(
            identifier: Self.smsCategory,
            actions: [replyAction],
            intentIdentifiers: [],
            options: []
        )

        let copyOtpAction = UNNotificationAction(
            identifier: Self.actionCopyOtp,
            title: "Copy Code",
            options: []
        )
        let otpCat = UNNotificationCategory(
            identifier: Self.otpCategory,
            actions: [copyOtpAction, replyAction],
            intentIdentifiers: [],
            options: []
        )

        center.setNotificationCategories([smsCat, otpCat])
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

    func notifySms(senderDisplay: String, senderAddress: String, body: String, simSlot: Int, badgeCount: Int, otp: DetectedOtp?) {
        let content = UNMutableNotificationContent()
        if let otp {
            content.title = "\(otp.sender) · OTP \(otp.code)"
            content.subtitle = otp.copiedAutomatically ? "Copied to clipboard — ready to paste" : "Tap Copy Code to paste"
            content.body = body
            content.categoryIdentifier = Self.otpCategory
            content.interruptionLevel = .timeSensitive
            content.userInfo = [
                "address": senderAddress,
                "simSlot": simSlot,
                "otpCode": otp.code
            ]
        } else {
            content.title = senderDisplay
            content.subtitle = "SIM \(simSlot + 1)"
            content.body = body
            content.categoryIdentifier = Self.smsCategory
            content.interruptionLevel = .timeSensitive
            content.userInfo = [
                "address": senderAddress,
                "simSlot": simSlot
            ]
        }
        content.sound = .default
        content.threadIdentifier = "msg-\(senderAddress)"
        if badgeCount > 0 {
            content.badge = NSNumber(value: badgeCount)
        }

        let req = UNNotificationRequest(identifier: "msg-\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func notifySmsFailed(recipient: String) {
        let content = UNMutableNotificationContent()
        content.title = "Message Not Sent"
        content.body = "Tap to retry sending to \(recipient)."
        content.sound = .default
        let req = UNNotificationRequest(identifier: "msg-fail-\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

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
        let address = (info["address"] as? String) ?? ""
        let slot = (info["simSlot"] as? Int) ?? 0
        switch response.actionIdentifier {
        case Self.actionCopyOtp:
            if let code = info["otpCode"] as? String, !code.isEmpty {
                onCopyOtp?(code)
            }
        case Self.actionReply:
            if let textResp = response as? UNTextInputNotificationResponse {
                let text = textResp.userText.trimmingCharacters(in: .whitespacesAndNewlines)
                if !address.isEmpty && !text.isEmpty {
                    onReplySms?(address, text, slot)
                }
            }
        default:
            if !address.isEmpty {
                onOpenThread?(address)
            }
        }
        completionHandler()
    }
}

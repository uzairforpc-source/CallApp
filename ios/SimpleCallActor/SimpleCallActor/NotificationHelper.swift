import Foundation
import UserNotifications
import AudioToolbox

final class NotificationHelper: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationHelper()

    static let incomingCallCategory = "TRRN_INCOMING_CALL"
    static let actionAnswer = "TRRN_ACTION_ANSWER"
    static let actionDecline = "TRRN_ACTION_DECLINE"

    var onAnswerFromNotification: (() -> Void)?
    var onDeclineFromNotification: (() -> Void)?
    var onOpenMessages: (() -> Void)?
    var onOpenRecents: (() -> Void)?

    private var ringtoneTimer: Timer?

    private override init() {
        super.init()
    }

    func configure() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self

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
        center.setNotificationCategories([callCategory])
    }

    func requestAuthorization() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    func startRingtone() {
        stopRingtone()
        playRingPulse()
        ringtoneTimer = Timer.scheduledTimer(withTimeInterval: 2.2, repeats: true) { [weak self] _ in
            self?.playRingPulse()
        }
    }

    func stopRingtone() {
        ringtoneTimer?.invalidate()
        ringtoneTimer = nil
    }

    private func playRingPulse() {
        // Play system ring/alert sound + vibration pulse
        AudioServicesPlaySystemSound(1151)
        AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
    }

    func notifyIncomingCall(caller: String, simLabel: String) {
        let content = UNMutableNotificationContent()
        content.title = "Incoming Call · \(simLabel)"
        content.body = caller
        content.sound = .default
        content.categoryIdentifier = Self.incomingCallCategory
        content.interruptionLevel = .timeSensitive

        let req = UNNotificationRequest(identifier: "incoming-call-active", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func clearIncomingCallNotification() {
        let center = UNUserNotificationCenter.current()
        center.removeDeliveredNotifications(withIdentifiers: ["incoming-call-active"])
        center.removePendingNotificationRequests(withIdentifiers: ["incoming-call-active"])
    }

    func notifyMissedCall(caller: String, simLabel: String) {
        let content = UNMutableNotificationContent()
        content.title = "Missed Call · \(simLabel)"
        content.body = caller
        content.sound = .default
        content.userInfo = ["route": "recents"]

        let req = UNNotificationRequest(identifier: "missed-\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func notifySms(sender: String, body: String, simLabel: String) {
        let content = UNMutableNotificationContent()
        content.title = "\(sender) · \(simLabel)"
        content.body = body
        content.sound = .default
        content.userInfo = ["route": "messages"]

        let req = UNNotificationRequest(identifier: "sms-\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func notifySmsFailed(recipient: String) {
        let content = UNMutableNotificationContent()
        content.title = "Message Not Sent"
        content.body = "Tap to retry sending to \(recipient)."
        content.sound = .default
        content.userInfo = ["route": "messages"]

        let req = UNNotificationRequest(identifier: "sms-fail-\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func notifyUssd(code: String, text: String) {
        let content = UNMutableNotificationContent()
        content.title = "USSD \(code)"
        content.body = text
        content.sound = .default

        let req = UNNotificationRequest(identifier: "ussd-\(UUID().uuidString)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    // Show banners even when app is open
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound, .badge])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        switch response.actionIdentifier {
        case Self.actionAnswer:
            onAnswerFromNotification?()
        case Self.actionDecline:
            onDeclineFromNotification?()
        default:
            if let route = response.notification.request.content.userInfo["route"] as? String {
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

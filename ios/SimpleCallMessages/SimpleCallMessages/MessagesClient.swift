import Foundation
import Combine
import Darwin
import Network
import UIKit
import Contacts

@MainActor
final class MessagesClient: ObservableObject {
    @Published var isBound: Bool = false
    @Published var connectionState: MessagesConnectionState = .searching
    @Published var statusDetail: String = "Looking for your Actual phone on Wi-Fi or Hotspot..."
    @Published var errorBanner: String? = nil

    @Published var simSlots: [SimSlotInfo] = SimSlotInfo.defaults
    @Published var selectedSimSlot: Int = 0
    @Published var contacts: [ContactEntry] = []
    @Published var smsMessages: [SmsMessageEntry] = []
    @Published var unreadThreadKeys: Set<String> = []
    @Published var latestOtp: DetectedOtp? = nil
    @Published var otpToastText: String? = nil
    @Published var requestedThreadAddress: String? = nil

    @Published var autoCopyOtp: Bool = true
    @Published var keepAliveForOtp: Bool = true
    @Published var discoveredHostIp: String? = nil
    @Published var manualHostIp: String = ""
    @Published var knownHostAddresses: [String] = []
    @Published var peerDeviceName: String = "Actual Phone"
    @Published var peerDeviceId: String = ""
    @Published var isSocketAlive: Bool = false
    @Published var configStatusMessage: String? = nil

    private let deviceId: String
    private var webSocketTask: URLSessionWebSocketTask?
    private let urlSession: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 8
        cfg.timeoutIntervalForResource = 12
        cfg.waitsForConnectivity = false
        return URLSession(configuration: cfg)
    }()
    private var browser: NWBrowser?
    private var beaconListener: MessagesUdpBeaconListener?
    private var discoveryProbeTask: Task<Void, Never>?
    private var connectWatchdogTask: Task<Void, Never>?
    private var connectStartedAt: Date = Date.distantPast
    private var failedHostCooldown: [String: Date] = [:]
    private var pathMonitor: NWPathMonitor?
    private var lastPathSignature: String = ""
    private var lastWifiIp: String = ""
    private var heartbeatTask: Task<Void, Never>?
    private var autoSyncTask: Task<Void, Never>?
    private var reconnectTask: Task<Void, Never>?
    private var otpClearTask: Task<Void, Never>?
    private var toastClearTask: Task<Void, Never>?
    private var activeSessionToken: String?
    private var activeHostAddress: String?
    private var lastServerResponseAt: Date = Date.distantPast
    private var consecutiveHeartbeatFailures: Int = 0
    private var reconnectAttempt: Int = 0
    private var isManualUnpair: Bool = false

    private let defaults = UserDefaults.standard
    private enum Keys {
        static let deviceId = "msg_device_id"
        static let boundHostIp = "msg_bound_ip"
        static let boundToken = "msg_bound_token"
        static let isBound = "msg_is_bound"
        static let contacts = "msg_contacts_json"
        static let sms = "msg_sms_json"
        static let unreadKeys = "msg_unread_keys"
        static let simSlot = "msg_selected_sim"
        static let autoCopyOtp = "msg_auto_copy_otp"
        static let keepAlive = "msg_keep_alive"
        static let knownAddresses = "msg_known_addresses"
        static let peerDeviceId = "msg_peer_device_id"
        static let peerDeviceName = "msg_peer_device_name"
    }

    init() {
        if let existing = defaults.string(forKey: Keys.deviceId), !existing.isEmpty {
            self.deviceId = existing
        } else {
            let created = "ios-msg-\(UUID().uuidString.prefix(8))"
            defaults.set(created, forKey: Keys.deviceId)
            self.deviceId = created
        }

        self.isBound = defaults.bool(forKey: Keys.isBound)
        self.discoveredHostIp = defaults.string(forKey: Keys.boundHostIp)
        self.manualHostIp = self.discoveredHostIp ?? ""
        self.knownHostAddresses = defaults.stringArray(forKey: Keys.knownAddresses) ?? []
        self.peerDeviceId = defaults.string(forKey: Keys.peerDeviceId) ?? ""
        self.peerDeviceName = defaults.string(forKey: Keys.peerDeviceName) ?? "Actual Phone"
        self.selectedSimSlot = defaults.integer(forKey: Keys.simSlot)
        if defaults.object(forKey: Keys.autoCopyOtp) != nil {
            self.autoCopyOtp = defaults.bool(forKey: Keys.autoCopyOtp)
        }
        if defaults.object(forKey: Keys.keepAlive) != nil {
            self.keepAliveForOtp = defaults.bool(forKey: Keys.keepAlive)
        }
        if let raw = defaults.data(forKey: Keys.contacts),
           let decoded = try? JSONDecoder().decode([ContactEntry].self, from: raw) {
            self.contacts = decoded
        }
        if let raw = defaults.data(forKey: Keys.sms),
           let decoded = try? JSONDecoder().decode([SmsMessageEntry].self, from: raw) {
            self.smsMessages = decoded
        }
        if let arr = defaults.stringArray(forKey: Keys.unreadKeys) {
            self.unreadThreadKeys = Set(arr)
        }

        configureNotifications()
        MessagesKeepAlive.shared.setEnabled(isBound && keepAliveForOtp)
        startNetworkPathMonitor()
        startDiscovery()
    }

    var unreadCount: Int {
        unreadThreadKeys.count
    }

    private func configureNotifications() {
        let helper = MessagesNotificationHelper.shared
        helper.configure()
        helper.onReplySms = { [weak self] address, body, slot in
            Task { @MainActor in self?.sendSms(to: address, body: body, simSlot: slot) }
        }
        helper.onOpenThread = { [weak self] address in
            Task { @MainActor in self?.requestedThreadAddress = address }
        }
        helper.onCopyOtp = { [weak self] code in
            Task { @MainActor in self?.copyOtpToClipboard(code, label: "Copied OTP \(code)") }
        }
        syncBadge()
    }

    func handleAppBecameActive() {
        syncBadge()
        guard isBound else { return }
        if connectionState == .connected && isSocketAlive {
            syncMessagesAndContacts()
        } else if !isManualUnpair {
            startDiscovery()
        }
    }

    func syncBadge() {
        MessagesNotificationHelper.shared.updateBadge(count: unreadThreadKeys.count)
    }

    func toggleAutoCopyOtp(_ enabled: Bool) {
        autoCopyOtp = enabled
        defaults.set(enabled, forKey: Keys.autoCopyOtp)
    }

    func toggleKeepAlive(_ enabled: Bool) {
        keepAliveForOtp = enabled
        defaults.set(enabled, forKey: Keys.keepAlive)
        MessagesKeepAlive.shared.setEnabled(isBound && enabled)
    }

    func requestNotificationPermission() {
        MessagesNotificationHelper.shared.requestAuthorization()
    }

    func selectSimSlot(_ slot: Int) {
        selectedSimSlot = slot
        defaults.set(slot, forKey: Keys.simSlot)
    }

    // MARK: - App-to-App Linking (One-Time Pairing & Quick Calling)

    var isPhoneAppInstalled: Bool {
        guard let url = URL(string: "\(MessagesConstants.phoneAppScheme)://") else { return false }
        return UIApplication.shared.canOpenURL(url)
    }

    func openPhoneApp(dialNumber: String? = nil) {
        var comps = URLComponents()
        comps.scheme = MessagesConstants.phoneAppScheme
        if let raw = dialNumber, !PhoneUtil.sanitize(raw).isEmpty {
            comps.host = "dial"
            comps.queryItems = [URLQueryItem(name: "number", value: PhoneUtil.sanitize(raw))]
        } else {
            comps.host = "open"
        }
        if let url = comps.url {
            UIApplication.shared.open(url)
        }
    }

    func requestPairingFromPhoneApp() {
        var comps = URLComponents()
        comps.scheme = MessagesConstants.phoneAppScheme
        comps.host = "share-config"
        comps.queryItems = [URLQueryItem(name: "return", value: "\(MessagesConstants.messagesAppScheme)://pair")]
        if let url = comps.url, UIApplication.shared.canOpenURL(url) {
            UIApplication.shared.open(url)
        } else {
            errorBanner = "Install or open the Phone app first, or enter the 6-digit passcode below."
        }
    }

    func handleIncomingUrl(_ url: URL) {
        guard url.scheme == MessagesConstants.messagesAppScheme else { return }
        let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let queryMap: [String: String] = Dictionary(
            uniqueKeysWithValues: (comps?.queryItems ?? []).compactMap { item in
                guard let v = item.value else { return nil }
                return (item.name, v)
            }
        )

        switch url.host {
        case "pair":
            guard let token = queryMap["token"], !token.isEmpty else { return }
            let ip = queryMap["ip"]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let devId = queryMap["id"] ?? ""
            let devName = queryMap["name"] ?? "Actual Phone"
            let addrs = (queryMap["addrs"] ?? "")
                .split(separator: ",")
                .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            applyImportedBinding(token: token, hostIp: ip, deviceId: devId, deviceName: devName, addresses: addrs)
        case "thread":
            if let address = queryMap["address"], !address.isEmpty {
                requestedThreadAddress = address
            }
        default:
            break
        }
    }

    private func applyImportedBinding(token: String, hostIp: String, deviceId: String, deviceName: String, addresses: [String]) {
        isManualUnpair = false
        defaults.set(token, forKey: Keys.boundToken)
        defaults.set(true, forKey: Keys.isBound)
        if !deviceId.isEmpty {
            defaults.set(deviceId, forKey: Keys.peerDeviceId)
            self.peerDeviceId = deviceId
        }
        if !deviceName.isEmpty {
            defaults.set(deviceName, forKey: Keys.peerDeviceName)
            self.peerDeviceName = deviceName
        }
        var pool = addresses
        if !hostIp.isEmpty { pool.insert(hostIp, at: 0) }
        rememberKnownAddresses(pool)
        let preferred = !hostIp.isEmpty ? hostIp : (knownHostAddresses.first ?? "")
        if !preferred.isEmpty {
            defaults.set(preferred, forKey: Keys.boundHostIp)
            self.discoveredHostIp = preferred
            self.manualHostIp = preferred
        }
        self.isBound = true
        self.errorBanner = nil
        self.configStatusMessage = "Synced pairing from Phone app."
        MessagesKeepAlive.shared.setEnabled(keepAliveForOtp)
        startDiscovery()
    }

    func exportPeerConfigJson() -> String {
        let cfg = SavedPeerConfig(
            deviceId: peerDeviceId,
            deviceName: peerDeviceName,
            authToken: defaults.string(forKey: Keys.boundToken) ?? "",
            knownAddresses: knownHostAddresses
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? encoder.encode(cfg), let str = String(data: data, encoding: .utf8) {
            return str
        }
        return ""
    }

    @discardableResult
    func importPeerConfigJson(_ raw: String) -> Bool {
        guard let data = raw.trimmingCharacters(in: .whitespacesAndNewlines).data(using: .utf8),
              let cfg = try? JSONDecoder().decode(SavedPeerConfig.self, from: data),
              !cfg.authToken.isEmpty else {
            configStatusMessage = "Invalid config text."
            return false
        }
        applyImportedBinding(
            token: cfg.authToken,
            hostIp: cfg.knownAddresses.first ?? "",
            deviceId: cfg.deviceId,
            deviceName: cfg.deviceName,
            addresses: cfg.knownAddresses
        )
        return true
    }

    // MARK: - OTP Detection & Clipboard Paste

    func copyOtpToClipboard(_ code: String, label: String? = nil) {
        UIPasteboard.general.string = code
        let gen = UINotificationFeedbackGenerator()
        gen.notificationOccurred(.success)
        otpToastText = label ?? "Copied \(code) — tap Paste in your banking app"
        toastClearTask?.cancel()
        toastClearTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_500_000_000)
            guard !Task.isCancelled else { return }
            await MainActor.run {
                self?.otpToastText = nil
            }
        }
    }

    func dismissOtpBanner() {
        otpClearTask?.cancel()
        otpClearTask = nil
        latestOtp = nil
    }

    private func handleIncomingOtpIfPresent(from: String, body: String, timestamp: Int64, simSlot: Int) -> DetectedOtp? {
        guard let code = OtpExtractor.extractCode(from: body, sender: from) else { return nil }
        let brand = OtpExtractor.brandName(for: contactName(for: from) ?? from, body: body)
        var didCopy = false
        if autoCopyOtp {
            UIPasteboard.general.string = code
            let gen = UINotificationFeedbackGenerator()
            gen.notificationOccurred(.success)
            didCopy = true
        }
        let otp = DetectedOtp(
            id: "\(timestamp)-\(code)",
            code: code,
            sender: brand,
            senderAddress: from,
            messageBody: body,
            timestamp: timestamp,
            simSlot: simSlot,
            copiedAutomatically: didCopy
        )
        latestOtp = otp
        otpClearTask?.cancel()
        otpClearTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 300_000_000_000) // keep sticky for 5 min
            guard !Task.isCancelled else { return }
            await MainActor.run {
                if self?.latestOtp?.id == otp.id {
                    self?.latestOtp = nil
                }
            }
        }
        return otp
    }

    // MARK: - Contacts & Unread

    func contactName(for rawPhone: String) -> String? {
        let needle = PhoneUtil.matchKey(rawPhone)
        guard !needle.isEmpty else { return nil }
        return contacts.first { PhoneUtil.matchKey($0.phone) == needle }?.name
    }

    func markThreadRead(_ address: String) {
        let key = PhoneUtil.matchKey(address)
        if unreadThreadKeys.remove(key) != nil {
            persistUnread()
            syncBadge()
        }
    }

    func markAllRead() {
        unreadThreadKeys.removeAll()
        persistUnread()
        syncBadge()
    }

    private func persistUnread() {
        defaults.set(Array(unreadThreadKeys), forKey: Keys.unreadKeys)
    }

    func importFromiPhoneContacts() {
        let store = CNContactStore()
        store.requestAccess(for: .contacts) { [weak self] granted, error in
            Task { @MainActor in
                guard let self, granted, error == nil else { return }
                let keys: [CNKeyDescriptor] = [
                    CNContactGivenNameKey as CNKeyDescriptor,
                    CNContactFamilyNameKey as CNKeyDescriptor,
                    CNContactOrganizationNameKey as CNKeyDescriptor,
                    CNContactPhoneNumbersKey as CNKeyDescriptor
                ]
                var imported: [ContactEntry] = []
                let request = CNContactFetchRequest(keysToFetch: keys)
                try? store.enumerateContacts(with: request) { cn, _ in
                    let fullName = "\(cn.givenName) \(cn.familyName)".trimmingCharacters(in: .whitespaces)
                    let display = fullName.isEmpty ? cn.organizationName.trimmingCharacters(in: .whitespaces) : fullName
                    for number in cn.phoneNumbers {
                        let phone = PhoneUtil.sanitize(number.value.stringValue)
                        if !phone.isEmpty {
                            imported.append(ContactEntry(id: "\(cn.identifier)-\(phone)", name: display.isEmpty ? phone : display, phone: phone))
                        }
                    }
                }
                self.mergeContacts(imported)
            }
        }
    }

    private func mergeContacts(_ incoming: [ContactEntry]) {
        var byKey: [String: ContactEntry] = [:]
        for existing in contacts {
            let key = PhoneUtil.matchKey(existing.phone)
            if !key.isEmpty { byKey[key] = existing }
        }
        for item in incoming {
            let key = PhoneUtil.matchKey(item.phone)
            if !key.isEmpty { byKey[key] = item }
        }
        contacts = byKey.values.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        if let encoded = try? JSONEncoder().encode(contacts) {
            defaults.set(encoded, forKey: Keys.contacts)
        }
    }

    // MARK: - SMS Sync & Send

    func syncMessagesAndContacts() {
        guard connectionState == .connected, isSocketAlive else { return }
        sendEnvelope(SignalingEnvelope(type: "SYNC_CONTACTS", deviceId: deviceId))
        sendEnvelope(SignalingEnvelope(type: "SYNC_SMS", deviceId: deviceId))
    }

    func syncMessages() {
        guard connectionState == .connected, isSocketAlive else { return }
        sendEnvelope(SignalingEnvelope(type: "SYNC_SMS", deviceId: deviceId))
    }

    func sendSms(to rawNumber: String, body: String, simSlot: Int? = nil, existingRequestId: String? = nil) {
        let cleaned = rawNumber.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedBody = body.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty, !trimmedBody.isEmpty else { return }
        let sendTarget = PhoneUtil.isAlphanumericSender(cleaned) ? cleaned : PhoneUtil.sanitize(cleaned)
        guard !sendTarget.isEmpty else { return }

        let slot = simSlot ?? selectedSimSlot
        let reqId = existingRequestId ?? UUID().uuidString
        let connected = connectionState == .connected && isSocketAlive

        let optimistic = SmsMessageEntry(
            id: "out-\(reqId)",
            address: sendTarget,
            body: trimmedBody,
            direction: "out",
            timestamp: Int64(Date().timeIntervalSince1970 * 1000),
            simSlot: slot,
            status: connected ? "sending" : "failed",
            error: connected ? nil : "Offline — tap Retry when connected",
            requestId: reqId
        )
        upsertSms(optimistic)

        guard connected else {
            errorBanner = "Not connected. Message saved with Retry."
            MessagesNotificationHelper.shared.notifySmsFailed(recipient: contactName(for: sendTarget) ?? sendTarget)
            return
        }
        sendEnvelope(
            SignalingEnvelope(
                type: "SEND_SMS",
                deviceId: deviceId,
                simSlot: slot,
                requestId: reqId,
                to: sendTarget,
                body: trimmedBody
            )
        )
    }

    func retrySms(_ entry: SmsMessageEntry) {
        sendSms(to: entry.address, body: entry.body, simSlot: entry.simSlot, existingRequestId: entry.requestId ?? entry.id.replacingOccurrences(of: "out-", with: ""))
    }

    private static func smsFingerprintMatches(_ a: SmsMessageEntry, _ b: SmsMessageEntry) -> Bool {
        guard a.direction == b.direction else { return false }
        let keyA = PhoneUtil.matchKey(a.address)
        let keyB = PhoneUtil.matchKey(b.address)
        let addrMatch = (!keyA.isEmpty && keyA == keyB) ||
            a.address.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ==
            b.address.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard addrMatch else { return false }
        guard a.body.trimmingCharacters(in: .whitespacesAndNewlines) == b.body.trimmingCharacters(in: .whitespacesAndNewlines) else { return false }
        return abs(a.timestamp - b.timestamp) < 120_000
    }

    private static func isCanonicalSmsId(_ id: String) -> Bool {
        id.hasPrefix("sms-")
    }

    @discardableResult
    private func upsertSms(_ entry: SmsMessageEntry) -> Bool {
        if let idx = smsMessages.firstIndex(where: { $0.id == entry.id }) {
            smsMessages[idx] = entry
            smsMessages.sort { $0.timestamp < $1.timestamp }
            persistSms()
            return false
        }
        if let dupIdx = smsMessages.firstIndex(where: { Self.smsFingerprintMatches($0, entry) }) {
            let existing = smsMessages[dupIdx]
            if Self.isCanonicalSmsId(entry.id) || !Self.isCanonicalSmsId(existing.id) {
                smsMessages[dupIdx] = entry
            }
            smsMessages.sort { $0.timestamp < $1.timestamp }
            persistSms()
            return false
        }
        smsMessages.append(entry)
        smsMessages.sort { $0.timestamp < $1.timestamp }
        persistSms()
        return true
    }

    private func mergeSmsHistory(_ incoming: [SmsMessageEntry]) {
        var merged: [SmsMessageEntry] = []
        for item in incoming {
            if let idx = merged.firstIndex(where: { $0.id == item.id || Self.smsFingerprintMatches($0, item) }) {
                if Self.isCanonicalSmsId(item.id) || !Self.isCanonicalSmsId(merged[idx].id) {
                    merged[idx] = item
                }
            } else {
                merged.append(item)
            }
        }
        for existing in smsMessages {
            if let idx = merged.firstIndex(where: { $0.id == existing.id || Self.smsFingerprintMatches($0, existing) }) {
                if existing.status == "failed" && merged[idx].status == "sending" {
                    merged[idx] = existing
                }
            } else {
                merged.append(existing)
            }
        }
        smsMessages = merged.sorted { $0.timestamp < $1.timestamp }
        persistSms()
    }

    private func persistSms() {
        let trimmed = Array(smsMessages.suffix(1500))
        if let encoded = try? JSONEncoder().encode(trimmed) {
            defaults.set(encoded, forKey: Keys.sms)
        }
    }

    // MARK: - Stable Local Wi-Fi / Hotspot Connection (no Remote Host)

    private func rememberKnownAddresses(_ incoming: [String]) {
        let combined = incoming + knownHostAddresses
        var seen = Set<String>()
        var cleaned: [String] = []
        for raw in combined {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty,
                  trimmed != "127.0.0.1",
                  trimmed != "0.0.0.0",
                  !trimmed.hasPrefix("ws://"),
                  !trimmed.hasPrefix("wss://") else { continue }
            if seen.insert(trimmed).inserted {
                cleaned.append(trimmed)
            }
        }
        cleaned.sort { a, b in
            func rank(_ s: String) -> Int {
                if s.hasPrefix("192.168.") { return 0 }
                if s.hasPrefix("172.20.10.") { return 1 }
                if s.hasPrefix("10.") { return 2 }
                return 3
            }
            return rank(a) < rank(b)
        }
        let capped = Array(cleaned.prefix(12))
        if capped != knownHostAddresses {
            knownHostAddresses = capped
            defaults.set(capped, forKey: Keys.knownAddresses)
        }
    }

    private func startNetworkPathMonitor() {
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let wifiIp = Self.getLocalWiFiAddress() ?? ""
            let signature = "\(path.status)-\(wifiIp)"
            Task { @MainActor in
                let prevWifiIp = self.lastWifiIp
                let changed = !self.lastPathSignature.isEmpty && signature != self.lastPathSignature
                self.lastPathSignature = signature
                self.lastWifiIp = wifiIp

                guard path.status == .satisfied, changed, !self.isManualUnpair else { return }

                if self.isSocketAlive && self.webSocketTask?.state == .running {
                    if self.connectionState != .connected && self.isBound && self.activeSessionToken != nil {
                        self.connectionState = .connected
                        self.statusDetail = "Connected"
                        self.errorBanner = nil
                    }
                    if !wifiIp.isEmpty && wifiIp != prevWifiIp {
                        self.sendHeartbeatProbe()
                    }
                    return
                }
                if self.isBound || self.connectionState == .disconnected {
                    self.startDiscovery()
                }
            }
        }
        self.pathMonitor = monitor
        monitor.start(queue: DispatchQueue.global(qos: .utility))
    }

    func startDiscovery() {
        if isSocketAlive && webSocketTask?.state == .running {
            if isBound && activeSessionToken != nil && connectionState != .connected {
                connectionState = .connected
                statusDetail = "Connected"
                errorBanner = nil
            }
            return
        }
        if connectionState == .connecting && Date().timeIntervalSince(connectStartedAt) < 7.0 {
            return
        }
        isManualUnpair = false
        errorBanner = nil
        reconnectTask?.cancel()
        if isBound {
            connectionState = .reconnecting
            statusDetail = "Finding Actual phone on Wi-Fi..."
        } else {
            connectionState = .searching
            statusDetail = "Looking for your Actual phone on Wi-Fi or Hotspot..."
        }
        discoveredHostIp = defaults.string(forKey: Keys.boundHostIp)

        if isBound,
           let savedIp = discoveredHostIp,
           !savedIp.isEmpty,
           !savedIp.hasPrefix("ws://"),
           !savedIp.hasPrefix("wss://"),
           let token = defaults.string(forKey: Keys.boundToken),
           !token.isEmpty {
            let failedRecently = failedHostCooldown[savedIp].map { Date().timeIntervalSince($0) < 2.0 } ?? false
            if !failedRecently {
                connectWebSocket(address: savedIp, pin: nil, token: token)
            }
        }

        beaconListener?.stop()
        let listener = MessagesUdpBeaconListener(port: MessagesConstants.udpDiscoveryPort) { [weak self] foundIp in
            Task { @MainActor in
                guard let self, !(self.connectionState == .connected && self.isSocketAlive) else { return }
                self.handleHostFound(foundIp, bypassCooldown: true)
            }
        }
        beaconListener = listener
        listener.start()

        stopBrowser()
        let descriptor = NWBrowser.Descriptor.bonjour(type: MessagesConstants.mdnsServiceType, domain: "local.")
        let nwBrowser = NWBrowser(for: descriptor, using: NWParameters.tcp)
        self.browser = nwBrowser
        nwBrowser.browseResultsChangedHandler = { [weak self] results, _ in
            guard let self else { return }
            let services: [(String, String, String)] = results.compactMap { result in
                if case let .service(name, type, domain, _) = result.endpoint {
                    return (name, type, domain)
                }
                return nil
            }
            Task { @MainActor in
                for (name, type, domain) in services {
                    self.resolveBonjourEndpoint(name: name, type: type, domain: domain)
                }
            }
        }
        nwBrowser.start(queue: .main)

        discoveryProbeTask?.cancel()
        discoveryProbeTask = Task { [weak self] in
            guard let self else { return }
            await self.probeCommonHostAddresses()
        }
    }

    private func stopBrowser() {
        browser?.cancel()
        browser = nil
    }

    private func resolveBonjourEndpoint(name: String, type: String, domain: String) {
        let endpoint = NWEndpoint.service(name: name, type: type, domain: domain, interface: nil)
        let connection = NWConnection(to: endpoint, using: .tcp)
        connection.stateUpdateHandler = { [weak self] state in
            if case .ready = state,
               case let .hostPort(host, _) = connection.currentPath?.remoteEndpoint {
                let ip = Self.cleanHostString(String(describing: host))
                connection.cancel()
                Task { @MainActor in
                    self?.handleHostFound(ip)
                }
            } else if case .failed = state {
                connection.cancel()
            }
        }
        connection.start(queue: .main)
    }

    private func probeCommonHostAddresses() async {
        var candidates: [String] = []
        candidates.append(contentsOf: knownHostAddresses.filter { !$0.hasPrefix("ws://") && !$0.hasPrefix("wss://") })
        if let saved = defaults.string(forKey: Keys.boundHostIp), !saved.isEmpty, !saved.hasPrefix("ws://"), !saved.hasPrefix("wss://") {
            candidates.append(saved)
        }
        if !manualHostIp.trimmingCharacters(in: .whitespaces).isEmpty {
            candidates.append(manualHostIp.trimmingCharacters(in: .whitespaces))
        }
        candidates.append(contentsOf: ["192.168.43.1", "192.168.49.1", "172.20.10.2", "172.20.10.3", "192.168.137.1"])

        if let localIp = Self.getLocalWiFiAddress() {
            let parts = localIp.split(separator: ".")
            if parts.count == 4 {
                let prefix = "\(parts[0]).\(parts[1]).\(parts[2])."
                for hostNum in 1...254 {
                    let ip = "\(prefix)\(hostNum)"
                    if ip != localIp { candidates.append(ip) }
                }
            }
        }

        let unique = Array(NSOrderedSet(array: candidates).compactMap { $0 as? String })
        let localPrefix = Self.getLocalWiFiAddress().flatMap { addr -> String? in
            let parts = addr.split(separator: ".")
            return parts.count == 4 ? "\(parts[0]).\(parts[1]).\(parts[2])." : nil
        }
        let savedBoundIp = defaults.string(forKey: Keys.boundHostIp)
        let knownSet = Set(knownHostAddresses)
        let rank: (String) -> Int = { ip in
            if ip == savedBoundIp { return 0 }
            if let lp = localPrefix, ip.hasPrefix(lp) { return 1 }
            if knownSet.contains(ip) { return 2 }
            return 3
        }
        let priorityCandidates = unique.sorted { rank($0) < rank($1) }

        await withTaskGroup(of: String?.self) { group in
            var index = 0
            let batchSize = 40
            while index < priorityCandidates.count && !Task.isCancelled {
                if await MainActor.run(body: { self.connectionState == .connected && self.isSocketAlive }) {
                    group.cancelAll()
                    return
                }
                let slice = priorityCandidates[index..<min(index + batchSize, priorityCandidates.count)]
                index += batchSize
                for ip in slice {
                    group.addTask {
                        let ok = await Self.tcpProbe(ip: ip, port: MessagesConstants.wsPort, timeoutMs: 320)
                        return ok ? ip : nil
                    }
                }
                for await found in group {
                    if let found {
                        await MainActor.run { self.handleHostFound(found, bypassCooldown: true) }
                        group.cancelAll()
                        return
                    }
                }
            }
        }

        guard !Task.isCancelled else { return }
        if !(connectionState == .connected && isSocketAlive) && connectionState != .connecting {
            if isBound && !isManualUnpair {
                connectionState = .reconnecting
                statusDetail = "Waiting for Actual phone on same Wi-Fi..."
                reconnectTask?.cancel()
                reconnectTask = Task { [weak self] in
                    try? await Task.sleep(nanoseconds: 2_000_000_000)
                    guard !Task.isCancelled else { return }
                    await MainActor.run {
                        guard let self, self.isBound, !self.isManualUnpair, !(self.connectionState == .connected && self.isSocketAlive) else { return }
                        self.startDiscovery()
                    }
                }
            } else if discoveredHostIp == nil {
                connectionState = .disconnected
                statusDetail = "Actual phone not found yet. Keep both phones on the same Wi-Fi or Hotspot."
            }
        }
    }

    private func handleHostFound(_ ip: String, bypassCooldown: Bool = false) {
        if isSocketAlive && webSocketTask?.state == .running { return }
        if connectionState == .connecting && Date().timeIntervalSince(connectStartedAt) < 7.0 { return }
        if !bypassCooldown, let failedAt = failedHostCooldown[ip], Date().timeIntervalSince(failedAt) < 2.5 { return }
        discoveredHostIp = ip
        manualHostIp = ip
        if isBound, let token = defaults.string(forKey: Keys.boundToken), !token.isEmpty {
            connectWebSocket(address: ip, pin: nil, token: token)
        } else {
            connectionState = .foundNeedsPasscode
            statusDetail = "Found Actual phone at \(ip)"
        }
    }

    func connectWithManualIp(_ ip: String) {
        let trimmed = ip.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        errorBanner = nil
        discoveredHostIp = trimmed
        manualHostIp = trimmed
        if isBound, let token = defaults.string(forKey: Keys.boundToken), !token.isEmpty {
            connectWebSocket(address: trimmed, pin: nil, token: token)
        } else {
            connectionState = .foundNeedsPasscode
            statusDetail = "Ready to pair with \(trimmed)"
        }
    }

    func submitPasscode(_ rawPin: String) {
        let pin = rawPin.filter(\.isNumber)
        guard pin.count == 6 else {
            errorBanner = "Enter the 6-digit passcode shown on your Actual phone."
            return
        }
        let target = discoveredHostIp ?? (!manualHostIp.trimmingCharacters(in: .whitespaces).isEmpty ? manualHostIp.trimmingCharacters(in: .whitespaces) : nil)
        guard let address = target else {
            errorBanner = "Actual phone not found yet. Check Wi-Fi or Hotspot."
            return
        }
        errorBanner = nil
        connectWebSocket(address: address, pin: pin, token: nil)
    }

    private func connectWebSocket(address: String, pin: String?, token: String?) {
        closeSocketOnly()
        activeHostAddress = address
        connectStartedAt = Date()
        consecutiveHeartbeatFailures = 0
        connectionState = .connecting
        statusDetail = "Connecting to Actual phone..."

        let cleanAddr = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanAddr.isEmpty,
              let url = URL(string: "ws://\(cleanAddr):\(MessagesConstants.wsPort)") else {
            errorBanner = "Invalid Actual phone address."
            connectionState = .disconnected
            return
        }

        let task = urlSession.webSocketTask(with: url)
        self.webSocketTask = task
        task.resume()

        receiveLoop(task: task, hostAddress: cleanAddr)

        connectWatchdogTask?.cancel()
        connectWatchdogTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 7_000_000_000)
            guard !Task.isCancelled else { return }
            await MainActor.run {
                guard let self, self.webSocketTask === task, !(self.connectionState == .connected && self.isSocketAlive) else { return }
                self.failedHostCooldown[cleanAddr] = Date()
                self.handleSocketClosed(hostAddress: cleanAddr, task: task)
            }
        }

        sendEnvelope(
            SignalingEnvelope(
                type: "HELLO",
                deviceId: deviceId,
                deviceName: "\(UIDevice.current.name) (Messages)",
                role: "messages",
                timestamp: Int64(Date().timeIntervalSince1970 * 1000)
            )
        )
        sendEnvelope(
            SignalingEnvelope(
                type: "AUTH",
                deviceId: deviceId,
                role: "messages",
                token: token,
                pin: pin
            )
        )
    }

    private func receiveLoop(task: URLSessionWebSocketTask, hostAddress: String) {
        task.receive { [weak self] result in
            guard let self else { return }
            Task { @MainActor in
                guard self.webSocketTask === task else { return }
                switch result {
                case .success(let message):
                    if case let .string(text) = message {
                        self.handleIncomingText(text, hostAddress: hostAddress)
                    }
                    self.receiveLoop(task: task, hostAddress: hostAddress)
                case .failure:
                    self.failedHostCooldown[hostAddress] = Date()
                    self.handleSocketClosed(hostAddress: hostAddress, task: task)
                }
            }
        }
    }

    private func handleIncomingText(_ text: String, hostAddress: String) {
        guard let data = text.data(using: .utf8),
              let env = try? JSONDecoder().decode(SignalingEnvelope.self, from: data) else {
            return
        }
        lastServerResponseAt = Date()
        consecutiveHeartbeatFailures = 0

        if isBound && activeSessionToken != nil && env.type != "HELLO" && env.type != "AUTH_ERROR" && env.type != "AUTH_OK" {
            if !isSocketAlive || connectionState != .connected {
                connectWatchdogTask?.cancel()
                connectWatchdogTask = nil
                beaconListener?.stop()
                beaconListener = nil
                stopBrowser()
                discoveryProbeTask?.cancel()
                discoveryProbeTask = nil
                isSocketAlive = true
                connectionState = .connected
                statusDetail = "Connected"
                errorBanner = nil
                reconnectAttempt = 0
                startHeartbeat()
                startAutoSyncLoop()
            }
        }

        switch env.type {
        case "AUTH_OK":
            connectWatchdogTask?.cancel()
            connectWatchdogTask = nil
            beaconListener?.stop()
            beaconListener = nil
            stopBrowser()
            discoveryProbeTask?.cancel()
            discoveryProbeTask = nil
            failedHostCooldown.removeAll()

            let token = env.sessionToken ?? ""
            activeSessionToken = token
            defaults.set(true, forKey: Keys.isBound)
            defaults.set(hostAddress, forKey: Keys.boundHostIp)
            defaults.set(token, forKey: Keys.boundToken)
            isBound = true
            discoveredHostIp = hostAddress
            reconnectAttempt = 0
            isSocketAlive = true
            connectionState = .connected
            statusDetail = "Connected"
            errorBanner = nil
            startHeartbeat()
            startAutoSyncLoop()
            MessagesNotificationHelper.shared.requestAuthorization()
            MessagesKeepAlive.shared.setEnabled(keepAliveForOtp)
            syncMessagesAndContacts()

        case "AUTH_ERROR":
            if isBound {
                unpairPhones()
            } else {
                connectionState = .wrongPasscode
                statusDetail = "Passcode did not match"
                errorBanner = env.message ?? "Wrong passcode. Check your Actual phone and try again."
            }

        case "HOST_STATUS":
            if let devId = env.deviceId, !devId.isEmpty {
                peerDeviceId = devId
                defaults.set(devId, forKey: Keys.peerDeviceId)
            }
            if let devName = env.deviceName, !devName.isEmpty {
                peerDeviceName = devName
                defaults.set(devName, forKey: Keys.peerDeviceName)
            }
            var discovered = env.knownAddresses ?? []
            if let lip = env.localIp, !lip.isEmpty { discovered.append(lip) }
            if let active = activeHostAddress, !active.isEmpty { discovered.append(active) }
            rememberKnownAddresses(discovered)
            if let slots = env.simSlots, !slots.isEmpty {
                self.simSlots = slots
            }

        case "CONTACTS_DATA":
            mergeContacts(env.contacts ?? [])

        case "SMS_HISTORY":
            mergeSmsHistory(env.messages ?? [])

        case "SMS_SENT":
            if let msg = env.smsMessage {
                let reqKey = env.requestId ?? msg.requestId ?? ""
                if !reqKey.isEmpty {
                    smsMessages.removeAll { $0.id == "out-\(reqKey)" }
                }
                upsertSms(msg)
            }
            if env.success == false {
                let target = env.smsMessage?.address ?? "recipient"
                errorBanner = env.message ?? "Message failed to send. Tap Retry."
                MessagesNotificationHelper.shared.notifySmsFailed(recipient: contactName(for: target) ?? target)
            }

        case "SMS_RECEIVED":
            let from = env.from ?? "Message"
            let body = env.preview ?? env.body ?? ""
            let ts = env.timestamp ?? Int64(Date().timeIntervalSince1970 * 1000)
            let slot = env.simSlot ?? selectedSimSlot
            let isNew = upsertSms(
                SmsMessageEntry(
                    id: "in-\(ts)-\(from)",
                    address: from,
                    body: body,
                    direction: "in",
                    timestamp: ts,
                    simSlot: slot,
                    status: "sent"
                )
            )
            if isNew {
                unreadThreadKeys.insert(PhoneUtil.matchKey(from))
                persistUnread()
                syncBadge()
                let otp = handleIncomingOtpIfPresent(from: from, body: body, timestamp: ts, simSlot: slot)
                MessagesNotificationHelper.shared.notifySms(
                    senderDisplay: contactName(for: from) ?? from,
                    senderAddress: from,
                    body: body,
                    simSlot: slot,
                    badgeCount: unreadThreadKeys.count,
                    otp: otp
                )
            }

        default:
            break
        }
    }

    private func handleSocketClosed(hostAddress: String, task: URLSessionWebSocketTask? = nil) {
        if let task, self.webSocketTask !== task { return }
        isSocketAlive = false
        connectWatchdogTask?.cancel()
        connectWatchdogTask = nil
        lastServerResponseAt = .distantPast
        heartbeatTask?.cancel()
        autoSyncTask?.cancel()

        var updatedSending = false
        for idx in smsMessages.indices where smsMessages[idx].status == "sending" {
            smsMessages[idx].status = "failed"
            smsMessages[idx].error = "Connection interrupted — tap Retry"
            updatedSending = true
        }
        if updatedSending { persistSms() }

        guard isBound, !isManualUnpair, let token = defaults.string(forKey: Keys.boundToken), !token.isEmpty else {
            if connectionState != .wrongPasscode {
                connectionState = discoveredHostIp != nil ? .foundNeedsPasscode : .disconnected
            }
            return
        }

        connectionState = .reconnecting
        statusDetail = "Reconnecting to Actual phone..."
        reconnectAttempt += 1
        let backoffs: [Double] = [0.3, 0.7, 1.2, 2.0, 3.0]
        let delaySec = backoffs[min(max(0, reconnectAttempt - 1), backoffs.count - 1)]
        reconnectTask?.cancel()
        reconnectTask = Task {
            try? await Task.sleep(nanoseconds: UInt64(delaySec * 1_000_000_000))
            guard !Task.isCancelled else { return }
            await MainActor.run {
                if self.isBound && !self.isManualUnpair && !(self.connectionState == .connected && self.isSocketAlive) {
                    if self.reconnectAttempt == 1 && !hostAddress.isEmpty && self.failedHostCooldown[hostAddress] == nil {
                        self.connectWebSocket(address: hostAddress, pin: nil, token: token)
                    } else {
                        self.startDiscovery()
                    }
                }
            }
        }
    }

    func unpairPhones() {
        isManualUnpair = true
        MessagesKeepAlive.shared.setEnabled(false)
        reconnectTask?.cancel()
        autoSyncTask?.cancel()
        closeSocketOnly()
        defaults.set(false, forKey: Keys.isBound)
        defaults.removeObject(forKey: Keys.boundToken)
        isBound = false
        activeSessionToken = nil
        errorBanner = nil
        startDiscovery()
    }

    private func sendEnvelope(_ envelope: SignalingEnvelope, completion: ((Error?) -> Void)? = nil) {
        guard let task = webSocketTask,
              let data = try? JSONEncoder().encode(envelope),
              let json = String(data: data, encoding: .utf8) else {
            completion?(NSError(domain: "SimpleCallMessages", code: -1))
            return
        }
        task.send(.string(json)) { error in
            completion?(error)
        }
    }

    private func startAutoSyncLoop() {
        autoSyncTask?.cancel()
        autoSyncTask = Task {
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 45_000_000_000)
                guard !Task.isCancelled else { return }
                await MainActor.run {
                    if self.connectionState == .connected && self.isSocketAlive {
                        self.sendEnvelope(SignalingEnvelope(type: "SYNC_SMS", deviceId: self.deviceId))
                    }
                }
            }
        }
    }

    private func sendHeartbeatProbe() {
        guard isSocketAlive, let activeTask = webSocketTask, activeTask.state == .running else { return }
        sendEnvelope(
            SignalingEnvelope(
                type: "HEARTBEAT",
                deviceId: deviceId,
                seq: Int64(Date().timeIntervalSince1970),
                timestamp: Int64(Date().timeIntervalSince1970 * 1000)
            )
        ) { [weak self] error in
            guard let self else { return }
            Task { @MainActor in
                guard self.webSocketTask === activeTask else { return }
                if error != nil {
                    self.consecutiveHeartbeatFailures += 1
                    if self.consecutiveHeartbeatFailures >= 2 {
                        self.handleSocketClosed(hostAddress: self.activeHostAddress ?? "", task: activeTask)
                    }
                } else {
                    self.consecutiveHeartbeatFailures = 0
                }
            }
        }
    }

    private func startHeartbeat() {
        heartbeatTask?.cancel()
        heartbeatTask = Task {
            var seq: Int64 = 1
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                guard !Task.isCancelled else { return }
                await MainActor.run {
                    guard self.isSocketAlive, let activeTask = self.webSocketTask else { return }
                    if Date().timeIntervalSince(self.lastServerResponseAt) > 25.0 {
                        self.handleSocketClosed(hostAddress: self.activeHostAddress ?? "", task: activeTask)
                        return
                    }
                    self.sendEnvelope(
                        SignalingEnvelope(
                            type: "HEARTBEAT",
                            deviceId: self.deviceId,
                            seq: seq,
                            timestamp: Int64(Date().timeIntervalSince1970 * 1000)
                        )
                    ) { [weak self] error in
                        guard let self else { return }
                        Task { @MainActor in
                            guard self.webSocketTask === activeTask else { return }
                            if error != nil {
                                self.consecutiveHeartbeatFailures += 1
                                if self.consecutiveHeartbeatFailures >= 2 {
                                    self.handleSocketClosed(hostAddress: self.activeHostAddress ?? "", task: activeTask)
                                }
                            } else {
                                self.consecutiveHeartbeatFailures = 0
                            }
                        }
                    }
                }
                seq += 1
            }
        }
    }

    private func closeSocketOnly() {
        isSocketAlive = false
        connectWatchdogTask?.cancel()
        connectWatchdogTask = nil
        heartbeatTask?.cancel()
        autoSyncTask?.cancel()
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
    }

    nonisolated private static func cleanHostString(_ raw: String) -> String {
        raw.split(separator: "%").first.map(String.init) ?? raw
    }

    nonisolated private static func tcpProbe(ip: String, port: UInt16, timeoutMs: Int) async -> Bool {
        guard let nwPort = NWEndpoint.Port(rawValue: port) else { return false }
        return await withCheckedContinuation { continuation in
            let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(ip), port: nwPort)
            let conn = NWConnection(to: endpoint, using: .tcp)
            final class Gate: @unchecked Sendable {
                private let lock = NSLock()
                private var done = false
                func claim() -> Bool {
                    lock.lock()
                    defer { lock.unlock() }
                    if done { return false }
                    done = true
                    return true
                }
            }
            let gate = Gate()
            conn.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if gate.claim() {
                        conn.cancel()
                        continuation.resume(returning: true)
                    }
                case .failed, .cancelled:
                    if gate.claim() {
                        continuation.resume(returning: false)
                    }
                default:
                    break
                }
            }
            conn.start(queue: .global())
            DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(timeoutMs)) {
                if gate.claim() {
                    conn.cancel()
                    continuation.resume(returning: false)
                }
            }
        }
    }

    nonisolated private static func getLocalWiFiAddress() -> String? {
        var address: String?
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        if getifaddrs(&ifaddr) == 0, let firstAddr = ifaddr {
            defer { freeifaddrs(ifaddr) }
            for ptr in sequence(first: firstAddr, next: { $0.pointee.ifa_next }) {
                let interface = ptr.pointee
                let addrFamily = interface.ifa_addr.pointee.sa_family
                if addrFamily == UInt8(AF_INET) {
                    let name = String(cString: interface.ifa_name)
                    if name == "en0" || name == "bridge100" || name.hasPrefix("utun") {
                        var hostname = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                        let hostnameLen = socklen_t(hostname.count)
                        getnameinfo(interface.ifa_addr, socklen_t(interface.ifa_addr.pointee.sa_len), &hostname, hostnameLen, nil, 0, NI_NUMERICHOST)
                        address = String(cString: hostname)
                        if name == "en0" { break }
                    }
                }
            }
        }
        return address
    }
}

final class MessagesUdpBeaconListener {
    private let port: UInt16
    private let onHostDiscovered: (String) -> Void
    private var sockFd: Int32 = -1
    private var readSource: DispatchSourceRead?
    private let queue = DispatchQueue(label: "com.trrn.relay.messages.beacon", qos: .utility)

    init(port: UInt16, onHostDiscovered: @escaping (String) -> Void) {
        self.port = port
        self.onHostDiscovered = onHostDiscovered
    }

    func start() {
        stop()
        let fd = Darwin.socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        guard fd >= 0 else { return }

        var reuse: Int32 = 1
        Darwin.setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
        Darwin.setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &reuse, socklen_t(MemoryLayout<Int32>.size))

        let flags = Darwin.fcntl(fd, F_GETFL, 0)
        if flags >= 0 {
            _ = Darwin.fcntl(fd, F_SETFL, flags | O_NONBLOCK)
        }

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr = in_addr(s_addr: INADDR_ANY.bigEndian)

        let bindResult = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindResult == 0 else {
            Darwin.close(fd)
            return
        }

        self.sockFd = fd
        let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
        source.setEventHandler { [weak self] in
            self?.drainPackets()
        }
        source.setCancelHandler {
            Darwin.close(fd)
        }
        self.readSource = source
        source.resume()
    }

    func stop() {
        if let src = readSource {
            readSource = nil
            sockFd = -1
            src.cancel()
        } else if sockFd >= 0 {
            let fd = sockFd
            sockFd = -1
            Darwin.close(fd)
        }
    }

    private func drainPackets() {
        guard sockFd >= 0 else { return }
        let bufSize = 256
        var buffer = [UInt8](repeating: 0, count: bufSize)
        while true {
            var senderAddr = sockaddr_in()
            var senderLen = socklen_t(MemoryLayout<sockaddr_in>.size)
            let count: Int = buffer.withUnsafeMutableBytes { rawBuf in
                guard let baseAddress = rawBuf.baseAddress else { return -1 }
                let cap = rawBuf.count
                return withUnsafeMutablePointer(to: &senderAddr) { ptr in
                    ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                        Darwin.recvfrom(sockFd, baseAddress, cap, 0, sockPtr, &senderLen)
                    }
                }
            }
            if count <= 0 { break }
            let data = Data(buffer.prefix(count))
            guard let text = String(data: data, encoding: .utf8),
                  text.hasPrefix("TRRN|") else { continue }
            let ipBufLen = socklen_t(INET_ADDRSTRLEN)
            var ipBuf = [CChar](repeating: 0, count: Int(ipBufLen))
            var sinAddr = senderAddr.sin_addr
            let senderIp: String
            if Darwin.inet_ntop(AF_INET, &sinAddr, &ipBuf, ipBufLen) != nil {
                senderIp = String(cString: ipBuf)
            } else {
                senderIp = ""
            }
            if !senderIp.isEmpty && senderIp != "0.0.0.0" && senderIp != "127.0.0.1" {
                onHostDiscovered(senderIp)
                continue
            }
            let parts = text.split(separator: "|").map(String.init)
            if parts.count >= 3 {
                let ip = parts[2].trimmingCharacters(in: .whitespacesAndNewlines)
                if !ip.isEmpty && ip != "127.0.0.1" {
                    onHostDiscovered(ip)
                }
            }
        }
    }
}

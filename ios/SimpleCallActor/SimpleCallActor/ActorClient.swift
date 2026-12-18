import Foundation
import Combine
import Darwin
import Network
import AVFoundation
import UIKit
import Contacts

@MainActor
final class ActorClient: ObservableObject {
    @Published var isBound: Bool = false
    @Published var connectionState: ActorConnectionState = .searching
    @Published var statusDetail: String = "Looking for your Actual phone on Wi-Fi or Hotspot..."
    @Published var errorBanner: String? = nil

    @Published var callState: RemoteCallState = .idle
    @Published var activeNumber: String = ""
    @Published var callDurationSec: Int = 0
    @Published var muted: Bool = false
    @Published var speakerOn: Bool = false
    @Published var aecEnabled: Bool = true

    @Published var simSlots: [SimSlotInfo] = SimSlotInfo.defaults
    @Published var selectedSimSlot: Int = 0
    @Published var recents: [RecentCallEntry] = []
    @Published var contacts: [ContactEntry] = []
    @Published var smsMessages: [SmsMessageEntry] = []
    @Published var lastSms: String? = nil
    @Published var contactStatusMessage: String? = nil

    @Published var discoveredHostIp: String? = nil
    @Published var manualHostIp: String = ""
    @Published var remoteHostAddress: String = ""

    var isInCall: Bool {
        callState == .dialing || callState == .ringing || callState == .active
    }

    private let deviceId: String
    private var webSocketTask: URLSessionWebSocketTask?
    private let urlSession = URLSession(configuration: .default)
    private var browser: NWBrowser?
    private var pathMonitor: NWPathMonitor?
    private var lastPathSignature: String = ""
    private var heartbeatTask: Task<Void, Never>?
    private var durationTask: Task<Void, Never>?
    private var reconnectTask: Task<Void, Never>?
    private var audioBridge: IosUdpAudioBridge?
    private var activeSessionToken: String?
    private var activeHostAddress: String?
    private var reconnectAttempt: Int = 0
    private var pendingPasscode: String?
    private var isManualUnpair: Bool = false

    private let defaults = UserDefaults.standard
    private enum Keys {
        static let deviceId = "actor_device_id"
        static let boundHostIp = "actor_bound_ip"
        static let remoteHost = "actor_remote_host"
        static let boundToken = "actor_bound_token"
        static let isBound = "actor_is_bound"
        static let recents = "actor_recents_json"
        static let contacts = "actor_contacts_json"
        static let sms = "actor_sms_json"
        static let simSlot = "actor_selected_sim"
        static let aecEnabled = "actor_aec_enabled"
    }

    init() {
        if let existing = defaults.string(forKey: Keys.deviceId), !existing.isEmpty {
            self.deviceId = existing
        } else {
            let created = "ios-\(UUID().uuidString.prefix(8))"
            defaults.set(created, forKey: Keys.deviceId)
            self.deviceId = created
        }

        self.isBound = defaults.bool(forKey: Keys.isBound)
        self.discoveredHostIp = defaults.string(forKey: Keys.boundHostIp)
        self.remoteHostAddress = defaults.string(forKey: Keys.remoteHost) ?? ""
        self.manualHostIp = self.discoveredHostIp ?? ""
        self.selectedSimSlot = defaults.integer(forKey: Keys.simSlot)
        if defaults.object(forKey: Keys.aecEnabled) != nil {
            self.aecEnabled = defaults.bool(forKey: Keys.aecEnabled)
        }
        if let raw = defaults.data(forKey: Keys.recents),
           let decoded = try? JSONDecoder().decode([RecentCallEntry].self, from: raw) {
            self.recents = decoded
        }
        if let raw = defaults.data(forKey: Keys.contacts),
           let decoded = try? JSONDecoder().decode([ContactEntry].self, from: raw) {
            self.contacts = decoded
        }
        if let raw = defaults.data(forKey: Keys.sms),
           let decoded = try? JSONDecoder().decode([SmsMessageEntry].self, from: raw) {
            self.smsMessages = decoded
        }

        startNetworkPathMonitor()
        startDiscovery()
    }

    func shutdown() {
        pathMonitor?.cancel()
        browser?.cancel()
        heartbeatTask?.cancel()
        durationTask?.cancel()
        reconnectTask?.cancel()
        closeSocketOnly()
        audioBridge?.stop()
        audioBridge = nil
    }

    func selectSimSlot(_ slot: Int) {
        selectedSimSlot = slot
        defaults.set(slot, forKey: Keys.simSlot)
    }

    func toggleMute() {
        muted.toggle()
        audioBridge?.setMuted(muted)
    }

    func toggleSpeaker() {
        speakerOn.toggle()
        audioBridge?.setSpeaker(speakerOn)
    }

    func toggleAec(_ enabled: Bool) {
        aecEnabled = enabled
        defaults.set(enabled, forKey: Keys.aecEnabled)
    }

    func saveRemoteHostAddress(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        remoteHostAddress = trimmed
        defaults.set(trimmed, forKey: Keys.remoteHost)
        if !trimmed.isEmpty {
            startDiscovery()
        }
    }

    // MARK: - Contacts & Caller ID Lookup

    func contactName(for rawPhone: String) -> String? {
        let needle = Self.phoneMatchKey(rawPhone)
        guard !needle.isEmpty else { return nil }
        return contacts.first { Self.phoneMatchKey($0.phone) == needle }?.name
    }

    func addContact(name: String, phone: String) {
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanPhone = EmergencyGuard.sanitize(phone)
        guard !cleanName.isEmpty, !cleanPhone.isEmpty else { return }
        let entry = ContactEntry(id: UUID().uuidString, name: cleanName, phone: cleanPhone)
        mergeContacts([entry])
        contactStatusMessage = "Saved \(cleanName)."
    }

    func importFromiPhoneContacts() {
        let store = CNContactStore()
        store.requestAccess(for: .contacts) { [weak self] granted, error in
            Task { @MainActor in
                guard let self else { return }
                if !granted || error != nil {
                    self.contactStatusMessage = "Allow Contacts access in iPhone Settings to import."
                    return
                }
                let keys: [CNKeyDescriptor] = [
                    CNContactGivenNameKey as CNKeyDescriptor,
                    CNContactFamilyNameKey as CNKeyDescriptor,
                    CNContactOrganizationNameKey as CNKeyDescriptor,
                    CNContactPhoneNumbersKey as CNKeyDescriptor
                ]
                var imported: [ContactEntry] = []
                let request = CNContactFetchRequest(keysToFetch: keys)
                do {
                    try store.enumerateContacts(with: request) { cn, _ in
                        let fullName = "\(cn.givenName) \(cn.familyName)".trimmingCharacters(in: .whitespaces)
                        let displayName = fullName.isEmpty ? cn.organizationName.trimmingCharacters(in: .whitespaces) : fullName
                        for number in cn.phoneNumbers {
                            let phone = EmergencyGuard.sanitize(number.value.stringValue)
                            if !phone.isEmpty {
                                imported.append(
                                    ContactEntry(
                                        id: "\(cn.identifier)-\(phone)",
                                        name: displayName.isEmpty ? phone : displayName,
                                        phone: phone
                                    )
                                )
                            }
                        }
                    }
                    self.mergeContacts(imported)
                    self.contactStatusMessage = "Imported \(imported.count) numbers from iPhone."
                } catch {
                    self.contactStatusMessage = "Could not read iPhone contacts."
                }
            }
        }
    }

    func importFromActualPhone() {
        guard connectionState == .connected else {
            contactStatusMessage = "Connect to your Actual phone first to import its contacts."
            return
        }
        contactStatusMessage = "Requesting contacts from Actual phone..."
        sendEnvelope(SignalingEnvelope(type: "SYNC_CONTACTS", deviceId: deviceId))
    }

    private func mergeContacts(_ incoming: [ContactEntry]) {
        var byKey: [String: ContactEntry] = [:]
        for existing in contacts {
            let key = Self.phoneMatchKey(existing.phone)
            if !key.isEmpty { byKey[key] = existing }
        }
        for item in incoming {
            let key = Self.phoneMatchKey(item.phone)
            if !key.isEmpty {
                byKey[key] = item
            }
        }
        let sorted = byKey.values.sorted {
            $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending
        }
        contacts = sorted
        if let encoded = try? JSONEncoder().encode(contacts) {
            defaults.set(encoded, forKey: Keys.contacts)
        }
    }

    // MARK: - Synced SMS Messages (Sent & Received)

    func syncMessages() {
        guard connectionState == .connected else { return }
        sendEnvelope(SignalingEnvelope(type: "SYNC_SMS", deviceId: deviceId))
    }

    func sendSms(to rawNumber: String, body: String, simSlot: Int? = nil) {
        let cleaned = EmergencyGuard.sanitize(rawNumber)
        let trimmedBody = body.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty, !trimmedBody.isEmpty else { return }
        guard connectionState == .connected else {
            errorBanner = "Waiting for your Actual phone to send messages."
            return
        }
        let slot = simSlot ?? selectedSimSlot
        let reqId = UUID().uuidString
        let optimistic = SmsMessageEntry(
            id: "out-\(reqId)",
            address: cleaned,
            body: trimmedBody,
            direction: "out",
            timestamp: Int64(Date().timeIntervalSince1970 * 1000),
            simSlot: slot
        )
        upsertSms(optimistic)
        sendEnvelope(
            SignalingEnvelope(
                type: "SEND_SMS",
                deviceId: deviceId,
                simSlot: slot,
                requestId: reqId,
                to: cleaned,
                body: trimmedBody
            )
        )
    }

    private func upsertSms(_ entry: SmsMessageEntry) {
        if let idx = smsMessages.firstIndex(where: { $0.id == entry.id }) {
            smsMessages[idx] = entry
        } else {
            smsMessages.append(entry)
        }
        smsMessages.sort { $0.timestamp < $1.timestamp }
        persistSms()
    }

    private func mergeSmsHistory(_ incoming: [SmsMessageEntry]) {
        var byId: [String: SmsMessageEntry] = [:]
        for item in smsMessages { byId[item.id] = item }
        for item in incoming { byId[item.id] = item }
        smsMessages = byId.values.sorted { $0.timestamp < $1.timestamp }
        persistSms()
    }

    private func persistSms() {
        let trimmed = Array(smsMessages.suffix(250))
        if let encoded = try? JSONEncoder().encode(trimmed) {
            defaults.set(encoded, forKey: Keys.sms)
        }
    }

    // MARK: - Network Change Auto-Reconnect & Discovery

    private func startNetworkPathMonitor() {
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let signature = "\(path.status)-\(path.availableInterfaces.map { $0.name }.sorted().joined(separator: ","))"
            Task { @MainActor in
                let changed = !self.lastPathSignature.isEmpty && signature != self.lastPathSignature
                self.lastPathSignature = signature
                if path.status == .satisfied && changed && !self.isManualUnpair {
                    if self.isBound {
                        self.connectionState = .reconnecting
                        self.statusDetail = "Network changed — reconnecting..."
                        self.startDiscovery()
                    } else if self.connectionState == .disconnected {
                        self.startDiscovery()
                    }
                }
            }
        }
        self.pathMonitor = monitor
        monitor.start(queue: DispatchQueue.global(qos: .utility))
    }

    func startDiscovery() {
        isManualUnpair = false
        errorBanner = nil
        if isBound {
            connectionState = .reconnecting
            statusDetail = "Reconnecting to your Actual phone..."
        } else {
            connectionState = .searching
            statusDetail = "Looking for your Actual phone on Wi-Fi or Hotspot..."
        }
        discoveredHostIp = defaults.string(forKey: Keys.boundHostIp)

        // Immediately try Remote/VPN host (e.g., Tailscale IP or wss:// relay) if configured
        let remote = remoteHostAddress.trimmingCharacters(in: .whitespacesAndNewlines)
        if !remote.isEmpty, isBound, let token = defaults.string(forKey: Keys.boundToken), !token.isEmpty {
            if remote.hasPrefix("ws://") || remote.hasPrefix("wss://") {
                connectWebSocket(address: remote, pin: nil, token: token)
            }
        }

        stopBrowser()
        let descriptor = NWBrowser.Descriptor.bonjour(type: ActorConstants.mdnsServiceType, domain: "local.")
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

        Task {
            await probeCommonHostAddresses()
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
                let ip = ActorClient.cleanHostString(String(describing: host))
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
        let remote = remoteHostAddress.trimmingCharacters(in: .whitespacesAndNewlines)
        if !remote.isEmpty && !remote.hasPrefix("ws://") && !remote.hasPrefix("wss://") {
            candidates.append(remote)
        }
        if let saved = defaults.string(forKey: Keys.boundHostIp), !saved.isEmpty {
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
                    if ip != localIp {
                        candidates.append(ip)
                    }
                }
            }
        }

        let unique = Array(NSOrderedSet(array: candidates).compactMap { $0 as? String })
        await withTaskGroup(of: String?.self) { group in
            var index = 0
            let batchSize = 24
            while index < unique.count {
                let slice = unique[index..<min(index + batchSize, unique.count)]
                index += batchSize
                for ip in slice {
                    group.addTask {
                        let reachable = await Self.tcpProbe(ip: ip, port: ActorConstants.wsPort, timeoutMs: 320)
                        return reachable ? ip : nil
                    }
                }
                for await found in group {
                    if let found {
                        await MainActor.run {
                            self.handleHostFound(found)
                        }
                        group.cancelAll()
                        return
                    }
                }
            }
        }

        if connectionState != .connected && !isBound && discoveredHostIp == nil {
            connectionState = .disconnected
            statusDetail = "Actual phone not found yet. Share Wi-Fi/Hotspot or set a Remote/VPN host in Settings."
        }
    }

    private func handleHostFound(_ ip: String) {
        if activeHostAddress == ip && connectionState == .connected { return }
        discoveredHostIp = ip
        manualHostIp = ip

        if isBound, let token = defaults.string(forKey: Keys.boundToken), !token.isEmpty {
            connectWebSocket(address: ip, pin: nil, token: token)
        } else {
            connectionState = .foundNeedsPasscode
            statusDetail = "Found your Actual phone at \(ip)"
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
        let target = discoveredHostIp
            ?? (!manualHostIp.trimmingCharacters(in: .whitespaces).isEmpty ? manualHostIp.trimmingCharacters(in: .whitespaces) : nil)
            ?? (!remoteHostAddress.trimmingCharacters(in: .whitespaces).isEmpty ? remoteHostAddress.trimmingCharacters(in: .whitespaces) : nil)

        guard let address = target else {
            errorBanner = "Actual phone not found yet. Check Wi-Fi or Hotspot, or enter its IP."
            return
        }
        errorBanner = nil
        connectWebSocket(address: address, pin: pin, token: nil)
    }

    private func connectWebSocket(address: String, pin: String?, token: String?) {
        closeSocketOnly()
        pendingPasscode = pin
        activeHostAddress = address
        connectionState = .connecting
        statusDetail = "Connecting to Actual phone..."

        let urlString: String
        if address.hasPrefix("ws://") || address.hasPrefix("wss://") {
            urlString = address
        } else {
            urlString = "ws://\(address):\(ActorConstants.wsPort)"
        }

        guard let url = URL(string: urlString) else {
            errorBanner = "Invalid Actual phone address."
            connectionState = .disconnected
            return
        }

        let task = urlSession.webSocketTask(with: url)
        self.webSocketTask = task
        task.resume()

        sendEnvelope(
            SignalingEnvelope(
                type: "HELLO",
                deviceId: deviceId,
                deviceName: UIDevice.current.name,
                role: "terminal",
                timestamp: Int64(Date().timeIntervalSince1970 * 1000)
            )
        )
        sendEnvelope(
            SignalingEnvelope(
                type: "AUTH",
                deviceId: deviceId,
                token: token,
                pin: pin
            )
        )

        receiveLoop(task: task, hostAddress: address)
    }

    private func receiveLoop(task: URLSessionWebSocketTask, hostAddress: String) {
        task.receive { [weak self] result in
            guard let self else { return }
            Task { @MainActor in
                switch result {
                case .success(let message):
                    if case let .string(text) = message {
                        self.handleIncomingText(text, hostAddress: hostAddress)
                    }
                    self.receiveLoop(task: task, hostAddress: hostAddress)
                case .failure:
                    self.handleSocketClosed(hostAddress: hostAddress)
                }
            }
        }
    }

    private func handleIncomingText(_ text: String, hostAddress: String) {
        guard let data = text.data(using: .utf8),
              let env = try? JSONDecoder().decode(SignalingEnvelope.self, from: data) else {
            return
        }

        switch env.type {
        case "AUTH_OK":
            let token = env.sessionToken ?? ""
            activeSessionToken = token
            pendingPasscode = nil
            defaults.set(true, forKey: Keys.isBound)
            defaults.set(hostAddress, forKey: Keys.boundHostIp)
            defaults.set(token, forKey: Keys.boundToken)
            isBound = true
            discoveredHostIp = hostAddress
            reconnectAttempt = 0
            connectionState = .connected
            statusDetail = "Ready"
            errorBanner = nil
            startHeartbeat()
            // Sync contacts and sent/received SMS automatically once connected
            sendEnvelope(SignalingEnvelope(type: "SYNC_CONTACTS", deviceId: deviceId))
            sendEnvelope(SignalingEnvelope(type: "SYNC_SMS", deviceId: deviceId))

        case "AUTH_ERROR":
            pendingPasscode = nil
            if isBound {
                unpairPhones()
            } else {
                connectionState = .wrongPasscode
                statusDetail = "Passcode did not match"
                errorBanner = env.message ?? "Wrong passcode. Check your Actual phone and try again."
            }

        case "HOST_STATUS":
            if let slots = env.simSlots, !slots.isEmpty {
                self.simSlots = slots
                if !slots.contains(where: { $0.slotIndex == selectedSimSlot && $0.ready }),
                   let readySlot = slots.first(where: \.ready) {
                    selectedSimSlot = readySlot.slotIndex
                }
            } else if let carrier = env.simCarrier {
                self.simSlots = [
                    SimSlotInfo(
                        slotIndex: 0,
                        label: "SIM 1",
                        carrier: carrier,
                        ready: env.simReady ?? true,
                        signalBars: (env.simReady ?? true) ? 4 : 0,
                        networkType: "LTE",
                        accountId: nil
                    )
                ]
            }

        case "CALL_STATE":
            let nextState = RemoteCallState(rawValue: env.state ?? "IDLE") ?? .idle
            let prevState = callState
            if let slot = env.simSlot {
                selectedSimSlot = slot
            }
            if let num = env.number, !num.isEmpty {
                activeNumber = num
            }
            if nextState == .active && prevState != .active {
                callState = .active
                startCallTimer()
            } else if nextState == .idle || nextState == .ended || nextState == .failed {
                // Simultaneous disconnect: cut immediately when Actual/remote ends call
                if !activeNumber.isEmpty && (prevState == .active || prevState == .dialing || prevState == .ringing) {
                    recordRecent(number: activeNumber, simSlot: selectedSimSlot, duration: callDurationSec)
                }
                stopCallTimer()
                audioBridge?.stop()
                audioBridge = nil
                muted = false
                speakerOn = false
                callDurationSec = 0
                callState = .idle
                if nextState == .failed {
                    errorBanner = env.reason ?? "Call could not be completed."
                }
            } else {
                callState = nextState
            }

        case "AUDIO_START":
            if let token = activeSessionToken,
               let ip = discoveredHostIp,
               !ip.hasPrefix("ws://") && !ip.hasPrefix("wss://") {
                let udpPort = UInt16(env.udpPort ?? Int(ActorConstants.udpPort))
                audioBridge?.stop()
                let bridge = IosUdpAudioBridge(hostIp: ip, port: udpPort, sessionToken: token, speakerOn: speakerOn, muted: muted)
                self.audioBridge = bridge
                bridge.start()
            }

        case "AUDIO_STOP":
            audioBridge?.stop()
            audioBridge = nil

        case "CONTACTS_DATA":
            let incoming = env.contacts ?? []
            mergeContacts(incoming)
            contactStatusMessage = "Synced \(incoming.count) contacts from Actual phone."

        case "SMS_HISTORY":
            mergeSmsHistory(env.messages ?? [])

        case "SMS_SENT":
            if let msg = env.smsMessage {
                // Replace optimistic entry if requestId matches
                smsMessages.removeAll { $0.id == "out-\(env.requestId ?? "")" }
                upsertSms(msg)
            }
            if env.success == false {
                errorBanner = env.message ?? "Message could not be sent."
            }

        case "SMS_RECEIVED":
            let from = env.from ?? "Message"
            let body = env.preview ?? env.body ?? ""
            let ts = env.timestamp ?? Int64(Date().timeIntervalSince1970 * 1000)
            let slot = env.simSlot ?? selectedSimSlot
            lastSms = "\(from): \(body)"
            upsertSms(
                SmsMessageEntry(
                    id: "in-\(ts)-\(from)",
                    address: from,
                    body: body,
                    direction: "in",
                    timestamp: ts,
                    simSlot: slot
                )
            )

        case "ERROR":
            errorBanner = env.message ?? "Unable to complete request."

        default:
            break
        }
    }

    private func handleSocketClosed(hostAddress: String) {
        heartbeatTask?.cancel()
        audioBridge?.stop()
        audioBridge = nil
        if callState != .idle {
            stopCallTimer()
            callState = .idle
            callDurationSec = 0
        }
        guard isBound, !isManualUnpair, let token = defaults.string(forKey: Keys.boundToken), !token.isEmpty else {
            if connectionState != .wrongPasscode {
                connectionState = discoveredHostIp != nil ? .foundNeedsPasscode : .disconnected
            }
            return
        }

        connectionState = .reconnecting
        statusDetail = "Reconnecting to Actual phone..."
        reconnectAttempt += 1
        let delaySec = min(12.0, pow(2.0, Double(min(reconnectAttempt, 3))))
        reconnectTask?.cancel()
        reconnectTask = Task {
            try? await Task.sleep(nanoseconds: UInt64(delaySec * 1_000_000_000))
            guard !Task.isCancelled else { return }
            await MainActor.run {
                if self.isBound && !self.isManualUnpair {
                    if self.reconnectAttempt % 2 == 0 {
                        // Every other attempt, rediscover across LAN/Bonjour/VPN in case IP changed
                        self.startDiscovery()
                    } else {
                        self.connectWebSocket(address: hostAddress, pin: nil, token: token)
                    }
                }
            }
        }
    }

    func placeCall(_ rawNumber: String) {
        let cleaned = EmergencyGuard.sanitize(rawNumber)
        guard !cleaned.isEmpty else {
            errorBanner = "Enter a phone number to call."
            return
        }
        if EmergencyGuard.isEmergencyNumber(cleaned) {
            errorBanner = "Emergency numbers (\(cleaned)) cannot be placed through relay. Use your iPhone emergency dialer directly."
            return
        }
        guard connectionState == .connected else {
            errorBanner = "Waiting for your Actual phone to connect."
            return
        }
        errorBanner = nil
        activeNumber = cleaned
        callDurationSec = 0
        callState = .dialing
        sendEnvelope(
            SignalingEnvelope(
                type: "DIAL",
                deviceId: deviceId,
                number: cleaned,
                simSlot: selectedSimSlot,
                requestId: UUID().uuidString
            )
        )
    }

    func hangupCall() {
        // Send HANGUP immediately so Actual cuts simultaneously, and cut local UI immediately
        sendEnvelope(SignalingEnvelope(type: "HANGUP", deviceId: deviceId, reason: "user_hangup"))
        if !activeNumber.isEmpty {
            recordRecent(number: activeNumber, simSlot: selectedSimSlot, duration: callDurationSec)
        }
        stopCallTimer()
        audioBridge?.stop()
        audioBridge = nil
        muted = false
        speakerOn = false
        callState = .idle
        callDurationSec = 0
    }

    func unpairPhones() {
        isManualUnpair = true
        reconnectTask?.cancel()
        closeSocketOnly()
        defaults.set(false, forKey: Keys.isBound)
        defaults.removeObject(forKey: Keys.boundToken)
        isBound = false
        activeSessionToken = nil
        errorBanner = nil
        startDiscovery()
    }

    private func sendEnvelope(_ envelope: SignalingEnvelope) {
        guard let task = webSocketTask,
              let data = try? JSONEncoder().encode(envelope),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        task.send(.string(json)) { _ in }
    }

    private func startHeartbeat() {
        heartbeatTask?.cancel()
        heartbeatTask = Task {
            var seq: Int64 = 1
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                guard !Task.isCancelled else { return }
                await MainActor.run {
                    self.sendEnvelope(
                        SignalingEnvelope(
                            type: "HEARTBEAT",
                            deviceId: self.deviceId,
                            seq: seq,
                            timestamp: Int64(Date().timeIntervalSince1970 * 1000)
                        )
                    )
                }
                seq += 1
            }
        }
    }

    private func startCallTimer() {
        durationTask?.cancel()
        callDurationSec = 0
        durationTask = Task {
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard !Task.isCancelled else { return }
                await MainActor.run {
                    self.callDurationSec += 1
                }
            }
        }
    }

    private func stopCallTimer() {
        durationTask?.cancel()
        durationTask = nil
    }

    private func closeSocketOnly() {
        heartbeatTask?.cancel()
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
    }

    private func recordRecent(number: String, simSlot: Int, duration: Int) {
        let formatter = DateFormatter()
        formatter.timeStyle = .short
        let entry = RecentCallEntry(
            id: UUID().uuidString,
            number: number,
            simSlot: simSlot,
            durationSec: duration,
            timestamp: formatter.string(from: Date())
        )
        recents = [entry] + recents.prefix(49)
        if let encoded = try? JSONEncoder().encode(recents) {
            defaults.set(encoded, forKey: Keys.recents)
        }
    }

    nonisolated static func phoneMatchKey(_ raw: String) -> String {
        let digits = raw.filter(\.isNumber)
        return digits.count > 10 ? String(digits.suffix(10)) : digits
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
                        getnameinfo(interface.ifa_addr, socklen_t(interface.ifa_addr.pointee.sa_len), &hostname, socklen_t(hostname.count), nil, 0, NI_NUMERICHOST)
                        address = String(cString: hostname)
                        if name == "en0" { break }
                    }
                }
            }
        }
        return address
    }
}

final class IosUdpAudioBridge {
    private let connection: NWConnection
    private let cipher: UdpAudioCipher
    private let engine = AVAudioEngine()
    private let playerNode = AVAudioPlayerNode()
    private let pcmFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: ActorConstants.sampleRate, channels: 1, interleaved: true)!
    private var txSeq: UInt32 = 0
    private var isMuted: Bool
    private var running = false
    private let stateLock = NSLock()

    init(hostIp: String, port: UInt16, sessionToken: String, speakerOn: Bool, muted: Bool) {
        self.connection = NWConnection(
            host: NWEndpoint.Host(hostIp),
            port: NWEndpoint.Port(rawValue: port) ?? .any,
            using: .udp
        )
        self.cipher = UdpAudioCipher(authToken: sessionToken)
        self.isMuted = muted
        configureAudioSession(speakerOn: speakerOn)
    }

    func setMuted(_ muted: Bool) {
        stateLock.lock()
        self.isMuted = muted
        stateLock.unlock()
    }

    func setSpeaker(_ speakerOn: Bool) {
        let session = AVAudioSession.sharedInstance()
        try? session.overrideOutputAudioPort(speakerOn ? .speaker : .none)
    }

    func start() {
        stateLock.lock()
        if running {
            stateLock.unlock()
            return
        }
        running = true
        stateLock.unlock()
        connection.start(queue: .global(qos: .userInteractive))

        engine.attach(playerNode)
        engine.connect(playerNode, to: engine.mainMixerNode, format: pcmFormat)

        let input = engine.inputNode
        try? input.setVoiceProcessingEnabled(true)
        let inputFormat = input.outputFormat(forBus: 0)
        guard let converter = AVAudioConverter(from: inputFormat, to: pcmFormat) else { return }

        input.installTap(onBus: 0, bufferSize: 1024, format: inputFormat) { [weak self] buffer, _ in
            guard let self else { return }
            self.stateLock.lock()
            let active = self.running && !self.isMuted
            self.stateLock.unlock()
            guard active else { return }
            let frameCapacity = AVAudioFrameCount(Double(buffer.frameLength) * (ActorConstants.sampleRate / inputFormat.sampleRate)) + 16
            guard let converted = AVAudioPCMBuffer(pcmFormat: self.pcmFormat, frameCapacity: frameCapacity) else { return }
            var error: NSError?
            var consumed = false
            converter.convert(to: converted, error: &error) { _, outStatus in
                if consumed {
                    outStatus.pointee = .noDataNow
                    return nil
                }
                consumed = true
                outStatus.pointee = .haveData
                return buffer
            }
            guard error == nil, let ch = converted.int16ChannelData else { return }
            let data = Data(bytes: ch[0], count: Int(converted.frameLength) * 2)
            self.sendPcmData(data)
        }

        try? engine.start()
        playerNode.play()
        receiveNextPacket()
    }

    func stop() {
        stateLock.lock()
        if !running {
            stateLock.unlock()
            return
        }
        running = false
        stateLock.unlock()
        engine.inputNode.removeTap(onBus: 0)
        playerNode.stop()
        engine.stop()
        connection.cancel()
        try? AVAudioSession.sharedInstance().setActive(false)
    }

    private func sendPcmData(_ data: Data) {
        var offset = 0
        while offset + ActorConstants.pcmBytesPerFrame <= data.count {
            let chunk = data.subdata(in: offset..<offset + ActorConstants.pcmBytesPerFrame)
            offset += ActorConstants.pcmBytesPerFrame
            stateLock.lock()
            txSeq &+= 1
            let seq = txSeq
            stateLock.unlock()
            let ts = UInt32(truncatingIfNeeded: UInt64(Date().timeIntervalSince1970 * 1000))
            if let packet = cipher.encryptFrame(pcmPayload: chunk, sequence: seq, timestampMs: ts) {
                connection.send(content: packet, completion: .contentProcessed { _ in })
            }
        }
    }

    private func receiveNextPacket() {
        stateLock.lock()
        let active = running
        stateLock.unlock()
        guard active else { return }
        connection.receiveMessage { [weak self] data, _, _, _ in
            guard let self else { return }
            self.stateLock.lock()
            let stillActive = self.running
            self.stateLock.unlock()
            guard stillActive else { return }
            if let data, let (_, pcm) = self.cipher.decryptFrame(data), pcm.count >= 2 {
                let sampleCount = pcm.count / 2
                if let buffer = AVAudioPCMBuffer(pcmFormat: self.pcmFormat, frameCapacity: AVAudioFrameCount(sampleCount)),
                   let ch = buffer.int16ChannelData {
                    buffer.frameLength = AVAudioFrameCount(sampleCount)
                    pcm.withUnsafeBytes { rawPtr in
                        if let base = rawPtr.baseAddress {
                            memcpy(ch[0], base, sampleCount * 2)
                        }
                    }
                    self.playerNode.scheduleBuffer(buffer)
                }
            }
            self.receiveNextPacket()
        }
    }

    private func configureAudioSession(speakerOn: Bool) {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .defaultToSpeaker])
        try? session.setPreferredSampleRate(ActorConstants.sampleRate)
        try? session.setPreferredIOBufferDuration(0.02)
        try? session.setActive(true)
        try? session.overrideOutputAudioPort(speakerOn ? .speaker : .none)
    }
}

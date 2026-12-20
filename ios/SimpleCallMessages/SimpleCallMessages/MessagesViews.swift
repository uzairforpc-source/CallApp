import SwiftUI
import UIKit

struct MessagesRootView: View {
    @ObservedObject var client: MessagesClient

    var body: some View {
        ZStack(alignment: .bottom) {
            if !client.isBound {
                MessagesPairingView(client: client)
            } else {
                MessagesInboxView(client: client)
            }

            if let toast = client.otpToastText {
                HStack(spacing: 8) {
                    Image(systemName: "doc.on.clipboard.fill")
                        .font(.subheadline)
                    Text(toast)
                        .font(.subheadline.weight(.medium))
                }
                .foregroundColor(.white)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(Color.black.opacity(0.86), in: Capsule())
                .padding(.bottom, 74)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.85), value: client.otpToastText)
    }
}

private enum MessageFilter: String, CaseIterable {
    case all = "All Messages"
    case unread = "Unread"
    case otp = "Verification Codes"
}

private struct ConversationThread: Identifiable {
    let id: String
    let address: String
    let latest: SmsMessageEntry
    let hasFailed: Bool
    let isUnread: Bool
    let latestOtpCode: String?
}

struct MessagesPairingView: View {
    @ObservedObject var client: MessagesClient
    @State private var passcode = ""
    @State private var showManualIp = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 22) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 22, style: .continuous)
                            .fill(
                                LinearGradient(
                                    colors: [Color(red: 0.42, green: 0.94, blue: 0.50), Color(red: 0.11, green: 0.77, blue: 0.28)],
                                    startPoint: .top,
                                    endPoint: .bottom
                                )
                            )
                            .frame(width: 84, height: 84)
                            .shadow(color: Color.green.opacity(0.28), radius: 14, y: 6)
                        Image(systemName: "message.fill")
                            .font(.system(size: 40))
                            .foregroundColor(.white)
                    }
                    .padding(.top, 16)

                    VStack(spacing: 6) {
                        Text("Messages")
                            .font(.largeTitle.bold())
                        Text("Connect once to sync SMS and instant banking OTP codes from your Actual phone.")
                            .font(.subheadline)
                            .foregroundColor(.secondary)
                            .multilineTextAlignment(.center)
                    }

                    // One-tap pairing sync directly from the installed Phone app (zero second passcode)
                    if client.isPhoneAppInstalled {
                        Button {
                            client.requestPairingFromPhoneApp()
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "phone.arrow.up.right.fill")
                                Text("Sync Pairing from Phone App")
                            }
                            .font(.headline)
                            .foregroundColor(.white)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .background(Color(red: 0.20, green: 0.78, blue: 0.35))
                            .cornerRadius(14)
                        }
                    }

                    VStack(alignment: .leading, spacing: 12) {
                        Text(client.statusDetail)
                            .font(.footnote.weight(.medium))
                            .foregroundColor(client.connectionState == .foundNeedsPasscode ? Color(red: 0.12, green: 0.65, blue: 0.26) : .secondary)

                        if let error = client.errorBanner {
                            Text(error)
                                .font(.footnote)
                                .foregroundColor(.red)
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color.red.opacity(0.08))
                                .cornerRadius(10)
                        }

                        Text("Or enter the 6-digit passcode shown on your Actual phone:")
                            .font(.footnote)
                            .foregroundColor(.secondary)

                        TextField("000000", text: $passcode)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.center)
                            .font(.system(size: 28, weight: .semibold, design: .monospaced))
                            .padding()
                            .background(Color(.secondarySystemBackground))
                            .cornerRadius(14)
                            .onChange(of: passcode) { newValue in
                                passcode = String(newValue.filter(\.isNumber).prefix(6))
                            }

                        Button {
                            client.submitPasscode(passcode)
                        } label: {
                            Text("Connect Messages")
                                .font(.headline)
                                .foregroundColor(.white)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 13)
                                .background(Color(red: 0.0, green: 0.48, blue: 1.0))
                                .cornerRadius(13)
                        }

                        Button("Search Wi-Fi / Hotspot Again") {
                            client.startDiscovery()
                        }
                        .font(.subheadline)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 2)
                    }
                    .padding(18)
                    .background(Color(.systemBackground))
                    .cornerRadius(18)
                    .shadow(color: .black.opacity(0.05), radius: 8, y: 2)

                    DisclosureGroup("Actual Phone Address (Optional)", isExpanded: $showManualIp) {
                        VStack(spacing: 10) {
                            TextField("192.168.43.1", text: $client.manualHostIp)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled(true)
                                .textFieldStyle(.roundedBorder)
                            Button("Connect to Address") {
                                client.connectWithManualIp(client.manualHostIp)
                            }
                            .buttonStyle(.borderedProminent)
                        }
                        .padding(.top, 8)
                    }
                    .font(.footnote)
                }
                .padding(22)
            }
            .background(Color(.systemGroupedBackground).ignoresSafeArea())
            .navigationBarHidden(true)
        }
    }
}

struct MessagesInboxView: View {
    @ObservedObject var client: MessagesClient
    @State private var searchText = ""
    @State private var filter: MessageFilter = .all
    @State private var showCompose = false
    @State private var showSettings = false
    @State private var composeTo = ""
    @State private var composeBody = ""
    @State private var navPath = NavigationPath()

    private var allThreads: [ConversationThread] {
        var latestByKey: [String: SmsMessageEntry] = [:]
        var failedByKey: [String: Bool] = [:]
        for msg in client.smsMessages {
            let key = PhoneUtil.matchKey(msg.address)
            if msg.status == "failed" { failedByKey[key] = true }
            if let existing = latestByKey[key] {
                if msg.timestamp >= existing.timestamp {
                    latestByKey[key] = msg
                }
            } else {
                latestByKey[key] = msg
            }
        }
        return latestByKey
            .sorted { $0.value.timestamp > $1.value.timestamp }
            .map { pair in
                let otp = pair.value.direction == "in"
                    ? OtpExtractor.extractCode(from: pair.value.body, sender: pair.value.address)
                    : nil
                return ConversationThread(
                    id: pair.key,
                    address: pair.value.address,
                    latest: pair.value,
                    hasFailed: failedByKey[pair.key] ?? false,
                    isUnread: client.unreadThreadKeys.contains(pair.key),
                    latestOtpCode: otp
                )
            }
    }

    private var displayedThreads: [ConversationThread] {
        let base: [ConversationThread]
        switch filter {
        case .all:
            base = allThreads
        case .unread:
            base = allThreads.filter(\.isUnread)
        case .otp:
            base = allThreads.filter { $0.latestOtpCode != nil }
        }
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return base }
        return base.filter { thread in
            let name = client.contactName(for: thread.address) ?? ""
            if thread.address.localizedCaseInsensitiveContains(q) || name.localizedCaseInsensitiveContains(q) {
                return true
            }
            return client.smsMessages.contains {
                PhoneUtil.matchKey($0.address) == thread.id && $0.body.localizedCaseInsensitiveContains(q)
            }
        }
    }

    private var composeSuggestions: [ContactEntry] {
        let q = composeTo.trimmingCharacters(in: .whitespacesAndNewlines)
        var pool = client.contacts
        var seen = Set(pool.map { PhoneUtil.matchKey($0.phone) })
        for thread in allThreads where !seen.contains(thread.id) {
            seen.insert(thread.id)
            pool.append(ContactEntry(id: "hist-\(thread.id)", name: thread.address, phone: thread.address))
        }
        guard !q.isEmpty else { return Array(pool.prefix(25)) }
        return Array(pool.filter {
            $0.name.localizedCaseInsensitiveContains(q) || $0.phone.localizedCaseInsensitiveContains(q)
        }.prefix(25))
    }

    var body: some View {
        NavigationStack(path: $navPath) {
            VStack(spacing: 0) {
                if client.connectionState != .connected {
                    HStack(spacing: 6) {
                        ProgressView()
                            .scaleEffect(0.7)
                        Text(client.statusDetail)
                            .font(.caption)
                            .foregroundColor(.secondary)
                        Spacer()
                        Button("Retry") {
                            client.startDiscovery()
                        }
                        .font(.caption.weight(.semibold))
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 6)
                    .background(Color(.secondarySystemBackground))
                }

                if let otp = client.latestOtp {
                    OtpBannerView(
                        otp: otp,
                        onCopy: { client.copyOtpToClipboard(otp.code) },
                        onDismiss: { client.dismissOtpBanner() }
                    )
                    .padding(.horizontal, 14)
                    .padding(.top, 6)
                    .padding(.bottom, 4)
                }

                List {
                    if filter != .all {
                        HStack {
                            Text(filter.rawValue)
                                .font(.caption.weight(.semibold))
                                .foregroundColor(Color(red: 0.0, green: 0.48, blue: 1.0))
                            Spacer()
                            Button("Show All") { filter = .all }
                                .font(.caption.weight(.semibold))
                        }
                        .listRowSeparator(.hidden)
                    }

                    if displayedThreads.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(searchText.isEmpty ? (filter == .otp ? "No OTP Messages" : "No Messages") : "No Results")
                                .font(.headline)
                            Text(searchText.isEmpty
                                 ? "Messages and OTP codes from your Actual phone appear here automatically."
                                 : "Try searching another contact, number, or keyword.")
                                .font(.caption)
                                .foregroundColor(.secondary)
                        }
                        .padding(.vertical, 12)
                        .listRowSeparator(.hidden)
                    } else {
                        ForEach(displayedThreads) { thread in
                            NavigationLink(value: thread.address) {
                                ConversationRowView(
                                    displayName: client.contactName(for: thread.address) ?? thread.address,
                                    address: thread.address,
                                    latest: thread.latest,
                                    isUnread: thread.isUnread,
                                    hasFailed: thread.hasFailed,
                                    otpCode: thread.latestOtpCode,
                                    onCopyOtp: { code in
                                        client.copyOtpToClipboard(code)
                                    }
                                )
                            }
                            .swipeActions(edge: .leading, allowsFullSwipe: true) {
                                if thread.isUnread {
                                    Button("Read") {
                                        client.markThreadRead(thread.address)
                                    }
                                    .tint(.blue)
                                }
                            }
                        }
                    }
                }
                .listStyle(.plain)
                .refreshable {
                    client.syncMessagesAndContacts()
                }

                // Authentic bottom Messages search bar
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundColor(.secondary)
                    TextField("Search", text: $searchText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled(true)
                    if !searchText.isEmpty {
                        Button {
                            searchText = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundColor(.secondary)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Color(.tertiarySystemFill))
                .cornerRadius(12)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(Color(.systemBackground))
            }
            .navigationTitle("Messages")
            .navigationDestination(for: String.self) { address in
                ConversationDetailView(client: client, address: address)
            }
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Menu {
                        ForEach(MessageFilter.allCases, id: \.self) { option in
                            Button {
                                filter = option
                            } label: {
                                Label(option.rawValue, systemImage: filter == option ? "checkmark" : filterIcon(option))
                            }
                        }
                        Divider()
                        if client.unreadCount > 0 {
                            Button {
                                client.markAllRead()
                            } label: {
                                Label("Mark All as Read", systemImage: "envelope.open")
                            }
                        }
                        Button {
                            showSettings = true
                        } label: {
                            Label("Settings & OTP Options", systemImage: "gearshape")
                        }
                    } label: {
                        Text("Edit")
                            .fontWeight(.regular)
                    }
                }
                ToolbarItemGroup(placement: .navigationBarTrailing) {
                    if client.isPhoneAppInstalled {
                        Button {
                            client.openPhoneApp()
                        } label: {
                            Image(systemName: "phone.fill")
                                .foregroundColor(Color(red: 0.20, green: 0.78, blue: 0.35))
                        }
                        .accessibilityLabel("Open Phone App")
                    }
                    Button {
                        composeTo = ""
                        composeBody = ""
                        showCompose = true
                    } label: {
                        Image(systemName: "square.and.pencil")
                    }
                }
            }
            .onAppear {
                client.syncMessages()
            }
            .onChange(of: client.requestedThreadAddress) { next in
                if let next, !next.isEmpty {
                    navPath = NavigationPath()
                    navPath.append(next)
                    client.requestedThreadAddress = nil
                }
            }
            .sheet(isPresented: $showSettings) {
                MessagesSettingsSheet(client: client)
            }
            .sheet(isPresented: $showCompose) {
                NavigationStack {
                    Form {
                        Section("To") {
                            TextField("Search name or enter number", text: $composeTo)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled(true)
                        }
                        if !composeSuggestions.isEmpty {
                            Section("Contacts & Recents") {
                                ForEach(composeSuggestions) { entry in
                                    Button {
                                        composeTo = entry.phone
                                    } label: {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(entry.name).foregroundColor(.primary)
                                            Text(entry.phone).font(.caption).foregroundColor(.secondary)
                                        }
                                    }
                                }
                            }
                        }
                        Section("Send Using") {
                            Picker("SIM", selection: Binding(
                                get: { client.selectedSimSlot },
                                set: { client.selectSimSlot($0) }
                            )) {
                                Text("SIM 1").tag(0)
                                Text("SIM 2").tag(1)
                            }
                            .pickerStyle(.segmented)
                        }
                        Section("Text Message") {
                            TextField("Message", text: $composeBody, axis: .vertical)
                                .lineLimit(3...6)
                        }
                    }
                    .navigationTitle("New Message")
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Cancel") { showCompose = false }
                        }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Send") {
                                client.sendSms(to: composeTo, body: composeBody, simSlot: client.selectedSimSlot)
                                showCompose = false
                            }
                            .disabled(composeTo.trimmingCharacters(in: .whitespaces).isEmpty || composeBody.trimmingCharacters(in: .whitespaces).isEmpty)
                        }
                    }
                }
            }
        }
        .tint(Color(red: 0.0, green: 0.48, blue: 1.0))
    }

    private func filterIcon(_ f: MessageFilter) -> String {
        switch f {
        case .all: return "message"
        case .unread: return "circle.fill"
        case .otp: return "key.fill"
        }
    }
}

private struct OtpBannerView: View {
    let otp: DetectedOtp
    let onCopy: () -> Void
    let onDismiss: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                Circle()
                    .fill(Color(red: 0.20, green: 0.78, blue: 0.35).opacity(0.18))
                    .frame(width: 40, height: 40)
                Image(systemName: "key.fill")
                    .foregroundColor(Color(red: 0.12, green: 0.65, blue: 0.26))
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(otp.sender)
                        .font(.caption.weight(.semibold))
                        .foregroundColor(.secondary)
                    if otp.copiedAutomatically {
                        Text("Copied")
                            .font(.caption2.weight(.semibold))
                            .foregroundColor(Color(red: 0.12, green: 0.65, blue: 0.26))
                    }
                }
                Text(otp.code)
                    .font(.system(size: 20, weight: .bold, design: .monospaced))
                    .foregroundColor(.primary)
            }
            Spacer()
            Button(action: onCopy) {
                Text("Copy")
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .background(Color(red: 0.20, green: 0.78, blue: 0.35), in: Capsule())
            }
            .buttonStyle(.plain)
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.caption.bold())
                    .foregroundColor(.secondary)
                    .padding(6)
            }
            .buttonStyle(.plain)
        }
        .padding(12)
        .background(Color(.secondarySystemBackground))
        .cornerRadius(16)
    }
}

private struct ConversationRowView: View {
    let displayName: String
    let address: String
    let latest: SmsMessageEntry
    let isUnread: Bool
    let hasFailed: Bool
    let otpCode: String?
    let onCopyOtp: (String) -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Circle()
                .fill(isUnread ? Color(red: 0.0, green: 0.48, blue: 1.0) : Color.clear)
                .frame(width: 9, height: 9)

            AvatarCircle(name: displayName)

            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(displayName)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundColor(.primary)
                        .lineLimit(1)
                    Spacer()
                    Text(formatTimestamp(latest.timestamp))
                        .font(.system(size: 14))
                        .foregroundColor(isUnread ? Color(red: 0.0, green: 0.48, blue: 1.0) : .secondary)
                }

                HStack(alignment: .top, spacing: 6) {
                    Text(latest.body)
                        .font(.system(size: 14))
                        .foregroundColor(hasFailed ? .red : .secondary)
                        .lineLimit(2)
                    Spacer(minLength: 4)
                    if let otpCode {
                        Button {
                            onCopyOtp(otpCode)
                        } label: {
                            HStack(spacing: 3) {
                                Image(systemName: "key.fill")
                                    .font(.system(size: 9))
                                Text(otpCode)
                                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                            }
                            .foregroundColor(Color(red: 0.12, green: 0.62, blue: 0.25))
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(Color(red: 0.20, green: 0.78, blue: 0.35).opacity(0.14), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(.vertical, 3)
    }

    private func formatTimestamp(_ ms: Int64) -> String {
        let date = Date(timeIntervalSince1970: TimeInterval(ms) / 1000.0)
        let cal = Calendar.current
        if cal.isDateInToday(date) {
            let fmt = DateFormatter()
            fmt.timeStyle = .short
            return fmt.string(from: date)
        } else if cal.isDateInYesterday(date) {
            return "Yesterday"
        } else if Date().timeIntervalSince(date) < 604_800 {
            let fmt = DateFormatter()
            fmt.dateFormat = "EEEE"
            return fmt.string(from: date)
        } else {
            let fmt = DateFormatter()
            fmt.dateStyle = .short
            return fmt.string(from: date)
        }
    }
}

private struct AvatarCircle: View {
    let name: String
    var size: CGFloat = 46

    private var initials: String {
        let parts = name.split(separator: " ").prefix(2)
        let letters = parts.compactMap(\.first).map { String($0).uppercased() }.joined()
        if !letters.isEmpty && letters.rangeOfCharacter(from: .letters) != nil {
            return letters
        }
        return ""
    }

    var body: some View {
        ZStack {
            Circle()
                .fill(
                    LinearGradient(
                        colors: [Color(red: 0.64, green: 0.68, blue: 0.74), Color(red: 0.50, green: 0.54, blue: 0.60)],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .frame(width: size, height: size)
            if initials.isEmpty {
                Image(systemName: "person.fill")
                    .font(.system(size: size * 0.48))
                    .foregroundColor(.white)
            } else {
                Text(initials)
                    .font(.system(size: size * 0.36, weight: .semibold, design: .rounded))
                    .foregroundColor(.white)
            }
        }
    }
}

/// Classic iOS SMS bubble shape with a subtle bottom corner tail.
private struct SmsBubbleShape: Shape {
    let isOutgoing: Bool

    func path(in rect: CGRect) -> Path {
        let r: CGFloat = 18
        var p = Path(roundedRect: CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: rect.height), cornerRadius: r)
        if isOutgoing {
            let tx = rect.maxX
            let ty = rect.maxY
            p.move(to: CGPoint(x: tx - 14, y: ty - 4))
            p.addQuadCurve(to: CGPoint(x: tx + 4, y: ty), control: CGPoint(x: tx - 4, y: ty + 1))
            p.addQuadCurve(to: CGPoint(x: tx - 2, y: ty - 14), control: CGPoint(x: tx - 1, y: ty - 5))
            p.closeSubpath()
        } else {
            let tx = rect.minX
            let ty = rect.maxY
            p.move(to: CGPoint(x: tx + 14, y: ty - 4))
            p.addQuadCurve(to: CGPoint(x: tx - 4, y: ty), control: CGPoint(x: tx + 4, y: ty + 1))
            p.addQuadCurve(to: CGPoint(x: tx + 2, y: ty - 14), control: CGPoint(x: tx + 1, y: ty - 5))
            p.closeSubpath()
        }
        return p
    }
}

struct ConversationDetailView: View {
    @ObservedObject var client: MessagesClient
    let address: String
    @State private var draft = ""

    private var threadMessages: [SmsMessageEntry] {
        let key = PhoneUtil.matchKey(address)
        return client.smsMessages.filter {
            PhoneUtil.matchKey($0.address) == key
        }
    }

    private var displayName: String {
        client.contactName(for: address) ?? address
    }

    private var canCall: Bool {
        !PhoneUtil.isAlphanumericSender(address) && !PhoneUtil.sanitize(address).isEmpty && client.isPhoneAppInstalled
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 8) {
                        ForEach(threadMessages) { msg in
                            let isOut = msg.direction == "out"
                            let isFailed = msg.status == "failed"
                            let isSending = msg.status == "sending"
                            let otp = !isOut ? OtpExtractor.extractCode(from: msg.body, sender: msg.address) : nil

                            HStack {
                                if isOut { Spacer(minLength: 52) }
                                VStack(alignment: isOut ? .trailing : .leading, spacing: 4) {
                                    Text(msg.body)
                                        .font(.body)
                                        .textSelection(.enabled)
                                        .foregroundColor(isOut ? .white : .primary)
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 9)
                                        .background(
                                            SmsBubbleShape(isOutgoing: isOut)
                                                .fill(
                                                    isOut
                                                        ? (isFailed ? Color.red : Color(red: 0.20, green: 0.78, blue: 0.35))
                                                        : Color(red: 0.91, green: 0.91, blue: 0.93)
                                                )
                                        )

                                    if let otp {
                                        Button {
                                            client.copyOtpToClipboard(otp)
                                        } label: {
                                            HStack(spacing: 5) {
                                                Image(systemName: "key.fill")
                                                Text("Copy Code \(otp)")
                                            }
                                            .font(.caption.weight(.semibold))
                                            .foregroundColor(.white)
                                            .padding(.horizontal, 11)
                                            .padding(.vertical, 5)
                                            .background(Color(red: 0.20, green: 0.78, blue: 0.35), in: Capsule())
                                        }
                                        .buttonStyle(.plain)
                                    }

                                    HStack(spacing: 6) {
                                        if isFailed {
                                            Text(msg.error ?? "Not Delivered")
                                                .font(.caption2)
                                                .foregroundColor(.red)
                                            Button("Retry") {
                                                client.retrySms(msg)
                                            }
                                            .font(.caption2.bold())
                                            .foregroundColor(.red)
                                        } else {
                                            Text("\(isOut ? (isSending ? "Sending..." : "Text Message") : "Received") · SIM \(msg.simSlot + 1)")
                                                .font(.caption2)
                                                .foregroundColor(.secondary)
                                        }
                                    }
                                }
                                if !isOut { Spacer(minLength: 52) }
                            }
                            .id(msg.id)
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                }
                .onAppear {
                    client.markThreadRead(address)
                    if let last = threadMessages.last {
                        DispatchQueue.main.async {
                            proxy.scrollTo(last.id, anchor: .bottom)
                        }
                    }
                }
                .onChange(of: threadMessages.count) { _ in
                    client.markThreadRead(address)
                    if let last = threadMessages.last {
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo(last.id, anchor: .bottom)
                        }
                    }
                }
            }

            Divider()

            HStack(spacing: 8) {
                Menu {
                    Button { client.selectSimSlot(0) } label: {
                        Label("SIM 1", systemImage: client.selectedSimSlot == 0 ? "checkmark" : "simcard")
                    }
                    Button { client.selectSimSlot(1) } label: {
                        Label("SIM 2", systemImage: client.selectedSimSlot == 1 ? "checkmark" : "simcard")
                    }
                } label: {
                    Text("S\(client.selectedSimSlot + 1)")
                        .font(.caption.bold())
                        .foregroundColor(.secondary)
                        .frame(width: 30, height: 30)
                        .background(Color(.secondarySystemBackground), in: Circle())
                }

                TextField("Text Message", text: $draft, axis: .vertical)
                    .lineLimit(1...4)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .overlay(
                        RoundedRectangle(cornerRadius: 18)
                            .stroke(Color(.systemGray4), lineWidth: 1)
                    )

                Button {
                    let body = draft
                    draft = ""
                    client.sendSms(to: address, body: body, simSlot: client.selectedSimSlot)
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 32))
                        .foregroundColor(
                            draft.trimmingCharacters(in: .whitespaces).isEmpty
                                ? Color(.systemGray3)
                                : Color(red: 0.20, green: 0.78, blue: 0.35)
                        )
                }
                .disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Color(.systemBackground))
        }
        .navigationTitle(displayName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if canCall {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button {
                        client.openPhoneApp(dialNumber: address)
                    } label: {
                        Image(systemName: "phone.fill")
                            .foregroundColor(Color(red: 0.20, green: 0.78, blue: 0.35))
                    }
                    .accessibilityLabel("Call in Phone App")
                }
            }
        }
    }
}

struct MessagesSettingsSheet: View {
    @ObservedObject var client: MessagesClient
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section(header: Text("OTP Fetch & Paste"), footer: Text("When JazzCash, Easypaisa, or a banking OTP arrives on your Actual phone, Messages extracts the code and copies it to your iPhone clipboard so you can tap Paste immediately. iOS reserves the system \"From Messages\" keyboard bar exclusively for Apple's built-in SMS app.")) {
                    Toggle("Auto-Copy Incoming OTP", isOn: Binding(
                        get: { client.autoCopyOtp },
                        set: { client.toggleAutoCopyOtp($0) }
                    ))
                    Toggle("Keep Awake for Instant OTPs", isOn: Binding(
                        get: { client.keepAliveForOtp },
                        set: { client.toggleKeepAlive($0) }
                    ))
                    Button("Enable Notifications (OTP Copy Button)") {
                        client.requestNotificationPermission()
                    }
                }

                Section("Connected Apps") {
                    LabeledContent("Actual Phone", value: client.connectionState == .connected ? "Connected" : client.statusDetail)
                    if client.isPhoneAppInstalled {
                        Button {
                            dismiss()
                            client.openPhoneApp()
                        } label: {
                            Label("Open Phone App", systemImage: "phone.fill")
                        }
                        Button {
                            dismiss()
                            client.requestPairingFromPhoneApp()
                        } label: {
                            Label("Re-Sync Pairing from Phone App", systemImage: "arrow.triangle.2.circlepath")
                        }
                    }
                    Button("Import iPhone Contacts") {
                        client.importFromiPhoneContacts()
                    }
                }

                Section("Pairing & Backup") {
                    Button("Check Connection") {
                        client.startDiscovery()
                    }
                    Button("Copy Saved Config") {
                        UIPasteboard.general.string = client.exportPeerConfigJson()
                        client.configStatusMessage = "Copied pairing config."
                    }
                    Button("Import Config from Clipboard") {
                        client.importPeerConfigJson(UIPasteboard.general.string ?? "")
                    }
                    if let note = client.configStatusMessage {
                        Text(note).font(.caption).foregroundColor(.green)
                    }
                    Button("Unpair Messages", role: .destructive) {
                        client.unpairPhones()
                        dismiss()
                    }
                }

                Section("About") {
                    LabeledContent("App Name", value: "Messages")
                    LabeledContent("Version", value: "1.8.5")
                    LabeledContent("Actual Phone IP", value: client.discoveredHostIp ?? "Searching...")
                }
            }
            .navigationTitle("Messages Settings")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }
}

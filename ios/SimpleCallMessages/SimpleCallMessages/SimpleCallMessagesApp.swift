import SwiftUI

@main
struct SimpleCallMessagesApp: App {
    @StateObject private var client = MessagesClient()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            MessagesRootView(client: client)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .preferredColorScheme(.light)
                .onOpenURL { url in
                    client.handleIncomingUrl(url)
                }
                .onChange(of: scenePhase) { nextPhase in
                    if nextPhase == .active {
                        client.handleAppBecameActive()
                    }
                }
        }
    }
}

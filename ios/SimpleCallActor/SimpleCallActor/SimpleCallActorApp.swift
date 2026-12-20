import SwiftUI

@main
struct SimpleCallActorApp: App {
    @StateObject private var client = ActorClient()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ActorRootView(client: client)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .preferredColorScheme(client.isInCall ? .dark : .light)
                .onChange(of: scenePhase) { nextPhase in
                    if nextPhase == .active {
                        client.handleAppBecameActive()
                    }
                }
                .onOpenURL { url in
                    client.handleIncomingUrl(url)
                }
        }
    }
}

import SwiftUI

@main
struct SimpleCallActorApp: App {
    @StateObject private var client = ActorClient()

    var body: some Scene {
        WindowGroup {
            ActorRootView(client: client)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .preferredColorScheme(client.isInCall ? .dark : .light)
        }
    }
}

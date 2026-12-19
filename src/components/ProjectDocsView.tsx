export function ProjectDocsView() {
  return (
    <section className="mx-auto max-w-6xl space-y-8 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Setup, Android APK, Magisk &amp; iPhone SideStore IPA
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
            Use <strong>Actual</strong> on the Android phone holding SIM 1 &amp; SIM 2, and use <strong>Actor</strong>{' '}
            either on another Android phone or on your iPhone (via SideStore) with a traditional Phone app feel.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href="/TrrnRelay-debug.apk"
            download="TrrnRelay-debug.apk"
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            Download APK (v1.2.0)
          </a>
          <a
            href="/SimpleCall-Magisk-v1.8.2.zip"
            download="SimpleCall-Magisk-v1.8.2.zip"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Magisk Module (v1.8.2 .zip)
          </a>
          <a
            href="/SimpleCallActor-iOS-Source.zip"
            download="SimpleCallActor-iOS-Source.zip"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            iPhone Xcode Project (.zip)
          </a>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">1. Actual Phone (Android SIM Host)</h2>
          <ol className="mt-3 list-decimal space-y-2.5 pl-5 text-xs leading-relaxed text-slate-600">
            <li>
              Flash <span className="font-mono">SimpleCall-Magisk-v1.8.2.zip</span> in Magisk, KernelSU, or APatch and
              reboot once so Simple Call receives Call Audio, Bluetooth/Wi-Fi, and background permissions.
            </li>
            <li>Open <strong>Simple Call</strong> and pick <strong>Actual</strong>.</li>
            <li>
              Confirm green tick marks and check live <strong>SIM 1</strong> and <strong>SIM 2</strong> signal bars.
            </li>
            <li>Read the 6-digit one-time passcode to pair your Actor phone once.</li>
          </ol>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">2. Actor Phone (iPhone via SideStore)</h2>
          <ol className="mt-3 list-decimal space-y-2.5 pl-5 text-xs leading-relaxed text-slate-600">
            <li>
              The native SwiftUI iPhone project lives in <span className="font-mono">ios/SimpleCallActor/</span> (or
              download <span className="font-mono">SimpleCallActor-iOS-Source.zip</span>) with an automated macOS builder
              at <span className="font-mono">.github/workflows/ios-ipa.yml</span>.
            </li>
            <li>
              Because Apple&apos;s iOS compiler and <span className="font-mono">iPhoneOS.sdk</span> run strictly on
              macOS, push to GitHub to build <span className="font-mono">SimpleCallActor-SideStore.ipa</span> on
              GitHub&apos;s free <span className="font-mono">macos-15</span> runner, then install it with{' '}
              <strong>SideStore</strong>.
            </li>
            <li>
              It installs as <strong>Phone</strong> with the classic green iPhone Phone icon, full-screen{' '}
              <strong>iPhone 13 Pro Max</strong> layout (via <span className="font-mono">LaunchScreen.storyboard</span>{' '}
              and <span className="font-mono">UIRequiresFullScreen</span>), <strong>Contacts</strong> (import from
              iPhone or Actual phone), synced sent &amp; received <strong>Messages</strong>, simultaneous hangup, and{' '}
              <strong>SIM 1 / SIM 2</strong> live signal bars.
            </li>
          </ol>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">3. Cross-Network &amp; Unrooted Testing</h2>
          <div className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-600">
            <p>
              <strong>Auto-reconnect across networks:</strong> Switching Wi-Fi or Hotspot reconnects automatically with
              zero passcode. Across separate internet networks behind different routers, add a private VPN (like{' '}
              <strong>Tailscale</strong>) on both phones and enter the Actual phone&apos;s VPN IP or a{' '}
              <span className="font-mono">wss://</span> relay URL in Settings.
            </p>
            <p>
              <strong>Testing without root:</strong> Dialing, SIM 1/2 switching, signal bars, and SMS work while open on
              screen; Root + Magisk are required for live two-way call voice audio and uninterrupted background operation.
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">Dual-SIM &amp; Technical Summary</h2>
        <p className="mt-1 text-xs text-slate-500">
          The Android app (<span className="font-mono">v1.2.0</span> prebuilt APK; source updated with Contacts, sent &amp;
          received SMS sync, <span className="font-mono">ConnectivityManager</span> auto-reconnect, and simultaneous{' '}
          <span className="font-mono">End Call</span>) interoperates directly with the updated{' '}
          <span className="font-mono">v1.3.0</span> iPhone <strong>Phone</strong> SwiftUI project over WebSocket{' '}
          <span className="font-mono">:47800</span> and AES-GCM UDP <span className="font-mono">:47804</span>.
        </p>
      </div>
    </section>
  );
}

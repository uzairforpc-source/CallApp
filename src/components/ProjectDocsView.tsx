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
            href="/SimpleCall-Magisk-v1.2.0.zip"
            download="SimpleCall-Magisk-v1.2.0.zip"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Magisk Module (v1.2.0 .zip)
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
              Flash <span className="font-mono">SimpleCall-Magisk-v1.2.0.zip</span> in Magisk, KernelSU, or APatch and
              reboot once so Simple Call receives Call Audio and background permissions.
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
              GitHub&apos;s free <span className="font-mono">macos-14</span> runner, then install it with{' '}
              <strong>SideStore</strong>.
            </li>
            <li>
              It opens directly as a traditional iPhone Phone app with <strong>SIM 1 / SIM 2</strong> switcher and live
              Android signal bars.
            </li>
          </ol>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">3. Testing Without Root (Important)</h2>
          <div className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-600">
            <p>
              <strong>What works without root while open on screen:</strong> Auto-discovery over Wi-Fi/Hotspot, 6-digit
              passcode pairing, switching SIM 1 / SIM 2, live mobile signal bars, dialing/ending calls, and SMS alerts.
            </p>
            <p>
              <strong>What still needs Root + Magisk:</strong> Carrying live two-way call voice audio (Android blocks
              ordinary apps from reading call downlink/uplink audio) and staying alive reliably with the screen turned off.
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">Dual-SIM &amp; Technical Summary</h2>
        <p className="mt-1 text-xs text-slate-500">
          Android APK v1.2.0 targets <span className="font-mono">android-26</span> through{' '}
          <span className="font-mono">android-34</span>, adds dual-SIM routing via{' '}
          <span className="font-mono">TelecomManager</span> + live signal polling via{' '}
          <span className="font-mono">SubscriptionManager</span>/<span className="font-mono">TelephonyManager</span>, and
          interoperates directly with the native iPhone SwiftUI app over WebSocket <span className="font-mono">:47800</span>{' '}
          and AES-GCM UDP <span className="font-mono">:47804</span>.
        </p>
      </div>
    </section>
  );
}

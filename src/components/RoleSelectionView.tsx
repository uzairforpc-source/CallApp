import { Smartphone, PhoneForwarded, ArrowRight } from 'lucide-react';
import type { AppRole } from '../protocol/trrnProtocol';

interface RoleSelectionViewProps {
  onSelectRole: (role: AppRole) => void;
  onOpenLab: () => void;
}

export function RoleSelectionView({ onSelectRole, onOpenLab }: RoleSelectionViewProps) {
  return (
    <section className="mx-auto max-w-5xl px-6 py-12">
      <div className="max-w-2xl">
        <p className="text-sm font-medium text-slate-500">First-time setup</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
          Choose which phone this is
        </h1>
        <p className="mt-3 text-base leading-relaxed text-slate-600">
          One app works on both phones. Pick a side below to get started. You can always switch later inside Settings.
        </p>
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7">
          <div>
            <div className="flex items-center gap-3 text-slate-900">
              <PhoneForwarded className="h-5 w-5 text-slate-800" aria-hidden="true" />
              <h2 className="text-xl font-semibold">Actual</h2>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              The phone that holds your SIM card
            </p>
            <p className="mt-4 text-sm leading-relaxed text-slate-600">
              Checks that Root access, the Call Audio Helper, your SIM card, permissions, and background mode are ready
              with clear tick marks. Runs quietly in the background and connects to your other phone over Wi-Fi or
              Hotspot.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onSelectRole('gateway')}
            className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 whitespace-nowrap"
          >
            <span>Use as Actual</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7">
          <div>
            <div className="flex items-center gap-3 text-slate-900">
              <Smartphone className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <h2 className="text-xl font-semibold">Actor</h2>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              The phone you carry with you every day
            </p>
            <p className="mt-4 text-sm leading-relaxed text-slate-600">
              Automatically finds your Actual phone on the same Wi-Fi or Hotspot. Enter the 6-digit passcode once to
              permanently link both phones—after that, it opens straight into a clean, everyday Call app.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onSelectRole('terminal')}
            className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-medium text-white transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 whitespace-nowrap"
          >
            <span>Use as Actor</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-6">
        <p className="text-sm text-slate-600">
          Install on Android (Actual/Actor) or get the iPhone Actor Xcode project for SideStore.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <a
            href="/TrrnRelay-debug.apk"
            download="TrrnRelay-debug.apk"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            Download Android APK (v1.2.0)
          </a>
          <a
            href="/SimpleCall-Magisk-v1.8.2.zip"
            download="SimpleCall-Magisk-v1.8.2.zip"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Magisk Module (v1.8.2 .zip)
          </a>
          <a
            href="/SimpleCallActor-iOS-Source.zip"
            download="SimpleCallActor-iOS-Source.zip"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            iPhone Phone Project (v1.3.0 .zip)
          </a>
          <button
            type="button"
            onClick={onOpenLab}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Test Two Phones Together
          </button>
        </div>
      </div>
    </section>
  );
}

import { useState } from 'react';
import { Check, X, Settings, RefreshCw, MessageSquare, PhoneOff } from 'lucide-react';
import type { CallState, SimSlotInfo } from '../protocol/trrnProtocol';
import type { ActualCheckItem, NetworkMode } from '../state/useTrrnSimulator';
import { AndroidSignalBars } from './AndroidSignalBars';

interface GatewayPanelProps {
  gatewayOnline: boolean;
  onToggleGatewayOnline: (online: boolean) => void;
  networkMode: NetworkMode;
  onSwitchNetworkMode: (mode: NetworkMode) => void;
  isBound: boolean;
  gatewayPin: string;
  simSlots: SimSlotInfo[];
  actualChecks: ActualCheckItem[];
  allChecksReady: boolean;
  actualNote: string | null;
  connectedTerminals: number;
  callState: CallState;
  activeNumber: string;
  gatewayLogs: string[];
  onFixCheck: (id: ActualCheckItem['id']) => void;
  onToggleCheckForTest: (id: ActualCheckItem['id']) => void;
  onRefreshChecks: () => void;
  onUnpairPhones: () => void;
  onSimulateSms: () => void;
  onHangup: () => void;
  onSwitchRole: () => void;
}

export function GatewayPanel(props: GatewayPanelProps) {
  const [showSettings, setShowSettings] = useState(false);

  if (showSettings) {
    return (
      <div className="flex flex-col gap-5 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex items-center justify-between border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Actual Phone Settings</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Everything you can change on your SIM phone lives here.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowSettings(false)}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Done
          </button>
        </div>

        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="font-semibold text-slate-900">Phone Pairing</p>
            <p className="text-slate-600">
              {props.isBound
                ? 'This phone is permanently paired with your Actor phone. Unpair only if you want to link a new phone.'
                : 'Waiting for your Actor phone to enter the 6-digit passcode.'}
            </p>
            <button
              type="button"
              onClick={() => {
                props.onUnpairPhones();
                setShowSettings(false);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white py-2 font-medium text-slate-800 hover:bg-slate-50"
            >
              Unpair &amp; Create New Passcode
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="font-semibold text-slate-900">Connection Method</p>
            <p className="text-slate-600">
              Both phones find each other automatically when on the same Wi-Fi or when one phone shares its Hotspot.
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(['Wi-Fi', 'Hotspot'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => props.onSwitchNetworkMode(mode)}
                  className={`rounded-lg py-2 font-medium ${
                    props.networkMode === mode
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <p className="font-semibold text-slate-900">Test Missing Requirements (Preview)</p>
            <p className="text-slate-500">
              Untick any item to preview how Actual prompts you to fix it before making calls.
            </p>
            <div className="space-y-1.5 pt-1">
              {props.actualChecks.map((item) => (
                <label
                  key={item.id}
                  className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2"
                >
                  <span className="font-medium text-slate-800">{item.title}</span>
                  <input
                    type="checkbox"
                    checked={item.ok}
                    onChange={() => props.onToggleCheckForTest(item.id)}
                    className="h-4 w-4 accent-emerald-600"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={props.onSimulateSms}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Test Text Message Alert</span>
            </button>
            <button
              type="button"
              onClick={() => props.onToggleGatewayOnline(!props.gatewayOnline)}
              className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              {props.gatewayOnline ? 'Pause Background Service' : 'Start Background Service'}
            </button>
          </div>

          <button
            type="button"
            onClick={props.onSwitchRole}
            className="w-full rounded-xl bg-slate-900 py-2.5 font-medium text-white hover:bg-slate-800"
          >
            Switch Role (Actual / Actor)
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 rounded-2xl border border-slate-200 bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Actual Phone · Running in background on {props.networkMode}
          </p>
          <h2 className="mt-1 text-xl font-semibold text-slate-900">SIM Phone Ready</h2>
        </div>

        <button
          type="button"
          onClick={() => setShowSettings(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Settings</span>
        </button>
      </div>

      {props.actualNote && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          {props.actualNote}
        </div>
      )}

      {(!props.actualChecks.find((c) => c.id === 'root')?.ok ||
        !props.actualChecks.find((c) => c.id === 'module')?.ok) && (
        <div
          data-testid="unrooted-test-notice"
          className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-relaxed text-sky-950"
        >
          <p className="font-semibold">Testing without Root?</p>
          <p className="mt-1">
            Dialing, SIM 1 / SIM 2 switching, live signal bars, and SMS alerts still work while this app stays open on
            screen. Root + the Magisk Helper module are still required to carry live two-way call voice audio and run
            without interruption when the screen is off.
          </p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2" data-testid="gateway-sim-cards">
        {props.simSlots.map((sim) => (
          <div
            key={sim.slotIndex}
            className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3"
          >
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900">{sim.label}</p>
              <p className="truncate text-xs text-slate-600">
                {sim.ready ? sim.carrier : 'No SIM detected'}
              </p>
            </div>
            <AndroidSignalBars
              bars={sim.signalBars}
              networkType={sim.networkType}
              activeColor={sim.ready ? '#16A34A' : '#94A3B8'}
            />
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5">
        {props.isBound ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-emerald-700">
                {props.connectedTerminals > 0 ? 'Actor Phone Connected' : 'Paired & Running in Background'}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Both phones are permanently linked. No passcode is needed again.
              </p>
              {props.callState !== 'IDLE' && (
                <p className="mt-2 font-mono text-xs font-medium text-slate-900">
                  Active Call: {props.activeNumber} ({props.callState.toLowerCase()})
                </p>
              )}
            </div>
            {props.callState !== 'IDLE' && (
              <button
                type="button"
                onClick={props.onHangup}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
              >
                <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>End Call</span>
              </button>
            )}
          </div>
        ) : (
          <div>
            <p className="text-xs font-medium text-slate-500">One-Time Passcode for Your Actor Phone</p>
            <p
              data-testid="actual-passcode"
              className="mt-1.5 font-mono text-3xl font-bold tracking-widest text-slate-900 tabular-nums"
            >
              {props.gatewayPin}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Connect both phones to the same {props.networkMode}, open <strong>Actor</strong> on your other phone,
              and enter this passcode once to link them permanently.
            </p>
          </div>
        )}
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            {props.allChecksReady ? 'Everything Ready' : 'Setup Checks Needed'}
          </h3>
          <button
            type="button"
            onClick={props.onRefreshChecks}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {props.actualChecks.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="flex items-start gap-3 min-w-0">
                {item.ok ? (
                  <span
                    aria-label="Ready"
                    className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"
                  >
                    <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                  </span>
                ) : (
                  <span
                    aria-label="Missing"
                    className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-700"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                  </span>
                )}
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900">{item.title}</p>
                  <p className={`text-xs ${item.ok ? 'text-slate-500' : 'text-amber-700'}`}>
                    {item.ok ? item.okHint : item.fixHint}
                  </p>
                </div>
              </div>

              {!item.ok && (
                <button
                  type="button"
                  onClick={() => props.onFixCheck(item.id)}
                  className="shrink-0 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  {item.actionLabel}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-700">Recent Activity</h3>
          <span className="text-xs text-slate-500">Background Service</span>
        </div>
        <div className="mt-2 max-h-32 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
          {props.gatewayLogs.map((line, idx) => (
            <div key={idx} className="border-b border-slate-200/60 py-1 last:border-b-0">
              {line}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

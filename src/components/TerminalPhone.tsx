import { useState } from 'react';
import {
  Phone,
  PhoneOff,
  Delete,
  Mic,
  MicOff,
  Volume2,
  Clock,
  Settings,
  Grid3X3,
  AlertTriangle,
  Wifi,
  WifiOff,
  RefreshCw,
} from 'lucide-react';
import {
  formatCallDuration,
  sanitizeDialInput,
  type CallState,
  type SimSlotInfo,
} from '../protocol/trrnProtocol';
import type {
  NetworkMode,
  RecentCallEntry,
  TerminalConnectionStatus,
} from '../state/useTrrnSimulator';
import { AndroidSignalBars } from './AndroidSignalBars';

interface TerminalPhoneProps {
  isBound: boolean;
  networkMode: NetworkMode;
  simSlots: SimSlotInfo[];
  selectedSimSlot: number;
  onSelectSim: (slotIndex: number) => void;
  dialInput: string;
  onChangeDialInput: (next: string) => void;
  terminalTab: 'keypad' | 'recents' | 'settings';
  onChangeTab: (tab: 'keypad' | 'recents' | 'settings') => void;
  connectionStatus: TerminalConnectionStatus;
  statusDetail: string;
  errorBanner: string | null;
  onDismissError: () => void;
  callState: CallState;
  activeNumber: string;
  callDurationSec: number;
  muted: boolean;
  onToggleMute: () => void;
  speakerOn: boolean;
  onToggleSpeaker: () => void;
  aecEnabled: boolean;
  onToggleAec: (enabled: boolean) => void;
  lastSms: { from: string; preview: string; time: string } | null;
  recents: RecentCallEntry[];
  onDial: (overrideNumber?: string) => void;
  onHangup: () => void;
  onSubmitPasscode: (pin: string) => boolean;
  onSearchAgain: () => void;
  onUnpairPhones: () => void;
  onSwitchRole: () => void;
}

const KEYPAD_KEYS = [
  { digit: '1', sub: '' },
  { digit: '2', sub: 'ABC' },
  { digit: '3', sub: 'DEF' },
  { digit: '4', sub: 'GHI' },
  { digit: '5', sub: 'JKL' },
  { digit: '6', sub: 'MNO' },
  { digit: '7', sub: 'PQRS' },
  { digit: '8', sub: 'TUV' },
  { digit: '9', sub: 'WXYZ' },
  { digit: '*', sub: '' },
  { digit: '0', sub: '+' },
  { digit: '#', sub: '' },
];

export function TerminalPhone(props: TerminalPhoneProps) {
  const [passcodeInput, setPasscodeInput] = useState('');

  const inCall =
    props.callState === 'DIALING' || props.callState === 'RINGING' || props.callState === 'ACTIVE';

  const handleDigit = (digit: string) => {
    props.onDismissError();
    props.onChangeDialInput(sanitizeDialInput(props.dialInput + digit));
  };

  const handleBackspace = () => {
    props.onDismissError();
    props.onChangeDialInput(props.dialInput.slice(0, -1));
  };

  if (!props.isBound && !inCall) {
    return (
      <div
        data-testid="actor-pairing-screen"
        className="mx-auto flex w-full max-w-[380px] flex-col overflow-hidden rounded-[2rem] border border-slate-300 bg-white shadow-sm"
      >
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/90 px-5 py-3">
          <div className="flex items-center gap-1.5 min-w-0">
            {props.connectionStatus === 'FOUND_NEEDS_PASSCODE' ? (
              <Wifi className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
            )}
            <span className="truncate text-xs font-medium text-slate-700">{props.statusDetail}</span>
          </div>
          <span className="shrink-0 text-[11px] font-medium text-slate-400">Actor</span>
        </div>

        <div className="flex min-h-[520px] flex-col justify-center px-6 py-8">
          <h2 className="text-xl font-bold text-slate-900">Connect to Actual Phone</h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            Enter the 6-digit passcode shown on your Actual phone over {props.networkMode}. You only need to do this
            once.
          </p>

          {props.errorBanner && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <div>{props.errorBanner}</div>
            </div>
          )}

          <div className="mt-6 space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <label htmlFor="actor-passcode-input" className="block text-xs font-medium text-slate-700">
              6-digit passcode
            </label>
            <input
              id="actor-passcode-input"
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={passcodeInput}
              onChange={(e) => {
                props.onDismissError();
                setPasscodeInput(e.target.value.replace(/\D/g, ''));
              }}
              placeholder="000000"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-center font-mono text-xl font-semibold tracking-widest text-slate-900 focus:border-slate-400 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                if (props.onSubmitPasscode(passcodeInput)) {
                  setPasscodeInput('');
                }
              }}
              className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-medium text-white hover:bg-emerald-700"
            >
              Bind Phones
            </button>
            <button
              type="button"
              onClick={props.onSearchAgain}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Search {props.networkMode} Again</span>
            </button>
          </div>

          <button
            type="button"
            onClick={props.onSwitchRole}
            className="mt-5 w-full rounded-xl border border-slate-200 bg-white py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Switch Role (Actual / Actor)
          </button>
        </div>
      </div>
    );
  }

  const selectedSim =
    props.simSlots.find((s) => s.slotIndex === props.selectedSimSlot) ?? props.simSlots[0];

  return (
    <div
      className={`mx-auto flex w-full max-w-[380px] flex-col overflow-hidden rounded-[2.5rem] border shadow-sm ${
        inCall ? 'border-[#2C2C2E] bg-[#1C1C1E]' : 'border-slate-300 bg-white'
      }`}
    >
      <div
        className={`flex items-center justify-between border-b px-5 py-3 ${
          inCall ? 'border-[#2C2C2E] bg-[#1C1C1E]' : 'border-slate-100 bg-[#F9F9FB]'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {props.connectionStatus === 'CONNECTED' ? (
            <Wifi
              className={`h-3.5 w-3.5 shrink-0 ${inCall ? 'text-[#34C759]' : 'text-[#34C759]'}`}
              aria-hidden="true"
            />
          ) : (
            <WifiOff
              className={`h-3.5 w-3.5 shrink-0 ${inCall ? 'text-amber-300' : 'text-amber-600'}`}
              aria-hidden="true"
            />
          )}
          <span
            className={`truncate text-xs font-medium ${
              inCall
                ? props.connectionStatus === 'CONNECTED'
                  ? 'text-[#34C759]'
                  : 'text-amber-300'
                : props.connectionStatus === 'CONNECTED'
                  ? 'text-emerald-700'
                  : 'text-amber-700'
            }`}
          >
            {props.statusDetail}
          </span>
        </div>
        <span className="shrink-0 text-[11px] font-medium text-slate-400">iPhone Phone</span>
      </div>

      {props.lastSms && !inCall && (
        <div className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-700">
          <span className="font-semibold text-slate-900">Message · {props.lastSms.from}:</span>{' '}
          <span>{props.lastSms.preview}</span>
        </div>
      )}

      {props.errorBanner && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          <div className="flex-1">{props.errorBanner}</div>
        </div>
      )}

      {inCall ? (
        <div
          data-testid="terminal-active-call"
          className="flex min-h-[540px] flex-col items-center justify-between bg-[#1C1C1E] px-6 py-10 text-white"
        >
          <div className="text-center">
            <p className="text-xs font-medium text-[#AEAEB2]">
              {selectedSim ? `${selectedSim.label} · ${selectedSim.carrier}` : `SIM ${props.selectedSimSlot + 1}`}
            </p>
            <p className="mt-1.5 font-sans text-3xl font-normal tracking-tight tabular-nums">
              {props.activeNumber}
            </p>
            <p className="mt-1.5 text-sm text-[#AEAEB2] tabular-nums">
              {props.callState === 'ACTIVE'
                ? formatCallDuration(props.callDurationSec)
                : props.callState === 'DIALING'
                  ? 'calling...'
                  : 'ringing...'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-10">
            <button
              type="button"
              onClick={props.onToggleMute}
              aria-pressed={props.muted}
              className="flex flex-col items-center gap-2"
            >
              <span
                className={`flex h-[70px] w-[70px] items-center justify-center rounded-full transition-colors ${
                  props.muted ? 'bg-white text-black' : 'bg-[#2C2C2E] text-white hover:bg-[#3A3A3C]'
                }`}
              >
                {props.muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
              </span>
              <span className="text-xs text-white/90">{props.muted ? 'muted' : 'mute'}</span>
            </button>

            <button
              type="button"
              onClick={props.onToggleSpeaker}
              aria-pressed={props.speakerOn}
              className="flex flex-col items-center gap-2"
            >
              <span
                className={`flex h-[70px] w-[70px] items-center justify-center rounded-full transition-colors ${
                  props.speakerOn
                    ? 'bg-white text-black'
                    : 'bg-[#2C2C2E] text-white hover:bg-[#3A3A3C]'
                }`}
              >
                <Volume2 className="h-6 w-6" />
              </span>
              <span className="text-xs text-white/90">speaker</span>
            </button>
          </div>

          <button
            type="button"
            onClick={props.onHangup}
            aria-label="End call"
            className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-[#FF3B30] text-white transition-colors hover:bg-red-600"
          >
            <PhoneOff className="h-7 w-7" />
          </button>
        </div>
      ) : (
        <>
          <div className="min-h-[504px] flex-1 px-5 py-3">
            {props.terminalTab !== 'settings' && (
              <div className="mb-3 grid grid-cols-2 gap-2" data-testid="actor-sim-selector">
                {props.simSlots.map((sim) => {
                  const selected = sim.slotIndex === props.selectedSimSlot;
                  return (
                    <button
                      key={sim.slotIndex}
                      type="button"
                      onClick={() => props.onSelectSim(sim.slotIndex)}
                      aria-pressed={selected}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors ${
                        selected
                          ? 'border-[#34C759] bg-emerald-50/80'
                          : 'border-slate-200 bg-[#F2F2F7] hover:bg-slate-200/70'
                      }`}
                    >
                      <div className="min-w-0 pr-1">
                        <p
                          className={`text-[11px] font-bold leading-tight ${
                            selected ? 'text-emerald-800' : 'text-slate-800'
                          }`}
                        >
                          {sim.label}
                        </p>
                        <p className="truncate text-[10px] text-slate-500">
                          {sim.ready ? sim.carrier : 'No SIM'}
                        </p>
                      </div>
                      <AndroidSignalBars
                        bars={sim.signalBars}
                        networkType={sim.networkType}
                        activeColor={sim.ready ? (selected ? '#16A34A' : '#475569') : '#CBD5E1'}
                      />
                    </button>
                  );
                })}
              </div>
            )}

            {props.terminalTab === 'keypad' && (
              <div className="flex h-full flex-col justify-between">
                <div className="flex flex-col items-center pb-2">
                  <input
                    type="text"
                    aria-label="Phone number display"
                    value={props.dialInput}
                    onChange={(e) => {
                      props.onDismissError();
                      props.onChangeDialInput(sanitizeDialInput(e.target.value));
                    }}
                    placeholder="Enter number"
                    className="h-12 w-full bg-transparent text-center font-sans text-3xl font-normal tracking-tight text-black placeholder:text-slate-300 focus:outline-none tabular-nums"
                  />
                  <p className="text-[11px] text-slate-500">
                    Calling via {selectedSim ? `${selectedSim.label} · ${selectedSim.carrier}` : `SIM ${props.selectedSimSlot + 1}`}
                  </p>
                </div>

                <div className="mx-auto grid grid-cols-3 gap-x-5 gap-y-3">
                  {KEYPAD_KEYS.map((key) => (
                    <button
                      key={key.digit}
                      type="button"
                      onClick={() => handleDigit(key.digit)}
                      aria-label={`Dial ${key.digit}`}
                      className="flex h-[68px] w-[68px] flex-col items-center justify-center rounded-full bg-[#E5E5EA] text-black transition-colors hover:bg-[#D8D8DF] active:bg-[#C7C7CC]"
                    >
                      <span className="text-[28px] font-normal leading-none">{key.digit}</span>
                      {key.sub && (
                        <span className="mt-0.5 text-[9px] font-bold tracking-[0.14em] text-[#3C3C43]">
                          {key.sub}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                <div className="mx-auto mt-3 flex w-[244px] items-center justify-between">
                  <div className="w-12" />
                  <button
                    type="button"
                    onClick={() => props.onDial()}
                    aria-label="Place call"
                    className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-[#34C759] text-white transition-colors hover:bg-emerald-600 active:bg-emerald-700"
                  >
                    <Phone className="h-7 w-7 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={handleBackspace}
                    aria-label="Backspace digit"
                    className="flex h-12 w-12 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
                  >
                    <Delete className="h-5 w-5" />
                  </button>
                </div>
              </div>
            )}

            {props.terminalTab === 'recents' && (
              <div className="space-y-1">
                <div className="flex items-center justify-between pb-2">
                  <h3 className="text-base font-bold text-slate-900">Recents</h3>
                  <span className="text-xs text-slate-500">{props.recents.length} calls</span>
                </div>
                {props.recents.length === 0 ? (
                  <p className="py-16 text-center text-xs text-slate-500">No recent calls yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {props.recents.map((item) => (
                      <li key={item.id} className="flex items-center justify-between py-2.5">
                        <div>
                          <p className="font-sans text-sm font-semibold text-slate-900 tabular-nums">
                            {item.number}
                          </p>
                          <p className="text-xs text-slate-500">
                            SIM {(item.simSlot ?? 0) + 1} · {formatCallDuration(item.durationSec)} · {item.timestamp}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            props.onSelectSim(item.simSlot ?? 0);
                            props.onChangeDialInput(item.number);
                            props.onDial(item.number);
                          }}
                          aria-label={`Redial ${item.number}`}
                          className="flex h-10 w-10 items-center justify-center rounded-full text-[#34C759] hover:bg-emerald-50"
                        >
                          <Phone className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {props.terminalTab === 'settings' && (
              <div className="space-y-3.5 text-xs">
                <h3 className="text-sm font-semibold text-slate-900">Settings</h3>

                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <p className="font-semibold text-slate-900">Paired Actual Phone</p>
                  <p className="text-slate-600">
                    {props.connectionStatus === 'CONNECTED'
                      ? 'Connected and ready for calls.'
                      : 'Looking for your Actual phone on Wi-Fi or Hotspot.'}
                  </p>
                  <button
                    type="button"
                    onClick={props.onSearchAgain}
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 font-medium text-slate-800 hover:bg-slate-50"
                  >
                    Check Connection
                  </button>
                  <button
                    type="button"
                    onClick={props.onUnpairPhones}
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 font-medium text-slate-800 hover:bg-slate-50"
                  >
                    Unpair &amp; Enter Different Passcode
                  </button>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-slate-200 p-3.5">
                  <div>
                    <p className="font-semibold text-slate-900">Reduce Voice Echo</p>
                    <p className="text-[11px] text-slate-500">Helps stop hearing your own voice</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={props.aecEnabled}
                    onClick={() => props.onToggleAec(!props.aecEnabled)}
                    className={`rounded-lg px-3 py-1.5 font-medium ${
                      props.aecEnabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {props.aecEnabled ? 'On' : 'Off'}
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
            )}
          </div>

          <nav
            aria-label="Phone sections"
            className="grid grid-cols-3 border-t border-slate-200 bg-slate-50/90 py-1.5"
          >
            <button
              type="button"
              onClick={() => props.onChangeTab('keypad')}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                props.terminalTab === 'keypad' ? 'text-emerald-700' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Grid3X3 className="h-4 w-4" aria-hidden="true" />
              <span>Keypad</span>
            </button>
            <button
              type="button"
              onClick={() => props.onChangeTab('recents')}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                props.terminalTab === 'recents' ? 'text-emerald-700' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              <span>Recents</span>
            </button>
            <button
              type="button"
              onClick={() => props.onChangeTab('settings')}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                props.terminalTab === 'settings' ? 'text-emerald-700' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
              <span>Settings</span>
            </button>
          </nav>
        </>
      )}
    </div>
  );
}

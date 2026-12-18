import { useEffect, useRef, useState } from 'react';
import {
  Phone,
  PhoneOff,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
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
  Users,
  MessageSquare,
  Send,
  Upload,
  Plus,
  Search,
  ArrowLeft,
  SquarePen,
  RotateCcw,
  Bluetooth,
  Loader2,
  X,
} from 'lucide-react';
import {
  formatCallDuration,
  isUssdCode,
  sanitizeDialInput,
  type CallState,
  type ContactEntry,
  type SimSlotInfo,
  type SmsMessageEntry,
} from '../protocol/trrnProtocol';
import type {
  NetworkMode,
  RecentCallEntry,
  TerminalConnectionStatus,
  UssdSession,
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
  terminalTab: 'keypad' | 'recents' | 'contacts' | 'messages' | 'settings';
  onChangeTab: (tab: 'keypad' | 'recents' | 'contacts' | 'messages' | 'settings') => void;
  connectionStatus: TerminalConnectionStatus;
  statusDetail: string;
  errorBanner: string | null;
  onDismissError: () => void;
  callState: CallState;
  callDirection: 'in' | 'out';
  activeNumber: string;
  callDurationSec: number;
  ussdSession: UssdSession | null;
  onDismissUssd: () => void;
  missedCallsCount: number;
  onClearMissedBadge: () => void;
  unreadMessagesCount: number;
  onClearUnreadBadge: () => void;
  bluetoothWakeEnabled: boolean;
  onToggleBluetoothWake: (enabled: boolean) => void;
  muted: boolean;
  onToggleMute: () => void;
  speakerOn: boolean;
  onToggleSpeaker: () => void;
  aecEnabled: boolean;
  onToggleAec: (enabled: boolean) => void;
  remoteHostAddress: string;
  onSaveRemoteHost: (next: string) => void;
  recents: RecentCallEntry[];
  contacts: ContactEntry[];
  contactStatusNote: string | null;
  getContactName: (phone: string) => string | undefined;
  onAddContact: (name: string, phone: string) => void;
  onImportVcfText: (raw: string) => void;
  onSyncActualContacts: () => void;
  smsMessages: SmsMessageEntry[];
  onSendSms: (to: string, body: string, slot?: number) => void;
  onRetrySms: (entry: SmsMessageEntry) => void;
  onDial: (overrideNumber?: string) => void;
  onAnswerIncoming: () => void;
  onRejectIncoming: () => void;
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

function matchKey(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function TerminalPhone(props: TerminalPhoneProps) {
  const [passcodeInput, setPasscodeInput] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [showAddContact, setShowAddContact] = useState(false);
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [selectedThreadAddr, setSelectedThreadAddr] = useState<string | null>(null);
  const [smsDraft, setSmsDraft] = useState('');
  const [smsSearch, setSmsSearch] = useState('');
  const [showComposeSms, setShowComposeSms] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [recentsFilter, setRecentsFilter] = useState<'all' | 'missed'>('all');
  const [remoteDraft, setRemoteDraft] = useState(props.remoteHostAddress);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  const inCall =
    props.callState === 'DIALING' || props.callState === 'RINGING' || props.callState === 'ACTIVE';
  const isIncomingRinging = props.callState === 'RINGING' && props.callDirection === 'in';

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
          <span className="shrink-0 text-[11px] font-medium text-slate-400">Phone</span>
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
  const activeCallerName = props.getContactName(props.activeNumber);

  const filteredContacts = props.contacts.filter((c) => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return true;
    return c.name.toLowerCase().includes(q) || c.phone.includes(q);
  });

  const threads = (() => {
    const byKey = new Map<string, { latest: SmsMessageEntry; hasFailed: boolean; key: string }>();
    for (const msg of props.smsMessages) {
      const k = matchKey(msg.address) || msg.address;
      const existing = byKey.get(k);
      const isFailed = msg.status === 'failed' || (existing?.hasFailed ?? false);
      if (!existing || msg.timestamp >= existing.latest.timestamp) {
        byKey.set(k, { latest: msg, hasFailed: isFailed, key: k });
      } else if (isFailed !== existing.hasFailed) {
        byKey.set(k, { ...existing, hasFailed: isFailed });
      }
    }
    return Array.from(byKey.values()).sort((a, b) => b.latest.timestamp - a.latest.timestamp);
  })();

  const filteredThreads = threads.filter((t) => {
    const q = smsSearch.trim().toLowerCase();
    if (!q) return true;
    const name = (props.getContactName(t.latest.address) ?? '').toLowerCase();
    if (name.includes(q) || t.latest.address.toLowerCase().includes(q)) return true;
    return props.smsMessages.some(
      (m) => (matchKey(m.address) || m.address) === t.key && m.body.toLowerCase().includes(q),
    );
  });

  const composeSuggestions = (() => {
    const q = composeTo.trim().toLowerCase();
    const pool = [...props.contacts];
    const seen = new Set(pool.map((c) => matchKey(c.phone)));
    for (const t of threads) {
      if (!seen.has(t.key)) {
        seen.add(t.key);
        pool.push({ id: `hist-${t.key}`, name: t.latest.address, phone: t.latest.address });
      }
    }
    if (!q) return pool.slice(0, 12);
    return pool.filter((c) => c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)).slice(0, 12);
  })();

  const activeThreadMessages = selectedThreadAddr
    ? props.smsMessages
        .filter((m) => matchKey(m.address) === matchKey(selectedThreadAddr))
        .sort((a, b) => a.timestamp - b.timestamp)
    : [];

  useEffect(() => {
    if (selectedThreadAddr) {
      threadEndRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [selectedThreadAddr, activeThreadMessages.length]);

  const displayedRecents =
    recentsFilter === 'missed'
      ? props.recents.filter((r) => r.callType === 'missed' || r.callType === 'rejected')
      : props.recents;

  return (
    <div
      className={`relative mx-auto flex w-full max-w-[380px] flex-col overflow-hidden rounded-[2.5rem] border shadow-sm ${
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
            <Wifi className="h-3.5 w-3.5 shrink-0 text-[#34C759]" aria-hidden="true" />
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
        <span className="shrink-0 text-[11px] font-medium text-slate-400">Phone</span>
      </div>

      {props.errorBanner && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          <div className="flex-1">{props.errorBanner}</div>
        </div>
      )}

      {props.ussdSession && (
        <div
          data-testid="actor-ussd-overlay"
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 p-6"
        >
          <div className="w-full max-w-[290px] rounded-2xl bg-[#242426] p-5 text-center text-white shadow-xl">
            {props.ussdSession.status === 'running' ? (
              <div className="flex flex-col items-center gap-2">
                <Loader2 className="h-6 w-6 animate-spin text-white" aria-hidden="true" />
                <p className="text-sm font-semibold">Running USSD Code</p>
              </div>
            ) : (
              <p className={`text-sm font-semibold ${props.ussdSession.status === 'error' ? 'text-red-400' : 'text-white'}`}>
                {props.ussdSession.status === 'error' ? 'USSD Error' : 'Carrier Response'}
              </p>
            )}
            <p className="mt-1 font-mono text-[11px] text-[#AEAEB2]">
              {props.ussdSession.code} · SIM {props.ussdSession.simSlot + 1}
            </p>
            <p className="mt-3 whitespace-pre-line text-xs leading-relaxed text-white/95">
              {props.ussdSession.message}
            </p>
            <button
              type="button"
              onClick={props.onDismissUssd}
              className="mt-4 w-full rounded-xl bg-white/15 py-2 text-xs font-semibold text-white hover:bg-white/25"
            >
              {props.ussdSession.status === 'running' ? 'Close' : 'Dismiss'}
            </button>
          </div>
        </div>
      )}

      {isIncomingRinging ? (
        <div
          data-testid="terminal-incoming-call"
          className="flex min-h-[540px] flex-col items-center justify-between bg-gradient-to-b from-[#1A242E] to-[#121216] px-6 py-12 text-white"
        >
          <div className="text-center">
            <p className="text-xs font-medium text-[#C7C7CC]">
              SIM {props.selectedSimSlot + 1} · Incoming Call
            </p>
            <p className="mt-2 font-sans text-3xl font-normal tracking-tight">
              {activeCallerName ?? props.activeNumber}
            </p>
            {activeCallerName && (
              <p className="mt-1 text-xs text-[#AEAEB2] tabular-nums">{props.activeNumber}</p>
            )}
          </div>

          <div className="flex w-full max-w-[230px] items-center justify-between pb-4">
            <button
              type="button"
              onClick={props.onRejectIncoming}
              aria-label="Decline call"
              className="flex flex-col items-center gap-2"
            >
              <span className="flex h-[70px] w-[70px] items-center justify-center rounded-full bg-[#FF3B30] text-white hover:bg-red-600">
                <PhoneOff className="h-7 w-7" />
              </span>
              <span className="text-xs text-white/90">Decline</span>
            </button>
            <button
              type="button"
              onClick={props.onAnswerIncoming}
              aria-label="Accept call"
              className="flex flex-col items-center gap-2"
            >
              <span className="flex h-[70px] w-[70px] items-center justify-center rounded-full bg-[#34C759] text-white hover:bg-emerald-600">
                <Phone className="h-7 w-7 fill-current" />
              </span>
              <span className="text-xs text-white/90">Accept</span>
            </button>
          </div>
        </div>
      ) : inCall ? (
        <div
          data-testid="terminal-active-call"
          className="flex min-h-[540px] flex-col items-center justify-between bg-[#1C1C1E] px-6 py-10 text-white"
        >
          <div className="text-center">
            <p className="text-xs font-medium text-[#AEAEB2]">
              {selectedSim ? `${selectedSim.label} · ${selectedSim.carrier}` : `SIM ${props.selectedSimSlot + 1}`}
            </p>
            <p className="mt-1.5 font-sans text-3xl font-normal tracking-tight tabular-nums">
              {activeCallerName ?? props.activeNumber}
            </p>
            {activeCallerName && (
              <p className="mt-0.5 text-xs text-[#AEAEB2] tabular-nums">{props.activeNumber}</p>
            )}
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
          <div className="min-h-[520px] flex-1 px-4 py-3">
            {props.terminalTab !== 'settings' && props.terminalTab !== 'messages' && (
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
                  {props.dialInput && props.getContactName(props.dialInput) && (
                    <p className="text-xs font-medium text-[#34C759]">
                      {props.getContactName(props.dialInput)}
                    </p>
                  )}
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
                    {isUssdCode(props.dialInput)
                      ? `USSD code · ${selectedSim ? selectedSim.label : `SIM ${props.selectedSimSlot + 1}`}`
                      : `Calling via ${selectedSim ? `${selectedSim.label} · ${selectedSim.carrier}` : `SIM ${props.selectedSimSlot + 1}`}`}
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
              <div className="space-y-2" data-testid="actor-recents-view">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-slate-900">Recents</h3>
                  <div className="grid grid-cols-2 rounded-lg bg-[#F2F2F7] p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => setRecentsFilter('all')}
                      className={`rounded-md px-2.5 py-1 ${recentsFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => setRecentsFilter('missed')}
                      className={`rounded-md px-2.5 py-1 ${recentsFilter === 'missed' ? 'bg-white text-red-600 shadow-xs' : 'text-slate-600'}`}
                    >
                      Missed
                    </button>
                  </div>
                </div>
                {displayedRecents.length === 0 ? (
                  <p className="py-16 text-center text-xs text-slate-500">
                    {recentsFilter === 'missed' ? 'No missed calls.' : 'No recent calls yet.'}
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {displayedRecents.map((item) => {
                      const cName = props.getContactName(item.number);
                      const isMissed = item.callType === 'missed' || item.callType === 'rejected';
                      return (
                        <li key={item.id} className="flex items-center justify-between py-2.5">
                          <div className="flex min-w-0 items-start gap-2 pr-2">
                            {isMissed ? (
                              <PhoneMissed className="mt-1 h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
                            ) : item.callType === 'incoming' ? (
                              <PhoneIncoming className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                            ) : (
                              <PhoneOutgoing className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                            )}
                            <div className="min-w-0">
                              <p
                                className={`truncate font-sans text-sm font-semibold tabular-nums ${
                                  isMissed ? 'text-red-600' : 'text-slate-900'
                                }`}
                              >
                                {cName ?? item.number}
                              </p>
                              <p className="text-xs text-slate-500">
                                {item.callType === 'missed'
                                  ? 'Missed'
                                  : item.callType === 'rejected'
                                    ? 'Declined'
                                    : item.callType === 'incoming'
                                      ? 'Incoming'
                                      : 'Outgoing'}{' '}
                                · SIM {(item.simSlot ?? 0) + 1} · {formatCallDuration(item.durationSec)} · {item.timestamp}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              props.onSelectSim(item.simSlot ?? 0);
                              props.onChangeDialInput(item.number);
                              props.onDial(item.number);
                            }}
                            aria-label={`Redial ${item.number}`}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#34C759] hover:bg-emerald-50"
                          >
                            <Phone className="h-4 w-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            {props.terminalTab === 'contacts' && (
              <div className="space-y-3" data-testid="actor-contacts-view">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-slate-900">Contacts</h3>
                  <button
                    type="button"
                    onClick={() => setShowAddContact((v) => !v)}
                    aria-label="Add contact"
                    className="inline-flex items-center gap-1 rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-200"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add</span>
                  </button>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <input
                    type="text"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder="Search Contacts"
                    aria-label="Search Contacts"
                    className="w-full rounded-xl bg-[#F2F2F7] py-2 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#34C759]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".vcf,text/vcard"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        if (typeof reader.result === 'string') {
                          props.onImportVcfText(reader.result);
                        }
                      };
                      reader.readAsText(file);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                  >
                    <Upload className="h-3.5 w-3.5 text-[#34C759]" aria-hidden="true" />
                    <span>Import (.vcf)</span>
                  </button>
                  <button
                    type="button"
                    onClick={props.onSyncActualContacts}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[#34C759]" aria-hidden="true" />
                    <span>Sync Actual</span>
                  </button>
                </div>

                {props.contactStatusNote && (
                  <p className="rounded-lg bg-emerald-50 px-3 py-1.5 text-[11px] text-emerald-800">
                    {props.contactStatusNote}
                  </p>
                )}

                {showAddContact && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <input
                      type="text"
                      value={newContactName}
                      onChange={(e) => setNewContactName(e.target.value)}
                      placeholder="Full Name"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none"
                    />
                    <input
                      type="tel"
                      value={newContactPhone}
                      onChange={(e) => setNewContactPhone(e.target.value)}
                      placeholder="Phone Number"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newContactName.trim() || !newContactPhone.trim()) return;
                        props.onAddContact(newContactName, newContactPhone);
                        setNewContactName('');
                        setNewContactPhone('');
                        setShowAddContact(false);
                      }}
                      className="w-full rounded-lg bg-[#34C759] py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                    >
                      Save Contact
                    </button>
                  </div>
                )}

                <ul className="max-h-[300px] divide-y divide-slate-100 overflow-y-auto">
                  {filteredContacts.map((c) => (
                    <li key={c.id} className="flex items-center justify-between py-2.5">
                      <div className="min-w-0 pr-2">
                        <p className="truncate text-sm font-semibold text-slate-900">{c.name}</p>
                        <p className="text-xs text-slate-500 tabular-nums">{c.phone}</p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedThreadAddr(c.phone);
                            props.onChangeTab('messages');
                          }}
                          aria-label={`Message ${c.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-full text-sky-600 hover:bg-sky-50"
                        >
                          <MessageSquare className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            props.onChangeDialInput(c.phone);
                            props.onDial(c.phone);
                          }}
                          aria-label={`Call ${c.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-full text-[#34C759] hover:bg-emerald-50"
                        >
                          <Phone className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                  {filteredContacts.length === 0 && (
                    <li className="py-10 text-center text-xs text-slate-500">No contacts found.</li>
                  )}
                </ul>
              </div>
            )}

            {props.terminalTab === 'messages' && (
              <div className="flex h-[495px] flex-col" data-testid="actor-messages-view">
                {showComposeSms ? (
                  <div className="flex h-full flex-col gap-2">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <button
                        type="button"
                        onClick={() => setShowComposeSms(false)}
                        className="text-xs font-medium text-slate-600 hover:text-slate-900"
                      >
                        Cancel
                      </button>
                      <h3 className="text-sm font-bold text-slate-900">New Message</h3>
                      <button
                        type="button"
                        onClick={() => {
                          if (!sanitizeDialInput(composeTo) || !composeBody.trim()) return;
                          props.onSendSms(composeTo, composeBody, props.selectedSimSlot);
                          setSelectedThreadAddr(sanitizeDialInput(composeTo));
                          setComposeTo('');
                          setComposeBody('');
                          setShowComposeSms(false);
                        }}
                        className="text-xs font-semibold text-[#34C759] hover:text-emerald-700"
                      >
                        Send
                      </button>
                    </div>
                    <input
                      type="text"
                      value={composeTo}
                      onChange={(e) => setComposeTo(e.target.value)}
                      placeholder="To: name or phone number"
                      aria-label="New message recipient"
                      className="rounded-lg border border-slate-200 px-3 py-2 text-xs focus:border-[#34C759] focus:outline-none"
                    />
                    <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-100">
                      {composeSuggestions.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => setComposeTo(c.phone)}
                            className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50"
                          >
                            <span className="truncate text-xs font-semibold text-slate-900">{c.name}</span>
                            <span className="text-[11px] text-slate-500 tabular-nums">{c.phone}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    <textarea
                      rows={3}
                      value={composeBody}
                      onChange={(e) => setComposeBody(e.target.value)}
                      placeholder={`Write message (SIM ${props.selectedSimSlot + 1})...`}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-xs focus:border-[#34C759] focus:outline-none"
                    />
                  </div>
                ) : selectedThreadAddr ? (
                  <>
                    <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                      <button
                        type="button"
                        onClick={() => setSelectedThreadAddr(null)}
                        aria-label="Back to messages"
                        className="rounded-lg p-1 text-slate-600 hover:bg-slate-100"
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {props.getContactName(selectedThreadAddr) ?? selectedThreadAddr}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          Auto-synced · SIM {props.selectedSimSlot + 1}
                        </p>
                      </div>
                    </div>

                    <div className="flex-1 space-y-2 overflow-y-auto py-3">
                      {activeThreadMessages.map((m) => {
                        const isFailed = m.status === 'failed';
                        const isSending = m.status === 'sending';
                        return (
                          <div
                            key={m.id}
                            className={`flex flex-col ${m.direction === 'out' ? 'items-end' : 'items-start'}`}
                          >
                            <div
                              className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                                m.direction === 'out'
                                  ? isFailed
                                    ? 'bg-red-600 text-white'
                                    : 'bg-[#34C759] text-white'
                                  : 'bg-[#F2F2F7] text-slate-900'
                              }`}
                            >
                              {m.body}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[10px]">
                              {isFailed ? (
                                <>
                                  <span className="text-red-600">{m.error ?? 'Not sent'}</span>
                                  <button
                                    type="button"
                                    onClick={() => props.onRetrySms(m)}
                                    className="inline-flex items-center gap-0.5 font-semibold text-red-700 hover:underline"
                                  >
                                    <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                                    Retry
                                  </button>
                                </>
                              ) : (
                                <span className="text-slate-400">
                                  {m.direction === 'out' ? (isSending ? 'Sending...' : 'Sent') : 'Received'} · SIM {m.simSlot + 1}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      <div ref={threadEndRef} />
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!smsDraft.trim()) return;
                        props.onSendSms(selectedThreadAddr, smsDraft, props.selectedSimSlot);
                        setSmsDraft('');
                      }}
                      className="flex items-center gap-2 border-t border-slate-100 pt-2"
                    >
                      <input
                        type="text"
                        value={smsDraft}
                        onChange={(e) => setSmsDraft(e.target.value)}
                        placeholder={`Message (SIM ${props.selectedSimSlot + 1})`}
                        className="flex-1 rounded-full bg-[#F2F2F7] px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        aria-label="Send message"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#34C759] text-white hover:bg-emerald-600"
                      >
                        <Send className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between pb-2">
                      <h3 className="text-base font-bold text-slate-900">Messages</h3>
                      <button
                        type="button"
                        onClick={() => {
                          setComposeTo('');
                          setComposeBody('');
                          setShowComposeSms(true);
                        }}
                        aria-label="New message"
                        className="inline-flex items-center gap-1 rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-200"
                      >
                        <SquarePen className="h-3.5 w-3.5 text-[#34C759]" aria-hidden="true" />
                        <span>New</span>
                      </button>
                    </div>
                    <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
                      {filteredThreads.map((t) => {
                        const cName = props.getContactName(t.latest.address);
                        return (
                          <li key={t.key}>
                            <button
                              type="button"
                              onClick={() => setSelectedThreadAddr(t.latest.address)}
                              className="flex w-full items-start justify-between gap-2 py-3 text-left hover:bg-slate-50"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold text-slate-900">
                                  {cName ?? t.latest.address}
                                </p>
                                <p
                                  className={`mt-0.5 line-clamp-2 text-xs ${
                                    t.hasFailed ? 'text-red-600' : 'text-slate-500'
                                  }`}
                                >
                                  {t.latest.direction === 'out' ? 'You: ' : ''}
                                  {t.latest.body}
                                </p>
                              </div>
                              <span className="shrink-0 text-[10px] font-medium text-slate-400">
                                SIM {t.latest.simSlot + 1}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                      {filteredThreads.length === 0 && (
                        <li className="py-12 text-center text-xs text-slate-500">
                          {smsSearch ? 'No matching messages found.' : 'No messages synced yet.'}
                        </li>
                      )}
                    </ul>
                    <div className="relative mt-2 border-t border-slate-100 pt-2">
                      <Search className="pointer-events-none absolute left-3 top-[17px] h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      <input
                        type="text"
                        data-testid="messages-bottom-search"
                        value={smsSearch}
                        onChange={(e) => setSmsSearch(e.target.value)}
                        placeholder="Search number, contact, or message"
                        aria-label="Search messages"
                        className="w-full rounded-xl bg-[#F2F2F7] py-2 pl-8 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#34C759]"
                      />
                      {smsSearch && (
                        <button
                          type="button"
                          onClick={() => setSmsSearch('')}
                          aria-label="Clear message search"
                          className="absolute right-2.5 top-[17px] text-slate-400 hover:text-slate-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {props.terminalTab === 'settings' && (
              <div className="space-y-3 text-xs">
                <h3 className="text-base font-bold text-slate-900">Settings</h3>

                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="font-semibold text-slate-900">Paired Actual Phone</p>
                  <p className="text-slate-600">
                    {props.connectionStatus === 'CONNECTED'
                      ? 'Connected and ready for calls & messages.'
                      : 'Looking for your Actual phone on Wi-Fi, Hotspot, or VPN.'}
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

                <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                  <p className="font-semibold text-slate-900">Auto-Reconnect Across Networks</p>
                  <p className="text-[11px] leading-relaxed text-slate-500">
                    Same Wi-Fi/Hotspot reconnects automatically. Across separate internet networks, add a Tailscale VPN
                    IP or <span className="font-mono">wss://</span> relay URL:
                  </p>
                  <input
                    type="text"
                    value={remoteDraft}
                    onChange={(e) => setRemoteDraft(e.target.value)}
                    placeholder="Tailscale IP or wss://relay.example.com"
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => props.onSaveRemoteHost(remoteDraft)}
                    className="w-full rounded-lg bg-[#34C759] py-1.5 font-medium text-white hover:bg-emerald-600"
                  >
                    Save Remote Host
                  </button>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-slate-200 p-3">
                  <div className="pr-2">
                    <p className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <Bluetooth className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                      <span>Bluetooth Auto-Wake</span>
                    </p>
                    <p className="text-[11px] text-slate-500">Spot paired phone via BLE to trigger Wi-Fi/Hotspot reconnect</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={props.bluetoothWakeEnabled}
                    onClick={() => props.onToggleBluetoothWake(!props.bluetoothWakeEnabled)}
                    className={`shrink-0 rounded-lg px-3 py-1.5 font-medium ${
                      props.bluetoothWakeEnabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {props.bluetoothWakeEnabled ? 'On' : 'Off'}
                  </button>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-slate-200 p-3">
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
            className="grid grid-cols-5 border-t border-slate-200 bg-[#F9F9FB] py-1"
          >
            {(
              [
                { id: 'recents', label: 'Recents', Icon: Clock },
                { id: 'contacts', label: 'Contacts', Icon: Users },
                { id: 'keypad', label: 'Keypad', Icon: Grid3X3 },
                { id: 'messages', label: 'Messages', Icon: MessageSquare },
                { id: 'settings', label: 'Settings', Icon: Settings },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = props.terminalTab === id;
              const badgeCount =
                id === 'recents'
                  ? props.missedCallsCount
                  : id === 'messages'
                    ? props.unreadMessagesCount
                    : 0;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    if (id !== 'messages') {
                      setSelectedThreadAddr(null);
                      setShowComposeSms(false);
                    }
                    if (id === 'recents') props.onClearMissedBadge();
                    if (id === 'messages') props.onClearUnreadBadge();
                    props.onChangeTab(id);
                  }}
                  className={`relative flex min-h-[46px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                    active ? 'text-[#34C759]' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <div className="relative">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {badgeCount > 0 && (
                      <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-bold text-white">
                        {badgeCount}
                      </span>
                    )}
                  </div>
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </>
      )}
    </div>
  );
}

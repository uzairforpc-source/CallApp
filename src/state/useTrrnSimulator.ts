import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildPairingUri,
  calculateBackoffMs,
  generatePairingPin,
  TRRN_PROTOCOL_VERSION,
  TRRN_UDP_PORT,
  TRRN_WS_PORT,
  isUssdCode,
  sanitizeDialInput,
  validateDialNumber,
  type AppRole,
  type CallLogType,
  type CallState,
  type ContactEntry,
  type DiscoveredGateway,
  type SimSlotInfo,
  type SmsMessageEntry,
  type UssdStatus,
} from '../protocol/trrnProtocol';

export type WorkspaceView = 'onboarding' | 'lab' | 'gateway' | 'terminal' | 'docs';

export type TerminalConnectionStatus =
  | 'DISCONNECTED'
  | 'SEARCHING'
  | 'FOUND_NEEDS_PASSCODE'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'WRONG_PASSCODE';

export type NetworkMode = 'Wi-Fi' | 'Hotspot';

export interface ActualCheckItem {
  id: 'root' | 'module' | 'sim' | 'permissions' | 'background';
  title: string;
  ok: boolean;
  fixHint: string;
  okHint: string;
  actionLabel: string;
}

export interface RecentCallEntry {
  id: string;
  number: string;
  simSlot: number;
  state: CallState;
  callType: CallLogType;
  durationSec: number;
  timestampMs: number;
  timestamp: string;
}

export interface UssdSession {
  code: string;
  status: UssdStatus;
  message: string;
  simSlot: number;
}

const ROLE_STORAGE_KEY = 'simple_call_role';
const BOUND_STORAGE_KEY = 'simple_call_bound';
const PAIRED_IP_STORAGE_KEY = 'simple_call_host_ip';
const REMOTE_HOST_STORAGE_KEY = 'simple_call_remote_host';
const RECENTS_STORAGE_KEY = 'simple_call_recents';
const CONTACTS_STORAGE_KEY = 'simple_call_contacts';
const SMS_STORAGE_KEY = 'simple_call_sms';
const SELECTED_SIM_STORAGE_KEY = 'simple_call_sim_slot';

const INITIAL_CONTACTS: ContactEntry[] = [
  { id: 'c-1', name: 'Alex Morgan', phone: '+14155550142' },
  { id: 'c-2', name: 'Samira Patel', phone: '+14155550177' },
  { id: 'c-3', name: 'Home Desk', phone: '+14155550199' },
];

const INITIAL_SMS: SmsMessageEntry[] = [
  {
    id: 'sms-seed-1',
    address: '+14155550177',
    body: 'Are we still meeting at 4 PM?',
    direction: 'in',
    timestamp: Date.now() - 1000 * 60 * 35,
    simSlot: 0,
  },
  {
    id: 'sms-seed-2',
    address: '+14155550177',
    body: 'Yes! Calling from SIM 1 when I leave.',
    direction: 'out',
    timestamp: Date.now() - 1000 * 60 * 30,
    simSlot: 0,
  },
  {
    id: 'sms-seed-3',
    address: '+14155550142',
    body: 'Thanks for the quick update.',
    direction: 'in',
    timestamp: Date.now() - 1000 * 60 * 120,
    simSlot: 1,
  },
];

function phoneMatchKey(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

const INITIAL_SIM_SLOTS: SimSlotInfo[] = [
  {
    slotIndex: 0,
    label: 'SIM 1',
    carrier: 'Carrier One',
    ready: true,
    signalBars: 4,
    networkType: '5G',
  },
  {
    slotIndex: 1,
    label: 'SIM 2',
    carrier: 'Carrier Two',
    ready: true,
    signalBars: 3,
    networkType: 'LTE',
  },
];

function nowTime(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

function loadStoredRole(): AppRole | null {
  try {
    const val = localStorage.getItem(ROLE_STORAGE_KEY);
    if (val === 'gateway' || val === 'terminal') return val;
  } catch {
    // ignore storage failures
  }
  return null;
}

function loadStoredBound(): boolean {
  try {
    return localStorage.getItem(BOUND_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function loadStoredRecents(): RecentCallEntry[] {
  try {
    const raw = localStorage.getItem(RECENTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RecentCallEntry>[];
      return parsed.map((entry, idx) => ({
        id: entry.id ?? `rec-load-${idx}`,
        number: entry.number ?? '',
        simSlot: typeof entry.simSlot === 'number' ? entry.simSlot : 0,
        state: entry.state ?? 'ENDED',
        callType: entry.callType ?? 'outgoing',
        durationSec: entry.durationSec ?? 0,
        timestampMs: entry.timestampMs ?? Date.now() - idx * 60_000,
        timestamp: entry.timestamp ?? '',
      }));
    }
  } catch {
    // ignore
  }
  return [
    {
      id: 'rec-seed-missed',
      number: '+14155550177',
      simSlot: 1,
      state: 'ENDED',
      callType: 'missed',
      durationSec: 0,
      timestampMs: Date.now() - 1000 * 60 * 18,
      timestamp: '10:55',
    },
    {
      id: 'rec-seed-1',
      number: '+14155550142',
      simSlot: 0,
      state: 'ENDED',
      callType: 'outgoing',
      durationSec: 84,
      timestampMs: Date.now() - 1000 * 60 * 65,
      timestamp: '10:08',
    },
  ];
}

function loadStoredSimSlot(): number {
  try {
    const raw = localStorage.getItem(SELECTED_SIM_STORAGE_KEY);
    const parsed = raw ? Number(raw) : 0;
    return parsed === 1 ? 1 : 0;
  } catch {
    return 0;
  }
}

function loadStoredContacts(): ContactEntry[] {
  try {
    const raw = localStorage.getItem(CONTACTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ContactEntry[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return INITIAL_CONTACTS;
}

function loadStoredSms(): SmsMessageEntry[] {
  try {
    const raw = localStorage.getItem(SMS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SmsMessageEntry[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return INITIAL_SMS;
}

function loadStoredRemoteHost(): string {
  try {
    return localStorage.getItem(REMOTE_HOST_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

const INITIAL_CHECKS: ActualCheckItem[] = [
  {
    id: 'root',
    title: 'Root Access',
    ok: true,
    okHint: 'Root access is active.',
    fixHint: 'Allow Root access for Simple Call in your root manager app.',
    actionLabel: 'Allow Root',
  },
  {
    id: 'module',
    title: 'Call Audio Helper Module',
    ok: true,
    okHint: 'System call audio helper is active.',
    fixHint: 'Helper module is missing or needs to be installed.',
    actionLabel: 'Install Helper',
  },
  {
    id: 'sim',
    title: 'SIM Card & Mobile Signal',
    ok: true,
    okHint: 'SIM card is ready to place calls.',
    fixHint: 'Insert an active SIM card and make sure mobile signal is on.',
    actionLabel: 'Check SIM',
  },
  {
    id: 'permissions',
    title: 'Phone, SMS & Mic Permissions',
    ok: true,
    okHint: 'All phone, message, and microphone permissions granted.',
    fixHint: 'Tap Allow so this phone can place calls and share voice.',
    actionLabel: 'Allow Permissions',
  },
  {
    id: 'background',
    title: 'Always Run in Background',
    ok: true,
    okHint: 'Background battery limit is turned off.',
    fixHint: 'Turn off battery saving so calls never drop when the screen is off.',
    actionLabel: 'Fix Background',
  },
];

export function useTrrnSimulator() {
  const initialAutostart =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('autostart') === '1';

  const [savedRole, setSavedRole] = useState<AppRole | null>(() => loadStoredRole());
  const [view, setView] = useState<WorkspaceView>(() => {
    if (initialAutostart) return 'lab';
    const role = loadStoredRole();
    if (role === 'gateway') return 'gateway';
    if (role === 'terminal') return 'terminal';
    return 'onboarding';
  });

  const [networkMode, setNetworkMode] = useState<NetworkMode>('Wi-Fi');
  const [isBound, setIsBound] = useState<boolean>(() => (initialAutostart ? true : loadStoredBound()));

  const [gatewayOnline, setGatewayOnline] = useState(true);
  const [gatewayName] = useState('Actual Phone');
  const [gatewayId] = useState('phone-actual-01');
  const [gatewayIp, setGatewayIp] = useState('192.168.1.42');
  const [gatewayPin, setGatewayPin] = useState(() => generatePairingPin());
  const [gatewayToken] = useState('bind_9f4b2c71a8e0');
  const [actualChecks, setActualChecks] = useState<ActualCheckItem[]>(INITIAL_CHECKS);
  const [actualNote, setActualNote] = useState<string | null>(null);
  const [simCarrier] = useState('Mobile Carrier');
  const [simSlots, setSimSlots] = useState<SimSlotInfo[]>(INITIAL_SIM_SLOTS);
  const [selectedSimSlot, setSelectedSimSlot] = useState<number>(() => loadStoredSimSlot());
  const [gatewayLogs, setGatewayLogs] = useState<string[]>([
    'Running quietly in the background on this phone.',
    'Sharing live SIM 1 & SIM 2 signal status over Wi-Fi or Hotspot.',
  ]);

  const [callState, setCallState] = useState<CallState>('IDLE');
  const [callDirection, setCallDirection] = useState<'in' | 'out'>('out');
  const [activeNumber, setActiveNumber] = useState('');
  const [callDurationSec, setCallDurationSec] = useState(0);
  const [ussdSession, setUssdSession] = useState<UssdSession | null>(null);
  const [missedCallsCount, setMissedCallsCount] = useState(1);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [bluetoothWakeEnabled, setBluetoothWakeEnabled] = useState(true);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);

  const [dialInput, setDialInput] = useState('');
  const [terminalTab, setTerminalTab] = useState<'keypad' | 'recents' | 'contacts' | 'messages' | 'settings'>('keypad');
  const [connectionStatus, setConnectionStatus] = useState<TerminalConnectionStatus>(() =>
    initialAutostart || loadStoredBound() ? 'CONNECTED' : 'FOUND_NEEDS_PASSCODE',
  );
  const [statusDetail, setStatusDetail] = useState(() =>
    initialAutostart || loadStoredBound()
      ? 'Ready'
      : 'Found your Actual phone on Wi-Fi',
  );
  const [terminalError, setTerminalError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(false);
  const [aecEnabled, setAecEnabled] = useState(true);
  const [savedGatewayIp, setSavedGatewayIp] = useState<string | null>(() => {
    try {
      return localStorage.getItem(PAIRED_IP_STORAGE_KEY) ?? '192.168.1.42';
    } catch {
      return '192.168.1.42';
    }
  });
  const [remoteHostAddress, setRemoteHostAddress] = useState<string>(() => loadStoredRemoteHost());
  const [discoveredGateways, setDiscoveredGateways] = useState<DiscoveredGateway[]>([]);
  const [backoffAttempt, setBackoffAttempt] = useState(0);
  const [recents, setRecents] = useState<RecentCallEntry[]>(() => loadStoredRecents());
  const [contacts, setContacts] = useState<ContactEntry[]>(() => loadStoredContacts());
  const [smsMessages, setSmsMessages] = useState<SmsMessageEntry[]>(() => loadStoredSms());
  const [contactStatusNote, setContactStatusNote] = useState<string | null>(null);
  const [lastSms, setLastSms] = useState<{ from: string; preview: string; time: string } | null>(null);

  const gatewayOnlineRef = useRef(true);
  const isBoundRef = useRef(isBound);
  isBoundRef.current = isBound;

  const callTimersRef = useRef<number[]>([]);
  const durationIntervalRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const ussdTimerRef = useRef<number | null>(null);
  const callStartedAtRef = useRef(0);
  const lastHangupAtRef = useRef(0);

  const simReady = useMemo(
    () => actualChecks.find((c) => c.id === 'sim')?.ok ?? true,
    [actualChecks],
  );

  const allChecksReady = useMemo(
    () => actualChecks.every((c) => c.ok),
    [actualChecks],
  );

  const pairingUri = useMemo(
    () =>
      buildPairingUri({
        deviceId: gatewayId,
        deviceName: gatewayName,
        ip: gatewayIp,
        port: TRRN_WS_PORT,
        token: gatewayToken,
        pin: gatewayPin,
        protocolVersion: TRRN_PROTOCOL_VERSION,
      }),
    [gatewayId, gatewayIp, gatewayName, gatewayPin, gatewayToken],
  );

  const pushGatewayLog = useCallback((entry: string) => {
    setGatewayLogs((prev) => [`[${nowTime()}] ${entry}`, ...prev.slice(0, 24)]);
  }, []);

  const clearCallTimers = useCallback(() => {
    callTimersRef.current.forEach((id) => window.clearTimeout(id));
    callTimersRef.current = [];
    if (durationIntervalRef.current !== null) {
      window.clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }
  }, []);

  const selectSimSlot = useCallback((slotIndex: number) => {
    const safeSlot = slotIndex === 1 ? 1 : 0;
    setSelectedSimSlot(safeSlot);
    try {
      localStorage.setItem(SELECTED_SIM_STORAGE_KEY, String(safeSlot));
    } catch {
      // ignore
    }
  }, []);

  const recordRecentCall = useCallback(
    (
      number: string,
      simSlot: number,
      finalState: CallState,
      duration: number,
      callType: CallLogType = 'outgoing',
    ) => {
      if (!number) return;
      setRecents((prev) => {
        const next: RecentCallEntry[] = [
          {
            id: `rec-${Date.now()}`,
            number,
            simSlot,
            state: finalState,
            callType,
            durationSec: duration,
            timestampMs: Date.now(),
            timestamp: nowTime().slice(0, 5),
          },
          ...prev.slice(0, 199),
        ];
        try {
          localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [],
  );

  const selectRole = useCallback((role: AppRole) => {
    setSavedRole(role);
    try {
      localStorage.setItem(ROLE_STORAGE_KEY, role);
    } catch {
      // ignore
    }
    setView(role === 'gateway' ? 'gateway' : 'terminal');
  }, []);

  const resetOnboarding = useCallback(() => {
    setSavedRole(null);
    try {
      localStorage.removeItem(ROLE_STORAGE_KEY);
    } catch {
      // ignore
    }
    setView('onboarding');
  }, []);

  const fixActualCheck = useCallback(
    (id: ActualCheckItem['id']) => {
      setActualChecks((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ok: true } : item)),
      );
      const messages: Record<ActualCheckItem['id'], string> = {
        root: 'Root access enabled for Simple Call.',
        module: 'Call audio helper installed. Phone is ready.',
        sim: 'SIM card detected and mobile signal ready.',
        permissions: 'Phone, message, and microphone permissions allowed.',
        background: 'Battery saving turned off. App will stay active in the background.',
      };
      setActualNote(messages[id]);
      pushGatewayLog(messages[id]);
    },
    [pushGatewayLog],
  );

  const toggleActualCheckOk = useCallback(
    (id: ActualCheckItem['id']) => {
      setActualChecks((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ok: !item.ok } : item)),
      );
      setActualNote(null);
    },
    [],
  );

  const refreshActualChecks = useCallback(() => {
    setActualNote('All setup checks refreshed.');
    pushGatewayLog('Checked root, helper, SIM, permissions, and background status.');
  }, [pushGatewayLog]);

  const switchNetworkMode = useCallback(
    (mode: NetworkMode) => {
      setNetworkMode(mode);
      const nextIp = mode === 'Hotspot' ? '192.168.43.1' : '192.168.1.42';
      setGatewayIp(nextIp);
      setSavedGatewayIp(nextIp);
      pushGatewayLog(`Switched connection network to ${mode}.`);
      if (gatewayOnlineRef.current) {
        if (isBoundRef.current) {
          setConnectionStatus('CONNECTED');
          setStatusDetail('Ready');
        } else {
          setConnectionStatus('FOUND_NEEDS_PASSCODE');
          setStatusDetail(`Found your Actual phone on ${mode}`);
        }
      }
    },
    [pushGatewayLog],
  );

  const submitPasscode = useCallback(
    (enteredPin: string) => {
      const cleaned = enteredPin.replace(/\D/g, '');
      if (cleaned.length !== 6) {
        setTerminalError('Enter the 6-digit passcode shown on your Actual phone.');
        return false;
      }
      if (!gatewayOnlineRef.current) {
        setConnectionStatus('DISCONNECTED');
        setTerminalError('Cannot reach your Actual phone. Check that both phones share the same Wi-Fi or Hotspot.');
        return false;
      }
      if (cleaned !== gatewayPin) {
        setConnectionStatus('WRONG_PASSCODE');
        setStatusDetail('Passcode did not match');
        setTerminalError('Wrong passcode. Check the 6-digit passcode on your Actual phone and try again.');
        pushGatewayLog('Wrong passcode entered on Actor phone.');
        return false;
      }

      setTerminalError(null);
      setIsBound(true);
      isBoundRef.current = true;
      setSavedGatewayIp(gatewayIp);
      try {
        localStorage.setItem(BOUND_STORAGE_KEY, 'true');
        localStorage.setItem(PAIRED_IP_STORAGE_KEY, gatewayIp);
      } catch {
        // ignore
      }
      setConnectionStatus('CONNECTED');
      setStatusDetail('Ready');
      setBackoffAttempt(0);
      pushGatewayLog(`Actor phone permanently paired over ${networkMode}.`);
      return true;
    },
    [gatewayIp, gatewayPin, networkMode, pushGatewayLog],
  );

  const unpairPhones = useCallback(() => {
    const nextPin = generatePairingPin();
    setGatewayPin(nextPin);
    setIsBound(false);
    isBoundRef.current = false;
    setTerminalError(null);
    setTerminalTab('keypad');
    try {
      localStorage.removeItem(BOUND_STORAGE_KEY);
    } catch {
      // ignore
    }
    if (gatewayOnlineRef.current) {
      setConnectionStatus('FOUND_NEEDS_PASSCODE');
      setStatusDetail(`Found your Actual phone on ${networkMode}`);
    } else {
      setConnectionStatus('DISCONNECTED');
      setStatusDetail('Waiting for Actual phone');
    }
    pushGatewayLog(`Phones unpaired. Created new passcode ${nextPin}.`);
  }, [networkMode, pushGatewayLog]);

  const searchForActualPhone = useCallback(() => {
    setTerminalError(null);
    setConnectionStatus('SEARCHING');
    setStatusDetail(`Looking for Actual phone on ${networkMode}...`);

    window.setTimeout(() => {
      if (!gatewayOnlineRef.current) {
        setConnectionStatus('DISCONNECTED');
        setStatusDetail('Actual phone not found yet');
        setTerminalError('Make sure both phones are on the same Wi-Fi or Hotspot and Actual mode is running.');
        return;
      }

      setDiscoveredGateways([
        {
          deviceId: gatewayId,
          deviceName: gatewayName,
          ip: gatewayIp,
          port: TRRN_WS_PORT,
          udpPort: TRRN_UDP_PORT,
          protocolVersion: TRRN_PROTOCOL_VERSION,
          simCarrier,
          signalStrengthDbm: -78,
          audioHalStatus: 'SUPPORTED',
        },
      ]);

      if (isBoundRef.current) {
        setConnectionStatus('CONNECTED');
        setStatusDetail('Ready');
      } else {
        setConnectionStatus('FOUND_NEEDS_PASSCODE');
        setStatusDetail(`Found your Actual phone on ${networkMode}`);
      }
    }, 180);
  }, [gatewayId, gatewayIp, gatewayName, networkMode, simCarrier]);

  const runUssd = useCallback(
    (code: string) => {
      if (!isBoundRef.current || connectionStatus !== 'CONNECTED' || !gatewayOnlineRef.current) {
        setTerminalError(`Connect to your Actual phone to run ${code}.`);
        return;
      }
      if (ussdTimerRef.current !== null) window.clearTimeout(ussdTimerRef.current);
      setUssdSession({
        code,
        status: 'running',
        message: `Running ${code} on SIM ${selectedSimSlot + 1}...`,
        simSlot: selectedSimSlot,
      });
      pushGatewayLog(`Running USSD ${code} via SIM ${selectedSimSlot + 1}...`);
      ussdTimerRef.current = window.setTimeout(() => {
        const responseText =
          code === '*#06#'
            ? 'IMEI1: 358901234567890\nIMEI2: 358901234567891'
            : `SIM ${selectedSimSlot + 1} balance: $18.40 valid until Jan 18. Data remaining: 12.4 GB.`;
        setUssdSession({
          code,
          status: 'response',
          message: responseText,
          simSlot: selectedSimSlot,
        });
        setNoticeBanner(`USSD ${code} response received`);
        pushGatewayLog(`USSD ${code} returned response to Actor phone.`);
      }, 1500);
    },
    [connectionStatus, pushGatewayLog, selectedSimSlot],
  );

  const dismissUssd = useCallback(() => {
    if (ussdTimerRef.current !== null) {
      window.clearTimeout(ussdTimerRef.current);
      ussdTimerRef.current = null;
    }
    setUssdSession(null);
  }, []);

  const dialNumber = useCallback(
    (overrideNumber?: string) => {
      const target = sanitizeDialInput(overrideNumber ?? dialInput);
      if (isUssdCode(target)) {
        runUssd(target);
        return;
      }

      const validation = validateDialNumber(target);
      if (!validation.valid) {
        setTerminalError(
          validation.errorCode === 'EMERGENCY_NUMBER_BLOCKED'
            ? `Emergency numbers (${target}) cannot be placed here. Use the phone's normal emergency dialer.`
            : 'Enter a phone number to call.',
        );
        if (validation.errorCode === 'EMERGENCY_NUMBER_BLOCKED') {
          pushGatewayLog(`Blocked emergency call attempt (${target}).`);
        }
        return;
      }

      if (!isBoundRef.current || connectionStatus !== 'CONNECTED' || !gatewayOnlineRef.current) {
        setTerminalError('Waiting for your Actual phone to connect.');
        return;
      }

      const rootOk = actualChecks.find((c) => c.id === 'root')?.ok ?? true;
      const moduleOk = actualChecks.find((c) => c.id === 'module')?.ok ?? true;
      const permsOk = actualChecks.find((c) => c.id === 'permissions')?.ok ?? true;

      if (!simReady || !permsOk) {
        const missing = actualChecks.find((c) => !c.ok);
        setTerminalError(
          missing
            ? `Fix "${missing.title}" on your Actual phone before making calls.`
            : 'Check SIM card and permissions on your Actual phone first.',
        );
        return;
      }

      clearCallTimers();
      setTerminalError(
        !rootOk || !moduleOk
          ? 'Unrooted test call placed: dialing & SIM switching work while open, but call voice audio requires Root + Magisk Helper.'
          : null,
      );
      callStartedAtRef.current = Date.now();
      setCallDirection('out');
      setActiveNumber(validation.normalized);
      setCallDurationSec(0);
      setCallState('DIALING');

      const simLabel = `SIM ${selectedSimSlot + 1}`;
      pushGatewayLog(
        !rootOk || !moduleOk
          ? `Unrooted test calling ${validation.normalized} via ${simLabel} (voice audio blocked without Root).`
          : `Calling ${validation.normalized} via ${simLabel}...`,
      );

      const t1 = window.setTimeout(() => {
        setCallState('RINGING');
        pushGatewayLog(`Ringing ${validation.normalized} via ${simLabel}...`);
      }, 550);

      const t2 = window.setTimeout(() => {
        setCallState('ACTIVE');
        callStartedAtRef.current = Date.now();
        pushGatewayLog(`Call connected with ${validation.normalized} on ${simLabel}.`);

        let sec = 0;
        durationIntervalRef.current = window.setInterval(() => {
          sec += 1;
          setCallDurationSec(sec);
        }, 1000);
      }, 1250);

      callTimersRef.current.push(t1, t2);
    },
    [
      actualChecks,
      clearCallTimers,
      connectionStatus,
      dialInput,
      pushGatewayLog,
      runUssd,
      selectedSimSlot,
      simReady,
    ],
  );

  const simulateIncomingCall = useCallback(() => {
    if (!gatewayOnlineRef.current || !isBoundRef.current) {
      pushGatewayLog('Actual phone not connected to Actor — ringing normally on Actual phone.');
      setNoticeBanner('Actual is disconnected, so calls ring normally on the SIM phone.');
      return;
    }
    clearCallTimers();
    callStartedAtRef.current = Date.now();
    setCallDirection('in');
    setActiveNumber('+14155550177');
    setCallDurationSec(0);
    setCallState('RINGING');
    pushGatewayLog('Incoming call on SIM 1 forwarded to Actor phone.');
  }, [clearCallTimers, pushGatewayLog]);

  const answerIncomingCall = useCallback(() => {
    clearCallTimers();
    callStartedAtRef.current = Date.now();
    setCallState('ACTIVE');
    pushGatewayLog(`Incoming call answered on Actor phone (${activeNumber}).`);
    let sec = 0;
    durationIntervalRef.current = window.setInterval(() => {
      sec += 1;
      setCallDurationSec(sec);
    }, 1000);
  }, [activeNumber, clearCallTimers, pushGatewayLog]);

  const rejectIncomingCall = useCallback(() => {
    clearCallTimers();
    setMuted(false);
    setSpeakerOn(false);
    setCallState('IDLE');
    setCallDirection('out');
    setCallDurationSec(0);
    recordRecentCall(activeNumber, selectedSimSlot, 'ENDED', 0, 'rejected');
    pushGatewayLog(`Incoming call declined on Actor phone (${activeNumber}).`);
  }, [activeNumber, clearCallTimers, pushGatewayLog, recordRecentCall, selectedSimSlot]);

  const hangupCall = useCallback((source: 'actor' | 'actual' = 'actor') => {
    const now = Date.now();
    if (now - callStartedAtRef.current < 350 || now - lastHangupAtRef.current < 500) {
      return;
    }
    lastHangupAtRef.current = now;
    const endedNum = activeNumber;
    const duration = callDurationSec;
    const wasMissed = callDirection === 'in' && callState === 'RINGING';
    clearCallTimers();
    setMuted(false);
    setSpeakerOn(false);
    setCallState('ENDED');
    const who = source === 'actual' ? 'Actual phone (cut on Actor too)' : 'Actor phone (cut on Actual too)';
    pushGatewayLog(`Call ended from ${who} — ${endedNum} · SIM ${selectedSimSlot + 1} (${duration}s).`);
    recordRecentCall(
      endedNum,
      selectedSimSlot,
      'ENDED',
      duration,
      wasMissed ? 'missed' : callDirection === 'in' ? 'incoming' : 'outgoing',
    );
    if (wasMissed) {
      setMissedCallsCount((c) => c + 1);
      setNoticeBanner(`Missed call from ${endedNum}`);
    }
    window.setTimeout(() => {
      setCallState('IDLE');
      setCallDirection('out');
      setCallDurationSec(0);
    }, 180);
  }, [activeNumber, callDirection, callDurationSec, callState, clearCallTimers, pushGatewayLog, recordRecentCall, selectedSimSlot]);

  const getContactName = useCallback(
    (phone: string) => {
      const key = phoneMatchKey(phone);
      if (!key) return undefined;
      return contacts.find((c) => phoneMatchKey(c.phone) === key)?.name;
    },
    [contacts],
  );

  const persistContacts = useCallback((next: ContactEntry[]) => {
    setContacts(next);
    try {
      localStorage.setItem(CONTACTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }, []);

  const mergeContacts = useCallback(
    (incoming: ContactEntry[]) => {
      const byKey = new Map<string, ContactEntry>();
      contacts.forEach((c) => byKey.set(phoneMatchKey(c.phone) || c.id, c));
      incoming.forEach((c) => {
        const k = phoneMatchKey(c.phone);
        if (k) byKey.set(k, c);
      });
      const sorted = Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
      persistContacts(sorted);
      return sorted.length;
    },
    [contacts, persistContacts],
  );

  const addContact = useCallback(
    (name: string, phone: string) => {
      const cleanName = name.trim();
      const cleanPhone = sanitizeDialInput(phone);
      if (!cleanName || !cleanPhone) return;
      mergeContacts([{ id: `c-${Date.now()}`, name: cleanName, phone: cleanPhone }]);
      setContactStatusNote(`Saved ${cleanName}.`);
      pushGatewayLog(`Contact saved: ${cleanName}`);
    },
    [mergeContacts, pushGatewayLog],
  );

  const importContactsFromVcfText = useCallback(
    (rawText: string) => {
      const cards = rawText.split(/BEGIN:VCARD/i).slice(1);
      const parsed: ContactEntry[] = [];
      for (const card of cards) {
        const fnMatch = card.match(/^FN[^:]*:(.+)$/im);
        const telMatch = card.match(/^TEL[^:]*:(.+)$/im);
        const name = fnMatch?.[1]?.trim() ?? '';
        const phone = sanitizeDialInput(telMatch?.[1]?.trim() ?? '');
        if (phone) {
          parsed.push({
            id: `vcf-${Date.now()}-${parsed.length}`,
            name: name || phone,
            phone,
          });
        }
      }
      if (parsed.length > 0) {
        mergeContacts(parsed);
        setContactStatusNote(`Imported ${parsed.length} contacts from file.`);
        pushGatewayLog(`Imported ${parsed.length} contacts into Phone.`);
      } else {
        setContactStatusNote('No valid contacts found in .vcf file.');
      }
    },
    [mergeContacts, pushGatewayLog],
  );

  const syncContactsFromActual = useCallback(() => {
    const synced: ContactEntry[] = [
      { id: 'act-1', name: 'Mom (SIM Host)', phone: '+14155550101' },
      { id: 'act-2', name: 'Work Office', phone: '+14155550123' },
    ];
    mergeContacts(synced);
    setContactStatusNote('Synced contacts from Actual phone.');
    pushGatewayLog('Synced contacts between Actual and Actor phones.');
  }, [mergeContacts, pushGatewayLog]);

  const persistSmsList = useCallback((next: SmsMessageEntry[]) => {
    try {
      localStorage.setItem(SMS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }, []);

  const sendSms = useCallback(
    (to: string, body: string, slotOverride?: number, existingRequestId?: string) => {
      const cleaned = sanitizeDialInput(to);
      const trimmed = body.trim();
      if (!cleaned || !trimmed) return;
      const slot = slotOverride ?? selectedSimSlot;
      const reqId = existingRequestId ?? `req-${Date.now()}`;
      const online = gatewayOnlineRef.current && connectionStatus === 'CONNECTED';
      const entry: SmsMessageEntry = {
        id: `out-${reqId}`,
        address: cleaned,
        body: trimmed,
        direction: 'out',
        timestamp: Date.now(),
        simSlot: slot,
        status: online ? 'sent' : 'failed',
        error: online ? undefined : 'Offline — tap Retry when connected',
        requestId: reqId,
      };
      setSmsMessages((prev) => {
        const filtered = prev.filter((m) => m.id !== entry.id);
        const next = [...filtered, entry].sort((a, b) => a.timestamp - b.timestamp);
        persistSmsList(next);
        return next;
      });
      if (!online) {
        setNoticeBanner(`Message to ${cleaned} failed — Retry saved`);
        pushGatewayLog(`SMS to ${cleaned} failed (offline). Marked for Retry on both sides.`);
      } else {
        pushGatewayLog(`Sent text to ${cleaned} via SIM ${slot + 1}.`);
      }
    },
    [connectionStatus, persistSmsList, pushGatewayLog, selectedSimSlot],
  );

  const retrySms = useCallback(
    (entry: SmsMessageEntry) => {
      sendSms(entry.address, entry.body, entry.simSlot, entry.requestId ?? entry.id.replace(/^out-/, ''));
    },
    [sendSms],
  );

  const saveRemoteHostAddress = useCallback(
    (next: string) => {
      const trimmed = next.trim();
      setRemoteHostAddress(trimmed);
      try {
        localStorage.setItem(REMOTE_HOST_STORAGE_KEY, trimmed);
      } catch {
        // ignore
      }
      if (trimmed) {
        pushGatewayLog(`Saved Remote/VPN host (${trimmed}) for cross-network auto-reconnect.`);
      }
    },
    [pushGatewayLog],
  );

  const simulateNetworkDrop = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
    }
    gatewayOnlineRef.current = false;
    setGatewayOnline(false);
    clearCallTimers();
    if (callState !== 'IDLE') {
      recordRecentCall(activeNumber, selectedSimSlot, 'FAILED', callDurationSec);
      setCallState('IDLE');
    }
    const delayMs = calculateBackoffMs(0, 1000, 30000, 0);
    setBackoffAttempt(1);
    setConnectionStatus('RECONNECTING');
    setStatusDetail('Waiting for Wi-Fi, Hotspot, or VPN...');
    pushGatewayLog(`Connection paused; waiting to reconnect in ${delayMs / 1000}s.`);
  }, [activeNumber, callDurationSec, callState, clearCallTimers, pushGatewayLog, recordRecentCall, selectedSimSlot]);

  const restoreGatewayOnline = useCallback(() => {
    gatewayOnlineRef.current = true;
    setGatewayOnline(true);
    pushGatewayLog(`Actual phone back online on ${networkMode}.`);
    reconnectTimerRef.current = window.setTimeout(() => {
      if (isBoundRef.current) {
        setConnectionStatus('CONNECTED');
        setStatusDetail('Ready');
        setBackoffAttempt(0);
        pushGatewayLog('Actor phone reconnected automatically without asking for passcode.');
      } else {
        setConnectionStatus('FOUND_NEEDS_PASSCODE');
        setStatusDetail(`Found your Actual phone on ${networkMode}`);
      }
    }, 250);
  }, [networkMode, pushGatewayLog]);

  useEffect(() => {
    if (connectionStatus !== 'RECONNECTING' || gatewayOnline) return;
    const delayMs = calculateBackoffMs(backoffAttempt, 1000, 30000, 0);
    const id = window.setTimeout(() => {
      setBackoffAttempt((a) => a + 1);
      setStatusDetail('Reconnecting automatically...');
    }, Math.min(delayMs, 2500));
    return () => window.clearTimeout(id);
  }, [backoffAttempt, connectionStatus, gatewayOnline]);

  const simulateIncomingSms = useCallback(() => {
    const entry: SmsMessageEntry = {
      id: `in-${Date.now()}`,
      address: '+14155550177',
      body: 'Your verification code is 849201.',
      direction: 'in',
      timestamp: Date.now(),
      simSlot: selectedSimSlot,
    };
    setSmsMessages((prev) => {
      const next = [...prev, entry].sort((a, b) => a.timestamp - b.timestamp);
      try {
        localStorage.setItem(SMS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    const sms = {
      from: entry.address,
      preview: entry.body,
      time: nowTime(),
    };
    setLastSms(sms);
    setUnreadMessagesCount((c) => c + 1);
    setNoticeBanner(`New message from ${getContactName(entry.address) ?? entry.address}`);
    pushGatewayLog(`Text message from ${sms.from} synced with Actor phone.`);
  }, [getContactName, pushGatewayLog, selectedSimSlot]);

  useEffect(() => {
    if (!simReady) {
      setSimSlots((prev) =>
        prev.map((slot) => ({
          ...slot,
          ready: false,
          signalBars: 0,
          networkType: '',
        })),
      );
      return;
    }

    setSimSlots((prev) => [
      { ...prev[0], ready: true, signalBars: prev[0].signalBars || 4, networkType: '5G' },
      { ...prev[1], ready: true, signalBars: prev[1].signalBars || 3, networkType: 'LTE' },
    ]);

    let tick = 0;
    const id = window.setInterval(() => {
      tick += 1;
      setSimSlots((prev) => [
        {
          ...prev[0],
          ready: true,
          signalBars: tick % 4 === 0 ? 3 : 4,
          networkType: '5G',
        },
        {
          ...prev[1],
          ready: true,
          signalBars: tick % 3 === 0 ? 2 : tick % 2 === 0 ? 4 : 3,
          networkType: 'LTE',
        },
      ]);
    }, 2500);

    return () => window.clearInterval(id);
  }, [simReady]);

  useEffect(() => {
    return () => {
      clearCallTimers();
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
    };
  }, [clearCallTimers]);

  return {
    savedRole,
    view,
    setView,
    selectRole,
    resetOnboarding,

    networkMode,
    switchNetworkMode,
    isBound,
    submitPasscode,
    unpairPhones,

    gatewayOnline,
    gatewayName,
    gatewayId,
    gatewayIp,
    gatewayPin,
    pairingUri,
    simReady,
    simCarrier,
    simSlots,
    selectedSimSlot,
    selectSimSlot,
    actualChecks,
    allChecksReady,
    actualNote,
    fixActualCheck,
    toggleActualCheckOk,
    refreshActualChecks,
    gatewayLogs,
    simulateIncomingSms,

    callState,
    callDirection,
    activeNumber,
    callDurationSec,
    ussdSession,
    dismissUssd,
    missedCallsCount,
    clearMissedBadge: () => setMissedCallsCount(0),
    unreadMessagesCount,
    clearUnreadBadge: () => setUnreadMessagesCount(0),
    bluetoothWakeEnabled,
    setBluetoothWakeEnabled,
    noticeBanner,
    dismissNotice: () => setNoticeBanner(null),

    dialInput,
    setDialInput,
    terminalTab,
    setTerminalTab,
    connectionStatus,
    statusDetail,
    terminalError,
    setTerminalError,
    muted,
    setMuted,
    speakerOn,
    setSpeakerOn,
    aecEnabled,
    setAecEnabled,
    savedGatewayIp,
    remoteHostAddress,
    saveRemoteHostAddress,
    discoveredGateways,
    recents,
    contacts,
    contactStatusNote,
    getContactName,
    addContact,
    importContactsFromVcfText,
    syncContactsFromActual,
    smsMessages,
    sendSms,
    retrySms,
    lastSms,

    dialNumber,
    runUssd,
    simulateIncomingCall,
    answerIncomingCall,
    rejectIncomingCall,
    hangupCall,
    searchForActualPhone,
    simulateNetworkDrop,
    restoreGatewayOnline,
  };
}

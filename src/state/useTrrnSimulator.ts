import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildPairingUri,
  calculateBackoffMs,
  generatePairingPin,
  TRRN_PROTOCOL_VERSION,
  TRRN_UDP_PORT,
  TRRN_WS_PORT,
  sanitizeDialInput,
  validateDialNumber,
  type AppRole,
  type CallState,
  type DiscoveredGateway,
  type SimSlotInfo,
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
  durationSec: number;
  timestamp: string;
}

const ROLE_STORAGE_KEY = 'simple_call_role';
const BOUND_STORAGE_KEY = 'simple_call_bound';
const PAIRED_IP_STORAGE_KEY = 'simple_call_host_ip';
const RECENTS_STORAGE_KEY = 'simple_call_recents';
const SELECTED_SIM_STORAGE_KEY = 'simple_call_sim_slot';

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
        durationSec: entry.durationSec ?? 0,
        timestamp: entry.timestamp ?? '',
      }));
    }
  } catch {
    // ignore
  }
  return [
    {
      id: 'rec-seed-1',
      number: '+14155550142',
      simSlot: 0,
      state: 'ENDED',
      durationSec: 84,
      timestamp: '11:42:10',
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
  const [activeNumber, setActiveNumber] = useState('');
  const [callDurationSec, setCallDurationSec] = useState(0);

  const [dialInput, setDialInput] = useState('');
  const [terminalTab, setTerminalTab] = useState<'keypad' | 'recents' | 'settings'>('keypad');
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
  const [discoveredGateways, setDiscoveredGateways] = useState<DiscoveredGateway[]>([]);
  const [backoffAttempt, setBackoffAttempt] = useState(0);
  const [recents, setRecents] = useState<RecentCallEntry[]>(() => loadStoredRecents());
  const [lastSms, setLastSms] = useState<{ from: string; preview: string; time: string } | null>(null);

  const gatewayOnlineRef = useRef(true);
  const isBoundRef = useRef(isBound);
  isBoundRef.current = isBound;

  const callTimersRef = useRef<number[]>([]);
  const durationIntervalRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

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
    (number: string, simSlot: number, finalState: CallState, duration: number) => {
      if (!number) return;
      setRecents((prev) => {
        const next: RecentCallEntry[] = [
          {
            id: `rec-${Date.now()}`,
            number,
            simSlot,
            state: finalState,
            durationSec: duration,
            timestamp: nowTime(),
          },
          ...prev.slice(0, 19),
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

  const dialNumber = useCallback(
    (overrideNumber?: string) => {
      const target = sanitizeDialInput(overrideNumber ?? dialInput);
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
      selectedSimSlot,
      simReady,
    ],
  );

  const hangupCall = useCallback(() => {
    const endedNum = activeNumber;
    const duration = callDurationSec;
    clearCallTimers();
    setCallState('ENDED');
    pushGatewayLog(`Call ended (${endedNum} · SIM ${selectedSimSlot + 1}, ${duration}s).`);
    recordRecentCall(endedNum, selectedSimSlot, 'ENDED', duration);
    window.setTimeout(() => {
      setCallState('IDLE');
      setCallDurationSec(0);
    }, 300);
  }, [activeNumber, callDurationSec, clearCallTimers, pushGatewayLog, recordRecentCall, selectedSimSlot]);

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
    setStatusDetail('Waiting for Wi-Fi or Hotspot...');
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
    const sms = {
      from: '+14155550177',
      preview: 'Your code is 849201.',
      time: nowTime(),
    };
    setLastSms(sms);
    pushGatewayLog(`Text message from ${sms.from} shared with Actor phone.`);
  }, [pushGatewayLog]);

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
    activeNumber,
    callDurationSec,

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
    discoveredGateways,
    recents,
    lastSms,

    dialNumber,
    hangupCall,
    searchForActualPhone,
    simulateNetworkDrop,
    restoreGatewayOnline,
  };
}

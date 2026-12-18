export const TRRN_WS_PORT = 47800;
export const TRRN_UDP_PORT = 47804;
export const TRRN_MDNS_SERVICE_TYPE = '_trrn._tcp';
export const TRRN_PROTOCOL_VERSION = 1;

export const PCM_SAMPLE_RATE = 16000;
export const PCM_CHANNELS = 1;
export const PCM_FRAME_DURATION_MS = 20;
export const PCM_SAMPLES_PER_FRAME = 320;
export const PCM_BYTES_PER_FRAME = 640;

export const UDP_MAGIC = 0x5452; // "TR"
export const UDP_HEADER_BYTES = 12; // 2 magic + 1 ver + 1 flags + 4 seq + 4 ts

export type AppRole = 'gateway' | 'terminal';

export type CallState = 'IDLE' | 'DIALING' | 'RINGING' | 'ACTIVE' | 'ENDED' | 'FAILED';

export type AudioHalStatus = 'SUPPORTED' | 'UNSUPPORTED_TELEPHONY_SINK' | 'UNSUPPORTED_VOICE_CALL_SOURCE' | 'NO_ROOT_PRIVILEGE';

export interface PairingPayload {
  deviceId: string;
  deviceName: string;
  ip: string;
  port: number;
  token: string;
  pin: string;
  protocolVersion: number;
}

export interface DiscoveredGateway {
  deviceId: string;
  deviceName: string;
  ip: string;
  port: number;
  udpPort: number;
  protocolVersion: number;
  simCarrier: string;
  signalStrengthDbm: number;
  audioHalStatus: AudioHalStatus;
}

export interface SimSlotInfo {
  slotIndex: number; // 0 = SIM 1, 1 = SIM 2
  label: string;
  carrier: string;
  ready: boolean;
  signalBars: number; // 0..4 Android signal bars
  networkType: string;
}

export interface HostStatusPayload {
  deviceId: string;
  deviceName: string;
  simReady: boolean;
  simCarrier: string;
  simSlots?: SimSlotInfo[];
  activeSimSlot?: number;
  rootGranted: boolean;
  privilegedPermissions: {
    captureAudioOutput: boolean;
    modifyAudioRouting: boolean;
  };
  audioHalStatus: AudioHalStatus;
  audioDiagnostic: string;
  localIp: string;
  wsPort: number;
  udpPort: number;
  mdnsAdvertising: boolean;
  connectedTerminals: number;
  callState: CallState;
  activeNumber: string | null;
}

export interface ContactEntry {
  id: string;
  name: string;
  phone: string;
}

export type CallLogType = 'incoming' | 'outgoing' | 'missed' | 'rejected';

export type SmsDeliveryStatus = 'sending' | 'sent' | 'failed';

export type UssdStatus = 'running' | 'response' | 'error' | 'cancelled';

export interface CallLogEntry {
  id: string;
  number: string;
  simSlot: number;
  callType: CallLogType;
  durationSec: number;
  timestampMs: number;
  timestamp: string;
}

export interface SmsMessageEntry {
  id: string;
  address: string;
  body: string;
  direction: 'in' | 'out';
  timestamp: number;
  simSlot: number;
  status?: SmsDeliveryStatus;
  error?: string;
  requestId?: string;
}

export type SignalingMessage =
  | {
      type: 'HELLO';
      protocolVersion: number;
      deviceId: string;
      deviceName: string;
      role: AppRole;
      timestamp: number;
    }
  | {
      type: 'AUTH';
      protocolVersion: number;
      deviceId: string;
      token?: string;
      pin?: string;
    }
  | {
      type: 'AUTH_OK';
      protocolVersion: number;
      deviceId: string;
      sessionToken: string;
      udpPort: number;
    }
  | {
      type: 'AUTH_ERROR';
      code: 'INVALID_CREDENTIALS' | 'UNSUPPORTED_PROTOCOL' | 'RATE_LIMITED';
      message: string;
    }
  | {
      type: 'HOST_STATUS';
      status: HostStatusPayload;
    }
  | {
      type: 'DIAL';
      deviceId: string;
      number: string;
      simSlot?: number;
      requestId: string;
    }
  | {
      type: 'HANGUP';
      deviceId: string;
      requestId?: string;
      reason?: string;
    }
  | {
      type: 'ANSWER';
      deviceId: string;
      requestId?: string;
    }
  | {
      type: 'REJECT';
      deviceId: string;
      requestId?: string;
      reason?: string;
    }
  | {
      type: 'INCOMING_ACK';
      deviceId: string;
      number?: string;
      simSlot?: number;
      requestId?: string;
    }
  | {
      type: 'CALL_STATE';
      state: CallState;
      number: string;
      simSlot?: number;
      direction?: 'in' | 'out';
      requestId?: string;
      reason?: string;
      timestamp: number;
    }
  | {
      type: 'AUDIO_START';
      udpPort: number;
      sampleRate: number;
      channels: number;
      frameDurationMs: number;
      encrypted: boolean;
    }
  | {
      type: 'AUDIO_STOP';
      reason?: string;
    }
  | {
      type: 'HEARTBEAT';
      deviceId: string;
      seq: number;
      timestamp: number;
    }
  | {
      type: 'SYNC_CONTACTS';
      deviceId: string;
    }
  | {
      type: 'CONTACTS_DATA';
      contacts: ContactEntry[];
    }
  | {
      type: 'SYNC_SMS';
      deviceId: string;
    }
  | {
      type: 'SMS_HISTORY';
      messages: SmsMessageEntry[];
    }
  | {
      type: 'SEND_SMS';
      deviceId: string;
      to: string;
      body: string;
      simSlot: number;
      requestId: string;
    }
  | {
      type: 'SMS_SENT';
      message: SmsMessageEntry;
      success: boolean;
      error?: string;
    }
  | {
      type: 'SMS_RECEIVED';
      from: string;
      preview: string;
      timestamp: number;
      simSlot?: number;
    }
  | {
      type: 'SYNC_CALL_LOG';
      deviceId: string;
    }
  | {
      type: 'CALL_LOG_DATA';
      callLogs: CallLogEntry[];
    }
  | {
      type: 'USSD_REQUEST';
      deviceId: string;
      ussdCode: string;
      simSlot: number;
      requestId: string;
    }
  | {
      type: 'USSD_STATE';
      state: UssdStatus;
      ussdCode: string;
      message?: string;
      simSlot?: number;
      requestId?: string;
    }
  | {
      type: 'USSD_CANCEL';
      deviceId: string;
      requestId?: string;
      ussdCode?: string;
    }
  | {
      type: 'BLE_WAKE';
      deviceId: string;
      deviceName?: string;
      localIp?: string;
      ssid?: string;
    }
  | {
      type: 'ERROR';
      code:
        | 'EMERGENCY_NUMBER_BLOCKED'
        | 'INVALID_NUMBER'
        | 'SIM_UNAVAILABLE'
        | 'CALL_IN_PROGRESS'
        | 'AUDIO_HAL_UNSUPPORTED'
        | 'UNAUTHORIZED';
      message: string;
    };

const EMERGENCY_NUMBERS = new Set([
  '911',
  '112',
  '999',
  '000',
  '110',
  '111',
  '118',
  '119',
  '100',
  '101',
  '102',
  '103',
  '104',
  '108',
  '190',
  '192',
  '193',
  '995',
  '997',
  '998',
]);

export function sanitizeDialInput(raw: string): string {
  return raw.replace(/[^\d+*#]/g, '');
}

export function isUssdCode(raw: string): boolean {
  const cleaned = sanitizeDialInput(raw);
  return cleaned.length >= 3 && /^[#*][\d*#]+#$/.test(cleaned);
}

export function isEmergencyNumber(raw: string): boolean {
  const cleaned = raw.replace(/[^\d]/g, '');
  if (!cleaned) return false;
  if (EMERGENCY_NUMBERS.has(cleaned)) return true;

  // Handle common international or carrier prefixes attached to 911 / 112 / 999
  if (cleaned.length <= 5 && (cleaned.endsWith('911') || cleaned.endsWith('112') || cleaned.endsWith('999'))) {
    const prefix = cleaned.slice(0, cleaned.length - 3);
    if (prefix === '' || prefix === '0' || prefix === '1' || prefix === '9' || prefix === '01' || prefix === '00') {
      return true;
    }
  }
  return false;
}

export interface DialValidationResult {
  valid: boolean;
  normalized: string;
  errorCode?: 'EMPTY_NUMBER' | 'EMERGENCY_NUMBER_BLOCKED' | 'INVALID_FORMAT';
  message?: string;
}

export function validateDialNumber(raw: string): DialValidationResult {
  const normalized = sanitizeDialInput(raw).trim();
  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      errorCode: 'EMPTY_NUMBER',
      message: 'Enter a phone number before placing a call.',
    };
  }
  if (isEmergencyNumber(normalized)) {
    return {
      valid: false,
      normalized,
      errorCode: 'EMERGENCY_NUMBER_BLOCKED',
      message: `Emergency number (${normalized}) cannot be relayed over Trrn. Dial directly from native cellular or emergency dialer.`,
    };
  }
  const digitCount = normalized.replace(/[^\d]/g, '').length;
  if (digitCount < 3 || normalized.length > 24) {
    return {
      valid: false,
      normalized,
      errorCode: 'INVALID_FORMAT',
      message: 'Phone number must contain between 3 and 24 dialable characters.',
    };
  }
  return { valid: true, normalized };
}

export function generatePairingPin(randomBytes?: Uint8Array): string {
  if (randomBytes && randomBytes.length >= 4) {
    const val =
      ((randomBytes[0] << 24) | (randomBytes[1] << 16) | (randomBytes[2] << 8) | randomBytes[3]) >>> 0;
    return String(val % 1_000_000).padStart(6, '0');
  }
  const num = Math.floor(Math.random() * 1_000_000);
  return String(num).padStart(6, '0');
}

export function buildPairingUri(payload: PairingPayload): string {
  const params = new URLSearchParams({
    id: payload.deviceId,
    name: payload.deviceName,
    ip: payload.ip,
    port: String(payload.port),
    token: payload.token,
    pin: payload.pin,
    v: String(payload.protocolVersion),
  });
  return `trrn://pair?${params.toString()}`;
}

export function parsePairingUri(
  uri: string,
): { ok: true; payload: PairingPayload } | { ok: false; error: string } {
  try {
    const trimmed = uri.trim();
    if (!trimmed.startsWith('trrn://pair')) {
      return { ok: false, error: 'Unsupported QR scheme. Expected trrn://pair URI.' };
    }
    const queryIdx = trimmed.indexOf('?');
    if (queryIdx === -1) {
      return { ok: false, error: 'Pairing QR payload is missing query parameters.' };
    }
    const params = new URLSearchParams(trimmed.slice(queryIdx + 1));
    const deviceId = params.get('id')?.trim() ?? '';
    const deviceName = params.get('name')?.trim() || 'Trrn Gateway';
    const ip = params.get('ip')?.trim() ?? '';
    const port = Number(params.get('port') ?? TRRN_WS_PORT);
    const token = params.get('token')?.trim() ?? '';
    const pin = params.get('pin')?.trim() ?? '';
    const protocolVersion = Number(params.get('v') ?? TRRN_PROTOCOL_VERSION);

    if (!deviceId || !ip || !token) {
      return { ok: false, error: 'Pairing URI is missing required fields (id, ip, or token).' };
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, error: 'Pairing URI contains an invalid TCP port.' };
    }
    if (!/^\d{6}$/.test(pin)) {
      return { ok: false, error: 'Pairing URI contains an invalid 6-digit PIN.' };
    }

    return {
      ok: true,
      payload: {
        deviceId,
        deviceName,
        ip,
        port,
        token,
        pin,
        protocolVersion,
      },
    };
  } catch {
    return { ok: false, error: 'Malformed pairing URI.' };
  }
}

export function calculateBackoffMs(
  attempt: number,
  baseMs = 1000,
  maxMs = 30000,
  jitterRatio = 0,
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const exp = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
  if (jitterRatio <= 0) return exp;
  const clampedJitter = Math.min(0.5, jitterRatio);
  const delta = exp * clampedJitter;
  return Math.round(exp - delta + Math.random() * (delta * 2));
}

export type DiscoveryResolution =
  | { kind: 'saved'; gateway: DiscoveredGateway; source: 'saved_ip' }
  | { kind: 'auto'; gateway: DiscoveredGateway; source: 'mdns' }
  | { kind: 'picker'; gateways: DiscoveredGateway[]; source: 'mdns' }
  | { kind: 'none'; diagnostic: string };

export function resolveDiscoveryTarget(
  savedIp: string | null,
  mdnsGateways: DiscoveredGateway[],
  allowSavedDirectMatch = true,
): DiscoveryResolution {
  if (savedIp && allowSavedDirectMatch) {
    const matchingSaved = mdnsGateways.find((g) => g.ip === savedIp);
    if (matchingSaved) {
      return { kind: 'saved', gateway: matchingSaved, source: 'saved_ip' };
    }
  }

  if (mdnsGateways.length === 1) {
    return { kind: 'auto', gateway: mdnsGateways[0], source: 'mdns' };
  }

  if (mdnsGateways.length > 1) {
    return { kind: 'picker', gateways: mdnsGateways, source: 'mdns' };
  }

  return {
    kind: 'none',
    diagnostic:
      savedIp
        ? `Saved gateway ${savedIp}:${TRRN_WS_PORT} unreachable and no ${TRRN_MDNS_SERVICE_TYPE} services found on subnet.`
        : `No ${TRRN_MDNS_SERVICE_TYPE} gateways discovered on local Wi-Fi subnet.`,
  };
}

export function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function encodeUdpAudioHeader(
  sequence: number,
  timestampMs: number,
  encrypted: boolean,
): Uint8Array {
  const buf = new Uint8Array(UDP_HEADER_BYTES);
  const view = new DataView(buf.buffer);
  view.setUint16(0, UDP_MAGIC, false);
  view.setUint8(2, TRRN_PROTOCOL_VERSION);
  view.setUint8(3, encrypted ? 0x01 : 0x00);
  view.setUint32(4, sequence >>> 0, false);
  view.setUint32(8, timestampMs >>> 0, false);
  return buf;
}

export function decodeUdpAudioHeader(buf: Uint8Array): {
  valid: boolean;
  version: number;
  encrypted: boolean;
  sequence: number;
  timestampMs: number;
} {
  if (buf.byteLength < UDP_HEADER_BYTES) {
    return { valid: false, version: 0, encrypted: false, sequence: 0, timestampMs: 0 };
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const magic = view.getUint16(0, false);
  const version = view.getUint8(2);
  const flags = view.getUint8(3);
  const sequence = view.getUint32(4, false);
  const timestampMs = view.getUint32(8, false);
  return {
    valid: magic === UDP_MAGIC && version === TRRN_PROTOCOL_VERSION,
    version,
    encrypted: (flags & 0x01) === 0x01,
    sequence,
    timestampMs,
  };
}

export function describeAudioHalStatus(status: AudioHalStatus): {
  canCaptureCall: boolean;
  canInjectTelephony: boolean;
  summary: string;
} {
  switch (status) {
    case 'SUPPORTED':
      return {
        canCaptureCall: true,
        canInjectTelephony: true,
        summary: 'VOICE_CALL / VOICE_DOWNLINK capture and AudioDeviceInfo.TYPE_TELEPHONY sink verified.',
      };
    case 'UNSUPPORTED_TELEPHONY_SINK':
      return {
        canCaptureCall: true,
        canInjectTelephony: false,
        summary:
          'AudioDeviceInfo.TYPE_TELEPHONY output sink not exposed by device audio HAL. Downlink capture works, but uplink injection requires speakerphone/ESP32 HFP fallback or HAL mixer patch.',
      };
    case 'UNSUPPORTED_VOICE_CALL_SOURCE':
      return {
        canCaptureCall: false,
        canInjectTelephony: true,
        summary:
          'MediaRecorder.AudioSource.VOICE_CALL / VOICE_DOWNLINK rejected by audio HAL. Requires Magisk priv-app CAPTURE_AUDIO_OUTPUT or kernel audio mixer routing.',
      };
    case 'NO_ROOT_PRIVILEGE':
      return {
        canCaptureCall: false,
        canInjectTelephony: false,
        summary:
          'Missing privileged permissions (CAPTURE_AUDIO_OUTPUT / MODIFY_AUDIO_ROUTING). Install Magisk priv-app module to enable Gateway cellular audio bridge.',
      };
  }
}

import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  decodeUdpAudioHeader,
  encodeUdpAudioHeader,
  generatePairingPin,
  isEmergencyNumber,
  PCM_BYTES_PER_FRAME,
  PCM_CHANNELS,
  PCM_FRAME_DURATION_MS,
  PCM_SAMPLE_RATE,
  TRRN_PROTOCOL_VERSION,
  TRRN_UDP_PORT,
  TRRN_WS_PORT,
  UDP_HEADER_BYTES,
  type AudioHalStatus,
  type CallState,
  type SignalingMessage,
} from '../src/protocol/trrnProtocol';

export interface MockGatewayOptions {
  wsPort?: number;
  udpPort?: number;
  deviceId?: string;
  deviceName?: string;
  pin?: string;
  token?: string;
  audioHalStatus?: AudioHalStatus;
  callStepDelayMs?: number;
}

export interface RunningMockGateway {
  wsPort: number;
  udpPort: number;
  pin: string;
  token: string;
  close: () => Promise<void>;
}

function deriveKey(token: string): Buffer {
  return crypto.createHash('sha256').update(token, 'utf8').digest();
}

export function encryptUdpFrame(
  pcmPayload: Buffer,
  token: string,
  sequence: number,
  timestampMs: number,
): Buffer {
  const header = Buffer.from(encodeUdpAudioHeader(sequence, timestampMs, true));
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(token), nonce);
  cipher.setAAD(header);
  const encrypted = Buffer.concat([cipher.update(pcmPayload), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([header, nonce, encrypted, tag]);
}

export function decryptUdpFrame(packet: Buffer, token: string): { sequence: number; pcm: Buffer } | null {
  if (packet.length < UDP_HEADER_BYTES + 12 + 16) return null;
  const header = packet.subarray(0, UDP_HEADER_BYTES);
  const parsed = decodeUdpAudioHeader(header);
  if (!parsed.valid) return null;
  if (!parsed.encrypted) {
    return { sequence: parsed.sequence, pcm: packet.subarray(UDP_HEADER_BYTES) };
  }
  const nonce = packet.subarray(UDP_HEADER_BYTES, UDP_HEADER_BYTES + 12);
  const tag = packet.subarray(packet.length - 16);
  const ciphertext = packet.subarray(UDP_HEADER_BYTES + 12, packet.length - 16);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(token), nonce);
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    const pcm = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return { sequence: parsed.sequence, pcm };
  } catch {
    return null;
  }
}

export async function startMockGateway(opts: MockGatewayOptions = {}): Promise<RunningMockGateway> {
  const wsPort = opts.wsPort ?? TRRN_WS_PORT;
  const udpPort = opts.udpPort ?? TRRN_UDP_PORT;
  const deviceId = opts.deviceId ?? 'mock-gw-pixel7';
  const deviceName = opts.deviceName ?? 'Mock Pixel 7 Gateway';
  const pin = opts.pin ?? generatePairingPin();
  const token = opts.token ?? `tok_mock_${crypto.randomBytes(6).toString('hex')}`;
  const audioHalStatus = opts.audioHalStatus ?? 'SUPPORTED';
  const stepDelay = opts.callStepDelayMs ?? 200;

  let callState: CallState = 'IDLE';
  let activeNumber: string | null = null;
  let callTimers: NodeJS.Timeout[] = [];
  let audioTimer: NodeJS.Timeout | null = null;
  let udpSeq = 0;
  let lastTerminalRinfo: dgram.RemoteInfo | null = null;

  const authed = new Set<WebSocket>();
  const wss = new WebSocketServer({ port: wsPort });
  const udp = dgram.createSocket('udp4');

  const sendToAll = (msg: SignalingMessage) => {
    const raw = JSON.stringify(msg);
    for (const client of authed) {
      if (client.readyState === client.OPEN) {
        client.send(raw);
      }
    }
  };

  const stopAudioLoop = () => {
    if (audioTimer) {
      clearInterval(audioTimer);
      audioTimer = null;
    }
  };

  const startAudioLoop = () => {
    stopAudioLoop();
    audioTimer = setInterval(() => {
      if (!lastTerminalRinfo) return;
      // Generate a subtle 440Hz test tone PCM frame (16kHz 16-bit mono, 20ms = 320 samples)
      const pcm = Buffer.alloc(PCM_BYTES_PER_FRAME);
      for (let i = 0; i < 320; i++) {
        const sample = Math.round(Math.sin((2 * Math.PI * 440 * (udpSeq * 320 + i)) / PCM_SAMPLE_RATE) * 1800);
        pcm.writeInt16LE(sample, i * 2);
      }
      const pkt = encryptUdpFrame(pcm, token, ++udpSeq, Date.now() & 0x7fffffff);
      udp.send(pkt, lastTerminalRinfo.port, lastTerminalRinfo.address);
    }, PCM_FRAME_DURATION_MS);
  };

  udp.on('message', (msg, rinfo) => {
    lastTerminalRinfo = rinfo;
    const dec = decryptUdpFrame(msg, token);
    if (dec) {
      // Echo back confirmation frame if active
      if (callState === 'ACTIVE') {
        const reply = encryptUdpFrame(dec.pcm, token, ++udpSeq, Date.now() & 0x7fffffff);
        udp.send(reply, rinfo.port, rinfo.address);
      }
    }
  });

  wss.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        type: 'HELLO',
        protocolVersion: TRRN_PROTOCOL_VERSION,
        deviceId,
        deviceName,
        role: 'gateway',
        timestamp: Date.now(),
      } satisfies SignalingMessage),
    );

    ws.on('message', (data) => {
      let msg: SignalingMessage;
      try {
        msg = JSON.parse(data.toString()) as SignalingMessage;
      } catch {
        return;
      }

      if (msg.type === 'AUTH') {
        if (msg.token === token || msg.pin === pin) {
          authed.add(ws);
          ws.send(
            JSON.stringify({
              type: 'AUTH_OK',
              protocolVersion: TRRN_PROTOCOL_VERSION,
              deviceId,
              sessionToken: token,
              udpPort: actualUdpPort,
            } satisfies SignalingMessage),
          );
          ws.send(
            JSON.stringify({
              type: 'HOST_STATUS',
              status: {
                deviceId,
                deviceName,
                simReady: true,
                simCarrier: 'Mock Carrier LTE',
                rootGranted: true,
                privilegedPermissions: { captureAudioOutput: true, modifyAudioRouting: true },
                audioHalStatus,
                audioDiagnostic: 'Mock Gateway HAL ready.',
                localIp: '127.0.0.1',
                wsPort: actualWsPort,
                udpPort: actualUdpPort,
                mdnsAdvertising: true,
                connectedTerminals: authed.size,
                callState,
                activeNumber,
              },
            } satisfies SignalingMessage),
          );
        } else {
          ws.send(
            JSON.stringify({
              type: 'AUTH_ERROR',
              code: 'INVALID_CREDENTIALS',
              message: 'Invalid PIN or token on Mock Gateway.',
            } satisfies SignalingMessage),
          );
        }
        return;
      }

      if (!authed.has(ws)) {
        ws.send(
          JSON.stringify({
            type: 'ERROR',
            code: 'UNAUTHORIZED',
            message: 'Authenticate before sending commands.',
          } satisfies SignalingMessage),
        );
        return;
      }

      if (msg.type === 'HEARTBEAT') {
        ws.send(
          JSON.stringify({
            type: 'HEARTBEAT',
            deviceId,
            seq: msg.seq,
            timestamp: Date.now(),
          } satisfies SignalingMessage),
        );
        return;
      }

      if (msg.type === 'DIAL') {
        if (isEmergencyNumber(msg.number)) {
          ws.send(
            JSON.stringify({
              type: 'ERROR',
              code: 'EMERGENCY_NUMBER_BLOCKED',
              message: `Emergency number (${msg.number}) blocked on Mock Gateway.`,
            } satisfies SignalingMessage),
          );
          ws.send(
            JSON.stringify({
              type: 'CALL_STATE',
              state: 'FAILED',
              number: msg.number,
              reason: 'EMERGENCY_NUMBER_BLOCKED',
              timestamp: Date.now(),
            } satisfies SignalingMessage),
          );
          return;
        }

        callTimers.forEach(clearTimeout);
        callTimers = [];
        activeNumber = msg.number;
        callState = 'DIALING';
        sendToAll({ type: 'CALL_STATE', state: 'DIALING', number: activeNumber, timestamp: Date.now() });

        callTimers.push(
          setTimeout(() => {
            callState = 'RINGING';
            sendToAll({ type: 'CALL_STATE', state: 'RINGING', number: activeNumber!, timestamp: Date.now() });
          }, stepDelay),
        );

        callTimers.push(
          setTimeout(() => {
            callState = 'ACTIVE';
            sendToAll({ type: 'CALL_STATE', state: 'ACTIVE', number: activeNumber!, timestamp: Date.now() });
            sendToAll({
              type: 'AUDIO_START',
              udpPort: actualUdpPort,
              sampleRate: PCM_SAMPLE_RATE,
              channels: PCM_CHANNELS,
              frameDurationMs: PCM_FRAME_DURATION_MS,
              encrypted: true,
            });
            startAudioLoop();
          }, stepDelay * 2),
        );
      }

      if (msg.type === 'HANGUP') {
        callTimers.forEach(clearTimeout);
        callTimers = [];
        stopAudioLoop();
        const endedNumber = activeNumber ?? '';
        callState = 'ENDED';
        activeNumber = null;
        sendToAll({ type: 'AUDIO_STOP', reason: 'HANGUP' });
        sendToAll({ type: 'CALL_STATE', state: 'ENDED', number: endedNumber, timestamp: Date.now() });
        callState = 'IDLE';
      }
    });

    ws.on('close', () => {
      authed.delete(ws);
    });
  });

  await new Promise<void>((resolve) => wss.once('listening', resolve));
  await new Promise<void>((resolve) => udp.bind(udpPort, '127.0.0.1', resolve));

  const wsAddress = wss.address();
  const actualWsPort = typeof wsAddress === 'object' && wsAddress ? wsAddress.port : wsPort;
  const actualUdpPort = udp.address().port;

  return {
    wsPort: actualWsPort,
    udpPort: actualUdpPort,
    pin,
    token,
    close: async () => {
      callTimers.forEach(clearTimeout);
      stopAudioLoop();
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => udp.close(() => resolve()));
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startMockGateway().then((gw) => {
    console.log(`Mock Trrn Gateway listening on ws://127.0.0.1:${gw.wsPort} and udp://127.0.0.1:${gw.udpPort}`);
    console.log(`Pairing PIN: ${gw.pin} | Token: ${gw.token}`);
  });
}

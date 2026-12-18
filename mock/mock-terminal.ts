import dgram from 'node:dgram';
import { WebSocket } from 'ws';
import {
  isEmergencyNumber,
  PCM_BYTES_PER_FRAME,
  TRRN_PROTOCOL_VERSION,
  TRRN_WS_PORT,
  type CallState,
  type SignalingMessage,
} from '../src/protocol/trrnProtocol';
import { decryptUdpFrame, encryptUdpFrame } from './mock-gateway';

export interface MockTerminalSession {
  dial: (number: string) => { accepted: boolean; error?: string };
  hangup: () => void;
  sendTestPcmFrame: () => void;
  getReceivedPcmFrames: () => number;
  getCallStates: () => CallState[];
  close: () => Promise<void>;
}

export async function connectMockTerminal(opts: {
  host?: string;
  port?: number;
  pin?: string;
  token?: string;
}): Promise<MockTerminalSession> {
  const host = opts.host ?? '127.0.0.1';
  const port = opts.port ?? TRRN_WS_PORT;
  const deviceId = 'mock-terminal-twoyi';
  const ws = new WebSocket(`ws://${host}:${port}`);
  const udp = dgram.createSocket('udp4');

  let sessionToken = opts.token ?? '';
  let udpPort = 47804;
  let receivedFrames = 0;
  let seq = 0;
  const callStates: CallState[] = [];

  await new Promise<void>((resolve, reject) => {
    ws.once('error', reject);
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as SignalingMessage;
      if (msg.type === 'HELLO') {
        ws.send(
          JSON.stringify({
            type: 'AUTH',
            protocolVersion: TRRN_PROTOCOL_VERSION,
            deviceId,
            pin: opts.pin,
            token: opts.token,
          } satisfies SignalingMessage),
        );
      } else if (msg.type === 'AUTH_OK') {
        sessionToken = msg.sessionToken;
        udpPort = msg.udpPort;
        resolve();
      } else if (msg.type === 'AUTH_ERROR') {
        reject(new Error(msg.message));
      } else if (msg.type === 'CALL_STATE') {
        callStates.push(msg.state);
      }
    });
  });

  await new Promise<void>((resolve) => udp.bind(0, '127.0.0.1', resolve));

  udp.on('message', (packet) => {
    if (!sessionToken) return;
    const dec = decryptUdpFrame(packet, sessionToken);
    if (dec && dec.pcm.length === PCM_BYTES_PER_FRAME) {
      receivedFrames++;
    }
  });

  return {
    dial(number: string) {
      if (isEmergencyNumber(number)) {
        return { accepted: false, error: `Emergency number (${number}) blocked on Terminal.` };
      }
      ws.send(
        JSON.stringify({
          type: 'DIAL',
          deviceId,
          number,
          requestId: 'req-1',
        } satisfies SignalingMessage),
      );
      return { accepted: true };
    },
    hangup() {
      ws.send(JSON.stringify({ type: 'HANGUP', deviceId } satisfies SignalingMessage));
    },
    sendTestPcmFrame() {
      const pcm = Buffer.alloc(PCM_BYTES_PER_FRAME, 0x2a);
      const pkt = encryptUdpFrame(pcm, sessionToken, ++seq, Date.now() & 0x7fffffff);
      udp.send(pkt, udpPort, host);
    },
    getReceivedPcmFrames: () => receivedFrames,
    getCallStates: () => [...callStates],
    close: async () => {
      ws.close();
      await new Promise<void>((resolve) => udp.close(() => resolve()));
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const pin = process.argv[2];
  if (!pin) {
    console.error('Usage: npx tsx mock/mock-terminal.ts <6-digit-pin>');
    process.exit(1);
  }
  connectMockTerminal({ pin }).then(async (term) => {
    console.log('Mock Terminal connected. Dialing +14155550199...');
    term.dial('+14155550199');
    setTimeout(() => term.sendTestPcmFrame(), 500);
    setTimeout(async () => {
      term.hangup();
      console.log('Observed call states:', term.getCallStates());
      console.log('Received encrypted UDP PCM frames:', term.getReceivedPcmFrames());
      await term.close();
      process.exit(0);
    }, 1500);
  });
}

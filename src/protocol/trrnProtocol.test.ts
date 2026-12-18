import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPairingUri,
  calculateBackoffMs,
  decodeUdpAudioHeader,
  describeAudioHalStatus,
  encodeUdpAudioHeader,
  formatCallDuration,
  generatePairingPin,
  isEmergencyNumber,
  isUssdCode,
  parsePairingUri,
  resolveDiscoveryTarget,
  TRRN_PROTOCOL_VERSION,
  TRRN_UDP_PORT,
  TRRN_WS_PORT,
  validateDialNumber,
  type DiscoveredGateway,
} from './trrnProtocol';

test('emergency numbers are blocked across formats', () => {
  assert.equal(isEmergencyNumber('911'), true);
  assert.equal(isEmergencyNumber('9-1-1'), true);
  assert.equal(isEmergencyNumber('112'), true);
  assert.equal(isEmergencyNumber('+112'), true);
  assert.equal(isEmergencyNumber('999'), true);
  assert.equal(isEmergencyNumber('000'), true);
  assert.equal(isEmergencyNumber('110'), true);
  assert.equal(isEmergencyNumber('119'), true);
  assert.equal(isEmergencyNumber('5551234'), false);
  assert.equal(isEmergencyNumber('+14155550199'), false);

  const blocked = validateDialNumber('911');
  assert.equal(blocked.valid, false);
  assert.equal(blocked.errorCode, 'EMERGENCY_NUMBER_BLOCKED');

  const ok = validateDialNumber('+1 (415) 555-0199');
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, '+14155550199');
});

test('pairing URI builds and parses accurately', () => {
  const pin = generatePairingPin(new Uint8Array([0x01, 0x23, 0x45, 0x67]));
  assert.match(pin, /^\d{6}$/);

  const uri = buildPairingUri({
    deviceId: 'gw-pixel7-01',
    deviceName: 'Pixel 7 Gateway',
    ip: '192.168.1.42',
    port: TRRN_WS_PORT,
    token: 'tok_abc123',
    pin,
    protocolVersion: TRRN_PROTOCOL_VERSION,
  });

  const parsed = parsePairingUri(uri);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.payload.deviceId, 'gw-pixel7-01');
    assert.equal(parsed.payload.ip, '192.168.1.42');
    assert.equal(parsed.payload.port, 47800);
    assert.equal(parsed.payload.token, 'tok_abc123');
    assert.equal(parsed.payload.pin, pin);
  }

  const bad = parsePairingUri('https://example.com');
  assert.equal(bad.ok, false);
});

test('discovery resolves saved IP first, then auto-picks single or returns picker for multiple', () => {
  const gw1: DiscoveredGateway = {
    deviceId: 'gw-1',
    deviceName: 'Pixel 7 SIM',
    ip: '192.168.1.42',
    port: TRRN_WS_PORT,
    udpPort: TRRN_UDP_PORT,
    protocolVersion: 1,
    simCarrier: 'T-Mobile',
    signalStrengthDbm: -82,
    audioHalStatus: 'SUPPORTED',
  };
  const gw2: DiscoveredGateway = {
    ...gw1,
    deviceId: 'gw-2',
    deviceName: 'OnePlus 9 SIM',
    ip: '192.168.1.88',
  };

  const saved = resolveDiscoveryTarget('192.168.1.88', [gw1, gw2]);
  assert.equal(saved.kind, 'saved');
  if (saved.kind === 'saved') {
    assert.equal(saved.gateway.deviceId, 'gw-2');
  }

  const picker = resolveDiscoveryTarget(null, [gw1, gw2]);
  assert.equal(picker.kind, 'picker');

  const auto = resolveDiscoveryTarget(null, [gw1]);
  assert.equal(auto.kind, 'auto');

  const none = resolveDiscoveryTarget('192.168.1.99', []);
  assert.equal(none.kind, 'none');
});

test('exponential backoff scales deterministically and caps at maxMs', () => {
  assert.equal(calculateBackoffMs(0, 1000, 30000, 0), 1000);
  assert.equal(calculateBackoffMs(1, 1000, 30000, 0), 2000);
  assert.equal(calculateBackoffMs(2, 1000, 30000, 0), 4000);
  assert.equal(calculateBackoffMs(5, 1000, 30000, 0), 30000);
  assert.equal(calculateBackoffMs(9, 1000, 30000, 0), 30000);
});

test('UDP audio header encodes and decodes binary fields', () => {
  const header = encodeUdpAudioHeader(42, 1234567, true);
  const decoded = decodeUdpAudioHeader(header);
  assert.equal(decoded.valid, true);
  assert.equal(decoded.version, TRRN_PROTOCOL_VERSION);
  assert.equal(decoded.encrypted, true);
  assert.equal(decoded.sequence, 42);
  assert.equal(decoded.timestampMs, 1234567);
});

test('call duration formatter and HAL diagnostics behave as expected', () => {
  assert.equal(formatCallDuration(0), '00:00');
  assert.equal(formatCallDuration(65), '01:05');
  const diag = describeAudioHalStatus('UNSUPPORTED_TELEPHONY_SINK');
  assert.equal(diag.canCaptureCall, true);
  assert.equal(diag.canInjectTelephony, false);
});

test('USSD code detection distinguishes carrier codes from regular phone numbers', () => {
  assert.equal(isUssdCode('*123#'), true);
  assert.equal(isUssdCode('*#06#'), true);
  assert.equal(isUssdCode('*100*1#'), true);
  assert.equal(isUssdCode('#31#'), true);
  assert.equal(isUssdCode('+14155550199'), false);
  assert.equal(isUssdCode('911'), false);
  assert.equal(isUssdCode('*1'), false);
});

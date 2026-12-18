import test from 'node:test';
import assert from 'node:assert/strict';
import { startMockGateway } from './mock-gateway';
import { connectMockTerminal } from './mock-terminal';

test('mock gateway and mock terminal complete auth, dial, encrypted UDP PCM exchange, emergency block, and hangup', async () => {
  const gw = await startMockGateway({ wsPort: 0, udpPort: 0, callStepDelayMs: 60 });
  const term = await connectMockTerminal({
    host: '127.0.0.1',
    port: gw.wsPort,
    pin: gw.pin,
  });

  try {
    // 1. Emergency number blocked on Terminal
    const emergencyResult = term.dial('911');
    assert.equal(emergencyResult.accepted, false);

    // 2. Normal dial -> DIALING -> RINGING -> ACTIVE
    const dialResult = term.dial('+14155550199');
    assert.equal(dialResult.accepted, true);

    await new Promise((r) => setTimeout(r, 220));
    term.sendTestPcmFrame();
    await new Promise((r) => setTimeout(r, 120));

    const statesBeforeHangup = term.getCallStates();
    assert.deepEqual(statesBeforeHangup, ['DIALING', 'RINGING', 'ACTIVE']);
    assert.ok(term.getReceivedPcmFrames() >= 1, 'Expected at least 1 encrypted 16kHz PCM UDP frame');

    // 3. Hangup -> ENDED
    term.hangup();
    await new Promise((r) => setTimeout(r, 80));
    const statesAfterHangup = term.getCallStates();
    assert.equal(statesAfterHangup[statesAfterHangup.length - 1], 'ENDED');
  } finally {
    await term.close();
    await gw.close();
  }
});

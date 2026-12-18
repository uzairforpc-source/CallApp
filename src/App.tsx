import { RotateCcw, WifiOff, Wifi, ShieldAlert, PhoneCall, Wrench } from 'lucide-react';
import { GatewayPanel } from './components/GatewayPanel';
import { ProjectDocsView } from './components/ProjectDocsView';
import { RoleSelectionView } from './components/RoleSelectionView';
import { TerminalPhone } from './components/TerminalPhone';
import { useTrrnSimulator } from './state/useTrrnSimulator';

export default function App() {
  const sim = useTrrnSimulator();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
          <button
            type="button"
            onClick={() => sim.setView('onboarding')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 hover:text-slate-700"
          >
            Simple Call
          </button>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => sim.setView('lab')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                sim.view === 'lab' ? 'text-slate-900 underline decoration-emerald-600 decoration-2 underline-offset-8' : ''
              }`}
            >
              Two Phones Together
            </button>
            <button
              type="button"
              onClick={() => sim.setView('gateway')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                sim.view === 'gateway' ? 'text-slate-900 underline decoration-emerald-600 decoration-2 underline-offset-8' : ''
              }`}
            >
              Actual Phone
            </button>
            <button
              type="button"
              onClick={() => sim.setView('terminal')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                sim.view === 'terminal' ? 'text-slate-900 underline decoration-emerald-600 decoration-2 underline-offset-8' : ''
              }`}
            >
              Actor Phone
            </button>
            <button
              type="button"
              onClick={() => sim.setView('docs')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                sim.view === 'docs' ? 'text-slate-900 underline decoration-emerald-600 decoration-2 underline-offset-8' : ''
              }`}
            >
              Setup &amp; APK
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={sim.resetOnboarding}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Switch Role</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex items-center gap-2 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2 md:hidden">
        {(
          [
            ['lab', 'Both Phones'],
            ['gateway', 'Actual'],
            ['terminal', 'Actor'],
            ['docs', 'APK'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => sim.setView(key)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              sim.view === key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <main>
        {sim.view === 'onboarding' && (
          <RoleSelectionView
            onSelectRole={sim.selectRole}
            onOpenLab={() => sim.setView('lab')}
          />
        )}

        {sim.view === 'docs' && <ProjectDocsView />}

        {(sim.view === 'lab' || sim.view === 'gateway' || sim.view === 'terminal') && (
          <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
              <div className="text-xs text-slate-600">
                <span className="font-semibold text-slate-900">Quick Tests:</span>{' '}
                <span>Try Wi-Fi or Hotspot, missing setup checks, and placing a call.</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {sim.gatewayOnline ? (
                  <button
                    type="button"
                    onClick={sim.simulateNetworkDrop}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <WifiOff className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                    <span>Drop Connection</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={sim.restoreGatewayOnline}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
                  >
                    <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Restore Connection</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    sim.switchNetworkMode(sim.networkMode === 'Wi-Fi' ? 'Hotspot' : 'Wi-Fi')
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Wifi className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                  <span>Network: {sim.networkMode}</span>
                </button>

                <button
                  type="button"
                  onClick={() => sim.toggleActualCheckOk('root')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Wrench className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                  <span>Toggle Unrooted Test</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    sim.setTerminalTab('keypad');
                    sim.setDialInput('911');
                    sim.dialNumber('911');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <ShieldAlert className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
                  <span>Test 911 Block</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (!sim.isBound) {
                      sim.submitPasscode(sim.gatewayPin);
                    }
                    sim.setTerminalTab('keypad');
                    sim.setDialInput('+14155550199');
                    sim.dialNumber('+14155550199');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <PhoneCall className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  <span>Place Test Call</span>
                </button>

                <button
                  type="button"
                  onClick={sim.simulateIncomingCall}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <PhoneCall className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                  <span>Test Incoming Call</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (!sim.isBound) {
                      sim.submitPasscode(sim.gatewayPin);
                    }
                    sim.setTerminalTab('keypad');
                    sim.setDialInput('*123#');
                    sim.dialNumber('*123#');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <span>Test USSD (*123#)</span>
                </button>
              </div>
            </div>

            {sim.noticeBanner && (
              <div
                role="status"
                className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900"
              >
                <span>{sim.noticeBanner}</span>
                <button
                  type="button"
                  onClick={sim.dismissNotice}
                  className="font-medium text-emerald-700 hover:underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            {sim.view === 'gateway' && (
              <div className="mx-auto max-w-4xl">
                <GatewayPanel
                  gatewayOnline={sim.gatewayOnline}
                  onToggleGatewayOnline={(online) =>
                    online ? sim.restoreGatewayOnline() : sim.simulateNetworkDrop()
                  }
                  networkMode={sim.networkMode}
                  onSwitchNetworkMode={sim.switchNetworkMode}
                  isBound={sim.isBound}
                  gatewayPin={sim.gatewayPin}
                  simSlots={sim.simSlots}
                  actualChecks={sim.actualChecks}
                  allChecksReady={sim.allChecksReady}
                  actualNote={sim.actualNote}
                  connectedTerminals={sim.connectionStatus === 'CONNECTED' ? 1 : 0}
                  callState={sim.callState}
                  activeNumber={sim.activeNumber}
                  gatewayLogs={sim.gatewayLogs}
                  onFixCheck={sim.fixActualCheck}
                  onToggleCheckForTest={sim.toggleActualCheckOk}
                  onRefreshChecks={sim.refreshActualChecks}
                  onUnpairPhones={sim.unpairPhones}
                  onSimulateSms={sim.simulateIncomingSms}
                  onHangup={() => sim.hangupCall('actual')}
                  onSwitchRole={sim.resetOnboarding}
                />
              </div>
            )}

            {sim.view === 'terminal' && (
              <div className="flex justify-center py-2">
                <TerminalPhone
                  isBound={sim.isBound}
                  networkMode={sim.networkMode}
                  simSlots={sim.simSlots}
                  selectedSimSlot={sim.selectedSimSlot}
                  onSelectSim={sim.selectSimSlot}
                  dialInput={sim.dialInput}
                  onChangeDialInput={sim.setDialInput}
                  terminalTab={sim.terminalTab}
                  onChangeTab={sim.setTerminalTab}
                  connectionStatus={sim.connectionStatus}
                  statusDetail={sim.statusDetail}
                  errorBanner={sim.terminalError}
                  onDismissError={() => sim.setTerminalError(null)}
                  callState={sim.callState}
                  callDirection={sim.callDirection}
                  activeNumber={sim.activeNumber}
                  callDurationSec={sim.callDurationSec}
                  ussdSession={sim.ussdSession}
                  onDismissUssd={sim.dismissUssd}
                  missedCallsCount={sim.missedCallsCount}
                  onClearMissedBadge={sim.clearMissedBadge}
                  unreadMessagesCount={sim.unreadMessagesCount}
                  onClearUnreadBadge={sim.clearUnreadBadge}
                  bluetoothWakeEnabled={sim.bluetoothWakeEnabled}
                  onToggleBluetoothWake={sim.setBluetoothWakeEnabled}
                  muted={sim.muted}
                  onToggleMute={() => sim.setMuted(!sim.muted)}
                  speakerOn={sim.speakerOn}
                  onToggleSpeaker={() => sim.setSpeakerOn(!sim.speakerOn)}
                  aecEnabled={sim.aecEnabled}
                  onToggleAec={sim.setAecEnabled}
                  remoteHostAddress={sim.remoteHostAddress}
                  onSaveRemoteHost={sim.saveRemoteHostAddress}
                  recents={sim.recents}
                  contacts={sim.contacts}
                  contactStatusNote={sim.contactStatusNote}
                  getContactName={sim.getContactName}
                  onAddContact={sim.addContact}
                  onImportVcfText={sim.importContactsFromVcfText}
                  onSyncActualContacts={sim.syncContactsFromActual}
                  smsMessages={sim.smsMessages}
                  onSendSms={sim.sendSms}
                  onRetrySms={sim.retrySms}
                  onDial={sim.dialNumber}
                  onAnswerIncoming={sim.answerIncomingCall}
                  onRejectIncoming={sim.rejectIncomingCall}
                  onHangup={() => sim.hangupCall('actor')}
                  onSubmitPasscode={sim.submitPasscode}
                  onSearchAgain={sim.searchForActualPhone}
                  onUnpairPhones={sim.unpairPhones}
                  onSwitchRole={sim.resetOnboarding}
                />
              </div>
            )}

            {sim.view === 'lab' && (
              <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
                <div className="min-w-0 space-y-6">
                  <GatewayPanel
                    gatewayOnline={sim.gatewayOnline}
                    onToggleGatewayOnline={(online) =>
                      online ? sim.restoreGatewayOnline() : sim.simulateNetworkDrop()
                    }
                    networkMode={sim.networkMode}
                    onSwitchNetworkMode={sim.switchNetworkMode}
                    isBound={sim.isBound}
                    gatewayPin={sim.gatewayPin}
                    simSlots={sim.simSlots}
                    actualChecks={sim.actualChecks}
                    allChecksReady={sim.allChecksReady}
                    actualNote={sim.actualNote}
                    connectedTerminals={sim.connectionStatus === 'CONNECTED' ? 1 : 0}
                    callState={sim.callState}
                    activeNumber={sim.activeNumber}
                    gatewayLogs={sim.gatewayLogs}
                    onFixCheck={sim.fixActualCheck}
                    onToggleCheckForTest={sim.toggleActualCheckOk}
                    onRefreshChecks={sim.refreshActualChecks}
                    onUnpairPhones={sim.unpairPhones}
                    onSimulateSms={sim.simulateIncomingSms}
                    onHangup={() => sim.hangupCall('actual')}
                    onSwitchRole={sim.resetOnboarding}
                  />
                </div>

                <div className="min-w-0 lg:sticky lg:top-6">
                  <TerminalPhone
                    isBound={sim.isBound}
                    networkMode={sim.networkMode}
                    simSlots={sim.simSlots}
                    selectedSimSlot={sim.selectedSimSlot}
                    onSelectSim={sim.selectSimSlot}
                    dialInput={sim.dialInput}
                    onChangeDialInput={sim.setDialInput}
                    terminalTab={sim.terminalTab}
                    onChangeTab={sim.setTerminalTab}
                    connectionStatus={sim.connectionStatus}
                    statusDetail={sim.statusDetail}
                    errorBanner={sim.terminalError}
                    onDismissError={() => sim.setTerminalError(null)}
                    callState={sim.callState}
                    callDirection={sim.callDirection}
                    activeNumber={sim.activeNumber}
                    callDurationSec={sim.callDurationSec}
                    ussdSession={sim.ussdSession}
                    onDismissUssd={sim.dismissUssd}
                    missedCallsCount={sim.missedCallsCount}
                    onClearMissedBadge={sim.clearMissedBadge}
                    unreadMessagesCount={sim.unreadMessagesCount}
                    onClearUnreadBadge={sim.clearUnreadBadge}
                    bluetoothWakeEnabled={sim.bluetoothWakeEnabled}
                    onToggleBluetoothWake={sim.setBluetoothWakeEnabled}
                    muted={sim.muted}
                    onToggleMute={() => sim.setMuted(!sim.muted)}
                    speakerOn={sim.speakerOn}
                    onToggleSpeaker={() => sim.setSpeakerOn(!sim.speakerOn)}
                    aecEnabled={sim.aecEnabled}
                    onToggleAec={sim.setAecEnabled}
                    remoteHostAddress={sim.remoteHostAddress}
                    onSaveRemoteHost={sim.saveRemoteHostAddress}
                    recents={sim.recents}
                    contacts={sim.contacts}
                    contactStatusNote={sim.contactStatusNote}
                    getContactName={sim.getContactName}
                    onAddContact={sim.addContact}
                    onImportVcfText={sim.importContactsFromVcfText}
                    onSyncActualContacts={sim.syncContactsFromActual}
                    smsMessages={sim.smsMessages}
                    onSendSms={sim.sendSms}
                    onRetrySms={sim.retrySms}
                    onDial={sim.dialNumber}
                    onAnswerIncoming={sim.answerIncomingCall}
                    onRejectIncoming={sim.rejectIncomingCall}
                    onHangup={() => sim.hangupCall('actor')}
                    onSubmitPasscode={sim.submitPasscode}
                    onSearchAgain={sim.searchForActualPhone}
                    onUnpairPhones={sim.unpairPhones}
                    onSwitchRole={sim.resetOnboarding}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

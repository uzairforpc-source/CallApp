package com.trrn.relay.gateway

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.database.ContentObserver
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Binder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.provider.CallLog
import android.provider.Telephony
import android.telecom.TelecomManager
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import androidx.core.app.NotificationCompat
import com.trrn.relay.R
import com.trrn.relay.data.AppPreferences
import com.trrn.relay.protocol.CallState
import com.trrn.relay.protocol.EmergencyGuard
import com.trrn.relay.protocol.PairingPayload
import com.trrn.relay.protocol.SignalingEnvelope
import com.trrn.relay.protocol.SimSlotInfo
import com.trrn.relay.protocol.SmsMessageEntry
import com.trrn.relay.protocol.TrrnConstants
import com.trrn.relay.protocol.TrrnJson
import com.trrn.relay.protocol.UdpAudioCipher
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.java_websocket.WebSocket
import org.java_websocket.framing.Framedata
import org.java_websocket.handshake.ClientHandshake
import org.java_websocket.server.WebSocketServer
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

data class GatewayDashboardState(
    val running: Boolean = false,
    val localIp: String = "0.0.0.0",
    val deviceId: String = "",
    val pairingPin: String = "000000",
    val authToken: String = "",
    val pairingUri: String = "",
    val isBoundToActor: Boolean = false,
    val simReady: Boolean = false,
    val simCarrier: String = "No SIM",
    val simSlots: List<SimSlotInfo> = emptyList(),
    val activeSimSlot: Int = 0,
    val rootGranted: Boolean = false,
    val captureAudioOutput: Boolean = false,
    val modifyAudioRouting: Boolean = false,
    val audioHalStatus: String = "UNKNOWN",
    val audioDiagnostic: String = "",
    val mdnsAdvertising: Boolean = false,
    val connectedTerminals: Int = 0,
    val callState: CallState = CallState.IDLE,
    val activeNumber: String? = null,
    val checklist: List<SetupCheckItem> = emptyList(),
    val statusNote: String? = null,
    val activeUssdCode: String? = null,
    val activeUssdMessage: String? = null,
    val muteActualHardware: Boolean = true,
    val virtualHeadphoneEnabled: Boolean = true,
    val muteAndroidMicDuringRelay: Boolean = false,
    val virtualHeadphoneActive: Boolean = false,
    val audioRouteNote: String = "Normal phone audio",
    val autoNetworkRecoveryEnabled: Boolean = true,
    val lastSharedWifiSsid: String? = null,
    val sharedWifiSsids: List<String> = emptyList(),
    val hotspotSsid: String = "",
    val hotspotPassword: String = "",
    val networkStatusNote: String = "Auto Wi-Fi/Hotspot ready",
    val diagnosticsLog: List<String> = emptyList()
)

class GatewayForegroundService : Service() {
    private val binder = LocalBinder()
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var prefs: AppPreferences
    private lateinit var audioBridge: GatewayAudioBridge
    private lateinit var virtualAudioRouter: VirtualAudioRouter

    private var wsServer: TrrnWebSocketServer? = null
    private var udpSocket: DatagramSocket? = null
    private var udpCipher: UdpAudioCipher? = null
    private var nsdManager: NsdManager? = null
    private var registrationListener: NsdManager.RegistrationListener? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var simPollJob: Job? = null
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var smartNetworkManager: SmartNetworkManager? = null
    private var disconnectCleanupJob: Job? = null
    private var dialerRestoreJob: Job? = null
    private val dialerStateEpoch = AtomicInteger(0)
    @Volatile private var lastDialerReconcileAttemptMs: Long = 0L
    private var smsObserver: ContentObserver? = null
    private var callLogObserver: ContentObserver? = null
    private var smsSyncJob: Job? = null
    private var callLogSyncJob: Job? = null
    private var incomingAckJob: Job? = null
    @Volatile private var pendingIncomingAckId: String? = null
    @Volatile private var incomingAckReceived: Boolean = false
    @Volatile private var fallbackRingtone: Ringtone? = null
    private var ussdTimeoutJob: Job? = null
    private var discoveryBeaconJob: Job? = null
    @Volatile private var activeUssdRequestId: String? = null
    private val cancelledUssdRequestIds = ConcurrentHashMap.newKeySet<String>()
    @Volatile private var lastCallEndedAtMs: Long = 0L

    private val authenticatedClients = ConcurrentHashMap<WebSocket, String>()
    private val pendingRoles = ConcurrentHashMap<WebSocket, String>()
    private val clientRoles = ConcurrentHashMap<WebSocket, String>()
    private val clientLastSeenMs = ConcurrentHashMap<WebSocket, Long>()
    private val clientSyncJobs = ConcurrentHashMap<WebSocket, Job>()
    private var clientWatchdogJob: Job? = null
    private var lastTerminalUdpAddress: InetSocketAddress? = null
    private val udpSequence = AtomicInteger(0)

    private fun hasCallClientConnected(): Boolean =
        authenticatedClients.keys.any { clientRoles[it] != "messages" }

    private val _state = MutableStateFlow(GatewayDashboardState())
    val state: StateFlow<GatewayDashboardState> = _state.asStateFlow()

    inner class LocalBinder : Binder() {
        fun getService(): GatewayForegroundService = this@GatewayForegroundService
    }

    override fun onBind(intent: Intent?): IBinder = binder

    override fun onCreate() {
        super.onCreate()
        prefs = AppPreferences(this)
        audioBridge = GatewayAudioBridge(this) { msg -> appendLog(msg) }
        virtualAudioRouter = VirtualAudioRouter(this) { msg -> appendLog(msg) }
        TelecomStateRegistry.onEarlyCallAudioGuard = {
            if (hasCallClientConnected()) {
                val isIncoming = TelecomStateRegistry.callDirection.value == "in"
                engageSilentRelayAudioMode(silenceIncomingRing = isIncoming)
                if (!isIncoming || TelecomStateRegistry.callState.value == CallState.ACTIVE) {
                    ensureRelayAudioStarted()
                }
            }
        }
        TelecomStateRegistry.onAudioRouteLeakDetected = { route ->
            if (hasCallClientConnected() && prefs.isMuteActualHardwareDuringCall()) {
                virtualAudioRouter.enforceRouteGuard(
                    serviceScope,
                    muteHardware = true,
                    keepUplinkUnmuted = true,
                    muteAndroidMic = prefs.isMuteAndroidMicDuringRelay()
                )
                val label = if (route == 8) "SPEAKER" else "EARPIECE"
                appendLog("Re-locked audio silence after ROM switched route to $label.")
            }
        }
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = buildNotification("Ready for Actor calls")
        startForegroundSafe(notification)

        if (!_state.value.running) {
            startGateway()
        } else {
            refreshChecklist()
        }
        return START_STICKY
    }

    private fun startForegroundSafe(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val hasMic = androidx.core.content.ContextCompat.checkSelfPermission(
                this,
                android.Manifest.permission.RECORD_AUDIO
            ) == android.content.pm.PackageManager.PERMISSION_GRANTED
            val primaryType = if (hasMic) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
            }
            val started = runCatching {
                startForeground(NOTIFICATION_ID, notification, primaryType)
            }.isSuccess
            if (!started) {
                runCatching {
                    startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL)
                }.onFailure {
                    runCatching { startForeground(NOTIFICATION_ID, notification) }
                }
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL)
            }.onFailure {
                runCatching { startForeground(NOTIFICATION_ID, notification) }
            }
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    fun refreshChecklist(forceRootRecheck: Boolean = false) {
        serviceScope.launch {
            val checks = ActualChecklistHelper.runChecks(this@GatewayForegroundService, forceRootRecheck = forceRootRecheck)
            val halReport = audioBridge.inspectCapabilities()
            val slots = SimStatusHelper.readSimSlots(this@GatewayForegroundService)
            val primary = slots.firstOrNull { it.ready } ?: slots.firstOrNull()
            _state.value = _state.value.copy(
                checklist = checks,
                simReady = slots.any { it.ready },
                simCarrier = primary?.carrier ?: "No SIM",
                simSlots = slots,
                rootGranted = checks.firstOrNull { it.id == "root" }?.ok == true,
                captureAudioOutput = halReport.hasCaptureAudioOutput,
                modifyAudioRouting = halReport.hasModifyAudioRouting,
                audioHalStatus = halReport.halStatus.name,
                audioDiagnostic = halReport.diagnosticMessage
            )
            broadcastHostStatus()
        }
    }

    fun setStatusNote(note: String?) {
        _state.value = _state.value.copy(statusNote = note)
    }

    fun setMuteActualHardware(enabled: Boolean) {
        prefs.setMuteActualHardwareDuringCall(enabled)
        _state.value = _state.value.copy(muteActualHardware = enabled)
        if (!enabled) {
            virtualAudioRouter.restore(serviceScope)
            _state.value = _state.value.copy(
                virtualHeadphoneActive = false,
                audioRouteNote = "Normal phone audio"
            )
        }
    }

    fun setVirtualHeadphoneEnabled(enabled: Boolean) {
        prefs.setVirtualHeadphoneEnabled(enabled)
        _state.value = _state.value.copy(virtualHeadphoneEnabled = enabled)
        if (!enabled && virtualAudioRouter.isVirtualPlugActive()) {
            virtualAudioRouter.restore(serviceScope)
            _state.value = _state.value.copy(
                virtualHeadphoneActive = false,
                audioRouteNote = virtualAudioRouter.lastRouteNote
            )
        }
    }

    fun setMuteAndroidMicDuringRelay(enabled: Boolean) {
        prefs.setMuteAndroidMicDuringRelay(enabled)
        _state.value = _state.value.copy(muteAndroidMicDuringRelay = enabled)
        if (hasCallClientConnected() && TelecomStateRegistry.callState.value == CallState.ACTIVE) {
            engageSilentRelayAudioMode(silenceIncomingRing = false)
        }
        appendLog(
            if (enabled) "Android room mic mute enabled (disable if caller cannot hear iPhone voice)."
            else "Android room mic left open so modem TX never mutes iPhone voice."
        )
    }

    fun setAutoNetworkRecoveryEnabled(enabled: Boolean) {
        prefs.setAutoNetworkRecoveryEnabled(enabled)
        _state.value = _state.value.copy(
            autoNetworkRecoveryEnabled = enabled,
            networkStatusNote = if (enabled) "Simple Wi-Fi / Hotspot active" else "Auto Wi-Fi / Hotspot paused"
        )
    }

    fun saveHotspotConfig(ssid: String, password: String) {
        val cleanSsid = ssid.trim()
        val cleanPass = password.trim()
        if (cleanSsid.isNotEmpty()) {
            prefs.setHotspotSsid(cleanSsid)
        }
        prefs.setHotspotPassword(cleanPass)
        _state.value = _state.value.copy(
            hotspotSsid = prefs.getHotspotSsid(),
            hotspotPassword = prefs.getHotspotPassword(),
            statusNote = "Saved fallback Hotspot settings (${prefs.getHotspotSsid()})."
        )
        appendLog("Updated fallback Hotspot config: ${prefs.getHotspotSsid()}")
    }

    fun hangupActiveCall() {
        lastCallEndedAtMs = System.currentTimeMillis()
        TelecomStateRegistry.hangupActiveCall(this)
        appendLog("Call ended from Actual phone.")
    }

    fun dismissActiveUssd() {
        val reqId = activeUssdRequestId
        if (!reqId.isNullOrBlank()) {
            cancelledUssdRequestIds.add(reqId)
        }
        ussdTimeoutJob?.cancel()
        ussdTimeoutJob = null
        activeUssdRequestId = null
        _state.value = _state.value.copy(activeUssdCode = null, activeUssdMessage = null)
        appendLog("USSD hidden on Actual phone (late carrier result will be ignored).")
    }

    fun resetPairingAndPasscode() {
        smartNetworkManager?.stop()
        disconnectCleanupJob?.cancel()
        dialerRestoreJob?.cancel()
        authenticatedClients.keys.forEach { runCatching { it.close() } }
        authenticatedClients.clear()
        pendingRoles.clear()
        clientRoles.clear()
        clientLastSeenMs.clear()
        restoreNormalAudioMode()
        TelecomStateRegistry.isActorConnected = false
        syncDefaultDialerImmediate("pairing reset")
        val (newToken, newCode) = prefs.resetGatewayBinding()
        udpCipher = UdpAudioCipher(newToken)
        val localIp = resolveLocalIpv4Address()
        val pairing = PairingPayload(
            deviceId = _state.value.deviceId,
            deviceName = Build.MODEL ?: "Actual Phone",
            ip = localIp,
            port = TrrnConstants.WS_PORT,
            token = newToken,
            pin = newCode
        )
        _state.value = _state.value.copy(
            pairingPin = newCode,
            authToken = newToken,
            pairingUri = pairing.toUriString(),
            isBoundToActor = false,
            connectedTerminals = 0,
            statusNote = "Pairing reset. Enter the new passcode on your Actor phone."
        )
        appendLog("Pairing reset; new passcode generated.")
    }

    private fun startGateway() {
        acquireLocks()
        val deviceId = prefs.getDeviceId()
        val token = prefs.getGatewayAuthToken()
        val pin = prefs.getGatewayPasscode()
        val bound = prefs.isGatewayBound()
        val localIp = resolveLocalIpv4Address()
        val slots = SimStatusHelper.readSimSlots(this)
        val primary = slots.firstOrNull { it.ready } ?: slots.firstOrNull()
        val halReport = audioBridge.inspectCapabilities()

        udpCipher = UdpAudioCipher(token)

        val pairing = PairingPayload(
            deviceId = deviceId,
            deviceName = Build.MODEL ?: "Actual Phone",
            ip = localIp,
            port = TrrnConstants.WS_PORT,
            token = token,
            pin = pin
        )

        _state.value = GatewayDashboardState(
            running = true,
            localIp = localIp,
            deviceId = deviceId,
            pairingPin = pin,
            authToken = token,
            pairingUri = pairing.toUriString(),
            isBoundToActor = bound,
            simReady = slots.any { it.ready },
            simCarrier = primary?.carrier ?: "No SIM",
            simSlots = slots,
            rootGranted = false,
            captureAudioOutput = halReport.hasCaptureAudioOutput,
            modifyAudioRouting = halReport.hasModifyAudioRouting,
            audioHalStatus = halReport.halStatus.name,
            audioDiagnostic = halReport.diagnosticMessage,
            checklist = emptyList(),
            muteActualHardware = prefs.isMuteActualHardwareDuringCall(),
            virtualHeadphoneEnabled = prefs.isVirtualHeadphoneEnabled(),
            muteAndroidMicDuringRelay = prefs.isMuteAndroidMicDuringRelay(),
            virtualHeadphoneActive = virtualAudioRouter.isVirtualPlugActive(),
            audioRouteNote = virtualAudioRouter.lastRouteNote,
            autoNetworkRecoveryEnabled = prefs.isAutoNetworkRecoveryEnabled(),
            lastSharedWifiSsid = prefs.getLastSharedWifiSsid(),
            sharedWifiSsids = prefs.getSharedWifiSsids(),
            hotspotSsid = prefs.getHotspotSsid(),
            hotspotPassword = prefs.getHotspotPassword()
        )

        appendLog("Actual Phone host started on $localIp")
        startWebSocketServer()
        startUdpRelay()
        startDiscoveryBeacon()
        registerMdnsService(localIp, deviceId, primary?.carrier ?: "No SIM", halReport.halStatus.name)
        registerNetworkCallback()
        registerContentObservers()
        startSmartNetworkManager()
        observeTelecomAndSms()
        startSimSignalPolling()
        // Snapshot the real Phone app and immediately enforce default dialer to match connection state
        syncDefaultDialerImmediate("startup", refreshAfter = false)
        // Run root & permission checks asynchronously so onStartCommand never blocks the main thread
        refreshChecklist()
    }

    private fun startSmartNetworkManager() {
        if (smartNetworkManager == null) {
            smartNetworkManager = SmartNetworkManager(
                context = this,
                prefs = prefs,
                isActorConnected = { hasCallClientConnected() || authenticatedClients.isNotEmpty() },
                isInActiveCall = {
                    val s = TelecomStateRegistry.callState.value
                    s == CallState.DIALING || s == CallState.RINGING || s == CallState.ACTIVE
                },
                onStatusChanged = { note ->
                    _state.value = _state.value.copy(
                        networkStatusNote = note,
                        lastSharedWifiSsid = prefs.getLastSharedWifiSsid(),
                        sharedWifiSsids = prefs.getSharedWifiSsids()
                    )
                },
                onLog = { appendLog(it) }
            )
        }
        smartNetworkManager?.start(serviceScope)
    }

    private fun registerContentObservers() {
        val mainHandler = Handler(Looper.getMainLooper())
        smsObserver = object : ContentObserver(mainHandler) {
            override fun onChange(selfChange: Boolean) {
                if (authenticatedClients.isEmpty()) return
                val live = TelecomStateRegistry.callState.value
                if (live == CallState.DIALING || live == CallState.RINGING || live == CallState.ACTIVE) return
                smsSyncJob?.cancel()
                smsSyncJob = serviceScope.launch {
                    delay(2000)
                    if (authenticatedClients.isEmpty()) return@launch
                    val stillLive = TelecomStateRegistry.callState.value
                    if (stillLive == CallState.DIALING || stillLive == CallState.RINGING || stillLive == CallState.ACTIVE) return@launch
                    val history = ContactsSmsHelper.readSmsHistory(this@GatewayForegroundService).takeLast(120)
                    broadcastSignaling(SignalingEnvelope(type = "SMS_HISTORY", messages = history))
                }
            }
        }
        callLogObserver = object : ContentObserver(mainHandler) {
            override fun onChange(selfChange: Boolean) {
                if (!hasCallClientConnected()) return
                callLogSyncJob?.cancel()
                callLogSyncJob = serviceScope.launch {
                    delay(700)
                    val logs = ContactsSmsHelper.readCallLog(this@GatewayForegroundService)
                    broadcastToCallClients(SignalingEnvelope(type = "CALL_LOG_DATA", callLogs = logs))
                }
            }
        }
        runCatching {
            smsObserver?.let { contentResolver.registerContentObserver(Telephony.Sms.CONTENT_URI, true, it) }
            callLogObserver?.let { contentResolver.registerContentObserver(CallLog.Calls.CONTENT_URI, true, it) }
        }
    }

    private fun registerNetworkCallback() {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return
        connectivityManager = cm
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                smartNetworkManager?.onNetworkChanged()
                serviceScope.launch {
                    delay(600)
                    val newIp = resolveLocalIpv4Address()
                    val changed = newIp != _state.value.localIp
                    if (changed) {
                        _state.value = _state.value.copy(localIp = newIp)
                        appendLog("Network changed — ready at $newIp")
                    }
                    runCatching { registrationListener?.let { nsdManager?.unregisterService(it) } }
                    registerMdnsService(
                        newIp,
                        _state.value.deviceId,
                        _state.value.simCarrier,
                        _state.value.audioHalStatus
                    )
                    if (changed) {
                        broadcastHostStatus()
                    }
                }
            }

            override fun onLost(network: Network) {
                smartNetworkManager?.onNetworkChanged()
                if (authenticatedClients.isEmpty()) return
                // Probe open sockets gently on Wi-Fi loss instead of tearing down healthy links
                val dead = mutableListOf<WebSocket>()
                authenticatedClients.keys.forEach { ws ->
                    if (!ws.isOpen) {
                        dead.add(ws)
                    } else {
                        runCatching { ws.sendPing() }
                    }
                }
                if (dead.isNotEmpty()) {
                    dead.forEach { deadWs ->
                        clientSyncJobs.remove(deadWs)?.cancel()
                        authenticatedClients.remove(deadWs)
                        pendingRoles.remove(deadWs)
                        clientRoles.remove(deadWs)
                        clientLastSeenMs.remove(deadWs)
                        runCatching { deadWs.close() }
                    }
                    handleAllClientsLostIfEmpty()
                }
            }
        }
        networkCallback = callback
        // Track Wi-Fi specifically so cellular fluctuations or local-only hotspots never trigger false disconnects
        val req = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .build()
        runCatching { cm.registerNetworkCallback(req, callback) }
    }

    private fun startSimSignalPolling() {
        simPollJob?.cancel()
        simPollJob = serviceScope.launch {
            while (isActive) {
                delay(2500)
                val nextSlots = SimStatusHelper.readSimSlots(this@GatewayForegroundService)
                if (nextSlots != _state.value.simSlots) {
                    val primary = nextSlots.firstOrNull { it.ready } ?: nextSlots.firstOrNull()
                    _state.value = _state.value.copy(
                        simSlots = nextSlots,
                        simReady = nextSlots.any { it.ready },
                        simCarrier = primary?.carrier ?: "No SIM"
                    )
                    broadcastHostStatus()
                }
            }
        }
    }

    @SuppressLint("WakelockTimeout")
    private fun acquireLocks() {
        val pm = getSystemService(PowerManager::class.java)
        wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SimpleCall::ActualHost")?.apply {
            setReferenceCounted(false)
            acquire()
        }
        val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val lockMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            WifiManager.WIFI_MODE_FULL_LOW_LATENCY
        } else {
            @Suppress("DEPRECATION")
            WifiManager.WIFI_MODE_FULL_HIGH_PERF
        }
        wifiLock = wifi?.createWifiLock(lockMode, "SimpleCall::WifiLock")?.apply {
            setReferenceCounted(false)
            acquire()
        }
        multicastLock = wifi?.createMulticastLock("trrn_mdns_lock")?.apply {
            setReferenceCounted(true)
            acquire()
        }
    }

    private fun startWebSocketServer() {
        val server = TrrnWebSocketServer(InetSocketAddress(TrrnConstants.WS_PORT))
        server.isReuseAddr = true
        server.isTcpNoDelay = true
        server.connectionLostTimeout = 30
        server.start()
        wsServer = server
        startClientWatchdog()
    }

    private fun startClientWatchdog() {
        clientWatchdogJob?.cancel()
        clientWatchdogJob = serviceScope.launch {
            while (isActive) {
                delay(3000L)
                val now = System.currentTimeMillis()
                if (authenticatedClients.isNotEmpty()) {
                    val liveCall = TelecomStateRegistry.callState.value
                    val inLiveCall = liveCall == CallState.DIALING || liveCall == CallState.RINGING || liveCall == CallState.ACTIVE
                    val probeIdleMs = 10_000L
                    val maxIdleMs = if (inLiveCall) 28_000L else 45_000L
                    val stale = mutableListOf<WebSocket>()
                    authenticatedClients.keys.forEach { ws ->
                        val last = clientLastSeenMs[ws] ?: 0L
                        val idleFor = now - last
                        if (!ws.isOpen || idleFor > maxIdleMs) {
                            stale.add(ws)
                        } else if (idleFor > probeIdleMs) {
                            // Actively ping quiet sockets before ever considering them disconnected
                            runCatching { ws.sendPing() }
                            safeSend(
                                ws,
                                TrrnJson.encode(
                                    SignalingEnvelope(
                                        type = "HEARTBEAT",
                                        deviceId = _state.value.deviceId,
                                        timestamp = now
                                    )
                                )
                            )
                        }
                    }
                    stale.forEach { deadWs ->
                        appendLog("Client connection timed out — closing stale socket.")
                        runCatching { deadWs.close() }
                        clientSyncJobs.remove(deadWs)?.cancel()
                        authenticatedClients.remove(deadWs)
                        pendingRoles.remove(deadWs)
                        clientRoles.remove(deadWs)
                        clientLastSeenMs.remove(deadWs)
                    }
                    if (stale.isNotEmpty()) {
                        handleAllClientsLostIfEmpty()
                    }
                }

                // Safety reconciliation: ensure Android's default Phone app always matches live connection state
                if (now - lastDialerReconcileAttemptMs > 4_000L && RootShell.hasRoot()) {
                    val shouldBeRelay = hasCallClientConnected()
                    val currentlyRelay = DefaultDialerSwitcher.isRelayDefaultDialer(this@GatewayForegroundService)
                    if (shouldBeRelay != currentlyRelay) {
                        syncDefaultDialerImmediate(
                            if (shouldBeRelay) "connected mismatch" else "disconnected mismatch"
                        )
                    }
                }
            }
        }
    }

    private fun syncDefaultDialerImmediate(reason: String, refreshAfter: Boolean = true) {
        val epoch = dialerStateEpoch.incrementAndGet()
        lastDialerReconcileAttemptMs = System.currentTimeMillis()
        dialerRestoreJob?.cancel()
        dialerRestoreJob = serviceScope.launch(Dispatchers.IO) {
            if (epoch != dialerStateEpoch.get()) return@launch
            val latestWant = hasCallClientConnected()
            val changed = if (latestWant) {
                val wasRelay = DefaultDialerSwitcher.isRelayDefaultDialer(this@GatewayForegroundService)
                val ok = DefaultDialerSwitcher.switchToRelayDialer(this@GatewayForegroundService, prefs)
                if (ok && !wasRelay) {
                    appendLog("iPhone connected ($reason) — Simple Call set as default Phone app.")
                    true
                } else {
                    false
                }
            } else {
                val wasRelay = DefaultDialerSwitcher.isRelayDefaultDialer(this@GatewayForegroundService)
                val (restored, target) = DefaultDialerSwitcher.restoreRealDialer(this@GatewayForegroundService, prefs)
                if (restored && wasRelay && !target.isNullOrBlank()) {
                    appendLog("Disconnected ($reason) — real Phone app ($target) restored immediately.")
                    true
                } else {
                    false
                }
            }
            if (hasCallClientConnected() != latestWant) {
                syncDefaultDialerImmediate("state changed during switch", refreshAfter = true)
                return@launch
            }
            if (changed && refreshAfter) {
                refreshChecklist()
            }
        }
    }

    private fun handleAllClientsLostIfEmpty() {
        val anyCallClientLeft = hasCallClientConnected()
        TelecomStateRegistry.isActorConnected = anyCallClientLeft
        _state.value = _state.value.copy(connectedTerminals = authenticatedClients.size)
        if (anyCallClientLeft) return

        val liveCall = TelecomStateRegistry.callState.value
        val dir = TelecomStateRegistry.callDirection.value
        val isIncomingRinging = liveCall == CallState.RINGING && dir == "in"
        val inActiveTalk = liveCall == CallState.DIALING || liveCall == CallState.ACTIVE || (liveCall == CallState.RINGING && dir != "in")
        disconnectCleanupJob?.cancel()

        if (isIncomingRinging) {
            cancelIncomingAckAndFallbackRing()
            audioBridge.stopBridge()
            restoreNormalAudioMode()
            syncDefaultDialerImmediate("incoming call while disconnected")
        } else if (inActiveTalk) {
            appendLog("Phone app lost mid-call — ending call in 4.5s unless Phone reconnects...")
            disconnectCleanupJob = serviceScope.launch {
                delay(4500L)
                if (!hasCallClientConnected()) {
                    val stillLive = TelecomStateRegistry.callState.value
                    if (stillLive == CallState.DIALING || stillLive == CallState.RINGING || stillLive == CallState.ACTIVE) {
                        lastCallEndedAtMs = System.currentTimeMillis()
                        TelecomStateRegistry.hangupActiveCall(this@GatewayForegroundService, force = true)
                        appendLog("Connection lost — call ended on Actual phone.")
                    }
                    audioBridge.stopBridge()
                    restoreNormalAudioMode()
                    syncDefaultDialerImmediate("call lost")
                }
            }
        } else {
            audioBridge.stopBridge()
            restoreNormalAudioMode()
            // Restore real Phone app immediately on disconnect so Android calls ring right away
            syncDefaultDialerImmediate("iPhone disconnected")
        }
    }

    private fun startUdpRelay() {
        serviceScope.launch {
            runCatching {
                val sock = DatagramSocket(TrrnConstants.UDP_PORT)
                // DSCP EF (0xB8) puts voice packets in the highest-priority Wi-Fi WMM AC_VO queue
                runCatching { sock.trafficClass = 0xB8 }
                runCatching { sock.receiveBufferSize = 65536 }
                runCatching { sock.sendBufferSize = 65536 }
                udpSocket = sock
                val buffer = ByteArray(2048)
                val packet = DatagramPacket(buffer, buffer.size)
                while (true) {
                    sock.receive(packet)
                    lastTerminalUdpAddress = InetSocketAddress(packet.address, packet.port)
                    val decoded = udpCipher?.decryptFrame(packet.data, packet.length) ?: continue
                    audioBridge.writeRemoteUplinkPcm(decoded.second)
                }
            }.onFailure { err ->
                appendLog("Voice channel stopped: ${err.message}")
            }
        }
    }

    /**
     * Periodically broadcasts a lightweight UDP presence beacon so the paired Actor iPhone
     * discovers this phone in under a second even when mDNS/Bonjour is slow on hotspots.
     */
    private fun startDiscoveryBeacon() {
        discoveryBeaconJob?.cancel()
        discoveryBeaconJob = serviceScope.launch {
            runCatching {
                DatagramSocket().use { sock ->
                    sock.broadcast = true
                    while (isActive) {
                        val preferredIp = resolveLocalIpv4Address()
                        if (preferredIp != _state.value.localIp && preferredIp != "127.0.0.1") {
                            _state.value = _state.value.copy(localIp = preferredIp)
                        }
                        // Broadcast each non-cellular interface's OWN IP so the Actor never gets a cellular rmnet IP
                        val ifaces = runCatching { NetworkInterface.getNetworkInterfaces()?.toList().orEmpty() }.getOrDefault(emptyList())
                        var sentAny = false
                        for (nif in ifaces) {
                            if (nif.isLoopback || !nif.isUp || isCellularInterface(nif.name)) continue
                            for (ia in nif.interfaceAddresses) {
                                val addr = ia.address
                                val ip = addr?.hostAddress ?: continue
                                if (addr !is Inet4Address || addr.isLoopbackAddress || ip == "127.0.0.1") continue
                                val payload = "TRRN|${_state.value.deviceId}|$ip|${TrrnConstants.WS_PORT}"
                                    .toByteArray(Charsets.UTF_8)
                                val bcast = ia.broadcast as? Inet4Address
                                if (bcast != null) {
                                    runCatching {
                                        sock.send(DatagramPacket(payload, payload.size, bcast, TrrnConstants.UDP_DISCOVERY_PORT))
                                        sentAny = true
                                    }
                                }
                                runCatching {
                                    sock.send(DatagramPacket(payload, payload.size, InetAddress.getByName("255.255.255.255"), TrrnConstants.UDP_DISCOVERY_PORT))
                                    sentAny = true
                                }
                            }
                        }
                        if (!sentAny && preferredIp != "127.0.0.1") {
                            val payload = "TRRN|${_state.value.deviceId}|$preferredIp|${TrrnConstants.WS_PORT}"
                                .toByteArray(Charsets.UTF_8)
                            runCatching {
                                sock.send(DatagramPacket(payload, payload.size, InetAddress.getByName("255.255.255.255"), TrrnConstants.UDP_DISCOVERY_PORT))
                            }
                        }
                        delay(if (authenticatedClients.isEmpty()) 1000L else 4000L)
                    }
                }
            }
        }
    }

    private fun engageSilentRelayAudioMode(silenceIncomingRing: Boolean = false) {
        virtualAudioRouter.engageSilence(
            scope = serviceScope,
            muteHardware = prefs.isMuteActualHardwareDuringCall(),
            enableVirtualHeadphone = prefs.isVirtualHeadphoneEnabled(),
            silenceIncomingRing = silenceIncomingRing,
            keepUplinkUnmuted = true,
            muteAndroidMic = prefs.isMuteAndroidMicDuringRelay(),
            uplinkUsesVoiceStream = audioBridge.isUplinkUsingVoiceStream()
        )
        _state.value = _state.value.copy(
            virtualHeadphoneActive = virtualAudioRouter.isVirtualPlugActive(),
            audioRouteNote = virtualAudioRouter.lastRouteNote
        )
    }

    private fun restoreNormalAudioMode() {
        virtualAudioRouter.restore(serviceScope)
        _state.value = _state.value.copy(
            virtualHeadphoneActive = false,
            audioRouteNote = virtualAudioRouter.lastRouteNote
        )
    }

    private fun ensureRelayAudioStarted(forceRestart: Boolean = false) {
        if (!forceRestart && audioBridge.isCapturing()) {
            return
        }
        val report = audioBridge.startBridge(serviceScope) { pcmFrame ->
            val target = lastTerminalUdpAddress ?: return@startBridge
            val encrypted = udpCipher?.encryptFrame(
                pcmFrame,
                udpSequence.incrementAndGet(),
                (System.currentTimeMillis() and 0x7FFFFFFFL).toInt()
            ) ?: return@startBridge
            runCatching {
                udpSocket?.send(DatagramPacket(encrypted, encrypted.size, target))
            }
        }
        // Re-apply silence after AudioTrack/AudioRecord open in case the ROM resets call volume
        engageSilentRelayAudioMode()
        broadcastToCallClients(
            SignalingEnvelope(
                type = "AUDIO_START",
                udpPort = TrrnConstants.UDP_PORT,
                sampleRate = TrrnConstants.SAMPLE_RATE_HZ,
                channels = TrrnConstants.CHANNELS,
                frameDurationMs = TrrnConstants.FRAME_DURATION_MS,
                encrypted = true,
                audioHalStatus = report.halStatus.name,
                audioDiagnostic = report.diagnosticMessage
            )
        )
    }

    private fun registerMdnsService(ip: String, deviceId: String, carrier: String, halStatus: String) {
        val manager = getSystemService(NsdManager::class.java) ?: return
        nsdManager = manager

        val serviceInfo = NsdServiceInfo().apply {
            serviceName = "SimpleCall-${Build.MODEL ?: deviceId}"
            serviceType = TrrnConstants.MDNS_SERVICE_TYPE
            port = TrrnConstants.WS_PORT
            setAttribute("id", deviceId)
            setAttribute("ip", ip)
            setAttribute("udp", TrrnConstants.UDP_PORT.toString())
            setAttribute("v", TrrnConstants.PROTOCOL_VERSION.toString())
            setAttribute("carrier", carrier)
            setAttribute("hal", halStatus)
        }

        val listener = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(info: NsdServiceInfo) {
                _state.value = _state.value.copy(mdnsAdvertising = true)
            }

            override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                _state.value = _state.value.copy(mdnsAdvertising = false)
            }

            override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {
                _state.value = _state.value.copy(mdnsAdvertising = false)
            }

            override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
        }
        registrationListener = listener
        runCatching {
            manager.registerService(serviceInfo, NsdManager.PROTOCOL_DNS_SD, listener)
        }
    }

    private fun observeTelecomAndSms() {
        serviceScope.launch {
            TelecomStateRegistry.callState.collect { callState ->
                val number = TelecomStateRegistry.activeNumber.value.orEmpty()
                val dir = TelecomStateRegistry.callDirection.value
                val reqId = TelecomStateRegistry.activeRequestId.value
                _state.value = _state.value.copy(callState = callState, activeNumber = number.ifBlank { null })

                // When no Phone client is connected, leave Actual phone to work completely like a normal phone
                if (!hasCallClientConnected()) {
                    audioBridge.stopBridge()
                    if (callState == CallState.RINGING && DefaultDialerSwitcher.isRelayDefaultDialer(this@GatewayForegroundService)) {
                        syncDefaultDialerImmediate("call arrived while disconnected")
                    }
                    return@collect
                }

                broadcastToCallClients(
                    SignalingEnvelope(
                        type = "CALL_STATE",
                        state = callState.name,
                        number = number,
                        simSlot = _state.value.activeSimSlot,
                        direction = dir,
                        requestId = reqId,
                        timestamp = System.currentTimeMillis()
                    )
                )

                if (callState == CallState.RINGING && dir == "in") {
                    // Keep Actual phone silent while forwarding incoming call to Actor
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        runCatching {
                            getSystemService(TelecomManager::class.java)?.silenceRinger()
                        }
                    }
                    engageSilentRelayAudioMode(silenceIncomingRing = true)
                    startIncomingAckWatchdog(reqId ?: "", number)
                } else {
                    cancelIncomingAckAndFallbackRing()
                }

                if (callState == CallState.DIALING) {
                    engageSilentRelayAudioMode()
                    // Stream live carrier ringback tone to Actor iPhone once Telecom enters DIALING
                    ensureRelayAudioStarted()
                } else if (callState == CallState.ACTIVE) {
                    virtualAudioRouter.onCallBecameActive(
                        scope = serviceScope,
                        muteHardware = prefs.isMuteActualHardwareDuringCall(),
                        enableVirtualHeadphone = prefs.isVirtualHeadphoneEnabled(),
                        keepUplinkUnmuted = true,
                        muteAndroidMic = prefs.isMuteAndroidMicDuringRelay(),
                        uplinkUsesVoiceStream = audioBridge.isUplinkUsingVoiceStream()
                    )
                    _state.value = _state.value.copy(
                        virtualHeadphoneActive = virtualAudioRouter.isVirtualPlugActive(),
                        audioRouteNote = virtualAudioRouter.lastRouteNote
                    )
                    // Force restart if AudioRecord returned only silence during pre-call/dialing
                    ensureRelayAudioStarted(
                        forceRestart = audioBridge.hasSilentCaptureWarning() || !audioBridge.isCapturing()
                    )
                } else if (callState == CallState.ENDED || callState == CallState.FAILED || callState == CallState.IDLE) {
                    if (callState == CallState.ENDED || callState == CallState.FAILED) {
                        lastCallEndedAtMs = System.currentTimeMillis()
                    }
                    audioBridge.stopBridge()
                    restoreNormalAudioMode()
                    broadcastToCallClients(SignalingEnvelope(type = "AUDIO_STOP", reason = callState.name))
                    if (callState == CallState.ENDED || callState == CallState.FAILED) {
                        serviceScope.launch {
                            delay(1000)
                            val logs = ContactsSmsHelper.readCallLog(this@GatewayForegroundService)
                            broadcastToCallClients(SignalingEnvelope(type = "CALL_LOG_DATA", callLogs = logs))
                        }
                    }
                }
            }
        }

        serviceScope.launch {
            SmsEventBus.events.collect { sms ->
                appendLog("Text message received from ${sms.from}")
                if (authenticatedClients.isNotEmpty()) {
                    broadcastSignaling(
                        SignalingEnvelope(
                            type = "SMS_RECEIVED",
                            from = sms.from,
                            preview = sms.body,
                            timestamp = sms.timestampMs,
                            simSlot = _state.value.activeSimSlot
                        )
                    )
                    val live = TelecomStateRegistry.callState.value
                    if (live != CallState.DIALING && live != CallState.RINGING && live != CallState.ACTIVE) {
                        delay(1200)
                        val history = ContactsSmsHelper.readSmsHistory(this@GatewayForegroundService).takeLast(120)
                        broadcastSignaling(SignalingEnvelope(type = "SMS_HISTORY", messages = history))
                    }
                }
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun executeUssdRequest(rawCode: String, requestedSlot: Int, requestId: String?) {
        val code = EmergencyGuard.sanitize(rawCode)
        val simSlot = requestedSlot.coerceIn(0, 1)
        val reqId = requestId?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
        activeUssdRequestId = reqId
        val runningMsg = "Waiting for carrier response for $code on SIM ${simSlot + 1}. Carrier USSD has no cancel option while running."
        _state.value = _state.value.copy(
            activeSimSlot = simSlot,
            activeUssdCode = code,
            activeUssdMessage = runningMsg
        )
        appendLog("Running USSD $code on SIM ${simSlot + 1}...")
        broadcastSignaling(
            SignalingEnvelope(
                type = "USSD_STATE",
                state = "running",
                ussdCode = code,
                simSlot = simSlot,
                requestId = reqId,
                message = runningMsg
            )
        )

        ussdTimeoutJob?.cancel()
        ussdTimeoutJob = serviceScope.launch {
            delay(35_000L)
            if (activeUssdRequestId == reqId && !cancelledUssdRequestIds.contains(reqId)) {
                activeUssdRequestId = null
                _state.value = _state.value.copy(activeUssdCode = null, activeUssdMessage = null)
                appendLog("USSD $code timed out after 35s.")
                broadcastSignaling(
                    SignalingEnvelope(
                        type = "USSD_STATE",
                        state = "error",
                        ussdCode = code,
                        simSlot = simSlot,
                        requestId = reqId,
                        message = "No response from carrier after 35 seconds."
                    )
                )
            }
        }

        val baseTm = getSystemService(TelephonyManager::class.java)
        val sm = getSystemService(SubscriptionManager::class.java)
        val sub = sm?.activeSubscriptionInfoList.orEmpty().firstOrNull { it.simSlotIndex == simSlot }
        val tm = if (sub != null) baseTm?.createForSubscriptionId(sub.subscriptionId) else baseTm

        if (tm == null) {
            ussdTimeoutJob?.cancel()
            activeUssdRequestId = null
            _state.value = _state.value.copy(activeUssdCode = null, activeUssdMessage = null)
            broadcastSignaling(
                SignalingEnvelope(
                    type = "USSD_STATE",
                    state = "error",
                    ussdCode = code,
                    simSlot = simSlot,
                    requestId = reqId,
                    message = "Mobile network unavailable for USSD."
                )
            )
            return
        }

        val callback = object : TelephonyManager.UssdResponseCallback() {
            override fun onReceiveUssdResponse(telephonyManager: TelephonyManager, request: String, response: CharSequence) {
                ussdTimeoutJob?.cancel()
                if (activeUssdRequestId == reqId) {
                    activeUssdRequestId = null
                    _state.value = _state.value.copy(activeUssdCode = null, activeUssdMessage = null)
                }
                if (cancelledUssdRequestIds.contains(reqId)) {
                    appendLog("Ignored late USSD $code response (already hidden).")
                    return
                }
                val text = response.toString()
                appendLog("USSD $code response received.")
                broadcastSignaling(
                    SignalingEnvelope(
                        type = "USSD_STATE",
                        state = "response",
                        ussdCode = code,
                        simSlot = simSlot,
                        requestId = reqId,
                        message = text
                    )
                )
            }

            override fun onReceiveUssdResponseFailed(telephonyManager: TelephonyManager, request: String, failureCode: Int) {
                ussdTimeoutJob?.cancel()
                if (activeUssdRequestId == reqId) {
                    activeUssdRequestId = null
                    _state.value = _state.value.copy(activeUssdCode = null, activeUssdMessage = null)
                }
                if (cancelledUssdRequestIds.contains(reqId)) {
                    appendLog("Ignored late USSD $code error (already hidden).")
                    return
                }
                val errText = when (failureCode) {
                    TelephonyManager.USSD_ERROR_SERVICE_UNAVAIL -> "Carrier USSD service unavailable."
                    TelephonyManager.USSD_RETURN_FAILURE -> "Carrier returned an error for $code."
                    else -> "USSD failed (code $failureCode)."
                }
                appendLog("USSD $code failed: $errText")
                broadcastSignaling(
                    SignalingEnvelope(
                        type = "USSD_STATE",
                        state = "error",
                        ussdCode = code,
                        simSlot = simSlot,
                        requestId = reqId,
                        message = errText
                    )
                )
            }
        }

        runCatching {
            tm.sendUssdRequest(code, callback, Handler(Looper.getMainLooper()))
        }.onFailure { err ->
            ussdTimeoutJob?.cancel()
            activeUssdRequestId = null
            _state.value = _state.value.copy(activeUssdCode = null, activeUssdMessage = null)
            if (!cancelledUssdRequestIds.contains(reqId)) {
                broadcastSignaling(
                    SignalingEnvelope(
                        type = "USSD_STATE",
                        state = "error",
                        ussdCode = code,
                        simSlot = simSlot,
                        requestId = reqId,
                        message = err.message ?: "Unable to run USSD code."
                    )
                )
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun placeCellularCall(rawNumber: String, requestedSlot: Int, requestId: String?) {
        val cleaned = EmergencyGuard.sanitize(rawNumber)
        if (EmergencyGuard.isUssdCode(cleaned)) {
            executeUssdRequest(cleaned, requestedSlot, requestId)
            return
        }
        val currentCall = TelecomStateRegistry.callState.value
        if (currentCall == CallState.ACTIVE || currentCall == CallState.DIALING) {
            appendLog("Ignored duplicate dial request for $cleaned while a call is already active.")
            return
        }
        if (System.currentTimeMillis() - lastCallEndedAtMs < 1500L) {
            appendLog("Ignored accidental re-dial for $cleaned right after hangup.")
            return
        }
        if (EmergencyGuard.isEmergencyNumber(cleaned)) {
            appendLog("Blocked emergency number ($cleaned). Use normal phone dialer for emergencies.")
            broadcastSignaling(
                SignalingEnvelope(
                    type = "ERROR",
                    code = "EMERGENCY_NUMBER_BLOCKED",
                    requestId = requestId,
                    message = "Emergency numbers must be dialed directly from the phone."
                )
            )
            TelecomStateRegistry.forceState(CallState.FAILED, cleaned)
            return
        }

        val simSlot = requestedSlot.coerceIn(0, 1)
        _state.value = _state.value.copy(activeSimSlot = simSlot)

        val telecom = getSystemService(TelecomManager::class.java)
        if (telecom == null) {
            appendLog("Could not start call: phone service unavailable.")
            TelecomStateRegistry.forceState(CallState.FAILED, cleaned)
            return
        }
        val extras = Bundle().apply {
            putBoolean(TelecomManager.EXTRA_START_CALL_WITH_SPEAKERPHONE, false)
            SimStatusHelper.resolvePhoneAccountForSlot(this@GatewayForegroundService, simSlot)?.let { handle ->
                putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle)
            }
        }

        runCatching {
            // Silence Actual phone hardware earpiece/mic and engage virtual headphone BEFORE dialing
            // so pre-call carrier voice replies / ads / ringback stay muted on Actual phone.
            // Start AudioRecord inside observeTelecomAndSms once Telecom actually enters DIALING
            // (starting VOICE_CALL capture before a call exists produces silent zero frames).
            engageSilentRelayAudioMode(silenceIncomingRing = false)
            TelecomStateRegistry.prepareOutgoingCall(cleaned, requestId)
            telecom.placeCall(Uri.fromParts("tel", cleaned, null), extras)
            appendLog("Calling $cleaned silently in background via SIM ${simSlot + 1}")
        }.onFailure { err ->
            audioBridge.stopBridge()
            restoreNormalAudioMode()
            appendLog("Could not start call: ${err.message}")
            TelecomStateRegistry.forceState(CallState.FAILED, cleaned)
        }
    }

    private fun buildHostStatusEnvelope(): SignalingEnvelope {
        val s = _state.value
        return SignalingEnvelope(
            type = "HOST_STATUS",
            deviceId = s.deviceId,
            deviceName = Build.MODEL ?: "Actual Phone",
            simReady = s.simReady,
            simCarrier = s.simCarrier,
            simSlots = s.simSlots,
            activeSimSlot = s.activeSimSlot,
            rootGranted = s.rootGranted,
            captureAudioOutput = s.captureAudioOutput,
            modifyAudioRouting = s.modifyAudioRouting,
            audioHalStatus = s.audioHalStatus,
            audioDiagnostic = s.audioDiagnostic,
            localIp = s.localIp,
            knownAddresses = resolveAllLocalIpv4Addresses(),
            connectedTerminals = s.connectedTerminals,
            state = s.callState.name,
            activeNumber = s.activeNumber
        )
    }

    private fun broadcastHostStatus() {
        if (authenticatedClients.isEmpty()) return
        broadcastSignaling(buildHostStatusEnvelope())
    }

    private fun isCellularInterface(rawName: String?): Boolean {
        val name = rawName?.lowercase().orEmpty()
        return name.startsWith("rmnet") ||
            name.startsWith("ccmni") ||
            name.startsWith("pdp") ||
            name.startsWith("v4-rmnet") ||
            name.startsWith("seth_w") ||
            name.startsWith("clat") ||
            name.startsWith("dummy")
    }

    private fun interfacePriority(rawName: String?, ip: String): Int {
        val name = rawName?.lowercase().orEmpty()
        return when {
            name.startsWith("wlan") || name.startsWith("swlan") || name.startsWith("ap") || name.startsWith("softap") -> 0
            ip.startsWith("192.168.") -> 1
            ip.startsWith("100.") || name.startsWith("tun") || name.startsWith("wg") || name.startsWith("tailscale") -> 2
            name.startsWith("eth") || name.startsWith("bridge") -> 3
            ip.startsWith("172.") || ip.startsWith("10.") -> 4
            else -> 5
        }
    }

    private fun resolveAllLocalIpv4Addresses(): List<String> {
        return runCatching {
            val ranked = mutableListOf<Pair<Int, String>>()
            val seen = linkedSetOf<String>()
            NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
                .filter { !it.isLoopback && it.isUp && !isCellularInterface(it.name) }
                .forEach { nif ->
                    nif.inetAddresses.toList().forEach { addr ->
                        val ip = addr.hostAddress
                        if (!addr.isLoopbackAddress && addr is Inet4Address && !ip.isNullOrBlank() && ip != "127.0.0.1" && seen.add(ip)) {
                            ranked.add(interfacePriority(nif.name, ip) to ip)
                        }
                    }
                }
            ranked.sortedBy { it.first }.map { it.second }
        }.getOrDefault(emptyList())
    }

    private fun resolveLocalIpv4Address(): String {
        return resolveAllLocalIpv4Addresses().firstOrNull() ?: "127.0.0.1"
    }

    private fun safeSend(conn: WebSocket, payload: String) {
        if (conn.isOpen) {
            runCatching { conn.send(payload) }
        }
    }

    private fun broadcastSignaling(envelope: SignalingEnvelope) {
        val payload = TrrnJson.encode(envelope)
        authenticatedClients.keys.forEach { ws ->
            safeSend(ws, payload)
        }
    }

    private fun broadcastToCallClients(envelope: SignalingEnvelope) {
        val payload = TrrnJson.encode(envelope)
        authenticatedClients.keys.forEach { ws ->
            if (clientRoles[ws] != "messages") {
                safeSend(ws, payload)
            }
        }
    }

    private fun appendLog(entry: String) {
        val updated = (listOf(entry) + _state.value.diagnosticsLog).take(40)
        _state.value = _state.value.copy(diagnosticsLog = updated)
    }

    private fun startIncomingAckWatchdog(requestId: String, number: String) {
        cancelIncomingAckAndFallbackRing()
        pendingIncomingAckId = requestId
        incomingAckReceived = false
        incomingAckJob = serviceScope.launch {
            delay(2200L)
            if (!incomingAckReceived &&
                TelecomStateRegistry.callState.value == CallState.RINGING &&
                (requestId.isEmpty() || TelecomStateRegistry.activeRequestId.value == requestId)
            ) {
                appendLog("No response from Actor phone within 2s — ringing normally on this phone.")
                triggerLocalFallbackRing(number)
            }
        }
    }

    private fun handleIncomingAck(requestId: String?) {
        val matches = pendingIncomingAckId.isNullOrEmpty() || requestId.isNullOrEmpty() || requestId == pendingIncomingAckId
        if (matches) {
            incomingAckReceived = true
            cancelIncomingAckAndFallbackRing()
            appendLog("Actor phone acknowledged incoming call.")
        }
    }

    private fun triggerLocalFallbackRing(number: String) {
        runCatching {
            val nm = getSystemService(NotificationManager::class.java)
            val display = number.ifBlank { "Incoming Call" }
            val openIntent = Intent(this, NormalCallActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            val pi = PendingIntent.getActivity(
                this,
                0,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val notif = NotificationCompat.Builder(this, FALLBACK_CHANNEL_ID)
                .setContentTitle("Incoming Call (Actor Unreachable)")
                .setContentText(display)
                .setSmallIcon(android.R.drawable.sym_call_incoming)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build()
            nm?.notify(FALLBACK_NOTIFICATION_ID, notif)
        }
        runCatching {
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            val ringtone = RingtoneManager.getRingtone(this, uri)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ringtone?.isLooping = true
            }
            fallbackRingtone = ringtone
            ringtone?.play()
        }
    }

    private fun cancelIncomingAckAndFallbackRing() {
        incomingAckJob?.cancel()
        incomingAckJob = null
        pendingIncomingAckId = null
        runCatching { fallbackRingtone?.stop() }
        fallbackRingtone = null
        runCatching {
            getSystemService(NotificationManager::class.java)?.cancel(FALLBACK_NOTIFICATION_ID)
        }
    }

    private fun createNotificationChannel() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.gateway_channel_name),
            NotificationManager.IMPORTANCE_LOW
        )
        nm.createNotificationChannel(channel)

        val fallbackChannel = NotificationChannel(
            FALLBACK_CHANNEL_ID,
            "Incoming Call Safety Fallback",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Rings this phone normally if your Actor iPhone does not acknowledge an incoming call within 2 seconds."
        }
        nm.createNotificationChannel(fallbackChannel)
    }

    private fun buildNotification(text: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Simple Call — Actual Phone")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_phone_call)
            .setOngoing(true)
            .build()
    }

    override fun onDestroy() {
        TelecomStateRegistry.onEarlyCallAudioGuard = null
        TelecomStateRegistry.isActorConnected = false
        ussdTimeoutJob?.cancel()
        discoveryBeaconJob?.cancel()
        disconnectCleanupJob?.cancel()
        dialerRestoreJob?.cancel()
        clientWatchdogJob?.cancel()
        clientSyncJobs.values.forEach { it.cancel() }
        clientSyncJobs.clear()
        simPollJob?.cancel()
        smsSyncJob?.cancel()
        callLogSyncJob?.cancel()
        cancelIncomingAckAndFallbackRing()
        smartNetworkManager?.stop()
        runCatching {
            if (DefaultDialerSwitcher.isRelayDefaultDialer(this)) {
                DefaultDialerSwitcher.restoreRealDialer(this, prefs)
            }
        }
        runCatching { smsObserver?.let { contentResolver.unregisterContentObserver(it) } }
        runCatching { callLogObserver?.let { contentResolver.unregisterContentObserver(it) } }
        audioBridge.stopBridge()
        restoreNormalAudioMode()
        runCatching { wsServer?.stop(500) }
        runCatching { udpSocket?.close() }
        runCatching { registrationListener?.let { nsdManager?.unregisterService(it) } }
        runCatching { networkCallback?.let { connectivityManager?.unregisterNetworkCallback(it) } }
        runCatching { if (multicastLock?.isHeld == true) multicastLock?.release() }
        runCatching { if (wifiLock?.isHeld == true) wifiLock?.release() }
        runCatching { if (wakeLock?.isHeld == true) wakeLock?.release() }
        serviceScope.cancel()
        super.onDestroy()
    }

    inner class TrrnWebSocketServer(address: InetSocketAddress) : WebSocketServer(address) {
        override fun onOpen(conn: WebSocket, handshake: ClientHandshake) {
            safeSend(
                conn,
                TrrnJson.encode(
                    SignalingEnvelope(
                        type = "HELLO",
                        deviceId = _state.value.deviceId,
                        deviceName = Build.MODEL ?: "Actual Phone",
                        role = "gateway",
                        timestamp = System.currentTimeMillis()
                    )
                )
            )
        }

        override fun onWebsocketPong(conn: WebSocket, f: Framedata) {
            super.onWebsocketPong(conn, f)
            clientLastSeenMs[conn] = System.currentTimeMillis()
        }

        override fun onMessage(conn: WebSocket, message: String) {
            clientLastSeenMs[conn] = System.currentTimeMillis()
            val env = runCatching { TrrnJson.decode(message) }.getOrNull() ?: return
            when (env.type) {
                "HELLO" -> {
                    env.role?.takeIf { it.isNotBlank() }?.let { pendingRoles[conn] = it }
                }
                "AUTH" -> {
                    val validToken = env.token != null && env.token == _state.value.authToken
                    val validPin = env.pin != null && env.pin == _state.value.pairingPin
                    if (validToken || validPin) {
                        val clientId = env.deviceId ?: "Actor Phone"
                        val role = env.role?.takeIf { it.isNotBlank() } ?: pendingRoles.remove(conn) ?: "terminal"
                        val isMessagesOnly = role == "messages"
                        // Evict any superseded/zombie socket for the same (deviceId, role) so
                        // Android never falsely reports "connected" while holding a dead connection.
                        val replacedSockets = authenticatedClients.entries
                            .filter { (other, otherId) -> other !== conn && otherId == clientId && clientRoles[other] == role }
                            .map { it.key }
                        replacedSockets.forEach { oldWs ->
                            clientSyncJobs.remove(oldWs)?.cancel()
                            authenticatedClients.remove(oldWs)
                            pendingRoles.remove(oldWs)
                            clientRoles.remove(oldWs)
                            clientLastSeenMs.remove(oldWs)
                            runCatching { oldWs.close(1000, "replaced") }
                        }
                        clientRoles[conn] = role
                        authenticatedClients[conn] = clientId
                        clientLastSeenMs[conn] = System.currentTimeMillis()
                        if (!isMessagesOnly) {
                            disconnectCleanupJob?.cancel()
                            disconnectCleanupJob = null
                            TelecomStateRegistry.isActorConnected = true
                            syncDefaultDialerImmediate("AUTH", refreshAfter = replacedSockets.isEmpty())
                        }
                        prefs.setGatewayBound(true)
                        val connectedSsid = smartNetworkManager?.readCurrentWifiSsid()
                        if (!connectedSsid.isNullOrBlank()) {
                            prefs.rememberSharedWifiSsid(connectedSsid)
                        }
                        // Pre-seed UDP target only from Phone/call clients so Messages never hijacks call audio
                        if (!isMessagesOnly) {
                            runCatching {
                                conn.remoteSocketAddress?.address?.let { peerAddr ->
                                    lastTerminalUdpAddress = InetSocketAddress(peerAddr, TrrnConstants.UDP_PORT)
                                }
                            }
                        }
                        _state.value = _state.value.copy(
                            isBoundToActor = true,
                            connectedTerminals = authenticatedClients.size,
                            localIp = resolveLocalIpv4Address(),
                            lastSharedWifiSsid = prefs.getLastSharedWifiSsid(),
                            sharedWifiSsids = prefs.getSharedWifiSsids()
                        )
                        if (replacedSockets.isEmpty()) {
                            appendLog(if (isMessagesOnly) "Messages app connected" else "Actor phone connected")
                        } else {
                            appendLog("Actor phone reconnected cleanly")
                        }
                        safeSend(
                            conn,
                            TrrnJson.encode(
                                SignalingEnvelope(
                                    type = "AUTH_OK",
                                    deviceId = _state.value.deviceId,
                                    sessionToken = _state.value.authToken,
                                    udpPort = TrrnConstants.UDP_PORT
                                )
                            )
                        )
                        safeSend(conn, TrrnJson.encode(buildHostStatusEnvelope()))
                        if (!isMessagesOnly) {
                            val liveState = TelecomStateRegistry.callState.value
                            if (liveState == CallState.DIALING || liveState == CallState.RINGING || liveState == CallState.ACTIVE) {
                                safeSend(
                                    conn,
                                    TrrnJson.encode(
                                        SignalingEnvelope(
                                            type = "CALL_STATE",
                                            state = liveState.name,
                                            number = TelecomStateRegistry.activeNumber.value.orEmpty(),
                                            simSlot = _state.value.activeSimSlot,
                                            direction = TelecomStateRegistry.callDirection.value,
                                            requestId = TelecomStateRegistry.activeRequestId.value,
                                            timestamp = System.currentTimeMillis()
                                        )
                                    )
                                )
                                if (liveState == CallState.DIALING || liveState == CallState.ACTIVE) {
                                    serviceScope.launch {
                                        engageSilentRelayAudioMode()
                                        ensureRelayAudioStarted(forceRestart = !audioBridge.isCapturing())
                                    }
                                }
                            }
                        }
                        clientSyncJobs.remove(conn)?.cancel()
                        clientSyncJobs[conn] = serviceScope.launch {
                            // Let AUTH_OK + HOST_STATUS flush instantly before pushing initial data in small steps
                            delay(200L)
                            if (!conn.isOpen || !authenticatedClients.containsKey(conn)) return@launch
                            // Never choke a live call's reconnect socket with large call log / SMS payloads
                            val liveNow = TelecomStateRegistry.callState.value
                            if (liveNow == CallState.DIALING || liveNow == CallState.RINGING || liveNow == CallState.ACTIVE) {
                                return@launch
                            }
                            if (!isMessagesOnly) {
                                val logs = ContactsSmsHelper.readCallLog(this@GatewayForegroundService)
                                safeSend(conn, TrrnJson.encode(SignalingEnvelope(type = "CALL_LOG_DATA", callLogs = logs)))
                                delay(120L)
                            }
                            if (!conn.isOpen || !authenticatedClients.containsKey(conn)) return@launch
                            val history = ContactsSmsHelper.readSmsHistory(this@GatewayForegroundService).takeLast(400)
                            safeSend(conn, TrrnJson.encode(SignalingEnvelope(type = "SMS_HISTORY", messages = history)))
                        }
                    } else {
                        appendLog("Wrong passcode entered on Actor phone")
                        safeSend(
                            conn,
                            TrrnJson.encode(
                                SignalingEnvelope(
                                    type = "AUTH_ERROR",
                                    code = "INVALID_CREDENTIALS",
                                    message = "Wrong passcode. Check the 6-digit passcode on your Actual phone."
                                )
                            )
                        )
                    }
                }
                "DIAL" -> {
                    if (!authenticatedClients.containsKey(conn)) {
                        safeSend(conn, TrrnJson.encode(SignalingEnvelope(type = "ERROR", code = "UNAUTHORIZED", message = "Phones are not paired yet.")))
                        return
                    }
                    // Offload Telecom & audio silencing so the WebSocket reader thread never stalls
                    val num = env.number.orEmpty()
                    val slot = env.simSlot ?: 0
                    val reqId = env.requestId
                    serviceScope.launch(Dispatchers.Default) {
                        placeCellularCall(num, slot, reqId)
                    }
                }
                "USSD_REQUEST" -> {
                    if (!authenticatedClients.containsKey(conn)) return
                    val code = env.ussdCode ?: env.number.orEmpty()
                    val slot = env.simSlot ?: 0
                    val reqId = env.requestId
                    serviceScope.launch(Dispatchers.Default) {
                        executeUssdRequest(code, slot, reqId)
                    }
                }
                "USSD_CANCEL" -> {
                    if (!authenticatedClients.containsKey(conn)) return
                    val cancelId = env.requestId
                    if (!cancelId.isNullOrBlank()) {
                        cancelledUssdRequestIds.add(cancelId)
                    }
                    if (cancelId.isNullOrBlank() || cancelId == activeUssdRequestId) {
                        ussdTimeoutJob?.cancel()
                        ussdTimeoutJob = null
                        activeUssdRequestId = null
                        _state.value = _state.value.copy(activeUssdCode = null, activeUssdMessage = null)
                    }
                    appendLog("USSD hidden/ignored from Actor phone.")
                }
                "INCOMING_ACK" -> {
                    if (!authenticatedClients.containsKey(conn)) return
                    handleIncomingAck(env.requestId)
                }
                "ANSWER" -> {
                    if (!authenticatedClients.containsKey(conn)) return
                    cancelIncomingAckAndFallbackRing()
                    serviceScope.launch(Dispatchers.Default) {
                        TelecomStateRegistry.answerIncomingCall()
                    }
                    appendLog("Incoming call answered from Actor phone.")
                }
                "REJECT" -> {
                    if (!authenticatedClients.containsKey(conn)) return
                    cancelIncomingAckAndFallbackRing()
                    lastCallEndedAtMs = System.currentTimeMillis()
                    val reqId = env.requestId
                    serviceScope.launch(Dispatchers.Default) {
                        TelecomStateRegistry.rejectIncomingCall(this@GatewayForegroundService)
                    }
                    broadcastSignaling(
                        SignalingEnvelope(
                            type = "CALL_STATE",
                            state = CallState.ENDED.name,
                            number = TelecomStateRegistry.activeNumber.value.orEmpty(),
                            simSlot = _state.value.activeSimSlot,
                            direction = TelecomStateRegistry.callDirection.value,
                            requestId = reqId,
                            timestamp = System.currentTimeMillis()
                        )
                    )
                    appendLog("Incoming call declined from Actor phone.")
                }
                "HANGUP" -> {
                    if (!authenticatedClients.containsKey(conn)) return
                    lastCallEndedAtMs = System.currentTimeMillis()
                    val reqId = env.requestId
                    serviceScope.launch(Dispatchers.Default) {
                        TelecomStateRegistry.hangupActiveCall(this@GatewayForegroundService, force = true)
                    }
                    broadcastSignaling(
                        SignalingEnvelope(
                            type = "CALL_STATE",
                            state = CallState.ENDED.name,
                            number = TelecomStateRegistry.activeNumber.value.orEmpty(),
                            simSlot = _state.value.activeSimSlot,
                            direction = TelecomStateRegistry.callDirection.value,
                            requestId = reqId,
                            timestamp = System.currentTimeMillis()
                        )
                    )
                    appendLog("Call ended from Actor phone.")
                }
                "SYNC_CONTACTS" -> {
                    if (!authenticatedClients.containsKey(conn)) return
                    serviceScope.launch {
                        val contacts = ContactsSmsHelper.readContacts(this@GatewayForegroundService)
                        safeSend(conn, TrrnJson.encode(SignalingEnvelope(type = "CONTACTS_DATA", contacts = contacts)))
                    }
                }
                "SYNC_SMS" -> {
                    if (!authenticatedClients.containsKey(conn)) return
                    serviceScope.launch {
                        val history = ContactsSmsHelper.readSmsHistory(this@GatewayForegroundService)
                        safeSend(conn, TrrnJson.encode(SignalingEnvelope(type = "SMS_HISTORY", messages = history)))
                    }
                }
                "SYNC_CALL_LOG" -> {
                    if (!authenticatedClients.containsKey(conn)) return
                    serviceScope.launch {
                        val logs = ContactsSmsHelper.readCallLog(this@GatewayForegroundService)
                        safeSend(conn, TrrnJson.encode(SignalingEnvelope(type = "CALL_LOG_DATA", callLogs = logs)))
                    }
                }
                "SEND_SMS" -> {
                    if (!authenticatedClients.containsKey(conn)) return
                    val to = env.to.orEmpty()
                    val body = env.body.orEmpty()
                    val slot = (env.simSlot ?: 0).coerceIn(0, 1)
                    val reqId = env.requestId ?: UUID.randomUUID().toString()
                    if (to.isBlank() || body.isBlank()) return
                    serviceScope.launch {
                        val (ok, err) = ContactsSmsHelper.sendSms(this@GatewayForegroundService, to, body, slot)
                        val msg = SmsMessageEntry(
                            id = "out-$reqId",
                            address = to,
                            body = body,
                            direction = "out",
                            timestamp = System.currentTimeMillis(),
                            simSlot = slot,
                            status = if (ok) "sent" else "failed",
                            error = if (ok) null else err,
                            requestId = reqId
                        )
                        appendLog(if (ok) "Sent text to $to via SIM ${slot + 1}" else "SMS send failed: $err")
                        broadcastSignaling(
                            SignalingEnvelope(
                                type = "SMS_SENT",
                                requestId = reqId,
                                success = ok,
                                message = err,
                                smsMessage = msg
                            )
                        )
                    }
                }
                "HEARTBEAT" -> {
                    safeSend(
                        conn,
                        TrrnJson.encode(
                            SignalingEnvelope(
                                type = "HEARTBEAT",
                                deviceId = _state.value.deviceId,
                                seq = env.seq,
                                timestamp = System.currentTimeMillis()
                            )
                        )
                    )
                }
            }
        }

        override fun onClose(conn: WebSocket, code: Int, reason: String, remote: Boolean) {
            clientSyncJobs.remove(conn)?.cancel()
            val wasPresent = authenticatedClients.remove(conn) != null
            pendingRoles.remove(conn)
            clientRoles.remove(conn)
            clientLastSeenMs.remove(conn)
            if (wasPresent) {
                handleAllClientsLostIfEmpty()
            }
        }

        override fun onError(conn: WebSocket?, ex: Exception) {
            appendLog("Connection notice: ${ex.message}")
            if (conn != null && !conn.isOpen) {
                clientSyncJobs.remove(conn)?.cancel()
                val wasPresent = authenticatedClients.remove(conn) != null
                pendingRoles.remove(conn)
                clientRoles.remove(conn)
                clientLastSeenMs.remove(conn)
                if (wasPresent) {
                    handleAllClientsLostIfEmpty()
                }
            }
        }

        override fun onStart() {
            appendLog("Waiting for Actor phone on same Wi-Fi or Hotspot")
        }
    }

    companion object {
        private const val CHANNEL_ID = "trrn_gateway_channel"
        private const val FALLBACK_CHANNEL_ID = "trrn_fallback_calls"
        private const val NOTIFICATION_ID = 47800
        private const val FALLBACK_NOTIFICATION_ID = 47801
    }
}

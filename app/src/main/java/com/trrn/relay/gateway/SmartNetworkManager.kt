package com.trrn.relay.gateway

import android.content.Context
import android.net.wifi.WifiManager
import com.trrn.relay.data.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Root-powered Wi-Fi & Hotspot auto-recovery for the Actual Android phone:
 * - Remembers every Wi-Fi SSID that successfully connected both phones (last one first).
 * - When paired but disconnected:
 *   1. Turns Wi-Fi ON if off (`svc wifi enable`).
 *   2. Force-connects to the last/saved shared Wi-Fi network if visible.
 *   3. If none of the saved shared Wi-Fi networks are available, enables Mobile Hotspot
 *      and signals the Actor iPhone over Bluetooth LE ("HS:<ssid>") to connect.
 *   4. While running fallback Hotspot (and still disconnected), periodically checks if
 *      a saved shared Wi-Fi network returned; if found, stops Hotspot and reconnects to it.
 * - Never drops or switches networks while the Actor iPhone is actively connected!
 */
class SmartNetworkManager(
    private val context: Context,
    private val prefs: AppPreferences,
    private val isActorConnected: () -> Boolean,
    private val onHotspotSignalChanged: (Boolean, String) -> Unit,
    private val onStatusChanged: (String) -> Unit,
    private val onLog: (String) -> Unit
) {
    private val wifiManager = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    private var monitorJob: Job? = null
    private val hotspotActive = AtomicBoolean(false)
    private var lastHotspotSwitchMs = 0L
    private var lastWifiRetryMs = 0L
    private var disconnectedSinceMs = 0L
    @Volatile private var cachedRootSsid: String? = null
    @Volatile private var lastSsidNetworkEpoch: Int = -1
    @Volatile private var lastRootSsidCheckMs: Long = 0L
    private val networkEpoch = java.util.concurrent.atomic.AtomicInteger(0)

    fun onNetworkChanged() {
        networkEpoch.incrementAndGet()
        cachedRootSsid = null
        lastRootSsidCheckMs = 0L
    }

    @Volatile
    var currentStatusNote: String = "Auto Wi-Fi/Hotspot ready"
        private set

    fun isFallbackHotspotActive(): Boolean = hotspotActive.get()

    fun start(scope: CoroutineScope) {
        if (monitorJob?.isActive == true) return
        monitorJob = scope.launch(Dispatchers.IO) {
            // Brief startup wait so existing Wi-Fi finishes associating after boot
            delay(5_000L)
            while (isActive) {
                if (!prefs.isGatewayBound() || !prefs.isAutoNetworkRecoveryEnabled()) {
                    if (hotspotActive.get()) {
                        onHotspotSignalChanged(false, "")
                    }
                    delay(12_000L)
                    continue
                }

                if (isActorConnected()) {
                    disconnectedSinceMs = 0L
                    // Record the currently connected Wi-Fi SSID as a known shared network
                    val ssid = readCurrentWifiSsid()
                    if (!ssid.isNullOrBlank()) {
                        val before = prefs.getLastSharedWifiSsid()
                        prefs.rememberSharedWifiSsid(ssid)
                        if (before != ssid) {
                            onLog("Remembered shared Wi-Fi: $ssid")
                        }
                        updateStatus("Connected on shared Wi-Fi ($ssid)")
                    } else if (hotspotActive.get()) {
                        updateStatus("Connected via Hotspot")
                    } else {
                        updateStatus("Connected")
                    }
                    onHotspotSignalChanged(false, "")
                    delay(15_000L)
                    continue
                }

                // Actor is paired but NOT currently connected — run recovery carefully
                val savedSsids = prefs.getSharedWifiSsids()
                val now = System.currentTimeMillis()
                if (disconnectedSinceMs == 0L) {
                    disconnectedSinceMs = now
                }

                if (hotspotActive.get()) {
                    // Check every ~45s if a remembered shared Wi-Fi network is back in range
                    if (savedSsids.isNotEmpty() && now - lastHotspotSwitchMs > 45_000L) {
                        val visibleShared = findVisibleSharedWifi(savedSsids)
                        if (visibleShared != null) {
                            onLog("Saved shared Wi-Fi '$visibleShared' is back — turning off Hotspot and connecting...")
                            updateStatus("Switching back to Wi-Fi ($visibleShared)...")
                            disableHotspotViaRoot()
                            onHotspotSignalChanged(false, "")
                            hotspotActive.set(false)
                            delay(2_000L)
                            ensureWifiEnabledViaRoot()
                            delay(2_500L)
                            forceConnectWifiViaRoot(visibleShared)
                            lastWifiRetryMs = System.currentTimeMillis()
                            delay(10_000L)
                            continue
                        }
                        lastHotspotSwitchMs = now
                    }
                    delay(10_000L)
                    continue
                }

                // 1. Ensure Wi-Fi is ON
                val wifiOn = wifiManager?.isWifiEnabled == true
                if (!wifiOn) {
                    onLog("Wi-Fi is off — turning it ON automatically via root...")
                    updateStatus("Turning Wi-Fi ON...")
                    ensureWifiEnabledViaRoot()
                    delay(4_500L)
                }

                // 2. Check if already on a Wi-Fi network; NEVER rip phone off a working Wi-Fi while Actor may still be connecting
                val currentSsid = readCurrentWifiSsid()
                val alreadyOnShared = currentSsid != null && savedSsids.any { it.equals(currentSsid, ignoreCase = true) }

                if (alreadyOnShared) {
                    updateStatus("Waiting for Actor on $currentSsid")
                    delay(10_000L)
                    continue
                }
                if (currentSsid != null && savedSsids.isEmpty()) {
                    // First connect on this device: stay on current Wi-Fi instead of interrupting with Hotspot
                    updateStatus("Waiting for Actor on $currentSsid")
                    delay(10_000L)
                    continue
                }
                if (currentSsid != null && now - disconnectedSinceMs < 60_000L) {
                    // Give Actor plenty of time to reconnect on the current Wi-Fi before switching networks
                    updateStatus("Waiting for Actor on $currentSsid...")
                    delay(8_000L)
                    continue
                }

                if (savedSsids.isNotEmpty() && now - lastWifiRetryMs > 20_000L) {
                    val target = findVisibleSharedWifi(savedSsids)
                    if (target != null) {
                        onLog("Trying saved shared Wi-Fi '$target' via root...")
                        updateStatus("Connecting to saved Wi-Fi ($target)...")
                        val triggered = forceConnectWifiViaRoot(target)
                        lastWifiRetryMs = now
                        if (triggered) {
                            delay(10_000L)
                            if (isActorConnected()) continue
                            val afterSsid = readCurrentWifiSsid()
                            if (afterSsid != null && savedSsids.any { it.equals(afterSsid, ignoreCase = true) }) {
                                updateStatus("Waiting for Actor on $afterSsid")
                                continue
                            }
                        }
                    }
                }

                // 3. No Wi-Fi connected (or disconnected > 60s with no saved shared Wi-Fi) — open Hotspot & signal iPhone via BLE
                if (ActualChecklistHelper.isHotspotActive()) {
                    hotspotActive.set(true)
                    onHotspotSignalChanged(true, prefs.getHotspotSsid().take(12))
                    updateStatus("Hotspot active (${prefs.getHotspotSsid()}) — signaling iPhone via Bluetooth")
                    delay(10_000L)
                    continue
                }
                if ((currentSsid == null && now - disconnectedSinceMs > 20_000L) ||
                    (savedSsids.isNotEmpty() && now - disconnectedSinceMs > 75_000L)) {
                    if (now - lastHotspotSwitchMs > 30_000L) {
                        val hsSsid = prefs.getHotspotSsid()
                        val hsPass = prefs.getHotspotPassword()
                        onLog("Saved Wi-Fi unavailable — opening Hotspot ($hsSsid) & signaling Actor via Bluetooth...")
                        updateStatus("Hotspot active ($hsSsid) — signaling iPhone via Bluetooth")
                        val ok = enableHotspotViaRoot(hsSsid, hsPass)
                        lastHotspotSwitchMs = System.currentTimeMillis()
                        if (ok) {
                            hotspotActive.set(true)
                            onHotspotSignalChanged(true, hsSsid.take(12))
                        } else {
                            updateStatus("Could not start Hotspot automatically on this ROM")
                        }
                    }
                }

                delay(10_000L)
            }
        }
    }

    fun stop() {
        monitorJob?.cancel()
        monitorJob = null
        if (hotspotActive.getAndSet(false)) {
            onHotspotSignalChanged(false, "")
        }
    }

    fun readCurrentWifiSsid(): String? {
        // 1. Try standard WifiManager first (zero root / zero toast when Location permission is granted)
        val fromApi = runCatching {
            @Suppress("DEPRECATION")
            val info = wifiManager?.connectionInfo
            info?.ssid?.trim()?.removeSurrounding("\"")?.takeIf {
                it.isNotBlank() && !it.equals("<unknown ssid>", ignoreCase = true) && it != "0x"
            }
        }.getOrNull()
        if (!fromApi.isNullOrBlank()) {
            cachedRootSsid = fromApi
            lastSsidNetworkEpoch = networkEpoch.get()
            return fromApi
        }

        // 2. Reuse cached result (even null) if network hasn't changed recently (prevents repeated root calls)
        val epoch = networkEpoch.get()
        val nowMs = System.currentTimeMillis()
        if (lastSsidNetworkEpoch == epoch && (cachedRootSsid != null || nowMs - lastRootSsidCheckMs < 60_000L)) {
            return cachedRootSsid
        }
        if (wifiManager?.isWifiEnabled != true) {
            cachedRootSsid = null
            lastSsidNetworkEpoch = epoch
            lastRootSsidCheckMs = nowMs
            return null
        }

        // 3. Root fallback via single persistent RootShell
        val fromRoot = runCatching {
            val out = runSu("cmd wifi status 2>/dev/null || dumpsys wifi 2>/dev/null | grep -m1 'SSID:'")
            val regex = Regex("""SSID:\s*"?([^",\n\r]+)"?""")
            regex.find(out)?.groupValues?.getOrNull(1)
                ?.trim()
                ?.removeSurrounding("\"")
                ?.takeIf { it.isNotBlank() && !it.equals("<unknown ssid>", ignoreCase = true) }
        }.getOrNull()
        cachedRootSsid = fromRoot
        lastSsidNetworkEpoch = epoch
        lastRootSsidCheckMs = nowMs
        return fromRoot
    }

    private fun findVisibleSharedWifi(savedSsids: List<String>): String? {
        return runCatching {
            runSu("cmd wifi start-scan 2>/dev/null")
            val scan = runSu("cmd wifi list-scan-results 2>/dev/null")
            if (scan.isBlank()) return@runCatching null
            savedSsids.firstOrNull { ssid ->
                val tokenRegex = Regex("(?i)(?:^|\\s|\")" + Regex.escape(ssid) + "(?:\\s|\"|$)")
                scan.lines().any { line -> tokenRegex.containsMatchIn(line) }
            }
        }.getOrNull()
    }

    private fun ensureWifiEnabledViaRoot() {
        runSu("svc wifi enable 2>/dev/null || cmd wifi set-wifi-enabled enabled 2>/dev/null")
    }

    private fun forceConnectWifiViaRoot(ssid: String): Boolean {
        val safeSsid = ssid.replace("'", "'\"'\"'")
        // Look up the existing saved networkId so we can select it via wpa_cli without needing the password
        val listOut = runSu("cmd wifi list-networks 2>/dev/null")
        val tokenRegex = Regex("(?i)(?:^|\\s|\")" + Regex.escape(ssid) + "(?:\\s|\"|$)")
        val netId = listOut.lines().firstOrNull { line ->
            tokenRegex.containsMatchIn(line)
        }?.trim()?.split(Regex("\\s+"))?.firstOrNull()?.takeIf { it.all(Char::isDigit) }

        if (netId != null) {
            val out = runSu(
                "wpa_cli -i wlan0 enable_network $netId 2>/dev/null && wpa_cli -i wlan0 select_network $netId 2>/dev/null"
            )
            if (out.contains("OK", ignoreCase = true)) {
                return true
            }
        }
        val res = runSu("cmd wifi connect-network '$safeSsid' open 2>/dev/null")
        return res.isNotBlank() && !res.contains("error", ignoreCase = true) && !res.contains("usage", ignoreCase = true)
    }

    private fun enableHotspotViaRoot(ssid: String, password: String): Boolean {
        val safeSsid = ssid.replace("'", "'\"'\"'")
        val safePass = password.replace("'", "'\"'\"'")
        val cmd = if (password.length >= 8) {
            "cmd wifi start-softap '$safeSsid' wpa2 '$safePass' 2>/dev/null || cmd connectivity start-tethering wifi 2>/dev/null"
        } else {
            "cmd wifi start-softap '$safeSsid' open 2>/dev/null || cmd connectivity start-tethering wifi 2>/dev/null"
        }
        val out = runSu(cmd)
        // Double-check whether softap/tethering interface came up
        val status = runSu("cmd wifi status 2>/dev/null; ip addr show 2>/dev/null | grep -E 'ap0|wlan1|swlan0|softap'")
        return status.contains("ap0") || status.contains("wlan1") || status.contains("swlan0") ||
            status.contains("softap", ignoreCase = true) ||
            out.contains("started", ignoreCase = true) ||
            out.contains("success", ignoreCase = true)
    }

    private fun disableHotspotViaRoot() {
        runSu("cmd wifi stop-softap 2>/dev/null || cmd connectivity stop-tethering wifi 2>/dev/null")
    }

    private fun updateStatus(note: String) {
        currentStatusNote = note
        onStatusChanged(note)
    }

    private fun runSu(command: String): String {
        if (!RootShell.hasRoot()) return ""
        return RootShell.exec(command).output
    }
}

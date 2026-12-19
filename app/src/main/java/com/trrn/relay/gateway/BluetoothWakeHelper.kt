package com.trrn.relay.gateway

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.net.wifi.WifiManager
import android.os.ParcelUuid
import java.util.UUID

/**
 * Bluetooth Low Energy proximity & signaling addon.
 * - Advertises & scans the shared TRRN service UUID.
 * - When Android opens its fallback Mobile Hotspot, attaches service data "HS:<hint>"
 *   so the paired Actor iPhone knows immediately to connect over Hotspot.
 */
class BluetoothWakeHelper(
    private val context: Context,
    private val onLog: (String) -> Unit,
    private val onPeerSpotted: () -> Unit
) {
    private var advertiser: BluetoothLeAdvertiser? = null
    private var scanner: BluetoothLeScanner? = null
    private var lastTriggerMs = 0L
    @Volatile private var hotspotBeaconActive = false
    @Volatile private var hotspotHint = ""
    @Volatile private var started = false

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
            onLog(
                if (hotspotBeaconActive) {
                    "Bluetooth Hotspot signal active for Actor iPhone."
                } else {
                    "Bluetooth auto-wake advertising active."
                }
            )
        }

        override fun onStartFailure(errorCode: Int) {
            onLog("Bluetooth advertising unavailable (code $errorCode).")
        }
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult?) {
            val now = System.currentTimeMillis()
            if (now - lastTriggerMs < 15_000L) return
            lastTriggerMs = now
            onLog("Paired Actor phone spotted via Bluetooth — checking Wi-Fi/Hotspot...")
            ensureWifiReadyForReconnect()
            onPeerSpotted()
        }
    }

    @SuppressLint("MissingPermission")
    fun start() {
        started = true
        if (!ActualChecklistHelper.hasBluetoothPermissions(context)) {
            onLog("Bluetooth permission needed for auto-wake and Hotspot signal.")
            return
        }
        runCatching {
            val bm = context.getSystemService(BluetoothManager::class.java) ?: return
            val adapter = bm.adapter ?: return
            if (!adapter.isEnabled) {
                onLog("Bluetooth is off — turn it on for auto-wake and Hotspot signal.")
                return
            }

            advertiser = adapter.bluetoothLeAdvertiser
            restartAdvertising()

            scanner = adapter.bluetoothLeScanner
            val filter = ScanFilter.Builder().setServiceUuid(SERVICE_UUID).build()
            val scanSettings = ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_POWER)
                .build()
            runCatching { scanner?.stopScan(scanCallback) }
            scanner?.startScan(listOf(filter), scanSettings, scanCallback)
        }
    }

    @SuppressLint("MissingPermission")
    fun setHotspotBeaconActive(active: Boolean, hint: String = "") {
        val changed = hotspotBeaconActive != active || hotspotHint != hint
        hotspotBeaconActive = active
        hotspotHint = hint.take(12)
        if (started && changed) {
            restartAdvertising()
        }
    }

    @SuppressLint("MissingPermission")
    private fun restartAdvertising() {
        runCatching {
            val adv = advertiser ?: return
            runCatching { adv.stopAdvertising(advertiseCallback) }
            val settings = AdvertiseSettings.Builder()
                .setAdvertiseMode(
                    if (hotspotBeaconActive) AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY
                    else AdvertiseSettings.ADVERTISE_MODE_LOW_POWER
                )
                .setTxPowerLevel(
                    if (hotspotBeaconActive) AdvertiseSettings.ADVERTISE_TX_POWER_HIGH
                    else AdvertiseSettings.ADVERTISE_TX_POWER_LOW
                )
                .setConnectable(false)
                .build()
            val builder = AdvertiseData.Builder()
                .addServiceUuid(SERVICE_UUID)
                .setIncludeDeviceName(false)
            if (hotspotBeaconActive) {
                val payload = "HS:$hotspotHint".toByteArray(Charsets.UTF_8).take(16).toByteArray()
                builder.addServiceData(SERVICE_UUID, payload)
            }
            adv.startAdvertising(settings, builder.build(), advertiseCallback)
        }
    }

    @SuppressLint("MissingPermission")
    fun stop() {
        started = false
        hotspotBeaconActive = false
        runCatching { advertiser?.stopAdvertising(advertiseCallback) }
        runCatching { scanner?.stopScan(scanCallback) }
        advertiser = null
        scanner = null
    }

    private fun ensureWifiReadyForReconnect() {
        if (hotspotBeaconActive) return
        Thread {
            runCatching {
                val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                if (wifi != null && !wifi.isWifiEnabled && RootShell.hasRoot()) {
                    RootShell.exec("svc wifi enable 2>/dev/null || cmd wifi set-wifi-enabled enabled 2>/dev/null")
                }
            }
        }.start()
    }

    companion object {
        val SERVICE_UUID: ParcelUuid = ParcelUuid(UUID.fromString("6E400001-7F3A-4B2C-9E55-5452524E4150"))
    }
}

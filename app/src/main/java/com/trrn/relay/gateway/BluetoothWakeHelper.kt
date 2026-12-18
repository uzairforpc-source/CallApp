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
 * Optional Bluetooth Low Energy proximity addon.
 * Once paired, both phones advertise/scan a shared TRRN service UUID.
 * When the paired Actor phone comes into Bluetooth range, this tries to wake Wi-Fi
 * (via root `svc wifi enable` when available) so both phones reconnect on the same Wi-Fi/hotspot automatically.
 */
class BluetoothWakeHelper(
    private val context: Context,
    private val onLog: (String) -> Unit,
    private val onPeerSpotted: () -> Unit
) {
    private var advertiser: BluetoothLeAdvertiser? = null
    private var scanner: BluetoothLeScanner? = null
    private var lastTriggerMs = 0L

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
            onLog("Bluetooth auto-wake advertising active.")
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
        runCatching {
            val bm = context.getSystemService(BluetoothManager::class.java) ?: return
            val adapter = bm.adapter ?: return
            if (!adapter.isEnabled) return

            advertiser = adapter.bluetoothLeAdvertiser
            val settings = AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_POWER)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_LOW)
                .setConnectable(false)
                .build()
            val data = AdvertiseData.Builder()
                .addServiceUuid(SERVICE_UUID)
                .setIncludeDeviceName(false)
                .build()
            advertiser?.startAdvertising(settings, data, advertiseCallback)

            scanner = adapter.bluetoothLeScanner
            val filter = ScanFilter.Builder().setServiceUuid(SERVICE_UUID).build()
            val scanSettings = ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_POWER)
                .build()
            scanner?.startScan(listOf(filter), scanSettings, scanCallback)
        }
    }

    @SuppressLint("MissingPermission")
    fun stop() {
        runCatching { advertiser?.stopAdvertising(advertiseCallback) }
        runCatching { scanner?.stopScan(scanCallback) }
        advertiser = null
        scanner = null
    }

    private fun ensureWifiReadyForReconnect() {
        runCatching {
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            if (wifi != null && !wifi.isWifiEnabled) {
                // On rooted Magisk devices, re-enable Wi-Fi automatically without user tap
                Runtime.getRuntime().exec(arrayOf("su", "-c", "svc wifi enable"))
            }
        }
    }

    companion object {
        val SERVICE_UUID: ParcelUuid = ParcelUuid(UUID.fromString("6E400001-7F3A-4B2C-9E55-5452524E4150"))
    }
}

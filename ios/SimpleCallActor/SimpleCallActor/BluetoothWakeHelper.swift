import Foundation
import CoreBluetooth

/// Optional Bluetooth LE proximity addon.
/// Once paired, scans for and advertises the shared TRRN service UUID.
/// When the paired Actual phone is detected nearby, triggers immediate Wi-Fi / Hotspot / VPN reconnect.
final class BluetoothWakeHelper: NSObject, CBCentralManagerDelegate, CBPeripheralManagerDelegate {
    static let serviceUUID = CBUUID(string: "6E400001-7F3A-4B2C-9E55-5452524E4150")

    private var centralManager: CBCentralManager?
    private var peripheralManager: CBPeripheralManager?
    private var isActive = false
    private var lastTrigger = Date.distantPast

    var onPeerSpotted: (() -> Void)?
    var onHotspotSignalDetected: ((String) -> Void)?
    var onStatusChanged: ((String) -> Void)?

    private var lastHotspotTrigger = Date.distantPast

    func start() {
        isActive = true
        if centralManager == nil {
            centralManager = CBCentralManager(delegate: self, queue: .main)
        } else {
            beginScanningIfReady()
        }
        if peripheralManager == nil {
            peripheralManager = CBPeripheralManager(delegate: self, queue: .main)
        } else {
            beginAdvertisingIfReady()
        }
    }

    func stop() {
        isActive = false
        centralManager?.stopScan()
        peripheralManager?.stopAdvertising()
        onStatusChanged?("Bluetooth Auto-Wake is off.")
    }

    private func beginScanningIfReady() {
        guard isActive, let central = centralManager, central.state == .poweredOn else { return }
        central.scanForPeripherals(withServices: [Self.serviceUUID], options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
        onStatusChanged?("Bluetooth Auto-Wake active — watching for Actual phone.")
    }

    private func beginAdvertisingIfReady() {
        guard isActive, let peripheral = peripheralManager, peripheral.state == .poweredOn else { return }
        peripheral.stopAdvertising()
        peripheral.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [Self.serviceUUID]])
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            beginScanningIfReady()
        case .poweredOff:
            onStatusChanged?("Turn on Bluetooth to enable proximity auto-wake.")
        case .unauthorized:
            onStatusChanged?("Allow Bluetooth access in iPhone Settings for auto-wake.")
        default:
            break
        }
    }

    func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        if peripheral.state == .poweredOn {
            beginAdvertisingIfReady()
        }
    }

    func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        let now = Date()
        if let serviceDataMap = advertisementData[CBAdvertisementDataServiceDataKey] as? [CBUUID: Data],
           let raw = serviceDataMap[Self.serviceUUID],
           let text = String(data: raw, encoding: .utf8),
           text.hasPrefix("HS:") {
            let hint = String(text.dropFirst(3)).trimmingCharacters(in: .whitespacesAndNewlines)
            if now.timeIntervalSince(lastHotspotTrigger) >= 20 {
                lastHotspotTrigger = now
                let label = hint.isEmpty ? "Actual Phone Hotspot" : hint
                onStatusChanged?("Actual phone opened Hotspot (\(label)) — join it to reconnect.")
                onHotspotSignalDetected?(label)
            }
            return
        }

        guard now.timeIntervalSince(lastTrigger) >= 12 else { return }
        lastTrigger = now
        onStatusChanged?("Actual phone nearby via Bluetooth — reconnecting over Wi-Fi/Hotspot...")
        onPeerSpotted?()
    }
}

import Foundation
import AVFoundation

/// Optional silent background keep-alive so SMS & OTP codes arrive quickly while locked.
/// Mixes silently with music and pauses safely if interrupted.
final class MessagesKeepAlive {
    static let shared = MessagesKeepAlive()

    private var player: AVAudioPlayer?
    private var enabled = false

    private init() {}

    func setEnabled(_ enabled: Bool) {
        self.enabled = enabled
        if enabled {
            start()
        } else {
            stop()
        }
    }

    private func start() {
        guard enabled else { return }
        if player?.isPlaying == true { return }
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try? session.setActive(true)

        let wav = Self.makeSilentWav()
        if let p = try? AVAudioPlayer(data: wav, fileTypeHint: AVFileType.wav.rawValue) {
            p.numberOfLoops = -1
            p.volume = 0.0
            p.prepareToPlay()
            p.play()
            self.player = p
        }
    }

    private func stop() {
        player?.stop()
        player = nil
    }

    private static func makeSilentWav() -> Data {
        let sampleRate = 8000
        let sampleCount = 8000 // 1 second of silence
        let dataSize = UInt32(sampleCount * 2)
        let chunkSize = UInt32(36) + dataSize
        var out = Data(capacity: 44 + Int(dataSize))
        out.append(contentsOf: "RIFF".utf8)
        appendLE(chunkSize, to: &out)
        out.append(contentsOf: "WAVE".utf8)
        out.append(contentsOf: "fmt ".utf8)
        appendLE(UInt32(16), to: &out)
        appendLE(UInt16(1), to: &out)
        appendLE(UInt16(1), to: &out)
        appendLE(UInt32(sampleRate), to: &out)
        appendLE(UInt32(sampleRate * 2), to: &out)
        appendLE(UInt16(2), to: &out)
        appendLE(UInt16(16), to: &out)
        out.append(contentsOf: "data".utf8)
        appendLE(dataSize, to: &out)
        out.append(Data(repeating: 0, count: Int(dataSize)))
        return out
    }

    private static func appendLE<T: FixedWidthInteger>(_ value: T, to data: inout Data) {
        var v = value.littleEndian
        withUnsafeBytes(of: &v) { data.append(contentsOf: $0) }
    }
}

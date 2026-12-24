// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// SHA-256 under CryptoKit's name, for run.sh where there is no CryptoKit. Tests only: never in the app.
import Foundation

public struct SHA256 {
    private static let k: [UInt32] = {
        var out: [UInt32] = [], n = 2
        while out.count < 64 { // the first 64 primes' cube roots
            if (2..<n).allSatisfy({ n % $0 != 0 }) {
                let r = Foundation.pow(Double(n), 1.0 / 3.0)
                out.append(UInt32(truncatingIfNeeded: Int64((r - r.rounded(.down)) * 4294967296)))
            }
            n += 1
        }
        return out
    }()
    private var h: [UInt32] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]
    private var rest: [UInt8] = []
    private var n: UInt64 = 0
    private var w = [UInt32](repeating: 0, count: 64)
    public init() {}

    private mutating func block(_ p: UnsafePointer<UInt8>) {
        func rot(_ x: UInt32, _ c: UInt32) -> UInt32 { (x >> c) | (x << (32 - c)) }
        for i in 0..<16 { w[i] = UInt32(p[i * 4]) << 24 | UInt32(p[i * 4 + 1]) << 16 | UInt32(p[i * 4 + 2]) << 8 | UInt32(p[i * 4 + 3]) }
        for i in 16..<64 {
            let s0 = rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >> 3), s1 = rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >> 10)
            w[i] = w[i - 16] &+ s0 &+ w[i - 7] &+ s1
        }
        var (a, b, c, d, e, f, g, x) = (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7])
        for i in 0..<64 {
            let t1 = x &+ (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) &+ ((e & f) ^ (~e & g)) &+ Self.k[i] &+ w[i]
            let t2 = (rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) &+ ((a & b) ^ (a & c) ^ (b & c))
            (x, g, f, e, d, c, b, a) = (g, f, e, d &+ t1, c, b, a, t1 &+ t2)
        }
        for (i, v) in [a, b, c, d, e, f, g, x].enumerated() { h[i] = h[i] &+ v }
    }

    public mutating func update(bufferPointer: UnsafeRawBufferPointer) {
        n += UInt64(bufferPointer.count)
        rest.append(contentsOf: bufferPointer)
        let whole = rest.count / 64 * 64
        let r = rest
        r.withUnsafeBufferPointer { b in for i in stride(from: 0, to: whole, by: 64) { block(b.baseAddress! + i) } }
        rest.removeFirst(whole)
    }
    public mutating func update(data: Data) { data.withUnsafeBytes { update(bufferPointer: $0) } }

    public func finalize() -> [UInt8] {
        var c = self
        let bits = n * 8
        var pad: [UInt8] = [0x80]
        while (rest.count + pad.count) % 64 != 56 { pad.append(0) }
        for i in (0..<8).reversed() { pad.append(UInt8(truncatingIfNeeded: bits >> UInt64(i * 8))) }
        pad.withUnsafeBytes { c.update(bufferPointer: $0) }
        return c.h.flatMap { [UInt8(truncatingIfNeeded: $0 >> 24), UInt8(truncatingIfNeeded: $0 >> 16), UInt8(truncatingIfNeeded: $0 >> 8), UInt8(truncatingIfNeeded: $0)] }
    }
}

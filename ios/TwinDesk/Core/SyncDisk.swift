// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The synced folders' files (SyncEngine.swift): the system's own calls, which say why something couldn't
// be read. "It isn't there" and "I couldn't look" are never the same answer here: only the first may
// become a deletion on another device.
import Foundation
import CryptoKit
#if canImport(Darwin)
import Darwin
#else
import Glibc
#endif

private typealias FileStat = stat

struct SyncError: Error, CustomStringConvertible {
    let description: String
    init(_ s: String) { description = s }
    static func os(_ what: String) -> SyncError { SyncError("\(what): \(String(cString: strerror(errno)))") }
}

enum SyncDisk {
    struct Stat {
        enum Kind { case file, dir, link, other }
        let kind: Kind
        let size: Int64
        let m: Int64 // ms
        let cloudOnly: Bool // its bytes aren't on this device (iCloud and the like): reading would download them
    }

    // nil: really not there. Throws: couldn't look. A link is itself, not what it points to.
    static func stat(_ path: String) throws -> Stat? {
        var s = FileStat()
        if lstat(path, &s) != 0 {
            if errno == ENOENT || errno == ENOTDIR { return nil }
            throw SyncError.os("stat")
        }
        #if canImport(Darwin)
        let t = s.st_mtimespec
        let cloud = s.st_flags & 0x4000_0000 != 0 // SF_DATALESS
        #else
        let t = s.st_mtim
        let cloud = false
        #endif
        let kind: Stat.Kind
        switch s.st_mode & S_IFMT {
        case S_IFREG: kind = .file
        case S_IFDIR: kind = .dir
        case S_IFLNK: kind = .link
        default: kind = .other
        }
        return Stat(kind: kind, size: Int64(s.st_size), m: Int64(t.tv_sec) * 1000 + Int64(t.tv_nsec) / 1_000_000, cloudOnly: cloud)
    }

    // What Foundation makes on the way is let go at once: an index has up to 100,000 lines.
    static func pooled<T>(_ f: () throws -> T) rethrows -> T {
        #if canImport(ObjectiveC)
        return try autoreleasepool { try f() }
        #else
        return try f()
        #endif
    }

    static func exists(_ path: String) -> Bool { ((try? stat(path)) ?? nil) != nil }
    static func isDir(_ path: String) -> Bool { ((try? stat(path)) ?? nil)?.kind == .dir }
    static func isFile(_ path: String) -> Bool { ((try? stat(path)) ?? nil)?.kind == .file }

    // The names in a folder. nil: the folder isn't there. Throws: it couldn't be read to its end.
    static func list(_ dir: String) throws -> [String]? {
        guard let d = opendir(dir) else {
            if errno == ENOENT || errno == ENOTDIR { return nil }
            throw SyncError.os("list")
        }
        defer { closedir(d) }
        var out: [String] = []
        while true {
            errno = 0
            guard let e = readdir(d) else {
                if errno != 0 { throw SyncError.os("list") }
                return out
            }
            let name = withUnsafePointer(to: &e.pointee.d_name) { p in
                p.withMemoryRebound(to: CChar.self, capacity: 1024) { String(validatingUTF8: $0) }
            }
            guard let n = name else { throw SyncError("a name that isn’t text") }
            if n != "." && n != ".." { out.append(n) }
        }
    }

    static func makeDirs(_ path: String) -> Bool {
        if isDir(path) { return true }
        return (try? FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)) != nil
    }

    // Never over something that is there.
    static func move(_ from: String, _ to: String) throws {
        #if canImport(Darwin)
        if renamex_np(from, to, UInt32(RENAME_EXCL)) == 0 { return }
        if errno != ENOTSUP && errno != EINVAL { throw SyncError.os("move") } // (a USB stick may not know the flag)
        #endif
        if try stat(to) != nil { throw SyncError("move: something is there") }
        if rename(from, to) != 0 { throw SyncError.os("move") }
    }

    static func setTime(_ path: String, _ ms: Int64) {
        let t = timespec(tv_sec: Int(ms / 1000), tv_nsec: Int(ms % 1000) * 1_000_000)
        _ = utimensat(AT_FDCWD, path, [t, t], 0)
    }

    // On the disk before it takes a file's place.
    static func flush(_ path: String) -> Bool {
        let fd = open(path, O_RDONLY)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        return fsync(fd) == 0
    }

    static func write(_ path: String, _ text: String) throws {
        try Data(text.utf8).write(to: URL(fileURLWithPath: path))
        if !flush(path) { throw SyncError.os("write") }
    }

    static func read(_ path: String) -> String? { (try? Data(contentsOf: URL(fileURLWithPath: path))).map { String(decoding: $0, as: UTF8.self) } }

    static func remove(_ path: String) { try? FileManager.default.removeItem(atPath: path) }

    // stop: a file of gigabytes ends early when its folder is switched off.
    static func hash(_ path: String, stop: () -> Bool) throws -> String {
        let fd = open(path, O_RDONLY | O_NOFOLLOW)
        guard fd >= 0 else { throw SyncError.os("read") }
        defer { close(fd) }
        var h = SHA256()
        let size = 256 * 1024
        let buf = UnsafeMutableRawPointer.allocate(byteCount: size, alignment: 16)
        defer { buf.deallocate() }
        while true {
            if stop() { throw SyncError("stopped") }
            let n = systemRead(fd, buf, size)
            if n < 0 { if errno == EINTR { continue }; throw SyncError.os("read") }
            if n == 0 { break }
            h.update(bufferPointer: UnsafeRawBufferPointer(start: buf, count: n))
        }
        return Data(h.finalize()).hex
    }

    // Free for a file the person wants (what iOS would clear for it counts); 0: not known.
    static func free(_ path: String) -> Int64 {
        #if canImport(Darwin)
        let v = try? URL(fileURLWithPath: path).resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        if let n = v?.volumeAvailableCapacityForImportantUsage, n > 0 { return n }
        #endif
        return ((try? FileManager.default.attributesOfFileSystem(forPath: path))?[.systemFreeSize] as? NSNumber)?.int64Value ?? 0
    }
}

private func systemRead(_ fd: Int32, _ buf: UnsafeMutableRawPointer, _ n: Int) -> Int { read(fd, buf, n) }

// A value read on the page's thread and written on a folder's.
@propertyWrapper
final class Locked<T> {
    private let lock = NSLock()
    private var value: T
    init(wrappedValue: T) { value = wrappedValue }
    var wrappedValue: T {
        get { lock.lock(); defer { lock.unlock() }; return value }
        set { lock.lock(); value = newValue; lock.unlock() }
    }
}

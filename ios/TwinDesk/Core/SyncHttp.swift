// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A synced folder's bytes (SyncLink.swift): HTTPS on the session's port, through the session's own
// URLSession, whose certificate check is the paired computer's (Link.swift), so neither a file nor the
// token goes to anyone else. A transfer iOS cuts off (the app suspended) comes from its start another time.
import Foundation

final class SyncHttp: SyncTransport {
    private let base: String // https://address:port
    private let token: String
    private let session: URLSession
    private let lock = NSLock()
    private var tasks: [Int: URLSessionTask] = [:]
    private var cancelled = false

    init(base: String, token: String, session: URLSession) { self.base = base; self.token = token; self.session = session }

    private func request(_ path: String, _ method: String) -> URLRequest? {
        guard let u = URL(string: base + path) else { return nil }
        var r = URLRequest(url: u)
        r.httpMethod = method
        r.setValue(token, forHTTPHeaderField: SyncLink.header)
        r.timeoutInterval = 30 // of silence
        r.cachePolicy = .reloadIgnoringLocalCacheData
        return r
    }

    private func go(_ t: URLSessionTask) {
        lock.lock()
        let off = cancelled
        if !off { tasks[t.taskIdentifier] = t }
        lock.unlock()
        t.priority = URLSessionTask.lowPriority // files someone sends go first
        t.resume()
        if off { t.cancel() } // its completion still says so
    }
    private func over(_ id: Int) { lock.lock(); tasks[id] = nil; lock.unlock() }
    private static func ok(_ r: URLResponse?, _ e: Error?) -> Bool { e == nil && (r as? HTTPURLResponse)?.statusCode == 200 }

    func get(_ pathAndQuery: String, to: String, _ done: @escaping (Bool) -> Void) {
        guard let r = request(pathAndQuery, "GET") else { return done(false) }
        var id = 0
        let t = session.downloadTask(with: r) { [weak self] tmp, res, err in
            self?.over(id)
            // The download's file goes away when this returns: moved into the folder at once.
            guard Self.ok(res, err), let tmp = tmp, (try? FileManager.default.moveItem(atPath: tmp.path, toPath: to)) != nil else { return done(false) }
            DispatchQueue.global(qos: .utility).async { done(SyncDisk.flush(to)) }
        }
        id = t.taskIdentifier
        go(t)
    }

    func put(_ pathAndQuery: String, from: String, _ done: @escaping (Bool) -> Void) {
        guard var r = request(pathAndQuery, "PUT"), let a = (try? SyncDisk.stat(from)) ?? nil else { return done(false) }
        r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        r.setValue(String(a.size), forHTTPHeaderField: "Content-Length")
        var id = 0
        let t = session.uploadTask(with: r, fromFile: URL(fileURLWithPath: from)) { [weak self] _, res, err in
            self?.over(id)
            done(Self.ok(res, err))
        }
        id = t.taskIdentifier
        go(t)
    }

    func cancel() {
        lock.lock()
        cancelled = true
        let all = Array(tasks.values)
        tasks = [:]
        lock.unlock()
        all.forEach { $0.cancel() }
    }
}

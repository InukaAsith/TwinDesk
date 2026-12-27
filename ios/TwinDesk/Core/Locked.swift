// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A value written on one queue and read on others (the session's state, message, computer…: Link writes them on
// its queue, the screen reads them on main). Swift doesn't guard a String or a struct for that: read while it's
// replaced, the app crashes, now and then, most often as TwinDesk opens and connects by itself.
import Foundation

@propertyWrapper
final class Locked<T> {
    private let lock = NSLock()
    private var value: T
    init(wrappedValue: T) { value = wrappedValue }
    var wrappedValue: T {
        get { lock.lock(); defer { lock.unlock() }; return value }
        set {
            lock.lock()
            let old = value
            value = newValue
            lock.unlock()
            withExtendedLifetime(old) {} // let go of outside the lock
        }
    }
}

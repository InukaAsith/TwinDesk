// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The lock screen's authorization rule with and without TwinDesk's entry (docs/mac-unlock.md). Only plain functions
// on dictionaries: reading and writing the real database is in System.swift.
import Foundation

typealias Rule = [String: Any]

enum Rules {
  static let right = "system.login.screensaver"
  static let entry = "org.twindesk.unlock"
  static let ask = entry + ".ask"
  static let member = entry + ".member"
  static let group = "_twindesk_unlock"
  static let mechanism = "TwinDeskUnlock:ask,privileged"
  static let own = "use-login-window-ui" // macOS's own way in: the password
  static let known: Set<String> = ["class", "comment", "rule", "k-of-n", "created", "modified", "version", "identifier", "requirement"]

  // TwinDesk's entry stays shut unless the add-on really ran and the service really said yes, in this very attempt.
  // macOS counts an add-on whose file is missing as a yes, and the rules after it then accept the typed account
  // name without checking its password. So the add-on's own answer is never what opens the lock:
  //  1. ask: runs the add-on, then builtin:entitled, macOS's own check that refuses loginwindow. Always a no,
  //     which leaves nothing behind for the next rules. If the add-on ran, the service now knows it.
  //  2. member: is the locked session's owner in the group? The service puts them in only while it answers the
  //     add-on, for a second. No add-on, no service or no approval: nobody is in it, and the password is asked.
  static let helpers: [(name: String, rule: Rule)] = [
    (ask, ["class": "evaluate-mechanisms", "mechanisms": [mechanism, "builtin:entitled,privileged"], "shared": false, "tries": 1]),
    (member, ["class": "user", "group": group, "authenticate-user": false, "session-owner": false, "allow-root": false,
              "shared": false, "timeout": 2147483647, "tries": 1]),
    (entry, ["class": "rule", "k-of-n": 1, "rule": [ask, member]]),
  ]

  // What macOS keeps for itself about a rule: it changes on every write.
  static func plain(_ r: Rule) -> Rule { r.filter { $0.key != "created" && $0.key != "modified" } }
  static func same(_ a: Rule, _ b: Rule) -> Bool { NSDictionary(dictionary: plain(a)).isEqual(to: plain(b)) }

  // Whether a helper rule reads back as exactly what we wrote. Anyone may add a rule whose name is still free, so
  // a helper that differs in anything that matters is never trusted.
  static func isHelper(_ got: Rule, _ want: Rule) -> Bool {
    let about: Set<String> = ["created", "modified", "version", "identifier", "requirement", "comment"]
    return NSDictionary(dictionary: got.filter { !about.contains($0.key) }).isEqual(to: want)
  }

  static func entries(_ r: Rule) -> [String]? {
    if let a = r["rule"] as? [String] { return a }
    if let s = r["rule"] as? String { return [s] }
    return nil
  }
  static func hasEntry(_ r: Rule) -> Bool { entries(r)?.contains(entry) ?? false }

  // The rule with our entry first, or nil when it isn't one we know: then it is left alone.
  static func adding(to r: Rule) -> Rule? {
    guard r["class"] as? String == "rule", let list = entries(r), list.contains(own), !list.contains(entry),
          Set(r.keys).isSubset(of: known) else { return nil }
    let k = r["k-of-n"] as? Int
    if r["k-of-n"] != nil && k != 1 { return nil } // not "any one of these"
    if list.count > 1 && k != 1 { return nil }
    var out = plain(r)
    out["rule"] = [entry] + list
    out["k-of-n"] = 1
    return out
  }

  // The rule without our entry: exactly `before` when nobody else changed it meanwhile, else only our entry gone.
  static func removing(from r: Rule, before: Rule?) -> Rule? {
    guard let list = entries(r), list.contains(entry) else { return nil }
    if let before, let added = adding(to: before), same(added, r) { return plain(before) }
    var out = plain(r)
    var rest = list.filter { $0 != entry }
    if rest.isEmpty { rest = [own] } // never a rule with nothing in it, which would let anyone in
    out["rule"] = rest
    if let before, before["k-of-n"] == nil, rest.count == 1 { out["k-of-n"] = nil }
    return out
  }
}

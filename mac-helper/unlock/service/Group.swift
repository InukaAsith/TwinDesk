// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Who is in a local group. A file of its own, so test/unit.js can run it on this Mac's real groups (it only reads).
import Foundation
import OpenDirectory

enum LocalGroup {
  static let lists = [kODAttributeTypeGroupMembership, kODAttributeTypeGroupMembers]

  static func record(_ name: String) -> ODRecord? {
    guard let node = try? ODNode(session: ODSession.default(), type: ODNodeType(kODNodeTypeLocalNodes)) else { return nil }
    return try? node.record(withRecordType: kODRecordTypeGroups, name: name, attributes: lists + [kODAttributeTypeRecordName])
  }

  // Its members, one list for each of `lists`; nil when it couldn't be read. A list that isn't there is an empty one, but
  // only when the group's name came with the answer: values(forAttribute:) can't tell "none" from "not read".
  static func members(_ r: ODRecord) -> [[Any]]? {
    guard let all = try? r.recordDetails(forAttributes: lists + [kODAttributeTypeRecordName]),
          let name = all[kODAttributeTypeRecordName] as? [Any], !name.isEmpty else { return nil }
    var out: [[Any]] = []
    for l in lists {
      guard let v = all[l] else { out.append([]); continue }
      guard let list = v as? [Any] else { return nil }
      out.append(list)
    }
    return out
  }
}

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone and Messages: this iPhone's calls and messages as the computer has them (Core/AncsInfo.swift), and how the
// two are connected (Home's card). A call goes out through iOS's own Phone, a message through its own app: no app
// may do either by itself. Contacts are picked in iOS's own list, which needs no permission.
import SwiftUI
import UIKit
import ContactsUI

// Hybrid | TwinDesk | ANCS, as the computer has it: shown here, changed there.
struct LinkModeCard: View {
    @EnvironmentObject var core: Core
    private let modes = [("hybrid", "link"), ("app", "iphone"), ("ancs", "dot.radiowaves.left.and.right")]
    private func name(_ m: String) -> String { m == "hybrid" ? tr("Hybrid") : m == "app" ? "TwinDesk" : "ANCS" }

    var body: some View {
        let _ = core.tick
        let now = core.ancs.mode
        VStack(alignment: .leading, spacing: 12) {
            CardHeader(symbol: "link", color: Page.connection.color, title: tr("How it’s connected"), detail: line(now))
            HStack(spacing: 4) {
                ForEach(modes, id: \.0) { m in
                    let on = m.0 == now
                    Label(name(m.0), systemImage: m.1).font(.subheadline.weight(on ? .semibold : .regular)).lineLimit(1).minimumScaleFactor(0.7)
                        .foregroundStyle(on ? TDColor.text : Color.secondary)
                        .frame(maxWidth: .infinity, minHeight: 38)
                        .background(on ? TDColor.accent.opacity(0.22) : Color.clear, in: Capsule())
                }
            }
            .padding(4)
            .background(Color(uiColor: .tertiarySystemFill), in: Capsule())
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(name(now))
            Text(tr("Change it on the computer.")).font(.caption).foregroundStyle(.secondary)
        }
        .fillsRow()
        .glassCard(26)
    }

    private func line(_ m: String) -> String {
        switch m {
        case "hybrid": return core.ancs.on ? tr("TwinDesk and Bluetooth notifications, both connected") : tr("TwinDesk and Bluetooth notifications")
        case "ancs": return tr("Bluetooth notifications only. TwinDesk connects while it’s open")
        default: return tr("The TwinDesk app only")
        }
    }
}

// Why there's nothing to list, and what to do about it; nil: it works.
private struct AncsNeeded: View {
    @EnvironmentObject var core: Core
    let what: String
    var body: some View {
        let _ = core.tick
        if !core.connected { NeedsComputer(what: what) }
        else if core.ancs.mode == "app" || !core.ancs.on {
            VStack(alignment: .leading, spacing: 10) {
                Text(tr("Connect over Bluetooth to see them")).font(.headline)
                Text(core.ancs.mode == "app" ? tr("On the computer, open TwinDesk iPhone and pick Hybrid or ANCS.")
                     : tr("Keep Bluetooth on, and in Settings › Bluetooth tap ⓘ beside the computer and turn on Share System Notifications."))
                    .font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading).glassCard()
        }
    }
}

private func ago(_ d: Date) -> String {
    Calendar.current.isDateInToday(d) ? d.formatted(date: .omitted, time: .shortened) : d.formatted(.dateTime.day().month(.abbreviated).hour().minute())
}

// iOS's own Phone, which asks before it calls.
private func call(_ n: String) {
    let d = n.filter { $0.isNumber || "+*#,".contains($0) }.replacingOccurrences(of: "#", with: "%23")
    if !d.isEmpty, let u = URL(string: "tel:" + d) { UIApplication.shared.open(u) }
}

struct PhoneView: View {
    @EnvironmentObject var core: Core
    @State private var tab = 0
    @State private var number = ""
    private let keys = [("1", ""), ("2", "ABC"), ("3", "DEF"), ("4", "GHI"), ("5", "JKL"), ("6", "MNO"), ("7", "PQRS"), ("8", "TUV"), ("9", "WXYZ"), ("*", ""), ("0", "+"), ("#", "")]

    var body: some View {
        let _ = core.tick
        PageScroll(title: tr("Phone")) {
            Picker("", selection: $tab) { Text(tr("Recents")).tag(0); Text(tr("Keypad")).tag(1) }.pickerStyle(.segmented).labelsHidden()
            if tab == 0 { recents } else { keypad }
            Button { ContactPick.show { call($0) } } label: { Label(tr("Contacts"), systemImage: "person.crop.circle").frame(maxWidth: .infinity) }
                .secondaryButton().controlSize(.large)
        }
        .onAppear { core.ancs.look(true) }
        .onDisappear { core.ancs.look(false) }
    }

    @ViewBuilder private var recents: some View {
        AncsNeeded(what: tr("Phone"))
        let list = core.ancs.calls
        if !list.isEmpty {
            DenseCard {
                ForEach(list) { c in
                    let missed = c.type == "missed" || c.type == "rejected"
                    Button { call(c.number) } label: {
                        DenseRow(symbol: c.type == "out" ? "phone.arrow.up.right" : missed ? "phone.down" : "phone.arrow.down.left",
                                 title: c.name.isEmpty ? (c.number.isEmpty ? tr("Unknown number") : c.number) : c.name,
                                 hint: [c.app, missed ? tr("Missed") : c.type == "out" ? tr("Outgoing") : tr("Incoming"), ago(c.at)].filter { !$0.isEmpty }.joined(separator: " · "),
                                 hintColor: missed ? TDColor.bad : .secondary, divider: c.id != 0) {
                            if !c.number.isEmpty { Image(systemName: "phone.fill").foregroundStyle(TDColor.good) }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).disabled(c.number.isEmpty)
                }
            }
        } else if core.connected && core.ancs.on && core.ancs.loaded {
            Text(tr("No calls yet")).foregroundStyle(.secondary).frame(maxWidth: .infinity).glassCard()
        }
    }

    private var keypad: some View {
        VStack(spacing: 14) {
            HStack {
                Color.clear.frame(width: 44, height: 44)
                Text(number.isEmpty ? " " : number).font(.system(size: 32, weight: .regular, design: .rounded)).lineLimit(1).minimumScaleFactor(0.5).frame(maxWidth: .infinity)
                Button { if !number.isEmpty { number.removeLast() } } label: { Image(systemName: "delete.left").font(.title3).frame(width: 44, height: 44) }
                    .buttonStyle(.plain).foregroundStyle(.secondary).opacity(number.isEmpty ? 0 : 1).disabled(number.isEmpty).accessibilityLabel(tr("Delete"))
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 3), spacing: 12) {
                ForEach(keys, id: \.0) { k in
                    Button { if number.count < 30 { number += k.0 } } label: {
                        VStack(spacing: 0) {
                            Text(k.0).font(.title2.weight(.medium))
                            if !k.1.isEmpty { Text(k.1).font(.caption2).foregroundStyle(.secondary) }
                        }
                        .frame(maxWidth: .infinity, minHeight: 60)
                        .background(Color(uiColor: .tertiarySystemFill), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    }
                    .buttonStyle(PressScale())
                    .contextMenu { if k.0 == "0" { Button("+") { number += "+" } } }
                }
            }
            Button { call(number) } label: { Label(tr("Call"), systemImage: "phone.fill").font(.headline).foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 52).background(TDColor.good, in: Capsule()) }
                .buttonStyle(PressScale()).disabled(number.isEmpty).opacity(number.isEmpty ? 0.5 : 1)
        }
        .glassCard()
    }
}

struct PhoneMessagesView: View {
    @EnvironmentObject var core: Core

    var body: some View {
        let _ = core.tick
        PageScroll(title: tr("Messages")) {
            AncsNeeded(what: tr("Messages"))
            let list = core.ancs.threads
            if !list.isEmpty {
                DenseCard {
                    ForEach(list) { t in
                        NavigationLink { PhoneThreadView(id: t.id, name: t.name) } label: {
                            DenseRow(symbol: t.sms ? "message" : "bubble.left.and.bubble.right", title: t.name,
                                     hint: t.items.last?.text ?? "", divider: t.id != list.first?.id) {
                                if t.unread > 0 { Pill(text: "\(t.unread)", color: TDColor.accent) }
                                Text(ago(t.at)).font(.caption).foregroundStyle(.secondary)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            } else if core.connected && core.ancs.on && core.ancs.loaded {
                Text(tr("Messages that come while the computer is connected show here")).foregroundStyle(.secondary).multilineTextAlignment(.center).frame(maxWidth: .infinity).glassCard()
            }
            Button { if let u = URL(string: "sms:") { UIApplication.shared.open(u) } } label: { Label(tr("Open Messages"), systemImage: "square.and.pencil").frame(maxWidth: .infinity) }
                .secondaryButton().controlSize(.large)
        }
        .onAppear { core.ancs.look(true) }
        .onDisappear { core.ancs.look(false) }
    }
}

private struct PhoneThreadView: View {
    @EnvironmentObject var core: Core
    let id: String
    let name: String

    var body: some View {
        let _ = core.tick
        let t = core.ancs.threads.first { $0.id == id }
        PageScroll(title: name) {
            ForEach(t?.items ?? []) { x in
                VStack(alignment: .leading, spacing: 3) {
                    if !x.from.isEmpty { Text(x.from).font(.caption.weight(.semibold)).foregroundStyle(.secondary) }
                    Text(x.text).textSelection(.enabled)
                    Text(ago(x.at)).font(.caption2).foregroundStyle(.secondary)
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(TDColor.card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if t?.sms == true {
                Button { if let u = URL(string: "sms:") { UIApplication.shared.open(u) } } label: { Label(tr("Reply in Messages"), systemImage: "arrowshape.turn.up.left").frame(maxWidth: .infinity) }
                    .secondaryButton().controlSize(.large)
            }
        }
        .onAppear { core.ancs.look(true); if let t = t { core.ancs.seen(t) } }
        .onDisappear { core.ancs.look(false) }
    }
}

// iOS's own contact list, over whatever is on screen; the number tapped.
final class ContactPick: NSObject, CNContactPickerDelegate {
    private static var now: ContactPick?
    private let done: (String) -> Void
    private init(_ done: @escaping (String) -> Void) { self.done = done }

    static func show(_ done: @escaping (String) -> Void) {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard var top = scenes.flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController else { return }
        while let over = top.presentedViewController { top = over }
        let me = ContactPick(done)
        let p = CNContactPickerViewController()
        p.displayedPropertyKeys = [CNContactPhoneNumbersKey]
        p.predicateForEnablingContact = NSPredicate(format: "phoneNumbers.@count > 0")
        p.predicateForSelectionOfContact = NSPredicate(value: false) // its card first: which number
        p.delegate = me
        now = me
        top.present(p, animated: true)
    }

    func contactPicker(_ picker: CNContactPickerViewController, didSelect p: CNContactProperty) {
        let n = (p.value as? CNPhoneNumber)?.stringValue
        ContactPick.now = nil
        if let n = n { DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.done(n) } }
    }

    func contactPickerDidCancel(_ picker: CNContactPickerViewController) { ContactPick.now = nil }
}

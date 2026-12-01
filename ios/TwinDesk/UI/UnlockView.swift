// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Unlock (its own page, not in General): Face ID or Touch ID on this phone unlocks the computer it's
// connected to, when that computer runs TwinDesk Professional (free) and adds this phone on its Phone
// unlock page (Core/Unlock.swift). The switch here (off until turned on), the connected computer's state
// with Unlock (HomeView.swift's UnlockCard), and how to set it up.
import SwiftUI

struct UnlockView: View {
    @EnvironmentObject var core: Core

    var body: some View {
        let _ = core.tick
        let u = core.unlock
        PageScroll(title: tr("Unlock")) {
            VStack(spacing: 16) {
                VStack(alignment: .leading, spacing: 12) {
                    ToggleRow(title: tr("Biometric unlock"), detail: !u.supported ? tr("Set up Face ID or Touch ID on this phone first")
                              : u.on ? tr("Face ID or Touch ID can unlock computers with TwinDesk Professional. Add this phone from the computer’s Phone unlock page")
                              : tr("Off: computers can’t ask this phone to unlock them"),
                              on: Binding(get: { _ = core.tick; return core.unlock.on }, set: { core.unlock.on = $0 }))
                }
                .glassCard()
                UnlockCard()
                SectionTitle(text: tr("How to set it up"))
                VStack(alignment: .leading, spacing: 8) {
                    Text(tr("1. On the computer, install TwinDesk Professional (free) and choose Signed in or Always on its Login & UAC page."))
                    Text(tr("2. With this phone connected, open Phone unlock there, turn it on and add this phone."))
                    Text(tr("3. When the computer is locked, tap Unlock here, or wake its lock screen: it asks this phone."))
                }
                .font(.callout)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .glassCard()
            }
        }
    }
}

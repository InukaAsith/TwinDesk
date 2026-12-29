// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pairing with a computer over Bluetooth for this iPhone's notifications there (Ble.startBond): waiting for
// the computer to find us, then iOS's own Pair question over this, then the one switch iOS leaves to you.
import SwiftUI
import UIKit

struct BondSheet: View {
    @EnvironmentObject var core: Core

    var body: some View {
        let _ = core.tick
        let b = core.ble.bond
        let name = b?.name ?? ""
        let done = b?.done == true
        let blocked = !done && core.ble.serve.blocked
        VStack(spacing: 16) {
            Spacer(minLength: 8)
            Image(systemName: done ? "checkmark" : blocked ? "exclamationmark.triangle.fill" : "bell.badge.fill")
                .font(.system(size: 30, weight: .semibold))
                .foregroundStyle(done ? TDColor.good : blocked ? Color.orange : TDColor.accent)
                .glassChip(76, tint: done ? TDColor.good : blocked ? Color.orange : TDColor.accent)
                .accessibilityHidden(true)
            Text(done ? tr("Paired with {name}", ["name": name]) : tr("Pair with {name}", ["name": name]))
                .font(.title2.weight(.bold))
                .multilineTextAlignment(.center)
            Text(blocked ? tr("Bluetooth is off, or not allowed for TwinDesk.")
                 : done ? tr("Last step: in Settings › Bluetooth, tap ⓘ beside {name} and turn on Share System Notifications.", ["name": name])
                 : tr("Keep TwinDesk open. When iOS asks to pair, tap Pair."))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            if !done && !blocked { ProgressView().padding(.top, 4) }
            Spacer(minLength: 8)
            if blocked {
                Button(tr("Open Settings")) { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }
                    .primaryButton().controlSize(.large)
            }
            if done { Button(tr("Done")) { core.ble.endBond() }.primaryButton().controlSize(.large) }
            else { Button(tr("Cancel")) { core.ble.endBond() }.secondaryButton().controlSize(.large) }
        }
        .padding(24)
        .frame(maxWidth: .infinity)
        .presentationDetents([.medium])
    }
}

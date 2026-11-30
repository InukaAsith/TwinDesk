// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Overview › Computers: every computer of the mesh, connected or not, and a laptop's battery (Core/MeshMgr.swift;
// android/…/MeshMgr.kt's MeshCard). Read only. Shown only when the mesh has more than one device.
import SwiftUI

struct MeshCard: View {
    @EnvironmentObject var core: Core

    private func state(_ d: MeshMgr.Dev) -> String {
        let s = d.me ? tr("Connected to this phone") : d.online ? tr("Connected") : tr("Not connected")
        return d.battery.map { s + ", " + batteryText($0, d.charging) } ?? s
    }

    var body: some View {
        let devs = core.mesh.devices
        Group {
            if devs.count >= 2 {
                DenseCard(title: tr("Computers")) {
                    EmptyView()
                } content: {
                    ForEach(Array(devs.enumerated()), id: \.element.id) { i, d in
                        DenseRow(symbol: d.os == "mac" ? "laptopcomputer" : "desktopcomputer", title: d.name, hint: state(d),
                                 hintColor: d.online ? .secondary : TDColor.muted, divider: i > 0) { EmptyView() }
                    }
                }
            }
        }
        .onAppear { core.mesh.look(true) }
        .onDisappear { core.mesh.look(false) }
    }
}

// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The library's video that plays on this iPhone (Core/LibraryFilm.swift), on the whole screen, as android/…/FilmActivity.kt:
// its controls come with a tap and go by themselves, two taps at a side jump 10 seconds. Closed, or TwinDesk left, it's
// paused, and goes on from there on any of the computers.
import SwiftUI
import UIKit

enum FilmWindow {
    // Held sideways, whatever the lock says; an iPad as it's held.
    private final class Sideways<V: View>: UIHostingController<V> {
        override var supportedInterfaceOrientations: UIInterfaceOrientationMask { Device.isPad ? .all : .landscape }
        override var preferredInterfaceOrientationForPresentation: UIInterfaceOrientation { Device.isPad ? .unknown : .landscapeRight }
    }
    private weak static var shown: UIViewController?

    // Over whatever is open: the library's page, its player, or another page.
    static func open() {
        guard shown == nil, Core.shared.library.phone.film != nil, UIApplication.shared.applicationState == .active,
              let w = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first, var top = w.rootViewController else { return }
        while let x = top.presentedViewController, !x.isBeingDismissed { top = x }
        let v = Sideways(rootView: LibraryFilmView().environmentObject(Core.shared).environment(\.layoutDirection, I18n.shared.isRtl ? .rightToLeft : .leftToRight))
        v.modalPresentationStyle = .fullScreen
        v.view.backgroundColor = .black
        shown = v
        top.present(v, animated: true)
    }
    static func close() {
        guard let v = shown else { return }
        shown = nil
        v.presentingViewController?.dismiss(animated: true)
    }
}

private struct FilmPicture: UIViewRepresentable {
    let film: LibraryFilm
    func makeUIView(context: Context) -> FilmScreen { film.screen }
    func updateUIView(_ v: FilmScreen, context: Context) {}
}

struct LibraryFilmView: View {
    @EnvironmentObject var core: Core
    @State private var shown = true
    @State private var touched = 0 // each touch keeps the controls a while
    @State private var held: Double? // while the finger is on it
    @State private var moved = Date() // when it last moved
    @State private var now = 0.0
    @State private var words = ""
    @State private var list: List? // open: the controls stay
    private enum List { case sounds, words }
    private let clock = Timer.publish(every: 0.2, on: .main, in: .common).autoconnect()

    var body: some View {
        let _ = core.tick
        let phone = core.library.phone, p = phone.view
        ZStack {
            Color.black.ignoresSafeArea()
            if let f = phone.film {
                FilmPicture(film: f).id(f.id).ignoresSafeArea().accessibilityHidden(true)
                touch(f)
                if !words.isEmpty {
                    Text(words).font(.title3.weight(.medium)).multilineTextAlignment(.center).padding(.horizontal, 10).padding(.vertical, 4)
                        .background(.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 6))
                        .frame(maxHeight: .infinity, alignment: .bottom).padding(.horizontal, 40).padding(.bottom, shown ? 82 : 16).allowsHitTesting(false)
                }
                if p.wait { ProgressView().controlSize(.large).tint(.white).allowsHitTesting(false) }
                if shown { controls(phone, f, p) }
                if shown, let l = list { choose(l, f) }
            } else {
                ProgressView().tint(.white).task { try? await Task.sleep(nanoseconds: 1_500_000_000); if phone.film == nil { FilmWindow.close() } } // the next one may be on its way
            }
        }
        .foregroundStyle(.white)
        .environment(\.colorScheme, .dark)
        .statusBarHidden(true)
        .defersSystemGestures(on: .all)
        .persistentSystemOverlays(shown ? .automatic : .hidden)
        .onReceive(clock) { _ in
            guard let f = phone.film else { return }
            now = f.pos
            // iOS' own gestures at the edge may take the finger away without a word: not held for ever.
            if held != nil, Date().timeIntervalSince(moved) > 2 { jump(phone) }
            let w = f.words()
            if w != words { words = w }
            f.note()
        }
        .task(id: "\(shown) \(touched) \(p.playing) \(held != nil) \(list != nil)") {
            guard shown, p.playing, held == nil, list == nil, !UIAccessibility.isVoiceOverRunning else { return }
            try? await Task.sleep(nanoseconds: 3_500_000_000)
            if !Task.isCancelled { withAnimation(.easeOut(duration: 0.2)) { shown = false } }
        }
        .accessibilityAction(.escape) { leave(phone) }
    }

    private func leave(_ phone: LibraryPlayer) { phone.run(["do": "pause"]); FilmWindow.close() }
    private func ctl(_ phone: LibraryPlayer, _ what: String, _ to: Double? = nil) { touched += 1; phone.run(to.map { ["do": what, "to": $0] } ?? ["do": what]) }

    private func jump(_ phone: LibraryPlayer) { guard let h = held else { return }; held = nil; now = h; ctl(phone, "seek", h) }

    private func touch(_ f: LibraryFilm) -> some View {
        GeometryReader { g in
            Color.clear.contentShape(Rectangle())
                .onTapGesture(count: 2, coordinateSpace: .local) { at in
                    let side = at.x < g.size.width * 0.4 ? -10.0 : at.x > g.size.width * 0.6 ? 10.0 : 0
                    if side != 0 { ctl(core.library.phone, "seek", max(0, f.pos + side)) }
                }
                .onTapGesture { withAnimation(.easeOut(duration: 0.15)) { shown.toggle() }; touched += 1 }
        }
        .ignoresSafeArea().accessibilityHidden(true)
    }

    private func controls(_ phone: LibraryPlayer, _ f: LibraryFilm, _ p: Library.Player) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                key("xmark", tr("Close"), .title3) { leave(phone) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(p.song?.title ?? "").font(.headline).lineLimit(1)
                    Text([p.note.isEmpty ? p.song?.who ?? "" : p.note, f.converted ? tr("Converted while you watch") : ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).opacity(0.8).lineLimit(1)
                }
                Spacer(minLength: 8)
                if f.audio.count > 1 { key("waveform", tr("Language"), .title3) { list = .sounds } }
                if !f.subs.isEmpty { key(f.sub.isEmpty ? "captions.bubble" : "captions.bubble.fill", tr("Subtitles"), .title3) { list = .words } }
            }
            Spacer()
            HStack(spacing: 44) {
                key("backward.end.fill", tr("Previous"), .title2) { ctl(phone, "prev") }
                key(p.playing ? "pause.fill" : "play.fill", p.playing ? tr("Pause") : tr("Play"), .system(size: 44)) { ctl(phone, "toggle") }.opacity(p.wait ? 0 : 1)
                key("forward.end.fill", tr("Next"), .title2) { ctl(phone, "next") }
            }
            Spacer()
            HStack(spacing: 12) {
                let len = max(1, f.length), at = held ?? min(now, len)
                Text(Library.time(at)).font(.footnote.monospacedDigit())
                Slider(value: Binding(get: { at }, set: { held = $0; moved = Date() }), in: 0...len) { on in if !on { jump(phone) } }
                    .tint(TDColor.accent).disabled(f.length <= 0).accessibilityLabel(p.song?.title ?? "").accessibilityValue(Library.time(at))
                Text(f.length > 0 ? Library.time(f.length) : "").font(.footnote.monospacedDigit())
            }
        }
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 20)
        .background(LinearGradient(colors: [.black.opacity(0.7), .black.opacity(0.5), .black.opacity(0.7)], startPoint: .top, endPoint: .bottom).ignoresSafeArea().allowsHitTesting(false))
        .transition(.opacity)
    }
    private func key(_ symbol: String, _ label: String, _ font: Font, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Image(systemName: symbol).font(font).frame(minWidth: 48, minHeight: 48).contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityLabel(label)
    }
    // The languages or the subtitles, at the side, until one is picked or it's tapped beside them.
    private func choose(_ l: List, _ f: LibraryFilm) -> some View {
        let sounds = l == .sounds, all = sounds ? f.audio : [LibraryFilm.Track(key: "", name: tr("None"), lang: "")] + f.subs, now = sounds ? String(f.audioAt) : f.sub
        return ZStack(alignment: .trailing) {
            Color.black.opacity(0.35).ignoresSafeArea().contentShape(Rectangle()).onTapGesture { list = nil; touched += 1 }.accessibilityLabel(tr("Close")).accessibilityAddTraits(.isButton)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(sounds ? tr("Language") : tr("Subtitles")).font(.headline).padding(.horizontal, 16).padding(.vertical, 12)
                    ForEach(all, id: \.key) { t in
                        Button { if sounds { f.language(Int(t.key) ?? 0) } else { f.subtitle(t.key) }; list = nil; touched += 1 } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "checkmark").font(.footnote.weight(.bold)).foregroundStyle(TDColor.accent).opacity(t.key == now ? 1 : 0)
                                Text(t.name).lineLimit(2).multilineTextAlignment(.leading)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 16).frame(minHeight: 46).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).accessibilityAddTraits(t.key == now ? [.isSelected] : [])
                    }
                }
                .padding(.bottom, 12)
            }
            .frame(width: 290).background(.ultraThinMaterial).environment(\.colorScheme, .dark)
        }
    }
}

# Linux ARM64 development and test results

## Current branch: upstream main `693a1ad5f9e1b3f08f6371c772c1a5aa6ab68b6a`

This is the source base for `linux-arm64-upstream`. The current work carried the ARM64 implementation onto that commit and adapted optional iOS-control helper staging. Static inspection confirms ARM64 packaging uses native Electron and targets, removes the downloaded x86-64 ADB payload, validates packaged ARM64 ELF helpers, and checks the optional ARM64 iOS-control and Full KVM PAM binaries when present. AMD64 continues to select x64 package targets and its existing helper staging list.

No current-upstream package build, package launch, or live interoperability test has been performed. The current branch's native runtime compatibility is therefore unverified. The results below apply only to the earlier TwinDesk v3.2.1 source at commit `5d32d9f5625c02ead10ccea3b82326ec971fac29`.

Local static checks passed: `git diff --check` against the upstream base, `bash -n` for the reproduction script, `sh -n` for the Linux helper and iOS-control build scripts, JSON parsing for the Linux package manifests, and Bun parsing/bundling of the three changed JavaScript files with external dependencies. The existing package manifest has no installer regression-test target. The integration tests under `linux/mesh/test/` were not run because Node.js/npm and installed project dependencies are unavailable; they do not directly exercise ARM64 packaging. No packages were installed.

## Historical validation: v3.2.1

Two independent native Raspberry Pi 5 ARM64 builds produced byte-identical DEB and AppImage artifacts. Their hashes also matched when checked after transfer to an AMD64 Linux system. The original artifact checksums are in `checksums/original-artifacts.sha256`:

- DEB: `3a0a46707015bd53f4525d0778fcf0e475848f9b79ec99d3a6a218135089695c`
- AppImage: `941f569ad44ccca95c25ebd8cce9ccf1032374377db97808678a9fe63e531f18`

Package inspection confirmed AArch64 Electron and helper binaries and root ownership/mode 4755 for Electron's `chrome-sandbox`. A dependency dry run resolved and selected Ubuntu's native ARM64 ADB package as a recommendation. The installed ARM64 DEB launch path was not tested.

Testing paired the Raspberry Pi 5 ARM64 build with an AMD64 Linux system. Automatic peer discovery and manual code-confirmation pairing succeeded. Screen sharing worked in both directions, and remote mouse and keyboard events were received in both directions during X11 tests. Direct Ethernet and Wi-Fi connectivity were tested. TwinDesk graphical file transfers completed in both directions at 1 MiB and 100 MiB; sender and receiver SHA-256 checksums matched for each file.

Virtual-display testing used two TwinDesk endpoints, fresh profiles, Xvfb at 1024 × 768, and changing 1280 × 720 H.264 video. These checks do not establish physical desktop input or sustained performance. The AppImage was launched through FUSE; the extracted DEB payload was launched under an external Bubblewrap wrapper. Chromium renderer sandbox indicators were checked in both cases. The installed DEB launch path was not tested. AppImage launch behavior depends on host user-namespace and Bubblewrap policy.

Short Raspberry Pi 5 virtual-display/software-video samples measured 118.1% of one core for an animated 1280 × 720 sender at a 30 fps cap (5.3 seconds, about 21 fps) and 58.3% for a mostly static 1280 × 720 viewer (5.1 seconds). These were not sustained or physical-display measurements. Numeric temperature samples and timestamps were not retained; thermal validation was not established.

Wayland edge crossing was difficult; a reliable handoff and return were not established. Remote pointer event tests in virtual X11 do not validate desktop edge crossing.

### Bluetooth findings and limits

Bluetooth hardware was detected on both endpoints. Bluetooth with computers and hybrid Bluetooth input were enabled on both. An active Bluetooth session was not confirmed, while Ethernet connectivity continued to work. Earlier source inspection suggested possible session gating and BLE discovery-cache issues, but the root cause remains unconfirmed. No AMD64-to-AMD64 baseline was run, so this issue cannot be attributed to upstream code or the ARM64 port. Experimental diagnostic source changes and artifacts are excluded and were not used to establish a root cause.

## Unverified features

For the historical test campaign, Full KVM, live ADB/Android integration, installed ARM64 DEB launch, physical desktop input, reliable Wayland edge crossing, live Bluetooth/hybrid input, Wi-Fi handoff, router-independent operation, the optional Rust input lane, and sustained/physical-display performance were not verified. For the current upstream branch, all runtime/package claims remain unverified pending the build and validation plan in the review report.

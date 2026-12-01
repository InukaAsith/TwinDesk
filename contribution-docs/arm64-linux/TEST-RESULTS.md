# Linux ARM64 development and test results

## Current contribution validation: TwinDesk 3.3.0

The `linux-arm64-upstream` contribution is based on upstream `main` commit `693a1ad5f9e1b3f08f6371c772c1a5aa6ab68b6a`; the contribution commit tested was `b4339a6153ed3d7c4cef37aa0b1e21bd8b0593dc`.

### Native ARM64 build and interoperability

Phase 3D/3E validation on the Raspberry Pi 5 passed native ARM64 DEB and AppImage builds. The AppImage started graphically, and the recorded Chromium renderer sandbox indicators passed.

Bidirectional TwinDesk file transfers were completed between ARM64 TwinDesk 3.3.0 and AMD64 TwinDesk 3.2.1 using 400 MB and 10 MB files. All four SHA-256 checksums (one per file transfer) matched.

Phase 3D package results recorded on Rasp5 and supplied from the previous report:

| Artifact | Size | SHA-256 |
| --- | ---: | --- |
| TwinDesk 3.3.0 ARM64 DEB | 111,719,364 bytes | `dbc98fb06c4cbbb81f8942d8de942e4296605e2aa773afac5b2097b249ac4a95` |
| TwinDesk 3.3.0 ARM64 AppImage | 119,560,712 bytes | `961893efbb7454837aa098fb1f6a37620630123ae287f5139f12c7297c630cea` |

The recorded build elapsed 11m30s including packaging retries; the successful packaging pass took 4m34s. All 11/11 DEB ELF files and all 10/10 AppImage payload ELF files were verified AArch64, and the AppImage runtime was verified AArch64. Five native helpers were rebuilt and byte-identical across both packages. These Phase 3D figures are reported from the prior Rasp5 report and were not independently re-verified on rerepc.

The installed ARM64 DEB runtime was not tested. The historical v3.2.1 checksums below apply only to those older artifacts.

### AMD64 packaging regression comparison

The exact upstream base and contribution commits were built on `rerepc`, x86_64 Ubuntu 26.04.1 LTS, with Node 22.23.5, npm 10.9.9, Electron 44.10.1, and electron-builder 26.0.12. Both used the same locked npm dependencies, staged ADB payload, environment settings, and shared caches. Both builds succeeded.

| Build | Native helper build | DEB and AppImage packaging | Total |
| --- | ---: | ---: | ---: |
| Upstream base | 4 s | 55 s | 59 s |
| Contribution | 4 s | 51 s | 55 s |

The DEBs have identical package metadata and dependencies (`Package: twindesk`, `Version: 3.3.0`, `Architecture: amd64`). All 12 ELF files in each DEB payload and all 18 ELF files in each extracted AppImage payload are x86_64. Both AppImage runtimes are ELF64 x86-64.

The only payload difference is `resources/app/linux/scripts/fetch-adb.js`, which adds a guard that rejects non-x64 Linux. It does not change the x64 path; the staged ADB reuse check passed in both worktrees. No AMD64 packaging regression was identified. The AMD64 applications were not launched.

| Artifact | Size | SHA-256 |
| --- | ---: | --- |
| Upstream base DEB | 95,186,260 bytes | `dd0782ab76a68fbe89ea5d97b7cd8bf1cdfa3c22510ff13167cc72098c1f0532` |
| Upstream base AppImage | 134,277,935 bytes | `df6f6b97f541899b90a6182cba10cfe30674078e31177e014fad65a55b078d45` |
| Contribution DEB | 95,194,402 bytes | `368854e4be49ef9e27afbbd68e221a4d6a7da1f105ce1d756a56f4dea14a7343` |
| Contribution AppImage | 134,277,885 bytes | `33ea856a0cfdf67d1350399a52b1f1c6a27e9602e7588f7876f6cee08df66006` |

All four artifact SHA-256 entries were verified against the generated files. The baseline packaging run downloaded Electron 44.10.1 and the AppImage/FPM tools; the contribution run reused the shared builder cache. Both helper builds emitted the same unused-variable warnings. The optional PAM helper was not built because PAM development headers were absent; Full KVM was outside this comparison.

### Current validation limits

- The installed ARM64 DEB launch path was not tested.
- The AMD64 comparison verified packaging, metadata, payload architecture, and contents; neither AMD64 package was launched.
- Physical desktop input, Wayland edge crossing, live Bluetooth/hybrid input, Wi-Fi handoff, live ADB/Android integration, and Full KVM were not established by the current Phase 3D/3E and 3F checks.
- The 400 MB and 10 MB transfers establish integrity for those four transfers only, not sustained transfer performance.
- The AMD64 builds ran on Ubuntu 26.04.1; this comparison does not establish behavior on other Ubuntu releases.

## Historical validation: v3.2.1

Two independent native Raspberry Pi 5 ARM64 builds of the earlier v3.2.1 implementation produced byte-identical Debian and AppImage artifacts. Their hashes also matched after transfer to an AMD64 Linux system. These checksums are historical and do not identify the current v3.3.0 packages:

- DEB: `3a0a46707015bd53f4525d0778fcf0e475848f9b79ec99d3a6a218135089695c`
- AppImage: `941f569ad44ccca95c25ebd8cce9ccf1032374377db97808678a9fe63e531f18`

Package inspection confirmed AArch64 Electron and helper binaries and root ownership/mode 4755 for Electron's `chrome-sandbox`. An APT dependency dry run selected Ubuntu's native ARM64 ADB package as a recommendation. The installed ARM64 DEB launch path was not tested.

Historical virtual-display testing used two TwinDesk endpoints, fresh profiles, Xvfb at 1024 × 768, and changing 1280 × 720 H.264 video. The AppImage launched through FUSE; the extracted DEB payload launched under an external Bubblewrap wrapper. Chromium renderer sandbox indicators passed for both. These checks did not establish physical desktop input or sustained performance. AppImage launch behavior depends on host user-namespace and Bubblewrap policy.

Short Raspberry Pi 5 virtual-display/software-video samples measured 118.1% of one core for an animated 1280 × 720 sender at a 30 fps cap (5.3 seconds, about 21 fps) and 58.3% for a mostly static 1280 × 720 viewer (5.1 seconds). These were not sustained or physical-display measurements. Numeric temperature samples and timestamps were not retained; thermal validation was not established.

Bluetooth hardware was detected on both endpoints, but an active Bluetooth session was not confirmed while Ethernet connectivity continued to work. Wayland edge crossing was difficult; a reliable handoff and return were not established. No AMD64-to-AMD64 baseline was run for that historical issue, so it cannot be attributed to upstream or the ARM64 port. Experimental diagnostic changes and artifacts were excluded.

Other historical features not verified included Full KVM, live ADB/Android integration, installed ARM64 DEB launch, physical desktop input, reliable Wayland edge crossing, live Bluetooth/hybrid input, Wi-Fi handoff, router-independent operation, the optional Rust input lane, and sustained/physical-display performance.

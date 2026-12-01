# Linux ARM64 contribution and reproduction

This branch carries a native Linux ARM64 packaging implementation for upstream TwinDesk. The code is based on upstream `main` commit `693a1ad5f9e1b3f08f6371c772c1a5aa6ab68b6a` (source version 3.3.0). The previous published contribution remains on `linux-arm64-support`; its reviewed original patch is preserved unchanged at `patches/arm64-phase2.patch` and has SHA-256 `bac9ae724a5ac9a2bb027acae4589d8373084c39618704fa256c4a0ba0763851`.

The current branch adds architecture-aware native packaging while retaining current upstream features. ARM64 packages stage the native Electron payload and create a Debian package and AppImage with the pinned AArch64 AppImage runtime. The optional iOS-control Rust helper is staged for ARM64 only in ARM64 packages and checked as AArch64 ELF when present. AMD64 retains upstream's existing x64 and arm64 helper staging behavior and x64 package targets. The ARM64 build removes the downloaded x86-64 ADB binary so runtime ADB can come from the distribution.

## Current-upstream validation status

The v3.3.0 contribution passed native Raspberry Pi 5 ARM64 DEB and AppImage builds, AppImage graphical startup, and recorded Chromium renderer sandbox checks. Bidirectional 400 MB and 10 MB transfers with AMD64 TwinDesk 3.2.1 passed with all four transfer SHA-256 checks matching. The Phase 3D ARM64 package hashes, measured build times, and AArch64 ELF/helper checks are recorded in `TEST-RESULTS.md` from the prior Rasp5 report; they were not independently re-verified locally. A native x86_64 comparison also built DEB and AppImage packages from the pinned upstream base and contribution; package metadata and dependencies matched, and no AMD64 packaging regression was identified. The installed ARM64 DEB launch path remains untested.

## Reproduce a native ARM64 build

Use Ubuntu 24.04 ARM64 (`aarch64`) with `dpkg-deb` 1.22.6 and `mksquashfs` 4.6.1. Required tools include Node.js 22.23.5 ARM64, npm, Python 3, tar/gzip, GCC 13, pkg-config, GLib/GIO and X11 development headers, and the pinned AArch64 AppImage Type 2 runtime. The build input manifest pins the Node archive, Ubuntu ARM64 `.deb` dependencies, source archive, runtime, source overlays, and build script. For the optional iOS-control helper and native `tdfast` lane, Rust/Cargo and the corresponding locked crates are also needed; those optional features are not part of the historical validation.

Create the source archive from the exact base commit in a clean upstream checkout:

```sh
git archive --format=tar 693a1ad5f9e1b3f08f6371c772c1a5aa6ab68b6a | gzip -n > input/twindesk-upstream-693a1ad5.tar.gz
```

Place the remaining pinned inputs at the paths listed in `build-inputs.sha256`: the Node archive and ARM64 dependency packages under `input/`, and `runtime-aarch64` beside `build.sh`. Retrieve official source releases and Ubuntu archive packages matching the listed versions and verify every hash. These inputs and caches are intentionally not checked into this repository. A cold dependency install requires access to the npm registry and the Electron/AppImage download endpoints.

Then run from this directory:

```sh
sha256sum --check --strict build-inputs.sha256
./build.sh
```

The script requires a native ARM64 host, extracts the pinned upstream source into a temporary workspace, overlays the three current source files in `changes/`, builds native helpers and packages without installing system packages. Build outputs and logs stay in the temporary workspace path it prints. Do not substitute source or dependency versions if comparing results with this branch.

## Contents

- `changes/`: exact source files from this branch used by the reproduction script.
- `patches/arm64-phase2.patch`: original reviewed three-file patch, preserved byte-for-byte.
- `build.sh` and `build-inputs.sha256`: current-base reproduction procedure and input hashes.
- `checksums/original-artifacts.sha256`: checksums of the original historical v3.2.1 artifacts; those binaries are not included.
- `TEST-RESULTS.md`: historical results and current-branch verification status.
- `PULL_REQUEST.md`: proposed description following the upstream PR template, for review only.

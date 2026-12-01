# Proposed pull request title: Add native Linux ARM64 packaging

> [!IMPORTANT]
> TwinDesk has one maintainer, so there is no guarantee a pull request will be merged.

**Fixes:** #384

**What this changes:**

Adds native Linux ARM64 package creation to the Linux installer while preserving the existing AMD64 packaging path. ARM64 builds use native Electron and helper binaries, use the distribution's ADB rather than staging the x86-64 download, and produce ARM64 DEB and AppImage packages with architecture checks. Optional iOS-control staging selects the ARM64 helper on ARM64; AMD64 helper staging remains as upstream currently defines it. The source is based on upstream `main` commit `693a1ad5f9e1b3f08f6371c772c1a5aa6ab68b6a` and retains its newer optional-helper and packaging code.

**How I tested it:**

- Native Raspberry Pi 5 ARM64 DEB and AppImage builds passed. The AppImage started graphically, and Chromium renderer sandbox indicators passed.
- Bidirectional 400 MB and 10 MB transfers between ARM64 TwinDesk 3.3.0 and AMD64 TwinDesk 3.2.1 passed; all four transfer SHA-256 checks matched.
- An x86_64 Ubuntu 26.04.1 comparison built the pinned upstream base and contribution DEB/AppImage packages. Metadata, dependencies, and payload architecture matched; the only payload change was the new non-x64 Linux guard in `fetch-adb.js`, which leaves the x64 path unchanged. No AMD64 packaging regression was identified.
- Build durations, AMD64 artifact hashes, historical ARM64 artifact hashes, and the test limitations are recorded in `TEST-RESULTS.md`.

The installed ARM64 DEB launch path was not tested, and the AMD64 packages were not launched. Physical desktop input, Wayland edge crossing, Bluetooth/hybrid input, Wi-Fi handoff, live ADB/Android integration, and Full KVM remain unverified for this validation campaign. The current 3.3.0 ARM64 package hash values and measured ARM64 build durations were not retained with the local test evidence; historical v3.2.1 hashes are labeled separately in `TEST-RESULTS.md`.

AI assistance was used to inspect source, prepare documentation, and edit the contribution. A human reviewed the changes and historical test evidence. Current validation results and remaining limitations are recorded in `TEST-RESULTS.md`.

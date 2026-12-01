# Proposed pull request title: Add native Linux ARM64 packaging

> [!IMPORTANT]
> TwinDesk has one maintainer, so there is no guarantee a pull request will be merged.

**Fixes:** #384

**What this changes:**

Adds native Linux ARM64 package creation to the Linux installer while preserving the current AMD64 packaging path. ARM64 builds use native Electron and helper binaries, use the distribution's ADB instead of staging the x86-64 download, and produce ARM64 DEB and AppImage packages with architecture checks. Optional iOS-control staging selects the ARM64 helper on ARM64; AMD64 helper staging remains as upstream currently defines it. The source is based on upstream `main` commit `693a1ad5f9e1b3f08f6371c772c1a5aa6ab68b6a` and retains the newer optional helper and packaging code.

The separately documented Raspberry Pi 5 results were obtained from the earlier v3.2.1 implementation at `5d32d9f5625c02ead10ccea3b82326ec971fac29`; they are historical and do not validate this current-upstream branch. The original patch at that base applies without textual conflict. Runtime compatibility with current upstream has not been tested.

**How I tested it:**

Historical v3.2.1 validation on a Raspberry Pi 5 and AMD64 Linux system is recorded in `TEST-RESULTS.md`, including native package builds, interoperability, file transfer integrity and limitations. For this branch, read-only source review, static checks, and available syntax checks were performed. No regression suite was run: the package has no installer test target, and its existing integration tests require Node.js and project dependencies that are not present on this host; see `TEST-RESULTS.md`. Native ARM64 and AMD64 package validation remains required before claiming current-upstream runtime compatibility.

AI assistance was used to inspect source, prepare documentation, and edit the contribution. A human reviewed the changes and historical test evidence; the current-upstream builds and runtime tests remain outstanding.

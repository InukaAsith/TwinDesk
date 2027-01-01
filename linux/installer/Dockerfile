# What the Linux packages of TwinDesk 4 are built in: Ubuntu 22.04, so they run on it, Debian 12 and whatever is newer.
#   docker build -t twindesk-release linux/installer && docker run --rm -v "$PWD:/src" twindesk-release sh linux/installer/native-build.sh
FROM ubuntu:22.04
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
  build-essential pkg-config curl ca-certificates nasm patchelf file \
  libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev libsecret-1-dev libxss-dev libssl-dev libpng-dev libxcb1-dev libxcb-xfixes0-dev \
  libsdl2-dev libpango1.0-dev libpipewire-0.3-dev libwayland-dev libglib2.0-dev libx11-dev libxext-dev libxdamage-dev libxfixes-dev libxcomposite-dev \
  libxi-dev libxtst-dev libxrandr-dev libopus-dev libpulse-dev libva-dev libx264-dev libdrm-dev libpam0g-dev libgtk-layer-shell-dev >/dev/null
RUN command -v cargo >/dev/null || curl -sSf https://static.rust-lang.org/rustup/dist/$(uname -m)-unknown-linux-gnu/rustup-init -o /tmp/r && [ ! -e /tmp/r ] || { chmod +x /tmp/r && RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo /tmp/r -y --no-modify-path --profile minimal >/dev/null; }
ENV PATH=/opt/cargo/bin:$PATH RUSTUP_HOME=/opt/rustup
WORKDIR /src

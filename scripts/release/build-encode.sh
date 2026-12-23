#!/usr/bin/env bash
# A klein-encode that needs nothing installed beside it, for the npm platform packages: x264 and the NVENC headers
# built into a private prefix, then FFmpeg built from source and linked in statically (the `static` feature of
# crates/klein-encode). x264 makes the binary GPL-2.0-or-later: docs/release.md, "The encoder packages".
# Writes target/release/klein-encode(.exe) and target/release/klein-encode.sources (what was built, by commit).
# Needs git, make, a C compiler, nasm, pkg-config and libclang (bindgen). On Windows it runs in MSYS2's MINGW64.
set -euo pipefail
cd "$(dirname "$0")/../.."
deps="${KLEIN_DEPS:-$PWD/target/deps}"
target="${CARGO_TARGET_DIR:-$PWD/target}"
# Each source is pinned to a commit and checked after checkout, so a moved branch or tag cannot change the build.
X264_BRANCH=stable
X264_COMMIT=b35605ace3ddf7c1a5d67a2eb553f034aef41d55
NVCODEC_TAG=n12.2.72.0 # the oldest driver it needs is 550; newer headers would refuse older drivers
NVCODEC_COMMIT=c69278340ab1d5559c7d7bf0edf615dc33ddbba7
# ffmpeg-sys-next =9.1.1 (Cargo.lock) clones FFmpeg's release/9.1 branch; this is the commit it must have built
FFMPEG_COMMIT=e31618adba855f74c5b838f156cfddf3b76d10f9
pinned() {
  local got
  got="$(git -C "$1" rev-parse HEAD)"
  [ "$got" = "$2" ] || { echo "$1 is at $got, not the pinned $2" >&2; exit 1; }
}
mkdir -p "$deps/src"

if [ ! -f "$deps/lib/libx264.a" ]; then
  rm -rf "$deps/src/x264"
  git clone -q --branch "$X264_BRANCH" https://code.videolan.org/videolan/x264.git "$deps/src/x264"
  git -C "$deps/src/x264" checkout -q "$X264_COMMIT"
  pinned "$deps/src/x264" "$X264_COMMIT"
  (cd "$deps/src/x264" && ./configure --prefix="$deps" --enable-static --enable-pic --disable-cli &&
    make -j"$(getconf _NPROCESSORS_ONLN)" && make install)
fi

features=static
if [ "$(uname -s)" != Darwin ]; then
  if [ ! -f "$deps/lib/pkgconfig/ffnvcodec.pc" ]; then
    rm -rf "$deps/src/nv-codec-headers"
    git clone -q --depth 1 --branch "$NVCODEC_TAG" https://github.com/FFmpeg/nv-codec-headers "$deps/src/nv-codec-headers"
    pinned "$deps/src/nv-codec-headers" "$NVCODEC_COMMIT"
    make -C "$deps/src/nv-codec-headers" install PREFIX="$deps"
  fi
  features=static,nvenc
fi

# ffmpeg-sys-next clones release/9.1 from GitHub and builds it inside cargo; this mirror holds only the pinned
# commit under that branch name, checked before cargo runs, and git is told to clone from it instead
mirror="$deps/src/ffmpeg.git"
if ! [ "$(git -C "$mirror" rev-parse -q --verify refs/heads/release/9.1 2>/dev/null)" = "$FFMPEG_COMMIT" ]; then
  rm -rf "$mirror"
  git init -q --bare "$mirror"
  git -C "$mirror" fetch -q --depth 1 https://github.com/FFmpeg/FFmpeg "$FFMPEG_COMMIT"
  git -C "$mirror" update-ref refs/heads/release/9.1 "$FFMPEG_COMMIT"
fi
[ "$(git -C "$mirror" rev-parse refs/heads/release/9.1)" = "$FFMPEG_COMMIT" ] || { echo "FFmpeg mirror is not at $FFMPEG_COMMIT" >&2; exit 1; }
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="url.file://$mirror.insteadOf" GIT_CONFIG_VALUE_0=https://github.com/FFmpeg/FFmpeg

# only the prefix's x264, never a shared one the system has
export PKG_CONFIG_PATH="$deps/lib/pkgconfig"
export PKG_CONFIG_ALL_STATIC=1
cargo build --locked --release -p klein-encode --features "$features"

ffmpeg_src="$(find "$target/release/build" -maxdepth 3 -type d -name 'ffmpeg-[0-9]*' | head -n 1)"
pinned "$ffmpeg_src" "$FFMPEG_COMMIT"
{
  echo "klein-encode $(git rev-parse HEAD) https://github.com/baselanaya/Klein-Studio (crates/klein-encode)"
  echo "FFmpeg $(git -C "$ffmpeg_src" rev-parse HEAD) https://github.com/FFmpeg/FFmpeg ($(basename "$ffmpeg_src"))"
  echo "x264 $(git -C "$deps/src/x264" rev-parse HEAD) https://code.videolan.org/videolan/x264 ($X264_BRANCH)"
  [ -d "$deps/src/nv-codec-headers" ] &&
    echo "nv-codec-headers $NVCODEC_COMMIT ($NVCODEC_TAG) https://github.com/FFmpeg/nv-codec-headers"
  echo "features: $features"
} >"$target/release/klein-encode.sources"
cp "$ffmpeg_src/COPYING.GPLv2" "$target/release/COPYING.GPLv2"
cp "$deps/src/x264/COPYING" "$target/release/COPYING.x264"
cat "$target/release/klein-encode.sources"

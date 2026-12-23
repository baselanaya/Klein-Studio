#!/usr/bin/env bash
# A klein-encode that needs nothing installed beside it, for the npm platform packages: FFmpeg built from source into
# a private prefix and linked in statically (the `static` feature of crates/klein-encode). FFmpeg is configured LGPL,
# with no x264: H.264 and HEVC come from NVENC and the system's encoders, VideoToolbox on macOS and Media Foundation
# on Windows (docs/release.md, "The encoder packages").
# Writes target/release/klein-encode(.exe), klein-encode.sources (what was built, by commit, and FFmpeg's configure
# line) and COPYING.LGPLv2.1. Needs git, make, a C compiler, nasm, pkg-config and libclang (bindgen). On Windows it
# runs in MSYS2's MINGW64.
set -euo pipefail
cd "$(dirname "$0")/../.."
deps="${KLEIN_DEPS:-$PWD/target/deps}"
target="${CARGO_TARGET_DIR:-$PWD/target}"
# Each source is pinned to a commit and checked after checkout, so a moved branch or tag cannot change the build.
NVCODEC_TAG=n12.2.72.0 # the oldest driver it needs is 550; newer headers would refuse older drivers
NVCODEC_COMMIT=c69278340ab1d5559c7d7bf0edf615dc33ddbba7
# the release/9.1 commit whose headers ffmpeg-sys-next =9.1.1 (Cargo.lock) makes its bindings for
FFMPEG_BRANCH=release/9.1
FFMPEG_COMMIT=e31618adba855f74c5b838f156cfddf3b76d10f9
pinned() {
  local got
  got="$(git -C "$1" rev-parse HEAD)"
  [ "$got" = "$2" ] || { echo "$1 is at $got, not the pinned $2" >&2; exit 1; }
}
mkdir -p "$deps/src"

# `want`: the H.264 and HEVC encoders the platform's build must have, checked after configure
case "$(uname -s)" in
  Darwin)
    platform=(--enable-pthreads --enable-videotoolbox)
    want=(H264_VIDEOTOOLBOX HEVC_VIDEOTOOLBOX) ;;
  MINGW* | MSYS*)
    platform=(--enable-w32threads --enable-ffnvcodec --enable-nvenc --enable-mediafoundation)
    want=(H264_NVENC HEVC_NVENC H264_MF HEVC_MF) ;;
  *)
    platform=(--enable-pthreads --enable-ffnvcodec --enable-nvenc)
    want=(H264_NVENC HEVC_NVENC) ;;
esac
# --disable-autodetect: only what is named here is built in, never a library the build machine happens to have
configure=(--prefix="$deps" --enable-static --disable-shared --enable-pic --disable-autodetect --disable-programs
  --disable-doc --disable-debug --disable-avdevice "${platform[@]}")

if [[ " ${configure[*]} " == *" --enable-nvenc "* ]] && [ ! -f "$deps/lib/pkgconfig/ffnvcodec.pc" ]; then
  rm -rf "$deps/src/nv-codec-headers"
  git clone -q --depth 1 --branch "$NVCODEC_TAG" https://github.com/FFmpeg/nv-codec-headers "$deps/src/nv-codec-headers"
  pinned "$deps/src/nv-codec-headers" "$NVCODEC_COMMIT"
  make -C "$deps/src/nv-codec-headers" install PREFIX="$deps"
fi
export PKG_CONFIG_PATH="$deps/lib/pkgconfig" # FFmpeg's configure finds ffnvcodec here, and cargo finds FFmpeg
export PKG_CONFIG_ALL_STATIC=1

# FFmpeg fetched by commit, not by branch, so a moved branch cannot change what is built; built again when the
# configure line changes
ffmpeg_src="$deps/src/ffmpeg"
if ! [ -f "$deps/lib/libavutil.a" ] || [ "$(cat "$deps/ffmpeg.configure" 2>/dev/null)" != "${configure[*]}" ]; then
  rm -rf "$ffmpeg_src"
  git init -q "$ffmpeg_src"
  git -C "$ffmpeg_src" fetch -q --depth 1 https://github.com/FFmpeg/FFmpeg "$FFMPEG_COMMIT"
  git -C "$ffmpeg_src" checkout -q FETCH_HEAD
  pinned "$ffmpeg_src" "$FFMPEG_COMMIT"
  (cd "$ffmpeg_src" && ./configure "${configure[@]}" && make -j"$(getconf _NPROCESSORS_ONLN)" && make install)
  echo "${configure[*]}" >"$deps/ffmpeg.configure"
fi
pinned "$ffmpeg_src" "$FFMPEG_COMMIT"

# The licence is what FFmpeg's configure decided, read from the headers it wrote: GPL, version 3 or nonfree parts,
# or x264, would make the package something other than LGPL-2.1
config="$(cat "$ffmpeg_src/config.h" "$ffmpeg_src/config_components.h")"
line="$(grep '^#define FFMPEG_CONFIGURATION ' <<<"$config")"
for bad in --enable-gpl --enable-nonfree --enable-version3 --enable-libx264 --enable-libx265; do
  [[ "$line" != *"$bad"* ]] || { echo "FFmpeg was configured with $bad: the package must be LGPL-2.1" >&2; exit 1; }
done
for off in GPL NONFREE VERSION3 LIBX264_ENCODER LIBX265_ENCODER; do
  grep -qx "#define CONFIG_$off 0" <<<"$config" || { echo "FFmpeg's CONFIG_$off is not 0: the package must be LGPL-2.1" >&2; exit 1; }
done
for on in "${want[@]}"; do
  grep -qx "#define CONFIG_${on}_ENCODER 1" <<<"$config" || { echo "FFmpeg was built without its ${on}_ENCODER" >&2; exit 1; }
done

cargo build --locked --release -p klein-encode --features static

{
  echo "klein-encode $(git rev-parse HEAD) https://github.com/baselanaya/Klein-Studio (crates/klein-encode)"
  echo "FFmpeg $(git -C "$ffmpeg_src" rev-parse HEAD) https://github.com/FFmpeg/FFmpeg ($FFMPEG_BRANCH)"
  [ -d "$deps/src/nv-codec-headers" ] &&
    echo "nv-codec-headers $NVCODEC_COMMIT ($NVCODEC_TAG) https://github.com/FFmpeg/nv-codec-headers"
  # the prefix is this machine's, not part of the build's identity
  echo "FFmpeg configure: ${configure[*]/#--prefix=*/--prefix=PREFIX}"
} >"$target/release/klein-encode.sources"
cp "$ffmpeg_src/COPYING.LGPLv2.1" "$target/release/COPYING.LGPLv2.1"
cat "$target/release/klein-encode.sources"

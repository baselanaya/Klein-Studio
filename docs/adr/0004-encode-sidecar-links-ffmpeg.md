# 0004. The encode sidecar links FFmpeg's libraries

Date: 2026-12-18. Status: accepted.

## Context
Decision row 1 (decisions.md) puts a Rust sidecar, `crates/klein-encode`, between the daemon and the encoder: the
daemon pipes raw RGBA frames into it and it encodes with NVENC (h264, hevc, av1) "through FFmpeg's libraries",
falling back to x264. There are two ways to build that: link libavcodec, libavformat and libswscale (the
`ffmpeg-next` crate), or spawn the system `ffmpeg` binary and pipe frames through it.

## Decision
Link the libraries with `ffmpeg-next` `=9.1.0`, only its `codec`, `format` and `software-scaling` features. The
sidecar opens the encoders in order (`h264_nvenc` then `libx264`; `hevc_nvenc` then `libx265`; `av1_nvenc` then
`libsvtav1`) and keeps the first that opens: opening is the NVENC test, so there is no separate detection step that
can disagree with what happens next. It converts RGBA to YUV 4:2:0 itself with swscale at BT.709 limited range and
tags the stream BT.709 (risks R4), and writes an MP4 with `+faststart`.

## Why
- It is what decision row 1 says, and it costs no more code than driving a binary: the frame loop, the progress
  lines and the cleanup are the same either way, and the encoder choice is a loop over `open`.
- The fallback is exact. An NVENC that is listed by `ffmpeg -encoders` can still fail to open (no driver, a busy
  GPU, too many sessions on a consumer card); trying to open it is the only test that cannot be wrong.
- The colour conversion is ours: the matrix and range are set in code and tested, not left to a command line.
- No second process and no argument string to build: the daemon spawns one binary with an argument array.

## Consequences
- Building needs FFmpeg's development headers and libclang (bindgen): `libavcodec-dev libavformat-dev
  libavutil-dev libswscale-dev clang` on Ubuntu, as CI installs. `ffmpeg-sys-next` adapts to the FFmpeg it finds:
  6.1 on CI, 9.1 on the development machine.
- At run time the sidecar uses the system's FFmpeg libraries. x264 is GPL; Klein does not ship it, it is linked
  dynamically from the system's FFmpeg (risks R7). Shipping the sidecar for macOS and Windows (M10) needs an LGPL
  FFmpeg build with NVENC or VideoToolbox, as architecture §9 says.
  M17 (2026-12-23): the npm encoder packages link FFmpeg statically, built LGPL with no x264, as the owner chose.
  H.264 and HEVC come from NVENC, VideoToolbox on macOS and Media Foundation on Windows, tried in that order
  before `libx264`, which only a local build against the system's FFmpeg has. Where none opens, video export
  falls back to WebCodecs in the editor. [release.md](../release.md) has the configure line per platform.
- CI has no GPU: it exercises the software path (`libx264`); NVENC is measured on the development machine.

## Rejected
Spawning the `ffmpeg` binary: less build setup, but NVENC detection becomes parsing `-encoders` or a trial encode,
colour handling lives in a command line, and it deviates from decision row 1 for no saving in code. A pure-Rust
encoder (rav1e, openh264): no NVENC, which is the point of the sidecar.

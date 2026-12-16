# 0001. Local web host instead of a Rust desktop app

Date: 2026-12-16. Status: proposed.

## Context
Klein must be driven by local agents over MCP, read and write local files, render on the GPU, export video, run on
Linux, and be shareable by URL. The owner asked for a decision between a browser-only app and a Rust desktop app
(Tauri 2 or native), possibly hybrid.

## Decision
The editor is web technology (TypeScript, Skia through CanvasKit, three.js). A local Node process (`klein`) owns
files, runs the MCP server and serves the editor to the user's Chromium-class browser on loopback. The same bundle is
deployed as a hosted demo. A desktop shell is deferred and will be Chromium-class.

## Why
- Agents need a local process in every design; once it exists it should own files and serve the app.
- Tauri on Linux means WebKitGTK, with documented NVIDIA failures and no WebGPU; the developer's own machine is that case.
- Native Rust rendering means building text editing, IME, accessibility, a UI toolkit and a 3D renderer on a pre-1.0
  vector library before the first screen.
- A page served from localhost may talk to loopback without Chrome's permission prompt; a public origin may not.

## What decided it
On agent connection alone a single native binary would be best; one developer's feasibility put the web host above
it. Against a browser-only site and against Tauri, the web host wins or ties without that argument.

## Consequences
- 3D stills and video with no visible editor need an installed Chromium-class browser.
- Requires Node and a Chromium-class browser at launch (to be confirmed by spike S0); no installer, dock icon or file associations until v1.
- A 7.3 MB Skia WASM download.
- Hardware video encoding waits for the FFmpeg adapter in the daemon.
- Rust is absent unless added later as an encode sidecar or shell.

## Revisit when
Tauri's CEF runtime is stable; or a performance budget fails and profiling points at JavaScript.

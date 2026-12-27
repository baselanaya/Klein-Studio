# Klein Studio

A design tool agents can drive. Documents are plain `.klein` files. The `klein` CLI, the MCP server and the browser
editor all work on the same file, for UI and for motion.

## Install

You need Node 22.18 or later, and Chrome or Chromium for 3D stills and video.

```sh
npx klein-studio@1 open design.klein   # opens a file in the editor in your browser
npx klein-studio@1 doctor              # checks this machine, with a fix for each missing piece
```

To use it with an agent, add it as an MCP server. For Claude Code, for example:

```sh
claude mcp add klein -- npx -y klein-studio@1 mcp
```

## Video

On Linux x64 and macOS, npm also installs `klein-encode`, the video encoder, as an optional package
(`@klein-studio/encode-<platform>`). There is no Windows package. Without the encoder, video export in the editor
uses the browser's WebCodecs encoder, and `klein doctor` says so.

## More

The file format, every tool, the skills and the security model are in the
[repository](https://github.com/baselanaya/Klein-Studio#readme). Licence: MIT. The licences of the bundled npm
packages are in `dist/THIRD_PARTY_NOTICES.md`.

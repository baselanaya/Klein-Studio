# Releasing to npm

Publishing is a **public** step (v1-product §10): only the owner runs it, each time, after the checks below pass.
Agents build and check the packages, and never publish them.

## The packages

One version for all of them: `version` in `packages/mcp/package.json` (1.0.0 now). `scripts/release/npm.ts`
stages each package in `target/npm/<name>/` and packs it there. The workspace folders are not packed as they are:
the encoder packages are not on npm until they are published, so the workspace cannot list them (`npm ci` refuses a
lock that lacks them), and `@klein/core` is published under another name.

| Package | What it holds | Licence | Packed (unpacked), measured 2026-12-23 |
|---|---|---|---|
| `klein-studio` | `dist/` (the CLI bundle and `THIRD_PARTY_NOTICES.md`), `editor/`, `fonts/` with their licences, `icons/LICENSE`, `skills/`, `templates/`, `README.md`, `LICENSE`. `optionalDependencies` on the four encoder packages, at the same version | MIT | 4.8 MB (14.6 MB), 48 files |
| `@klein-studio/core` | `dist/index.js` and `dist/index.d.ts` (built by tsdown from `packages/core`), `README.md`, `LICENSE` | MIT | 74 kB (233 kB), 5 files |
| `@klein-studio/encode-linux-x64`, `-darwin-arm64`, `-darwin-x64`, `-win32-x64` | `bin/klein-encode` (`.exe` on Windows), `SOURCES.md`, `LICENSE`, `COPYING.GPLv2`, `COPYING.x264`. `os` and `cpu` set, and `libc: glibc` on Linux, so npm installs only the one for the machine | GPL-2.0-or-later | linux-x64: 16.3 MB (38.7 MB), 7 files. The others are built only in CI |

The CLI finds the encoder in this order: `KLEIN_ENCODE`, the installed encoder package, the repository's
`target/release` build (only when it runs from a clone, never from `node_modules`), then `PATH`. With none of
them, video export in the editor uses WebCodecs, and `klein doctor` says so with a warning, not a failure. No
package is built for musl Linux, Linux arm64 or Windows arm64: those get the WebCodecs fallback.

## The encoder packages: how FFmpeg is linked, and the licence

`scripts/release/build-encode.sh` builds x264 (branch `stable`) and nv-codec-headers (`n12.2.72.0`) into a private
prefix. Then the `static` and `nvenc` features of `crates/klein-encode` make `ffmpeg-sys-next` clone FFmpeg's
`release/9.1` branch and build it as static libraries, and link them into the binary. The binary needs no FFmpeg
on the machine. On Linux it links only `libc`, `libm` and `libgcc_s`. NVENC is loaded from the NVIDIA driver at
run time when a driver is there. The workflow fails a platform's build if the binary needs any library outside the
system. No package bundles shared FFmpeg libraries.

**GPL, not LGPL.** x264 is GPL, so a build with it is GPL-2.0-or-later as a whole. Each encoder package says so in
its `license` field and in `SOURCES.md`, ships the GPL text and x264's notice, and gives the exact commit of
klein-encode, FFmpeg, x264 and nv-codec-headers it was built from. `klein-studio` stays MIT: it runs the encoder as
a separate program and does not link it.

This differs from what [risks.md](risks.md) and [adr/0004](adr/0004-encode-sidecar-links-ffmpeg.md) planned: "an
LGPL build without x264". An LGPL build has no software H.264 encoder. On a Mac, or on a PC without an NVIDIA GPU,
it would open no H.264 encoder at all, so it would add nothing over WebCodecs. Making LGPL work needs VideoToolbox
(macOS) and Media Foundation (Windows) added to `encoders()` in `crates/klein-encode/src/main.rs`, and tested on
those systems. The owner chooses before the first publish:

- **GPL, as built.** The obligation is to give the complete source to anyone who gets the binary. `SOURCES.md`
  names upstream commits. To be safe, also attach the FFmpeg and x264 source archives at those commits to the
  GitHub release of the same version (step 4).
- **LGPL.** Remove `build-license-gpl` and `build-lib-x264` from the `static` feature, then do the
  `encoders()` work above.

Patents are a separate question from the licence: x264 encodes H.264 and HEVC is patent-pooled. risks.md says
Klein offers AV1 as the royalty-free option. That is the owner's call, not a build setting.

Not in the packaged encoder: x265, SVT-AV1 and libvpx. With the packaged encoder, HEVC and AV1 are encoded only by
NVENC, and VP9 (WebM) not at all. Add those libraries to `build-encode.sh` when someone needs them from the npm
package.

## Checks, before any publish

All of these run on the private repository and publish nothing.

1. **CI** (`.github/workflows/ci.yml`, on every push and pull request). The `clean-install` job packs
   `klein-studio` and `@klein-studio/core` on Linux (Node 22.18 and 26), macOS and Windows. It installs them into
   an empty folder and runs `npx klein --version`, `klein doctor`, `klein new`, `klein check` and `klein render` on
   a template, and `klein open`. It then compiles and runs the core README's example in a fresh TypeScript
   project. On Linux and macOS it also follows the editor's sign-in URL and fetches the editor bundle. On Windows
   it checks only that the daemon starts and opens a browser.
2. **The release workflow, without publishing** (`.github/workflows/release.yml`):

   ```sh
   gh workflow run release.yml -f publish=false
   gh run watch
   ```

   It builds klein-encode on each platform's own runner and packs the encoder packages, plus `klein-studio` and
   `@klein-studio/core`, as artifacts. Then it runs the clean install again on each platform with that platform's
   encoder package, and `klein doctor` must find the packaged encoder. To try the tarballs by hand:
   `gh run download <run-id> -D tarballs`.
3. **Locally on Linux:**

   ```sh
   npm run build
   node scripts/release/clean-install.ts                       # without the encoder: WebCodecs fallback
   scripts/release/build-encode.sh                             # about 3 min on 16 cores; needs nasm
   node scripts/release/npm.ts encode
   node scripts/release/clean-install.ts target/npm/klein-studio-encode-linux-x64-1.0.0.tgz
   ```

## Prerequisites, once

- **An npm account with 2FA** for writes ("Authorization and writes").
- **The npm organisation `klein-studio`**, so the `@klein-studio` scope exists: npmjs.com, Add Organization, the
  free plan (public packages only). On 2026-12-23 `klein-studio`, `@klein-studio/core` and
  `@klein-studio/encode-linux-x64` were all unpublished names (the registry answered 404). Check again just before.
- **A public repository.** npm accepts provenance only from a public GitHub repository, so the repository goes
  public first. That is its own public step.
- **A GitHub environment named `npm`** (Settings, Environments) with the owner as required reviewer. The publish
  job waits there for the owner's approval.
- **Trusted publishing.** For each of the six packages on npmjs.com (Settings, Trusted Publisher, GitHub Actions):
  this repository, workflow `release.yml`, environment `npm`. If npm will not set a trusted publisher on a package
  that does not exist yet, the first publish uses a token instead: a granular access token with publish rights for the `@klein-studio`
  scope and `klein-studio`, saved as the secret `NPM_TOKEN` in the `npm` environment. After the first release, set
  up the trusted publishers, delete the secret and revoke the token.
- **Private vulnerability reporting** turned on (Settings, Code security), because `SECURITY.md` points there.

## Publishing (the owner's step)

The order matters: the four encoder packages first, then `@klein-studio/core`, then `klein-studio`. Then a person
who installs `klein-studio` the moment it appears also gets their platform's encoder. The workflow publishes in that
order.

1. Check that `CHANGELOG.md` and the version in `packages/mcp/package.json` are what you want to release, on
   `main`.
2. Start the publish run, then approve the `npm` environment when the run asks for it:

   ```sh
   gh workflow run release.yml -f publish=true
   gh run watch
   ```

   For each tarball, the job runs `npm publish ./<tarball> --provenance --access public` (the `./` makes npm read it as a file, never as a package name).
3. Check the result:

   ```sh
   npm view klein-studio@1.0.0 dist.attestations optionalDependencies
   npm view @klein-studio/core@1.0.0 dist.attestations
   cd "$(mktemp -d)" && npx -y klein-studio@1 doctor
   ```

4. Tag and release: `git tag v1.0.0 && git push origin v1.0.0`, then
   `gh release create v1.0.0 --notes-file CHANGELOG.md`. With the GPL encoder, also attach the source archives of
   the commits in `SOURCES.md`: `git -C <ffmpeg checkout> archive --format=tar.gz -o ffmpeg-<commit>.tar.gz <commit>`,
   the same for x264, then `gh release upload v1.0.0 ffmpeg-*.tar.gz x264-*.tar.gz`.

**Publishing from your own machine instead** gives no provenance, because npm creates provenance only in CI. Use
the tarballs of a release run that passed (`gh run download <run-id> -D tarballs`). The packages carry
`provenance: true`, so turn it off on the command line, and give a 2FA code for each publish:

```sh
for t in tarballs/klein-studio-encode-*.tgz tarballs/klein-studio-core-*.tgz tarballs/klein-studio-[0-9]*.tgz; do
  npm publish "./$t" --access public --provenance=false --otp <code>
done
```

## Checklist

- [ ] CI green on `main`, including `clean-install` on all three systems
- [ ] A `release.yml` run with `publish=false` green on all four platforms, including `verify`
- [ ] GPL or LGPL encoder chosen (above), and H.264 patents considered
- [ ] The repository is public (its own public step, approved)
- [ ] The npm org `klein-studio` exists, 2FA is on, the `npm` environment and `NPM_TOKEN` (first release) or the
      trusted publishers are set up
- [ ] Version and `CHANGELOG.md` are final
- [ ] `gh workflow run release.yml -f publish=true`, approved
- [ ] `npm view` shows provenance for all six, and `npx -y klein-studio@1 doctor` works in an empty folder
- [ ] Tag `v1.0.0`, the GitHub release, and the encoder's source archives attached
- [ ] After the first release: trusted publishers set up, `NPM_TOKEN` deleted and revoked

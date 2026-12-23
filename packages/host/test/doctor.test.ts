import { type DoctorProbes, doctor, report } from "../src/doctor.ts";

/** A machine with everything: each test takes one piece away. */
const healthy = (): DoctorProbes => ({
  node: "22.18.0",
  gpu: true,
  chrome: () => "/usr/bin/google-chrome",
  browser: async () => ({
    version: "Chrome 159",
    webgl2: "ANGLE (NVIDIA GeForce discrete GPU, OpenGL ES 3.2)",
  }),
  encoder: () => "/opt/klein-encode",
  encoders: async () => ["h264_nvenc", "libx264"],
  missingFonts: () => [],
  runtime: async () => ({ dir: "/run/user/1000/klein-studio" }),
  listen: async () => {},
});

const byName = async (probes: DoctorProbes) =>
  Object.fromEntries((await doctor(probes)).map((c) => [c.name, c]));

test("a machine with everything passes every check, and the report exits 0", async () => {
  const checks = await doctor(healthy());
  expect(checks.map((c) => c.name)).toEqual([
    "node",
    "chrome",
    "webgl2",
    "klein-encode",
    "encoder",
    "fonts",
    "runtime dir",
    "port",
  ]);
  expect(checks.every((c) => c.status === "ok")).toBe(true);
  const { text, code } = report(checks);
  expect(code).toBe(0);
  expect(text.split("\n")).toHaveLength(checks.length);
  expect(text).toMatch(/chrome.*\/usr\/bin\/google-chrome.*Chrome 159.*--enable-gpu/);
  expect(text).toMatch(/encoder.*NVENC/);
});

test("an old Node fails with the version to install", async () => {
  const c = await byName({ ...healthy(), node: "20.11.1" });
  expect(c.node?.status).toBe("fail");
  expect(c.node?.fix).toMatch(/22\.18/);
  expect((await byName({ ...healthy(), node: "22.17.9" })).node?.status).toBe("fail");
  expect((await byName({ ...healthy(), node: "24.0.0" })).node?.status).toBe("ok");
});

test("no Chrome fails with how to name one, and WebGL2 is not probed", async () => {
  let probed = false;
  const c = await byName({
    ...healthy(),
    chrome: () => undefined,
    browser: async () => {
      probed = true;
      return { version: "", webgl2: null };
    },
  });
  expect(c.chrome?.status).toBe("fail");
  expect(c.chrome?.fix).toMatch(/KLEIN_CHROME/);
  expect(c.webgl2).toBeUndefined();
  expect(probed).toBe(false);
});

test("a Chrome that will not start fails, with the reason", async () => {
  const c = await byName({
    ...healthy(),
    browser: async () => {
      throw new Error("spawn EACCES");
    },
  });
  expect(c.chrome?.status).toBe("fail");
  expect(c.chrome?.detail).toMatch(/EACCES/);
  expect(c.webgl2).toBeUndefined();
});

test("WebGL2: none fails; software where the GPU was asked for warns; software asked for is fine", async () => {
  const none = await byName({ ...healthy(), browser: async () => ({ version: "Chrome 159", webgl2: null }) });
  expect(none.webgl2?.status).toBe("fail");
  expect(none.webgl2?.fix).toMatch(/KLEIN_CHROME_GPU=0/);
  const swift = async () => ({
    version: "Chrome 159",
    webgl2: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))",
  });
  const soft = await byName({ ...healthy(), browser: swift });
  expect(soft.webgl2?.status).toBe("warn");
  expect(soft.webgl2?.fix).toMatch(/driver/);
  const chosen = await byName({ ...healthy(), gpu: false, browser: swift });
  expect(chosen.webgl2?.status).toBe("ok");
  expect(chosen.chrome?.detail).toMatch(/swiftshader/);
});

test("no klein-encode warns that video falls back to WebCodecs, with how to get it; no probe", async () => {
  const c = await byName({ ...healthy(), encoder: () => undefined });
  expect(c["klein-encode"]?.status).toBe("warn");
  expect(c["klein-encode"]?.detail).toMatch(/WebCodecs/);
  expect(c["klein-encode"]?.fix).toMatch(/@klein-studio\/encode-/);
  expect(c["klein-encode"]?.fix).toMatch(/cargo build --release/);
  expect(c["klein-encode"]?.fix).toMatch(/KLEIN_ENCODE/);
  expect(c.encoder).toBeUndefined();
});

test("x264 alone is enough; neither NVENC nor x264 fails; a probe that breaks fails", async () => {
  const x264 = await byName({ ...healthy(), encoders: async () => ["libx264"] });
  expect(x264.encoder?.status).toBe("ok");
  expect(x264.encoder?.detail).toMatch(/x264/);
  for (const [name, says] of [
    ["h264_videotoolbox", /VideoToolbox/],
    ["h264_mf", /Media Foundation/],
  ] as const) {
    const c = await byName({ ...healthy(), encoders: async () => [name, "hevc_mf"] });
    expect(c.encoder?.status).toBe("ok");
    expect(c.encoder?.detail).toMatch(says);
  }
  const neither = await byName({ ...healthy(), encoders: async () => ["av1_nvenc"] });
  expect(neither.encoder?.status).toBe("warn");
  expect(neither.encoder?.detail).toMatch(/no H\.264 encoder opens \(av1_nvenc\).*WebCodecs/);
  const none = await byName({ ...healthy(), encoders: async () => [] });
  expect(none.encoder?.detail).toMatch(/\(none\)/);
  const broken = await byName({
    ...healthy(),
    encoders: async () => {
      throw new Error("error while loading shared libraries: libavcodec.so.61");
    },
  });
  expect(broken.encoder?.status).toBe("fail");
  expect(broken.encoder?.detail).toMatch(/libavcodec/);
});

test("missing fonts, an unusable runtime dir and no loopback port each fail with a fix", async () => {
  const c = await byName({
    ...healthy(),
    missingFonts: () => ["CommitMono-700.otf"],
    runtime: async () => {
      throw new Error("/tmp/klein-studio-1000 must be a private directory of yours (mode 0700)");
    },
    listen: async () => {
      throw new Error("listen EPERM 127.0.0.1");
    },
  });
  for (const name of ["fonts", "runtime dir", "port"]) {
    expect(c[name]?.status).toBe("fail");
    expect(c[name]?.fix).toBeTruthy();
  }
  expect(c.fonts?.detail).toMatch(/CommitMono-700\.otf/);
  expect(c["runtime dir"]?.fix).toMatch(/KLEIN_RUNTIME_DIR/);
});

test("a running daemon is named; any failure makes the report exit 1, a warning alone does not", async () => {
  const c = await byName({
    ...healthy(),
    runtime: async () => ({ dir: "/run/k", daemon: { port: 41234, pid: 77 } }),
  });
  expect(c["runtime dir"]?.detail).toMatch(/41234.*77/);
  expect(report([{ name: "a", status: "warn", detail: "slow", fix: "x" }]).code).toBe(0);
  const failed = report([
    { name: "a", status: "ok", detail: "fine" },
    { name: "b", status: "fail", detail: "gone", fix: "install it" },
  ]);
  expect(failed.code).toBe(1);
  expect(failed.text).toMatch(/b.*gone.*install it/);
});

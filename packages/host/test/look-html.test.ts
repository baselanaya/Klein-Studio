import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome } from "../src/headless.ts";
import { lookHtml } from "../src/look-html.ts";
import { decodePng } from "./png.ts";

const page = (body: string) =>
  `<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body style="margin:0">${body}</body></html>`;
const pixel = (png: Uint8Array, x: number, y: number) => {
  const { w, rgba } = decodePng(png);
  return [...rgba.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
};

describe.skipIf(!findChrome())("looking at an html export", () => {
  let dir: string;
  let outside: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "klein-look-test-"));
    outside = mkdtempSync(join(tmpdir(), "klein-look-outside-"));
    writeFileSync(join(outside, "red.css"), "body { background: #ff0000; height: 300px; }");
  });
  afterEach(() => {
    rmSync(dir, { recursive: true });
    rmSync(outside, { recursive: true });
  });

  test("the export's own files are served: its stylesheet paints the page", async () => {
    writeFileSync(join(dir, "index.html"), page(""));
    writeFileSync(join(dir, "styles.css"), "body { background: #0000ff; height: 300px; }");
    expect(pixel(await lookHtml(dir, { width: 200, wait: 100 }), 10, 10)).toEqual([0, 0, 255]);
  }, 30_000);

  test("a linked file, a file outside the folder and a file:// frame are refused", async () => {
    symlinkSync(join(outside, "red.css"), join(dir, "styles.css"));
    mkdirSync(join(dir, "sub"));
    writeFileSync(
      join(dir, "index.html"),
      page(
        `<link rel="stylesheet" href="../${outside.split("/").at(-1)}/red.css"><iframe src="file://${join(outside, "red.css")}" style="border:0;width:200px;height:300px"></iframe>`,
      ),
    );
    const shot = await lookHtml(dir, { width: 200, wait: 300 });
    expect(pixel(shot, 10, 10)).not.toEqual([255, 0, 0]);
    expect(pixel(shot, 100, 100)).not.toEqual([255, 0, 0]);
  }, 30_000);
});

describe.skipIf(!findChrome())("a page that asks for a malformed path", () => {
  test("is refused that file, and the picture is still taken", async () => {
    const dir = mkdtempSync(join(tmpdir(), "klein-look-bad-"));
    writeFileSync(join(dir, "index.html"), page('<img src="/%E0%A4%A.png"><img src="/%zz.png">'));
    writeFileSync(join(dir, "styles.css"), "body { background: #00ff00; height: 100px; }");
    try {
      expect(pixel(await lookHtml(dir, { width: 100, wait: 300 }), 50, 50)).toEqual([0, 255, 0]);
    } finally {
      rmSync(dir, { recursive: true });
    }
  }, 30_000);
});

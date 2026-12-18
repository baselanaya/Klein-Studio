import { FORMAT_VERSION } from "../src/index.ts";

test("core exports the format version", () => {
  expect(FORMAT_VERSION).toBe(2);
});

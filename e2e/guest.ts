// A guest let in by `klein share` (M20), for every spec with one: the certificate is made at test time, and the
// link comes from another site, as a chat or a mail would send it.
import { type ChildProcess, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import type { Browser, Page } from "@playwright/test";
import { selfSigned } from "../packages/host/test/tls.ts";
import type { Klein } from "./harness.ts";

/** Undefined when openssl is not on PATH: there is no certificate to serve the guest with, and the spec skips. */
export const pem = selfSigned();

export type Share = Awaited<ReturnType<typeof share>>;

/** `klein share <doc>` for a guest called `name`, run as this Klein's owner runs it, until `stop`. */
export async function share(klein: Klein, doc: string, name: string) {
  writeFileSync(join(klein.run, "cert.pem"), pem?.cert ?? "");
  writeFileSync(join(klein.run, "key.pem"), pem?.key ?? "");
  const sharing: ChildProcess = spawn(
    process.execPath,
    [
      resolve("packages/mcp/src/cli.ts"),
      ...["share", doc, "--listen", "localhost", "--name", name],
      ...["--cert", join(klein.run, "cert.pem"), "--key", join(klein.run, "key.pem")],
    ],
    { cwd: klein.root, env: klein.env },
  );
  const link = await new Promise<string>((done, fail) => {
    let out = "";
    sharing.stdout?.on("data", (d) => {
      out += d;
      const found = /https:\/\/\S+/.exec(out);
      if (found) done(found[0]);
    });
    sharing.on("exit", (code) => fail(new Error(`klein share exited ${code}`)));
  });
  /** Another site's page with the link on it: 127.0.0.1 is not the guest listener's site, localhost. */
  const elsewhere = createServer((_req, res) =>
    res.writeHead(200, { "Content-Type": "text/html" }).end(`<title>chat</title><a href="${link}">Join</a>`),
  );
  await new Promise<void>((done) => elsewhere.listen(0, "127.0.0.1", done));
  return {
    sharing,
    link,
    /** The guest follows the link from the other site's page. */
    async follow(page: Page) {
      await page.goto(`http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/`);
      await page.getByRole("link", { name: "Join" }).click();
    },
    async stop() {
      if (sharing.exitCode === null) sharing.kill();
      await new Promise((done) => elsewhere.close(done));
    },
  };
}

/** The guest's own browser: nobody's cookies, and the share's certificate, which no authority signed. */
export const guestBrowser = (browser: Browser) => browser.newContext({ ignoreHTTPSErrors: true });

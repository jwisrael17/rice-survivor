// Every browser script is loaded as an ES module. One syntax error stops the
// whole page from running, so check them all parse.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const browserScripts = readdirSync(root).filter((name) => name.endsWith(".js") && name !== "server.js");

for (const name of browserScripts) {
  test(`${name} parses as an ES module`, () => {
    const result = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: readFileSync(join(root, name)), encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  });
}

test("every page loads only scripts that exist", () => {
  for (const page of readdirSync(root).filter((name) => name.endsWith(".html"))) {
    const html = readFileSync(join(root, page), "utf8");
    for (const [, src] of html.matchAll(/<script[^>]+src="([^"?]+)/g)) {
      assert.ok(browserScripts.includes(src), `${page} loads missing ${src}`);
    }
  }
});

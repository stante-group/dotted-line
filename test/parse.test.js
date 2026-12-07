// Every file the extension loads must parse. The unit tests import only src/lib, so a
// syntax error in the panel, the worker or a content script passed them all: test copy 111
// shipped a panel.js with a name declared twice, and the panel never loaded (Dan's test J6,
// 2026-12-07). `node --check` parses each as a module (package.json "type": "module").
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

const src = new URL("../src/", import.meta.url);

test("every .js file under src/ parses", () => {
  const files = readdirSync(src, { recursive: true }).filter((f) => f.endsWith(".js"));
  assert.ok(files.length > 20, `checked ${files.length} files`);
  for (const f of files) {
    const path = new URL(f.replaceAll("\\", "/"), src).pathname;
    try {
      execFileSync(process.execPath, ["--check", path], { stdio: "pipe" });
    } catch (e) {
      assert.fail(`${f} doesn't parse:\n${String(e.stderr || e.message).slice(0, 400)}`);
    }
  }
});

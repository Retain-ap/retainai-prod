import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ESLint } from "eslint";

// Exercise the cache override through ESLint, including a fresh instance reading the file.
test("cached lint results survive a restart and expire when the source changes", async (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "retain-lint-"));
  const file = path.join(cwd, "fixture.js");
  const cacheLocation = path.join(cwd, ".eslintcache");
  t.after(() => {
    for (const target of [file, cacheLocation]) fs.rmSync(target, { force: true });
    fs.rmdirSync(cwd);
  });
  // Equal diagnostics alone would also pass if ESLint re-linted every time.
  let runs = 0;
  const probe = { rules: { count: { create() { runs++; return {}; } } } };
  async function lint() {
    const eslint = new ESLint({
      cwd, cache: true, cacheLocation, cacheStrategy: "content",
      useEslintrc: false,
      plugins: { probe },
      baseConfig: {
        plugins: ["probe"],
        rules: { "no-debugger": "error", "probe/count": "error" },
      },
    });
    const [result] = await eslint.lintFiles([file]);
    return result.messages.map((message) => message.ruleId);
  }
  // Leave size and mtime unchanged so only content can invalidate the cache.
  const time = new Date("2025-01-01T00:00:00Z");
  function write(source) {
    fs.writeFileSync(file, source);
    fs.utimesSync(file, time, time);
  }
  write("debugger;");
  assert.deepEqual(await lint(), ["no-debugger"]);
  assert.equal(runs, 1);
  assert.ok(fs.statSync(cacheLocation).size > 0);
  assert.deepEqual(await lint(), ["no-debugger"]);
  assert.equal(runs, 1);
  write("void 123;");
  assert.deepEqual(await lint(), []);
  assert.equal(runs, 2);
  assert.deepEqual(await lint(), []);
  assert.equal(runs, 2);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { gzipSync } from "node:zlib";

// The Opus installer's tar (#618): node-pre-gyp 0.4.5 pipes the prebuilt
// binary into tar.extract({ cwd, strip, onentry }); vendor/node-pre-gyp-tar
// gives it tar 8 with that streaming call.
const require = createRequire(import.meta.url);
const repoRoot = path.resolve(import.meta.dirname, "..");
const preGyp = require.resolve("@discordjs/node-pre-gyp");
const tarPath = require.resolve("tar", { paths: [preGyp] });
const tar = require(tarPath);

async function sandbox(t) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "omnifm-pre-gyp-tar-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function opusLikeArchive(dir) {
  // The layout of the Opus release: one folder holding opus.node.
  await fs.promises.mkdir(path.join(dir, "src", "node-v127-napi-v3-linux-x64"), { recursive: true });
  await fs.promises.writeFile(path.join(dir, "src", "node-v127-napi-v3-linux-x64", "opus.node"), "native binary");
  const packed = tar.create({ cwd: path.join(dir, "src"), gzip: true }, ["node-v127-napi-v3-linux-x64"]);
  return Buffer.concat(await Readable.fromWeb(packed).toArray());
}

test("node-pre-gyp loads tar 8 from vendor/node-pre-gyp-tar", () => {
  assert.equal(path.dirname(fs.realpathSync(tarPath)), path.join(repoRoot, "vendor", "node-pre-gyp-tar"));
  const tarVersion = require(require.resolve("node-tar/package.json", { paths: [path.dirname(fs.realpathSync(tarPath))] })).version;
  assert.equal(Number(tarVersion.split(".")[0]) >= 8, true, `tar ${tarVersion}`);
});

test("the streaming extract node-pre-gyp pipes into unpacks the archive before it finishes", async (t) => {
  const dir = await sandbox(t);
  const archive = await opusLikeArchive(dir);
  const target = path.join(dir, "prebuild");
  await fs.promises.mkdir(target);
  const entries = [];
  const sink = tar.extract({ cwd: target, strip: 1, onentry: (entry) => entries.push(entry.path) });
  assert.equal(typeof sink.write, "function", "a writable stream, as with tar 7");
  await pipeline(Readable.from([archive]), sink);
  assert.equal(entries.includes("node-v127-napi-v3-linux-x64/opus.node"), true, entries.join(", "));
  assert.equal(await fs.promises.readFile(path.join(target, "opus.node"), "utf8"), "native binary");
});

test("a broken archive fails the stream and the install", async (t) => {
  const dir = await sandbox(t);
  const exitCode = process.exitCode;
  t.after(() => { process.exitCode = exitCode; });
  const quiet = t.mock.method(console, "error", () => {});
  const sink = tar.extract({ cwd: dir, strip: 1 });
  await assert.rejects(pipeline(Readable.from([gzipSync(Buffer.from("not a tar archive"))]), sink));
  assert.equal(process.exitCode, 1);
  assert.match(String(quiet.mock.calls[0]?.arguments[0]), /tar: extracting into .* failed/);
});

test("calls with a file or input stay plain tar 8", async (t) => {
  const dir = await sandbox(t);
  const archive = await opusLikeArchive(dir);
  const file = path.join(dir, "opus.tgz");
  await fs.promises.writeFile(file, archive);
  const target = path.join(dir, "from-file");
  await fs.promises.mkdir(target);
  const result = tar.extract({ file, cwd: target, strip: 1 });
  assert.equal(typeof result.then, "function");
  await result;
  assert.equal(fs.existsSync(path.join(target, "opus.node")), true);
});

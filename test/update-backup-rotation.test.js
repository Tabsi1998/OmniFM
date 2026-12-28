import test from "node:test";
import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The step at the end of ./update.sh that thins out the backups (#525): an
// instance without the nightly timer has nothing else that does it.

const execFile = promisify(execFileCallback);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DAY = 86400000;

function resolveBash() {
  if (process.platform === "win32") {
    return process.env.OMNIFM_TEST_BASH || "C:\\Program Files\\Git\\bin\\bash.exe";
  }
  return process.env.OMNIFM_TEST_BASH || "bash";
}

const GIT_ENV = {
  GIT_AUTHOR_NAME: "OmniFM Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "OmniFM Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};

async function git(cwd, ...args) {
  const { stdout } = await execFile("git", ["-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...args], {
    cwd, env: { ...process.env, ...GIT_ENV },
  });
  return stdout.trim();
}

async function touch(file, ageDays, content = "x") {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  const time = new Date(Date.now() - ageDays * DAY);
  await fs.utimes(file, time, time);
}

// A snapshot directory with one file; the directory's own time counts.
async function snapshot(directory, file, ageDays) {
  await touch(path.join(directory, file), ageDays);
  const time = new Date(Date.now() - ageDays * DAY);
  await fs.utimes(directory, time, time);
}

// A server checkout of a tiny repository with the real update.sh and
// rotate-backups.mjs; the backup scripts and start.sh are stand-ins. A second
// clone pushes v2, so ./update.sh has something to pull; `v2Rotation`
// replaces rotate-backups.mjs in v2.
async function setup(t, { v2Rotation = "" } = {}) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "omnifm-update-rotation-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const remote = path.join(base, "remote.git");
  const server = path.join(base, "server");
  const developer = path.join(base, "developer");
  await git(base, "init", "--bare", "-q", remote);
  await git(base, "clone", "-q", remote, server);
  await fs.mkdir(path.join(server, "scripts"), { recursive: true });
  await fs.copyFile(path.join(repoRoot, "update.sh"), path.join(server, "update.sh"));
  await fs.copyFile(path.join(repoRoot, "scripts", "rotate-backups.mjs"), path.join(server, "scripts", "rotate-backups.mjs"));
  await fs.writeFile(path.join(server, "scripts", "backup-runtime-data.sh"), "exit 0\n");
  await fs.writeFile(path.join(server, "scripts", "backup-mongodb.sh"), "exit 0\n");
  await fs.writeFile(path.join(server, "start.sh"), "#!/usr/bin/env bash\necho started >> start.log\n", { mode: 0o755 });
  await fs.writeFile(path.join(server, "version.txt"), "v1\n");
  await fs.writeFile(path.join(server, ".gitignore"), "backend/\n.update-backups/\nstart.log\nrun/\n");
  await git(server, "add", "-A");
  await git(server, "commit", "-q", "-m", "v1");
  await git(server, "push", "-q", "origin", "HEAD:main");
  await git(server, "branch", "-q", "--set-upstream-to=origin/main");
  await fs.mkdir(path.join(server, "backend"), { recursive: true });
  await fs.writeFile(path.join(server, "backend", ".env"), "DB_NAME=omnifm_test\n");

  await git(base, "clone", "-q", remote, developer);
  await fs.writeFile(path.join(developer, "version.txt"), "v2\n");
  if (v2Rotation) await fs.writeFile(path.join(developer, "scripts", "rotate-backups.mjs"), v2Rotation);
  await git(developer, "add", "-A");
  await git(developer, "commit", "-q", "-m", "v2");
  await git(developer, "push", "-q", "origin", "HEAD:main");
  return { server, backups: path.join(server, ".update-backups") };
}

async function update(server) {
  const env = { ...process.env, ...GIT_ENV, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH || ""}` };
  for (const name of Object.keys(env)) if (/^OMNIFM_(UPDATE_)?BACKUP_/.test(name)) delete env[name];
  try {
    const pending = execFile(resolveBash(), [path.join(server, "update.sh")], { cwd: server, env, timeout: 60_000 });
    pending.child.stdin.end();
    return { code: 0, ...(await pending) };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

const list = async (directory) => (await fs.readdir(directory)).sort();

test("./update.sh thins out the backups of an instance that backs up only on updates (#525)", async (t) => {
  const { server, backups } = await setup(t);
  // backend/.env sets the counts: update.sh passes it with --env-file.
  await fs.writeFile(path.join(server, "backend", ".env"), "DB_NAME=omnifm_test\nOMNIFM_UPDATE_BACKUP_KEEP=2\n");
  // One database archive per quarterly update over two years, with checksums.
  const quarterly = [0, 91, 182, 273, 364, 455, 546, 637].flatMap((age, index) => [
    touch(path.join(backups, "mongodb", `mongodb-omnifm-${index}.archive.gz`), age),
    touch(path.join(backups, "mongodb", `mongodb-omnifm-${index}.archive.gz.sha256`), age),
  ]);
  const configs = [["20250101T000000Z", 400], ["20260601T000000Z", 200], ["20261101T000000Z", 30], ["20261201T000000Z", 20]]
    .map(([name, age]) => snapshot(path.join(backups, "config", name), "backend/.env", age));
  await Promise.all([
    ...quarterly,
    ...configs,
    touch(path.join(backups, "mongodb", ".last-restore-check.json"), 400, "{}"),
    touch(path.join(backups, "runtime-data", "runtime-data-old.tar.gz"), 300),
    touch(path.join(backups, "runtime-data", "runtime-data-new.tar.gz"), 10),
    snapshot(path.join(backups, "runtime-root", "20260101T000000Z"), "stations.json", 300),
    snapshot(path.join(backups, "runtime-root", "20261201T000000Z"), "stations.json", 20),
  ]);

  const result = await update(server);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Duenne alte Backups aus/);
  assert.doesNotMatch(result.stdout, /WARNUNG: Alte Backups/);

  // Nothing older than 6 × 31 = 186 days; dot files stay.
  assert.deepEqual(await list(path.join(backups, "mongodb")), [
    ".last-restore-check.json",
    "mongodb-omnifm-0.archive.gz", "mongodb-omnifm-0.archive.gz.sha256",
    "mongodb-omnifm-1.archive.gz", "mongodb-omnifm-1.archive.gz.sha256",
    "mongodb-omnifm-2.archive.gz", "mongodb-omnifm-2.archive.gz.sha256",
  ]);
  assert.deepEqual(await list(path.join(backups, "runtime-data")), ["runtime-data-new.tar.gz"]);
  // The config snapshot update.sh just took, plus the newest older one: 2 from backend/.env.
  const config = await list(path.join(backups, "config"));
  assert.equal(config.length, 2, config.join(", "));
  assert.ok(config.includes("20261201T000000Z"), config.join(", "));
  assert.deepEqual(await list(path.join(backups, "runtime-root")), ["20261201T000000Z"]);
});

test("a failing thin-out warns, and the update still ends well (#525)", async (t) => {
  const { server } = await setup(t, { v2Rotation: "process.exit(1);\n" });
  const result = await update(server);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /WARNUNG: Alte Backups konnten nicht ausgeduennt werden/);
  assert.match(result.stdout, /Update abgeschlossen/);
  assert.equal((await fs.readFile(path.join(server, "version.txt"), "utf8")).trim(), "v2");
});

import test from "node:test";
import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const execFile = promisify(execFileCallback);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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

// A server checkout of a tiny repository with the real update.sh; backups and
// start.sh are stand-ins. A second clone plays the developer who pushes v2.
async function setup(t, { v2Seals = false, v2StartFails = false } = {}) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "omnifm-rollback-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const remote = path.join(base, "remote.git");
  const server = path.join(base, "server");
  const developer = path.join(base, "developer");
  await git(base, "init", "--bare", "-q", remote);
  await git(base, "clone", "-q", remote, server);
  await fs.mkdir(path.join(server, "scripts"), { recursive: true });
  await fs.copyFile(path.join(repoRoot, "update.sh"), path.join(server, "update.sh"));
  await fs.writeFile(path.join(server, "scripts", "backup-runtime-data.sh"), "exit 0\n");
  await fs.writeFile(path.join(server, "scripts", "backup-mongodb.sh"), "exit 0\n");
  await fs.writeFile(path.join(server, "start.sh"), "#!/usr/bin/env bash\necho started >> start.log\n", { mode: 0o755 });
  await fs.writeFile(path.join(server, "version.txt"), "v1\n");
  await fs.writeFile(path.join(server, ".gitignore"), "backend/\n.update-backups/\nstart.log\nrun/\ndatabase.log\n");
  await git(server, "add", "-A");
  await git(server, "commit", "-q", "-m", "v1");
  await git(server, "push", "-q", "origin", "HEAD:main");
  await git(server, "branch", "-q", "--set-upstream-to=origin/main");
  await fs.mkdir(path.join(server, "backend"), { recursive: true });
  await fs.writeFile(path.join(server, "backend", ".env"), "MONGO_URL=\nDB_NAME=omnifm_test\n");

  await git(base, "clone", "-q", remote, developer);
  await fs.writeFile(path.join(developer, "version.txt"), "v2\n");
  if (v2Seals) {
    // v2 seals the secrets (#284); its scripts/database.mjs only notes what it is asked.
    await fs.writeFile(path.join(developer, "scripts", "database.mjs"),
      "// encrypt-secrets and decrypt-secrets stand in here\nimport fs from \"node:fs\";\n"
      + "fs.appendFileSync(\"database.log\", `${process.argv.slice(2).join(\" \")}\\n`);\n");
  }
  if (v2StartFails) {
    await fs.writeFile(path.join(developer, "start.sh"), "#!/usr/bin/env bash\necho start-failed >> start.log\nexit 1\n", { mode: 0o755 });
  }
  await git(developer, "add", "-A");
  await git(developer, "commit", "-q", "-m", "v2");
  await git(developer, "push", "-q", "origin", "HEAD:main");
  return { server };
}

async function run(server, ...args) {
  const env = { ...process.env, ...GIT_ENV, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH || ""}` };
  try {
    const pending = execFile(resolveBash(), [path.join(server, "update.sh"), ...args], { cwd: server, env, timeout: 60_000 });
    // No terminal: the rollback question reads end-of-input and must stop.
    pending.child.stdin.end();
    const result = await pending;
    return { code: 0, ...result };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

test("an update is recorded and --rollback returns to the code before it", async (t) => {
  const { server } = await setup(t);
  const v1 = await git(server, "rev-parse", "HEAD");

  const update = await run(server);
  assert.equal(update.code, 0, update.stderr);
  assert.equal((await fs.readFile(path.join(server, "version.txt"), "utf8")).trim(), "v2");
  const v2 = await git(server, "rev-parse", "HEAD");
  const history = await fs.readFile(path.join(server, ".update-backups", "update-history.log"), "utf8");
  assert.match(history, new RegExp(`^\\S+ ${v1} ${v2}$`, "m"));

  const rollback = await run(server, "--rollback", "--yes");
  assert.equal(rollback.code, 0, rollback.stderr);
  assert.equal(await git(server, "rev-parse", "HEAD"), v1);
  assert.equal((await fs.readFile(path.join(server, "version.txt"), "utf8")).trim(), "v1");
  assert.match(await fs.readFile(path.join(server, "start.log"), "utf8"), /started\nstarted/, "restarted after update and rollback");
  assert.match(await fs.readFile(path.join(server, ".update-backups", "update-history.log"), "utf8"), new RegExp(`${v2} ${v1} rollback$`, "m"));

  // The next update brings v2 back: a rollback lasts until the fix arrives.
  assert.equal((await run(server)).code, 0);
  assert.equal(await git(server, "rev-parse", "HEAD"), v2);
});

test("a rollback from a version that seals the secrets to one before it opens them first (#284)", async (t) => {
  const { server } = await setup(t, { v2Seals: true });
  const v1 = await git(server, "rev-parse", "HEAD");
  assert.equal((await run(server)).code, 0);
  const rollback = await run(server, "--rollback", "--yes");
  assert.equal(rollback.code, 0, rollback.stderr);
  assert.equal(await git(server, "rev-parse", "HEAD"), v1);
  assert.equal(await fs.readFile(path.join(server, "database.log"), "utf8"), "decrypt-secrets\n", "opened before the code went back");
});

test("without a recorded update --rollback refuses and changes nothing", async (t) => {
  const { server } = await setup(t);
  const before = await git(server, "rev-parse", "HEAD");
  const result = await run(server, "--rollback", "--yes");
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /kein Update/);
  assert.equal(await git(server, "rev-parse", "HEAD"), before);
});

test("--rollback asks first and does nothing without a yes", async (t) => {
  const { server } = await setup(t);
  assert.equal((await run(server)).code, 0);
  const updated = await git(server, "rev-parse", "HEAD");
  const result = await run(server, "--rollback");
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Abgebrochen/);
  assert.equal(await git(server, "rev-parse", "HEAD"), updated);
});

test("an update whose start fails is recorded, so --rollback finds the way back", async (t) => {
  const { server } = await setup(t, { v2StartFails: true });
  const v1 = await git(server, "rev-parse", "HEAD");
  const update = await run(server);
  assert.notEqual(update.code, 0);
  assert.match(update.stderr, /--rollback/, "the error names the way back");
  const v2 = await git(server, "rev-parse", "HEAD");
  assert.match(await fs.readFile(path.join(server, ".update-backups", "update-history.log"), "utf8"), new RegExp(`^\\S+ ${v1} ${v2}$`, "m"));
  const rollback = await run(server, "--rollback", "--yes");
  assert.equal(rollback.code, 0, rollback.stderr);
  assert.equal(await git(server, "rev-parse", "HEAD"), v1);
});

// --rotate-key with stand-ins: stop.sh and start.sh note themselves in start.log,
// scripts/database.mjs notes its command and fails where the test says so.
async function rotateSetup(t, failing = "") {
  const { server } = await setup(t);
  await fs.writeFile(path.join(server, "stop.sh"), "#!/usr/bin/env bash\necho stopped >> start.log\n", { mode: 0o755 });
  await fs.writeFile(path.join(server, "backend", ".env"), "DB_NAME=omnifm_test\nOMNIFM_TOKEN_KEY=old\n");
  await fs.writeFile(path.join(server, "scripts", "database.mjs"), "import fs from \"node:fs\";\n"
    + "const [command] = process.argv.slice(2);\nfs.appendFileSync(\"database.log\", `${command}\\n`);\n"
    + `if (command === ${JSON.stringify(failing)}) process.exit(1);\n`
    + "if (command === \"rotate-key\") fs.writeFileSync(\"backend/.env\", \"DB_NAME=omnifm_test\\nOMNIFM_TOKEN_KEY=new\\n\");\n");
  return { server };
}

const readOr = (file) => fs.readFile(file, "utf8").catch(() => "");

async function configBackups(server) {
  const root = path.join(server, ".update-backups", "config");
  const dirs = (await fs.readdir(root).catch(() => [])).sort();
  return Promise.all(dirs.map((dir) => readOr(path.join(root, dir, "backend", ".env"))));
}

test("--rotate-key with a key that does not fit stops before OmniFM does (#284)", async (t) => {
  const { server } = await rotateSetup(t, "check-secrets");
  const result = await run(server, "--rotate-key", "--yes");
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /oeffnet die Geheimnisse nicht/);
  assert.equal(await readOr(path.join(server, "database.log")), "check-secrets\n", "nothing rotated");
  assert.equal(await readOr(path.join(server, "start.log")), "", "OmniFM was neither stopped nor started");
  assert.match(await fs.readFile(path.join(server, "backend", ".env"), "utf8"), /OMNIFM_TOKEN_KEY=old/);
});

test("--rotate-key checks, stops, rotates, starts and backs up the old and the new key (#284)", async (t) => {
  const { server } = await rotateSetup(t);
  const result = await run(server, "--rotate-key", "--yes");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await readOr(path.join(server, "database.log")), "check-secrets\nrotate-key\n");
  assert.equal(await readOr(path.join(server, "start.log")), "stopped\nstarted\n");
  const backups = await configBackups(server);
  assert.ok(backups.some((text) => /OMNIFM_TOKEN_KEY=old/.test(text)), "the old key is kept: older MongoDB backups need it");
  assert.ok(backups.some((text) => /OMNIFM_TOKEN_KEY=new/.test(text)), "the new key is backed up");
});

test("a second update after a failed start records no line and keeps the way back", async (t) => {
  const { server } = await setup(t, { v2StartFails: true });
  const v1 = await git(server, "rev-parse", "HEAD");
  assert.notEqual((await run(server)).code, 0);
  const v2 = await git(server, "rev-parse", "HEAD");
  assert.notEqual((await run(server)).code, 0, "the retry fails again");
  const history = await fs.readFile(path.join(server, ".update-backups", "update-history.log"), "utf8");
  assert.doesNotMatch(history, new RegExp(` ${v2} ${v2}$`, "m"), "no line for an update that changed nothing");
  const rollback = await run(server, "--rollback", "--yes");
  assert.equal(rollback.code, 0, rollback.stderr);
  assert.equal(await git(server, "rev-parse", "HEAD"), v1);
});

test("--rollback passes over lines of an update that changed nothing", async (t) => {
  const { server } = await setup(t);
  const v1 = await git(server, "rev-parse", "HEAD");
  assert.equal((await run(server)).code, 0);
  const v2 = await git(server, "rev-parse", "HEAD");
  // An older update.sh wrote a line for every run, also one without new code.
  await fs.appendFile(path.join(server, ".update-backups", "update-history.log"), `2026-01-01T00:00:00Z ${v2} ${v2}\n`);
  const rollback = await run(server, "--rollback", "--yes");
  assert.equal(rollback.code, 0, rollback.stderr);
  assert.equal(await git(server, "rev-parse", "HEAD"), v1);
});

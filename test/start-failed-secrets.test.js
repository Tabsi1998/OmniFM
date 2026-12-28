import test from "node:test";
import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// #284: the first update to the encryption runs the old update.sh (git pull
// replaces the file, bash keeps reading the old one), which records no way
// back when the start fails. start.sh itself then opens the secrets it sealed.
// The test runs start.sh's own cleanup and sealing code with stand-ins.

const execFile = promisify(execFileCallback);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bash = process.env.OMNIFM_TEST_BASH || (process.platform === "win32" ? "C:\\Program Files\\Git\\bin\\bash.exe" : "bash");

function slice(text, from, to) {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `start.sh has ${JSON.stringify(from)} … ${JSON.stringify(to)}`);
  return text.slice(start, end);
}

async function startScript() {
  const startSh = await fs.readFile(path.join(repoRoot, "start.sh"), "utf8");
  const head = slice(startSh, "DEPLOY_STARTED=0", "\n# --- sudo");
  const seal = slice(startSh, "# #284: plain secrets of the owner console", "\nport_is_open() {");
  return { head, seal };
}

// sealOutput: what the stand-in encrypt-secrets prints; ending: how the rest of the start ends.
async function runStart(t, { sealOutput, ending }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "omnifm-start-secrets-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "scripts"));
  await fs.writeFile(path.join(root, "stop.sh"), "#!/usr/bin/env bash\necho stopped >> start.log\n", { mode: 0o755 });
  await fs.writeFile(path.join(root, "scripts", "database.mjs"), "import fs from \"node:fs\";\n"
    + "const [command] = process.argv.slice(2);\nfs.appendFileSync(\"database.log\", `${command}\\n`);\n"
    + `if (command === "encrypt-secrets" && ${JSON.stringify(sealOutput)}) console.log(${JSON.stringify(sealOutput)});\n`);
  const { head, seal } = await startScript();
  const script = path.join(root, "start-under-test.sh");
  await fs.writeFile(script, ["set -euo pipefail", `ROOT=${JSON.stringify(root)}`, head,
    "DEPLOY_STARTED=1", seal, ending, ""].join("\n"));
  const env = { ...process.env, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH || ""}` };
  const read = (file) => fs.readFile(path.join(root, file), "utf8").catch(() => "");
  try {
    const result = await execFile(bash, [script], { cwd: root, env, timeout: 30_000 });
    return { code: 0, ...result, database: await read("database.log"), stopped: await read("start.log") };
  } catch (error) {
    return { code: error.code, stderr: error.stderr, database: await read("database.log"), stopped: await read("start.log") };
  }
}

test("a start that sealed plain secrets and then fails opens them again and names the way back", async (t) => {
  const result = await runStart(t, { sealOutput: "Geheimnisse verschlüsselt: 2.", ending: 'die "API antwortet nicht."' });
  assert.notEqual(result.code, 0);
  assert.equal(result.database, "encrypt-secrets\ndecrypt-secrets\n");
  assert.equal(result.stopped, "stopped\n");
  assert.match(result.stderr, /git reflog/, "outside a Git checkout no commit can be named");
});

test("a failed start leaves secrets that were sealed before it as they are", async (t) => {
  const result = await runStart(t, { sealOutput: "", ending: 'die "API antwortet nicht."' });
  assert.notEqual(result.code, 0);
  assert.equal(result.database, "encrypt-secrets\n", "nothing sealed in this run, nothing opened");
});

test("a start that succeeds keeps the secrets sealed", async (t) => {
  const result = await runStart(t, { sealOutput: "Geheimnisse verschlüsselt: 2.", ending: "trap - EXIT" });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.database, "encrypt-secrets\n");
});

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

// v1 runs an update.sh like main's before #284: git pull, ./start.sh, and a
// history line only after a start that worked. v2 brings the real update.sh
// and a start.sh made of the real cleanup and sealing code that then fails.
// scripts/database.mjs keeps the secrets' state in secrets.state.
async function firstUpdateSetup(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "omnifm-first-update-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const remote = path.join(base, "remote.git");
  const server = path.join(base, "server");
  const developer = path.join(base, "developer");
  await git(base, "init", "--bare", "-q", remote);
  await git(base, "clone", "-q", remote, server);
  await fs.mkdir(path.join(server, "scripts"), { recursive: true });
  await fs.writeFile(path.join(server, "update.sh"), [
    "#!/usr/bin/env bash", "set -euo pipefail", "cd \"$(dirname \"$0\")\"",
    "PRE_PULL_REV=\"$(git rev-parse HEAD)\"", "git pull --ff-only", "./start.sh",
    "mkdir -p .update-backups",
    "printf '%s %s %s\\n' \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\" \"$PRE_PULL_REV\" \"$(git rev-parse HEAD)\" >> .update-backups/update-history.log",
    ""].join("\n"), { mode: 0o755 });
  await fs.writeFile(path.join(server, "start.sh"), "#!/usr/bin/env bash\necho started-v1 >> start.log\n", { mode: 0o755 });
  await fs.writeFile(path.join(server, "scripts", "backup-runtime-data.sh"), "exit 0\n");
  await fs.writeFile(path.join(server, "scripts", "backup-mongodb.sh"), "exit 0\n");
  await fs.writeFile(path.join(server, "version.txt"), "v1\n");
  await fs.writeFile(path.join(server, ".gitignore"), "backend/\n.update-backups/\nstart.log\nrun/\nlogs/\ndatabase.log\nsecrets.state\n");
  await git(server, "add", "-A");
  await git(server, "commit", "-q", "-m", "v1");
  await git(server, "push", "-q", "origin", "HEAD:main");
  await git(server, "branch", "-q", "--set-upstream-to=origin/main");
  await fs.mkdir(path.join(server, "backend"), { recursive: true });
  await fs.writeFile(path.join(server, "backend", ".env"), "MONGO_URL=\nDB_NAME=omnifm_test\n");
  await fs.writeFile(path.join(server, "secrets.state"), "plain\n");

  await git(base, "clone", "-q", remote, developer);
  await fs.copyFile(path.join(repoRoot, "update.sh"), path.join(developer, "update.sh"));
  await fs.writeFile(path.join(developer, "version.txt"), "v2\n");
  await fs.writeFile(path.join(developer, "stop.sh"), "#!/usr/bin/env bash\necho stopped >> start.log\n", { mode: 0o755 });
  await fs.writeFile(path.join(developer, "scripts", "database.mjs"), "// encrypt-secrets and decrypt-secrets stand in here\n"
    + "import fs from \"node:fs\";\nconst [command] = process.argv.slice(2);\n"
    + "fs.appendFileSync(\"database.log\", `${command}\\n`);\n"
    + "const state = fs.readFileSync(\"secrets.state\", \"utf8\").trim();\n"
    + "if (command === \"encrypt-secrets\" && state === \"plain\") { fs.writeFileSync(\"secrets.state\", \"sealed\\n\"); console.log(\"Geheimnisse verschlüsselt: 2.\"); }\n"
    + "if (command === \"decrypt-secrets\") fs.writeFileSync(\"secrets.state\", \"plain\\n\");\n");
  const { head, seal } = await startScript();
  await fs.writeFile(path.join(developer, "start.sh"), ["#!/usr/bin/env bash", "set -euo pipefail",
    "ROOT=\"$(cd \"$(dirname \"${BASH_SOURCE[0]}\")\" && pwd)\"", head,
    "DEPLOY_STARTED=1", seal, 'die "API antwortet nicht."', ""].join("\n"), { mode: 0o755 });
  await git(developer, "add", "-A");
  await git(developer, "commit", "-q", "-m", "v2");
  await git(developer, "push", "-q", "origin", "HEAD:main");
  return { server };
}

async function runUpdate(server, ...args) {
  const env = { ...process.env, ...GIT_ENV, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH || ""}` };
  try {
    const pending = execFile(bash, [path.join(server, "update.sh"), ...args], { cwd: server, env, timeout: 60_000 });
    pending.child.stdin.end();
    return { code: 0, ...(await pending) };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

test("two failed starts of the first update both name the code before it, and --rollback gets there", async (t) => {
  const { server } = await firstUpdateSetup(t);
  const v1 = await git(server, "rev-parse", "HEAD");
  const state = () => fs.readFile(path.join(server, "secrets.state"), "utf8").then((text) => text.trim());

  const first = await runUpdate(server);
  assert.notEqual(first.code, 0, "the first start of v2 fails");
  const v2 = await git(server, "rev-parse", "HEAD");
  assert.notEqual(v2, v1);
  assert.equal(await state(), "plain", "opened again for v1");
  assert.match(first.stderr, new RegExp(`git reset --hard ${v1} && \\./start\\.sh`));

  // The retry runs the new update.sh; its git pull moves ORIG_HEAD onto v2.
  const second = await runUpdate(server);
  assert.notEqual(second.code, 0, "the retry fails again");
  assert.equal(await state(), "plain");
  assert.match(second.stderr, new RegExp(`git reset --hard ${v1} && \\./start\\.sh`), "still the code before the update");
  const history = await fs.readFile(path.join(server, ".update-backups", "update-history.log"), "utf8");
  assert.equal(history.match(new RegExp(` ${v1} ${v2}$`, "gm"))?.length, 1, "the update is recorded once");

  const rollback = await runUpdate(server, "--rollback", "--yes");
  assert.equal(rollback.code, 0, rollback.stderr);
  assert.equal(await git(server, "rev-parse", "HEAD"), v1);
  assert.equal((await fs.readFile(path.join(server, "version.txt"), "utf8")).trim(), "v1");
  assert.equal(await state(), "plain");
  assert.match(await fs.readFile(path.join(server, "start.log"), "utf8"), /started-v1\n$/);
});

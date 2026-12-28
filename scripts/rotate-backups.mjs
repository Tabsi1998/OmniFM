#!/usr/bin/env node
// Thins out the backup archives of the nightly omnifm-backup.timer (#259):
// the newest archive of each of the last 14 days, 8 weeks and 6 months stays,
// and the three newest stay as well. None stays longer than the longest of the
// three periods (6 × 31 = 186 days, #525): the buckets only count days, weeks
// and months that have an archive, so an instance that backs up only on
// updates, or a timer whose dump fails for months, would otherwise keep old
// archives without end. Checksums and dump logs go with their archive.
//
//   node scripts/rotate-backups.mjs <dir> [<dir> ...] [--dry-run]
//
// OMNIFM_BACKUP_KEEP_DAILY, _WEEKLY and _MONTHLY change the three counts.
//
// The other snapshots of update.sh (#525) – the env files under config/ and
// the old runtime files under runtime-root/ – follow a simpler rule: the newest
// OMNIFM_UPDATE_BACKUP_KEEP (5), none older than OMNIFM_UPDATE_BACKUP_MAX_DAYS
// (90). The newest config snapshot always stays: it holds no personal data,
// only the env file with the keys. With --keys-for <mongodb dir> a snapshot
// taken before a key change (`*-vor-schluesselwechsel`) stays as long as that
// directory holds an archive from before it: only the old key opens it.
//
//   node scripts/rotate-backups.mjs --snapshots <dir> [--keep-newest] [--keys-for <dir>] [--dry-run]
//
// --env-file <file> reads these settings from an env file (update.sh passes
// backend/.env; the timer gets it from systemd).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ARCHIVE = /^(mongodb-.+\.archive\.gz|runtime-data-.+\.tar\.gz)$/;
const SIDECARS = [".sha256", ".log"];
const ALWAYS_KEEP = 3;

function positiveInt(raw, fallback) {
  const value = Number.parseInt(String(raw ?? ""), 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function retentionFromEnv(env = process.env) {
  return {
    daily: positiveInt(env.OMNIFM_BACKUP_KEEP_DAILY, 14),
    weekly: positiveInt(env.OMNIFM_BACKUP_KEEP_WEEKLY, 8),
    monthly: positiveInt(env.OMNIFM_BACKUP_KEEP_MONTHLY, 6),
  };
}

export function snapshotRetentionFromEnv(env = process.env) {
  return {
    keep: positiveInt(env.OMNIFM_UPDATE_BACKUP_KEEP, 5),
    maxDays: positiveInt(env.OMNIFM_UPDATE_BACKUP_MAX_DAYS, 90),
  };
}

/** KEY=VALUE lines of an env file; comments, blanks and quotes as in backend/.env. */
export function readEnvFile(file) {
  const values = {};
  if (!file || !fs.existsSync(file)) return values;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    values[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, "$2");
  }
  return values;
}

function dayKey(time) {
  return new Date(time).toISOString().slice(0, 10);
}

function monthKey(time) {
  return new Date(time).toISOString().slice(0, 7);
}

export function weekKey(time) {
  // ISO week: the Thursday of a week decides its year and number.
  const date = new Date(time);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** The oldest an archive may get, in days: the longest of the three periods. */
export function maxArchiveAgeDays({ daily, weekly, monthly }) {
  return Math.max(1, daily, weekly * 7, monthly * 31);
}

/**
 * Which archives to keep. `entries` are { name, time } with time in ms.
 * Per bucket (day, ISO week, month) the newest archive counts; the newest
 * `count` buckets of each kind are kept. Archives older than
 * maxArchiveAgeDays never stay, not even the three newest.
 */
export function selectBackupsToKeep(entries, retention = retentionFromEnv(), { now = Date.now() } = {}) {
  const cutoff = now - maxArchiveAgeDays(retention) * 86400000;
  const newestFirst = entries.filter((entry) => entry.time >= cutoff).sort((a, b) => b.time - a.time);
  const keep = new Set(newestFirst.slice(0, ALWAYS_KEEP).map((entry) => entry.name));
  for (const [count, key] of [[retention.daily, dayKey], [retention.weekly, weekKey], [retention.monthly, monthKey]]) {
    const seen = new Set();
    for (const entry of newestFirst) {
      const bucket = key(entry.time);
      if (seen.has(bucket)) continue;
      if (seen.size >= count) break;
      seen.add(bucket);
      keep.add(entry.name);
    }
  }
  return keep;
}

export function rotateDirectory(directory, { dryRun = false, retention = retentionFromEnv(), now = Date.now() } = {}) {
  if (!fs.existsSync(directory)) return { kept: [], removed: [] };
  const entries = fs.readdirSync(directory)
    .filter((name) => ARCHIVE.test(name))
    .map((name) => ({ name, time: fs.statSync(path.join(directory, name)).mtimeMs }));
  const keep = selectBackupsToKeep(entries, retention, { now });
  const removed = [];
  for (const { name } of entries) {
    if (keep.has(name)) continue;
    removed.push(name);
    if (dryRun) continue;
    for (const suffix of ["", ...SIDECARS]) {
      fs.rmSync(path.join(directory, `${name}${suffix}`), { force: true });
    }
  }
  return { kept: entries.filter(({ name }) => keep.has(name)).map(({ name }) => name), removed };
}

/**
 * Which update snapshots to keep. `entries` are { name, time }: the newest
 * `keep`, none older than `maxDays`; with `keepNewest` the newest always stays.
 */
export function selectSnapshotsToKeep(entries, { keep, maxDays }, { now = Date.now(), keepNewest = false } = {}) {
  // Same time: the later name (they carry a timestamp) counts as newer.
  const newestFirst = [...entries].sort((a, b) => b.time - a.time || b.name.localeCompare(a.name));
  const cutoff = now - maxDays * 86400000;
  const kept = new Set(newestFirst.slice(0, keep).filter((entry) => entry.time >= cutoff).map((entry) => entry.name));
  if (keepNewest && newestFirst.length > 0) kept.add(newestFirst[0].name);
  return kept;
}

const OLD_KEY_SNAPSHOT = /-vor-schluesselwechsel$/;

/**
 * The config snapshots that still hold the key of an archive: one taken
 * before a key change stays while an archive (`archiveTimes`) is older.
 */
export function selectKeySnapshotsToKeep(entries, archiveTimes) {
  const oldest = Math.min(...archiveTimes);
  return new Set(entries.filter(({ name, time }) => OLD_KEY_SNAPSHOT.test(name) && oldest <= time).map(({ name }) => name));
}

function archiveTimes(directory) {
  if (!directory || !fs.existsSync(directory)) return [];
  return fs.readdirSync(directory)
    .filter((name) => ARCHIVE.test(name))
    .map((name) => fs.statSync(path.join(directory, name)).mtimeMs);
}

export function rotateSnapshots(directory, {
  dryRun = false,
  retention = snapshotRetentionFromEnv(),
  keepNewest = false,
  keysFor = "",
  now = Date.now(),
} = {}) {
  if (!fs.existsSync(directory)) return { kept: [], removed: [] };
  // Dot files such as locks or markers are never snapshots.
  const entries = fs.readdirSync(directory)
    .filter((name) => !name.startsWith("."))
    .map((name) => ({ name, time: fs.statSync(path.join(directory, name)).mtimeMs }));
  const keep = selectSnapshotsToKeep(entries, retention, { now, keepNewest });
  for (const name of selectKeySnapshotsToKeep(entries, archiveTimes(keysFor))) keep.add(name);
  const removed = entries.filter(({ name }) => !keep.has(name)).map(({ name }) => name);
  if (!dryRun) {
    for (const name of removed) fs.rmSync(path.join(directory, name), { recursive: true, force: true });
  }
  return { kept: entries.filter(({ name }) => keep.has(name)).map(({ name }) => name), removed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const snapshots = args.includes("--snapshots");
  const keepNewest = args.includes("--keep-newest");
  // Options that take a value: the argument after them is not a directory.
  const values = new Set();
  const option = (name) => {
    const index = args.indexOf(name);
    if (index < 0) return "";
    values.add(index + 1);
    return args[index + 1] ?? "";
  };
  const envFile = option("--env-file");
  const keysFor = option("--keys-for");
  const directories = args.filter((arg, index) => !arg.startsWith("--") && !values.has(index));
  if (directories.length === 0) {
    console.error("Usage: node scripts/rotate-backups.mjs [--snapshots [--keep-newest] [--keys-for <dir>]] [--env-file <file>] <dir> [<dir> ...] [--dry-run]");
    process.exit(2);
  }
  // A variable that is already set wins over the file.
  const env = { ...readEnvFile(envFile), ...process.env };
  for (const directory of directories) {
    const { kept, removed } = snapshots
      ? rotateSnapshots(directory, { dryRun, keepNewest, keysFor, retention: snapshotRetentionFromEnv(env) })
      : rotateDirectory(directory, { dryRun, retention: retentionFromEnv(env) });
    console.log(`[OK] ${directory}: ${kept.length} kept, ${removed.length} ${dryRun ? "would be removed" : "removed"}`);
    for (const name of removed) console.log(`  - ${name}`);
  }
}

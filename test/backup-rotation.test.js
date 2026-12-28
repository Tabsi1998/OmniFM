import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  maxArchiveAgeDays,
  readEnvFile,
  rotateDirectory,
  rotateSnapshots,
  selectBackupsToKeep,
  selectKeySnapshotsToKeep,
  selectSnapshotsToKeep,
  snapshotRetentionFromEnv,
  weekKey,
} from "../scripts/rotate-backups.mjs";

const DAY = 86400000;
const NOW = Date.UTC(2026, 8, 24, 4, 15);

function nightly(days) {
  return Array.from({ length: days }, (_, index) => ({
    name: `mongodb-omnifm-${index}.archive.gz`,
    time: NOW - index * DAY,
  }));
}

test("a year of nightly backups keeps 14 days, 8 weeks and 6 months", () => {
  const entries = nightly(365);
  const keep = selectBackupsToKeep(entries, { daily: 14, weekly: 8, monthly: 6 }, { now: NOW });
  // The newest 14 nights, plus the newest of older weeks and months.
  for (let index = 0; index < 14; index += 1) assert.ok(keep.has(`mongodb-omnifm-${index}.archive.gz`), `night ${index}`);
  assert.ok(keep.size >= 14 && keep.size <= 14 + 8 + 6, `kept ${keep.size}`);
  const oldest = Math.max(...[...keep].map((name) => Number(name.match(/-(\d+)\.archive/)[1])));
  // Sixth month back from 24 September is April; its newest night is 30 April.
  assert.equal(oldest, 147, `oldest kept backup is ${oldest} days old`);
});

test("several backups on one day count once; the newest of that day stays", () => {
  const entries = [
    { name: "a-morning", time: NOW - 3 * 3600000 },
    { name: "b-update", time: NOW - 1 * 3600000 },
    { name: "c-yesterday", time: NOW - DAY },
    { name: "d-two-days", time: NOW - 2 * DAY },
    { name: "e-three-days", time: NOW - 3 * DAY },
  ];
  const keep = selectBackupsToKeep(entries, { daily: 2, weekly: 0, monthly: 0 }, { now: NOW });
  // The three newest always stay; beyond that only the newest per day counts.
  assert.deepEqual([...keep].sort(), ["a-morning", "b-update", "c-yesterday"]);
});

test("backups only on updates, months apart, do not outlive the longest period (#525)", () => {
  // No timer: one archive per quarterly update over three years. Without an
  // age limit the 14 days, 8 weeks and 6 months that have an archive
  // would reach back a year and a half.
  const entries = Array.from({ length: 12 }, (_, index) => ({ name: `update-${index}`, time: NOW - index * 91 * DAY }));
  const retention = { daily: 14, weekly: 8, monthly: 6 };
  assert.equal(maxArchiveAgeDays(retention), 186);
  const keep = selectBackupsToKeep(entries, retention, { now: NOW });
  assert.deepEqual([...keep].sort(), ["update-0", "update-1", "update-2"]);
  for (const name of keep) {
    const age = (NOW - entries.find((entry) => entry.name === name).time) / DAY;
    assert.ok(age <= 186, `${name} is ${age} days old`);
  }
});

test("archives past the limit go even as the three newest, e.g. after months of failed dumps", () => {
  const entries = [
    { name: "a-185-days", time: NOW - 185 * DAY },
    { name: "b-187-days", time: NOW - 187 * DAY },
    { name: "c-300-days", time: NOW - 300 * DAY },
  ];
  assert.deepEqual([...selectBackupsToKeep(entries, { daily: 14, weekly: 8, monthly: 6 }, { now: NOW })], ["a-185-days"]);
  // A fresh archive always stays, even with all three periods at 0.
  assert.deepEqual([...selectBackupsToKeep([{ name: "fresh", time: NOW }], { daily: 0, weekly: 0, monthly: 0 }, { now: NOW })], ["fresh"]);
});

test("ISO weeks follow the Thursday rule", () => {
  assert.equal(weekKey(Date.UTC(2026, 0, 1)), "2026-W01");
  assert.equal(weekKey(Date.UTC(2027, 0, 1)), "2026-W53");
  assert.equal(weekKey(Date.UTC(2026, 8, 24)), "2026-W39");
});

test("rotation removes old archives with their checksum and dump log", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "omnifm-rotate-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (let index = 0; index < 20; index += 1) {
    const name = `mongodb-omnifm-${String(index).padStart(2, "0")}.archive.gz`;
    for (const suffix of ["", ".sha256", ".log"]) {
      const file = path.join(directory, `${name}${suffix}`);
      fs.writeFileSync(file, "x");
      const time = new Date(NOW - index * DAY);
      fs.utimesSync(file, time, time);
    }
  }
  fs.writeFileSync(path.join(directory, ".last-restore-check.json"), "{}");

  const dry = rotateDirectory(directory, { dryRun: true, retention: { daily: 5, weekly: 0, monthly: 0 }, now: NOW });
  assert.equal(dry.removed.length, 15);
  assert.equal(fs.readdirSync(directory).length, 61, "a dry run deletes nothing");

  const run = rotateDirectory(directory, { retention: { daily: 5, weekly: 0, monthly: 0 }, now: NOW });
  assert.equal(run.kept.length, 5);
  const left = fs.readdirSync(directory).sort();
  assert.equal(left.length, 5 * 3 + 1);
  assert.ok(left.includes(".last-restore-check.json"), "other files are never touched");
  assert.ok(left.includes("mongodb-omnifm-00.archive.gz.log"));
  assert.ok(!left.some((name) => name.startsWith("mongodb-omnifm-05")));
});

test("update snapshots: the newest five stay, none older than 90 days (#525)", () => {
  const entries = [1, 2, 3, 10, 40, 80, 100, 200].map((days) => ({ name: `s-${days}`, time: NOW - days * DAY }));
  const keep = selectSnapshotsToKeep(entries, { keep: 5, maxDays: 90 }, { now: NOW });
  assert.deepEqual([...keep].sort(), ["s-1", "s-10", "s-2", "s-3", "s-40"]);

  const old = [{ name: "s-100", time: NOW - 100 * DAY }, { name: "s-200", time: NOW - 200 * DAY }];
  assert.equal(selectSnapshotsToKeep(old, { keep: 5, maxDays: 90 }, { now: NOW }).size, 0, "old personal data goes");
  assert.deepEqual([...selectSnapshotsToKeep(old, { keep: 5, maxDays: 90 }, { now: NOW, keepNewest: true })], ["s-100"],
    "the newest env snapshot always stays");
});

test("update snapshots: defaults and settings", () => {
  assert.deepEqual(snapshotRetentionFromEnv({}), { keep: 5, maxDays: 90 });
  assert.deepEqual(snapshotRetentionFromEnv({ OMNIFM_UPDATE_BACKUP_KEEP: "3", OMNIFM_UPDATE_BACKUP_MAX_DAYS: "30" }), { keep: 3, maxDays: 30 });
});

test("snapshot rotation removes old directories and files, never dot files", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "omnifm-snapshots-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const stamp = (name, days) => {
    const time = new Date(NOW - days * DAY);
    fs.utimesSync(path.join(directory, name), time, time);
  };
  for (const days of [1, 5, 120]) {
    const name = `2026-snapshot-${days}`;
    fs.mkdirSync(path.join(directory, name, "backend"), { recursive: true });
    fs.writeFileSync(path.join(directory, name, "backend", ".env"), "X=1\n");
    stamp(name, days);
  }
  fs.writeFileSync(path.join(directory, "runtime-root-old.tar.gz"), "x");
  stamp("runtime-root-old.tar.gz", 95);
  fs.writeFileSync(path.join(directory, ".lock"), "");
  stamp(".lock", 400);

  const dry = rotateSnapshots(directory, { dryRun: true, now: NOW, retention: { keep: 5, maxDays: 90 } });
  assert.deepEqual(dry.removed.sort(), ["2026-snapshot-120", "runtime-root-old.tar.gz"]);
  assert.equal(fs.readdirSync(directory).length, 5, "a dry run deletes nothing");

  rotateSnapshots(directory, { now: NOW, retention: { keep: 5, maxDays: 90 } });
  assert.deepEqual(fs.readdirSync(directory).sort(), [".lock", "2026-snapshot-1", "2026-snapshot-5"]);
});

test("the env file of the server sets the counts", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "omnifm-envfile-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, ".env");
  fs.writeFileSync(file, "# comment\nOMNIFM_UPDATE_BACKUP_KEEP=2\nexport OMNIFM_BACKUP_KEEP_DAILY=\"7\"\n\nBROKEN LINE\n");
  assert.deepEqual(readEnvFile(file), { OMNIFM_UPDATE_BACKUP_KEEP: "2", OMNIFM_BACKUP_KEEP_DAILY: "7" });
  assert.deepEqual(readEnvFile(path.join(directory, "missing")), {});
});

test("the env snapshot from before a key change stays while an older database archive needs its key", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omnifm-keys-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = path.join(root, "config");
  const mongodb = path.join(root, "mongodb");
  const stamp = (file, days) => {
    const time = new Date(NOW - days * DAY);
    fs.utimesSync(file, time, time);
  };
  fs.mkdirSync(mongodb, { recursive: true });
  const archive = path.join(mongodb, "mongodb-omnifm-old.archive.gz");
  fs.writeFileSync(archive, "x");
  stamp(archive, 150);
  // A key change 120 days ago, then five updates.
  for (const [name, days] of [["k-vor-schluesselwechsel", 120], ["k-neuer-schluessel", 120], ["u1", 5], ["u2", 4], ["u3", 3], ["u4", 2], ["u5", 1]]) {
    fs.mkdirSync(path.join(config, name), { recursive: true });
    stamp(path.join(config, name), days);
  }
  const retention = { keep: 5, maxDays: 90 };

  const withKeys = rotateSnapshots(config, { dryRun: true, now: NOW, retention, keepNewest: true, keysFor: mongodb });
  assert.deepEqual(withKeys.removed, ["k-neuer-schluessel"], "only the old key opens the archive from 150 days ago");

  fs.rmSync(archive);
  const without = rotateSnapshots(config, { dryRun: true, now: NOW, retention, keepNewest: true, keysFor: mongodb });
  assert.deepEqual(without.removed.sort(), ["k-neuer-schluessel", "k-vor-schluesselwechsel"], "no older archive, no reason to keep it");

  assert.deepEqual([...selectKeySnapshotsToKeep([{ name: "a-vor-schluesselwechsel", time: NOW }], [])], []);
});

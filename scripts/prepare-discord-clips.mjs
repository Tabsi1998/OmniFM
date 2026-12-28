#!/usr/bin/env node
// Turns Fabian's Discord recordings (#433, script in docs/discord-clips.md)
// into the clips on /start: cut to the Discord area, without sound, as a
// small silent loop in MP4 (H.264) and WebM (VP9), plus a still (JPEG).
// Each file stays under 1.5 MB; if one is too big, the quality steps down
// until it fits.
//
//   node scripts/prepare-discord-clips.mjs --in "C:\Programmieren\OmniFM-Aufnahmen" [--crop 1400:788:440:120] [--width 960] [--fps 24] [--still 1]
//
// --crop is ffmpeg's w:h:x:y on the 1920 × 1080 recording (the chat area);
// without it the whole picture is kept. Needs ffmpeg and ffprobe on the PATH.
// Writes frontend/public/clips/<name>.mp4, .webm and .jpg and prints the
// entry for frontend/src/components/demo/clips.js; the cues it suggests are
// evenly spaced and are set by hand to the moments in the clip.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "frontend", "public", "clips");
const NAMES = ["commander", "worker", "play", "panel", "setup"];
const MAX_BYTES = 1.5 * 1024 * 1024;

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function run(tool, args) {
  const result = spawnSync(tool, args, { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    throw new Error(`${tool} failed: ${result.error?.message || result.stderr.trim().split("\n").pop()}`);
  }
  return result.stdout;
}

const input = option("in", "");
const crop = option("crop", "");
const width = Number(option("width", "960"));
const fps = Number(option("fps", "24"));
const still = option("still", "1");

if (!input || !fs.existsSync(input)) {
  console.error("Usage: node scripts/prepare-discord-clips.mjs --in <folder with commander.mp4, worker.mp4, …>");
  process.exit(2);
}
if (crop && !/^\d+:\d+:\d+:\d+$/.test(crop)) {
  console.error("--crop is w:h:x:y, for example 1400:788:440:120");
  process.exit(2);
}
for (const tool of ["ffmpeg", "ffprobe"]) {
  if (spawnSync(tool, ["-version"], { stdio: "ignore" }).status !== 0) {
    console.error(`${tool} is missing; install ffmpeg and run again.`);
    process.exit(2);
  }
}

// Cut, scale to an even size, steady frame rate; the sound is dropped with -an.
const filter = [crop ? `crop=${crop}` : "", `scale=${width}:-2:flags=lanczos`, `fps=${fps}`].filter(Boolean).join(",");

// The recording's own tags (title, comment, creation time, encoder, device)
// and chapters stay behind: Game Bar and OBS may put a window title or a date
// there, and nobody sees that when looking at the clip.
const CLEAN = ["-map_metadata", "-1", "-map_chapters", "-1", "-fflags", "+bitexact", "-flags:v", "+bitexact"];

/** Encodes with rising CRF until the file fits; returns its size. */
function encode(source, target, codecArgs, crfs) {
  for (const crf of crfs) {
    run("ffmpeg", ["-y", "-loglevel", "error", "-i", source, ...CLEAN, "-vf", filter, "-an", ...codecArgs(crf), target]);
    const size = fs.statSync(target).size;
    if (size <= MAX_BYTES) return size;
  }
  throw new Error(`${path.basename(target)} stays over 1.5 MB; shorten the recording or cut tighter with --crop.`);
}

fs.mkdirSync(OUT, { recursive: true });
const entries = [];
for (const name of NAMES) {
  const source = path.join(input, `${name}.mp4`);
  if (!fs.existsSync(source)) {
    console.log(`skip ${name}: ${name}.mp4 not in the folder`);
    continue;
  }
  const base = path.join(OUT, name);
  const mp4 = encode(source, `${base}.mp4`, (crf) => ["-c:v", "libx264", "-preset", "slow", "-crf", String(crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart"], [26, 29, 32, 35, 38]);
  const webm = encode(source, `${base}.webm`, (crf) => ["-c:v", "libvpx-vp9", "-crf", String(crf), "-b:v", "0", "-row-mt", "1"], [36, 40, 44, 48, 52]);
  run("ffmpeg", ["-y", "-loglevel", "error", "-ss", still, "-i", source, ...CLEAN, "-vf", filter, "-frames:v", "1", "-q:v", "4", `${base}.jpg`]);
  const probe = JSON.parse(run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", `${base}.mp4`]));
  const { width: w, height: h } = probe.streams[0];
  const duration = Number(probe.format.duration) || 0;
  const cues = [0, 1, 2, 3].map((i) => Math.round((duration * i) / 4 * 10) / 10);
  console.log(`${name}: ${w}×${h}, ${duration.toFixed(1)} s, mp4 ${(mp4 / 1024).toFixed(0)} KB, webm ${(webm / 1024).toFixed(0)} KB`);
  entries.push(`  ${name}: { width: ${w}, height: ${h}, cues: [${cues.join(", ")}] },`);
}

if (entries.length) {
  console.log("\nFor CLIPS in frontend/src/components/demo/clips.js (check the cues against the clip):\n");
  console.log(entries.join("\n"));
  console.log("\nBefore committing: look at every clip and still for private data (names, other servers, messages).");
}

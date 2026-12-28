// OmniFM: the real Discord clips (#433). Fabian records them by the script in
// docs/discord-clips.md; scripts/prepare-discord-clips.mjs cuts them, drops
// the sound and writes frontend/public/clips/<name>.mp4, .webm and .jpg (the
// still). A clip counts only once it is listed here; until then its step on
// /start keeps the drawn live demo (#431).
//
// Entry: name → { width, height, cues }. `cues` are the seconds at which the
// next subtitle line starts (the first at 0); the lines themselves are in
// i18n/guide/<code>.js under `clips.<name>`, one per cue, in all nine languages.

/** The clips the script records; the guide texts carry subtitle lines for each. */
export const CLIP_NAMES = ['commander', 'worker', 'play', 'panel', 'setup'];

/** The largest file a clip may be (acceptance of #433). */
export const CLIP_MAX_BYTES = 1.5 * 1024 * 1024;

/** The clips that are there. Example: commander: { width: 960, height: 540, cues: [0, 4, 9, 14] } */
export const CLIPS = {};

/** The subtitle line at a moment of a clip: the last cue that has started. */
export function cueAt(cues, seconds) {
  let index = 0;
  cues.forEach((start, i) => { if (seconds >= start) index = i; });
  return index;
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import ClipLoop from './ClipLoop.js';
import { CLIP_MAX_BYTES, CLIP_NAMES, CLIPS, cueAt } from './clips.js';

// The real Discord clips (#433): a silent loop with a still, loaded only near
// the screen, subtitles as text in nine languages, each file under 1.5 MB.

const CLIP = { width: 960, height: 540, cues: [0, 4, 9] };
const LINES = ['first', 'second', 'third'];
const LANGUAGES = ['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'tr'];

let observed = null;
function stubObserver() {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) { observed = callback; }
    observe() {}
    disconnect() {}
  });
}

function spyMedia() {
  return {
    play: vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve()),
    pause: vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {}),
  };
}

// jsdom has no video playback; these stand in and count the calls.
let media = null;
beforeEach(() => { media = spyMedia(); });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete window.matchMedia;
  observed = null;
});

describe('ClipLoop', () => {
  it('loads the video only when it comes near the screen', () => {
    stubObserver();
    const { container } = render(<ClipLoop name="play" clip={CLIP} lines={LINES} label="Clip" />);
    expect(container.querySelector('video')).toBeNull();
    act(() => observed([{ isIntersecting: true }]));
    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.autoplay).toBe(true);
    expect(video.getAttribute('poster')).toBe('/clips/play.jpg');
    expect([...video.querySelectorAll('source')].map((s) => s.getAttribute('src'))).toEqual(['/clips/play.webm', '/clips/play.mp4']);
  });

  it('shows the subtitle line of the moment, as text above the picture', () => {
    const { container } = render(<ClipLoop name="play" clip={CLIP} lines={LINES} label="Clip" />);
    const line = screen.getByTestId('clip-play-line');
    expect(line.textContent).toBe('first');
    const video = container.querySelector('video');
    Object.defineProperty(video, 'currentTime', { value: 5, configurable: true });
    fireEvent.timeUpdate(video);
    expect(line.textContent).toBe('second');
  });

  it('with "less motion" it stays the still until asked to play', () => {
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    const { container } = render(<ClipLoop name="play" clip={CLIP} lines={LINES} label="Clip" playLabel="Abspielen" />);
    expect(container.querySelector('video').autoplay).toBe(false);
    const button = screen.getByTestId('clip-play-play');
    expect(button.textContent).toBe('Abspielen');
    expect(button.getAttribute('aria-label')).toBeNull();
    expect(container.querySelectorAll('[aria-label="Clip"]')).toHaveLength(1);
    fireEvent.click(button);
    expect(screen.queryByTestId('clip-play-play')).toBeNull();
  });

  it('a button stops and starts the loop (WCAG 2.2.2)', () => {
    render(<ClipLoop name="play" clip={CLIP} lines={LINES} label="Clip" playLabel="Abspielen" pauseLabel="Anhalten" />);
    expect(media.play).toHaveBeenCalledTimes(1);
    const toggle = screen.getByTestId('clip-play-toggle');
    expect(toggle.getAttribute('aria-label')).toBe('Anhalten');
    fireEvent.click(toggle);
    expect(media.pause).toHaveBeenCalledTimes(1);
    expect(toggle.getAttribute('aria-label')).toBe('Abspielen');
    fireEvent.click(toggle);
    expect(media.play).toHaveBeenCalledTimes(2);
    expect(toggle.getAttribute('aria-label')).toBe('Anhalten');
  });

  it('stops while away from the screen and goes on when back', () => {
    stubObserver();
    render(<ClipLoop name="play" clip={CLIP} lines={LINES} label="Clip" />);
    act(() => observed([{ isIntersecting: true }]));
    expect(media.play).toHaveBeenCalledTimes(1);
    act(() => observed([{ isIntersecting: false }]));
    expect(media.pause).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('clip-play').querySelector('video')).not.toBeNull();
    act(() => observed([{ isIntersecting: true }]));
    expect(media.play).toHaveBeenCalledTimes(2);
  });

  it('with "less motion", once started, the clip can be stopped again', () => {
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    render(<ClipLoop name="play" clip={CLIP} lines={LINES} label="Clip" playLabel="Abspielen" pauseLabel="Anhalten" />);
    expect(media.play).not.toHaveBeenCalled();
    expect(screen.queryByTestId('clip-play-toggle')).toBeNull();
    fireEvent.click(screen.getByTestId('clip-play-play'));
    expect(media.play).toHaveBeenCalledTimes(1);
    const toggle = screen.getByTestId('clip-play-toggle');
    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle);
    expect(media.pause).toHaveBeenCalled();
    const play = screen.getByTestId('clip-play-play');
    expect(document.activeElement).toBe(play);
    fireEvent.click(play);
    expect(document.activeElement).toBe(screen.getByTestId('clip-play-toggle'));
  });

  it('cueAt picks the last cue that has started', () => {
    expect(cueAt([0, 4, 9], 0)).toBe(0);
    expect(cueAt([0, 4, 9], 8.9)).toBe(1);
    expect(cueAt([0, 4, 9], 30)).toBe(2);
  });
});

describe('the clips and their subtitles', () => {
  it('every language has a label and as many lines for each clip as English', async () => {
    const en = (await import('../../i18n/guide/en.js')).default;
    const all = await Promise.all(LANGUAGES.map((code) => import(`../../i18n/guide/${code}.js`)));
    for (const [i, code] of LANGUAGES.entries()) {
      const texts = all[i].default;
      expect(texts.clipLabel, code).toBeTruthy();
      expect(texts.clipPlay, code).toBeTruthy();
      expect(texts.clipPause, code).toBeTruthy();
      for (const name of CLIP_NAMES) {
        expect(texts.clips[name]?.length, `${code} ${name}`).toBe(en.clips[name].length);
        for (const line of texts.clips[name]) expect(line.trim(), `${code} ${name}`).not.toBe('');
      }
    }
  });

  it('the file check finds a missing still, a file over 1.5 MB and a cue without a line', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omnifm-clips-'));
    try {
      fs.writeFileSync(path.join(folder, 'play.mp4'), Buffer.alloc(1000));
      fs.writeFileSync(path.join(folder, 'play.webm'), Buffer.alloc(CLIP_MAX_BYTES + 1));
      const problems = clipProblems('play', { width: 960, height: 540, cues: [0, 4, 9] }, ['a', 'b'], folder);
      expect(problems.some((p) => p.includes('play.jpg') && p.includes('missing'))).toBe(true);
      expect(problems.some((p) => p.includes('play.webm') && p.includes('MB'))).toBe(true);
      expect(problems.some((p) => p.includes('cues'))).toBe(true);
      expect(clipProblems('intro', { width: 1, height: 1, cues: [0] }, ['a'], folder).some((p) => p.includes('unknown'))).toBe(true);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it('every listed clip has its files, each under 1.5 MB, and a line per cue', async () => {
    // Until Fabian's recordings are in, CLIPS is empty and this passes by
    // itself; the test above makes sure the check bites once they are.
    const en = (await import('../../i18n/guide/en.js')).default;
    const folder = path.resolve(process.cwd(), 'public/clips');
    for (const [name, clip] of Object.entries(CLIPS)) {
      expect(clipProblems(name, clip, en.clips[name] || [], folder), name).toEqual([]);
    }
  });
});

/** What is wrong with a clip entry and its files in `folder` (empty: all fine). */
function clipProblems(name, clip, lines, folder) {
  const problems = [];
  if (!CLIP_NAMES.includes(name)) problems.push(`${name}: unknown clip`);
  if (clip.cues?.[0] !== 0) problems.push(`${name}: the first cue is not 0`);
  if (clip.cues?.length !== lines.length) problems.push(`${name}: ${clip.cues?.length} cues, ${lines.length} lines`);
  for (const ext of ['mp4', 'webm', 'jpg']) {
    const file = path.join(folder, `${name}.${ext}`);
    if (!fs.existsSync(file)) problems.push(`${name}.${ext}: missing`);
    else if (fs.statSync(file).size > CLIP_MAX_BYTES) problems.push(`${name}.${ext}: over 1.5 MB`);
  }
  return problems;
}

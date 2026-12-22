import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

afterEach(() => {
  cleanup();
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
    const { container } = render(<ClipLoop name="play" clip={CLIP} lines={LINES} label="Clip" />);
    expect(container.querySelector('video').autoplay).toBe(false);
    fireEvent.click(screen.getByTestId('clip-play-play'));
    expect(screen.queryByTestId('clip-play-play')).toBeNull();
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
    for (const code of LANGUAGES) {
      const texts = (await import(`../../i18n/guide/${code}.js`)).default;
      expect(texts.clipLabel, code).toBeTruthy();
      for (const name of CLIP_NAMES) {
        expect(texts.clips[name]?.length, `${code} ${name}`).toBe(en.clips[name].length);
        for (const line of texts.clips[name]) expect(line.trim(), `${code} ${name}`).not.toBe('');
      }
    }
  });

  it('every listed clip has its files, each under 1.5 MB, and a line per cue', async () => {
    const en = (await import('../../i18n/guide/en.js')).default;
    const folder = path.resolve(process.cwd(), 'public/clips');
    for (const [name, clip] of Object.entries(CLIPS)) {
      expect(CLIP_NAMES, name).toContain(name);
      expect(clip.cues[0], name).toBe(0);
      expect(clip.cues.length, name).toBe(en.clips[name].length);
      for (const ext of ['mp4', 'webm', 'jpg']) {
        const file = path.join(folder, `${name}.${ext}`);
        expect(fs.existsSync(file), file).toBe(true);
        expect(fs.statSync(file).size, file).toBeLessThanOrEqual(CLIP_MAX_BYTES);
      }
    }
  });
});

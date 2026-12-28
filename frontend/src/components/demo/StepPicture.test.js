import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '../../i18n.js';
import StepPicture from './StepPicture.js';

// A step shows the real Discord clip once it is listed in clips.js, the drawn
// live demo until then (#433). Here one clip, "play", is there.
vi.mock('./clips.js', async (original) => ({
  ...(await original()),
  CLIPS: { play: { width: 960, height: 540, cues: [0, 3, 6, 9] } },
}));

const TEXTS = { clipLabel: 'Clip', clipPlay: 'Abspielen', clips: { play: ['eins', 'zwei', 'drei', 'vier'] } };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('StepPicture', () => {
  it('shows the clip of a step that has one, with its subtitles', () => {
    render(<StepPicture scene="play" texts={TEXTS} />);
    expect(screen.getByTestId('clip-play')).toBeTruthy();
    expect(screen.getByTestId('clip-play-line').textContent).toBe('eins');
    expect(screen.queryByTestId('live-demo-play')).toBeNull();
  });

  it('keeps the live demo for a step without a clip', () => {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    render(<StepPicture scene="worker" texts={TEXTS} />);
    expect(screen.queryByTestId('clip-worker')).toBeNull();
    expect(screen.getByTestId('live-demo-worker')).toBeTruthy();
  });

  it('shows nothing for a clip without a demo until it is there', () => {
    const { container } = render(<StepPicture scene="setup" texts={TEXTS} demo={false} />);
    expect(container.firstChild).toBeNull();
  });

  it('loads the subtitles itself where the caller has no guide texts (the how-to)', async () => {
    vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(['de-DE']);
    render(<I18nProvider><StepPicture scene="play" /></I18nProvider>);
    expect((await screen.findByTestId('clip-play-line')).textContent).toBe('Dem Sprachkanal beitreten.');
  });
});

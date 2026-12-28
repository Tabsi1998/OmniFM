// OmniFM: a real Discord clip as a silent loop (#433). Like a GIF, but about
// ten times smaller: muted, round and round, with a still until it plays.
// The video loads only when it comes near the screen and plays only while it
// is near; a button stops and starts it (WCAG 2.2.2, like the drawn demo).
// With "less motion" it stays the still and plays only when asked. The
// subtitle is text above the picture (not burnt in), in the visitor's language.
import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { cueAt } from './clips.js';

function prefersLessMotion() {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
  } catch {
    return false;
  }
}

export default function ClipLoop({ name, clip, lines = [], label = '', playLabel = '', pauseLabel = '' }) {
  const box = useRef(null);
  const video = useRef(null);
  const watching = typeof IntersectionObserver === 'function';
  // near: the video is loaded (stays so); inView: it is near the screen now.
  const [near, setNear] = useState(!watching);
  const [inView, setInView] = useState(!watching);
  const [still] = useState(prefersLessMotion);
  const [paused, setPaused] = useState(still);
  const [line, setLine] = useState(0);
  const toggle = useRef(null);
  const bigPlay = useRef(null);
  // Which button gets the focus after a click removed the one that had it.
  const [focusNext, setFocusNext] = useState(null);

  useEffect(() => {
    const element = box.current;
    if (!watching || !element) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      setInView(entry.isIntersecting);
      if (entry.isIntersecting) setNear(true);
    }, { rootMargin: '300px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [watching]);

  // Off screen or paused, the video stops decoding; back in view it goes on.
  useEffect(() => {
    const element = video.current;
    if (!near || !element) return;
    if (inView && !paused) element.play?.()?.catch?.(() => {});
    else element.pause?.();
  }, [near, inView, paused]);

  // With "less motion" the big "play" button and the small one take turns; the
  // focus goes with the click to the one that is shown now (WCAG 2.4.3).
  useEffect(() => {
    if (focusNext === 'toggle' && !paused) toggle.current?.focus?.();
    if (focusNext === 'play' && paused) bigPlay.current?.focus?.();
  }, [focusNext, paused]);

  const base = `/clips/${name}`;
  const ratio = `${clip.width} / ${clip.height}`;
  const toggleText = paused ? (playLabel || 'Play') : (pauseLabel || 'Pause');

  return (
    <figure ref={box} data-testid={`clip-${name}`} style={{ margin: 0 }}>
      {lines.length ? (
        <figcaption aria-live="off" data-testid={`clip-${name}-line`} style={{ minHeight: 44, marginBottom: 10, color: '#C4C4CC', fontSize: 14, lineHeight: 1.55 }}>
          {lines[line] || ''}
        </figcaption>
      ) : null}
      <div style={{ position: 'relative', aspectRatio: ratio, borderRadius: 12, overflow: 'hidden', background: '#1f2023', border: '1px solid #1a1b1e' }}>
        {near ? (
          <video
            ref={video}
            muted
            loop
            playsInline
            autoPlay={!still}
            preload={still ? 'none' : 'auto'}
            poster={`${base}.jpg`}
            width={clip.width}
            height={clip.height}
            aria-label={label}
            onTimeUpdate={(event) => setLine(cueAt(clip.cues || [0], event.currentTarget.currentTime))}
            style={{ display: 'block', width: '100%', height: '100%' }}
          >
            <source src={`${base}.webm`} type="video/webm" />
            <source src={`${base}.mp4`} type="video/mp4" />
          </video>
        ) : null}
        {near && still && paused ? (
          // The button has its own visible words; the video's label stays the
          // only description of the clip, so a screen reader says it once.
          <button ref={bigPlay} type="button" onClick={() => { setFocusNext('toggle'); setPaused(false); }} data-testid={`clip-${name}-play`} style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', alignContent: 'center', gap: 8, background: 'rgba(0,0,0,0.35)', border: 'none', cursor: 'pointer', color: '#fff', fontSize: 15, fontWeight: 700 }}>
            <Play size={40} color="#fff" aria-hidden="true" />
            <span>{playLabel || 'Play'}</span>
          </button>
        ) : null}
        {near && !(still && paused) ? (
          <button
            ref={toggle}
            type="button"
            onClick={() => {
              if (still && !paused) setFocusNext('play');
              setPaused(!paused);
            }}
            data-testid={`clip-${name}-toggle`}
            aria-label={toggleText}
            title={toggleText}
            style={{ position: 'absolute', right: 10, bottom: 10, width: 32, height: 32, borderRadius: '50%', border: '1px solid #2a3450', background: 'rgba(0,0,0,0.55)', color: '#E4E4E7', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
          >
            {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
          </button>
        ) : null}
      </div>
    </figure>
  );
}

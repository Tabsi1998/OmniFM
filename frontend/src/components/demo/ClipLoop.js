// OmniFM: a real Discord clip as a silent loop (#433). Like a GIF, but about
// ten times smaller: muted, round and round, with a still until it plays.
// The video loads only when it comes near the screen; with "less motion" it
// stays the still and plays only when asked. The subtitle is text above the
// picture (not burnt in), in the visitor's language.
import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { cueAt } from './clips.js';

export default function ClipLoop({ name, clip, lines = [], label = '', playLabel = '' }) {
  const box = useRef(null);
  const video = useRef(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver !== 'function');
  const [still] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [playing, setPlaying] = useState(false);
  const [line, setLine] = useState(0);

  useEffect(() => {
    const element = box.current;
    if (near || !element) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setNear(true);
        observer.disconnect();
      }
    }, { rootMargin: '300px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);

  const base = `/clips/${name}`;
  const ratio = `${clip.width} / ${clip.height}`;
  const play = () => { setPlaying(true); video.current?.play?.()?.catch?.(() => {}); };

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
        {near && still && !playing ? (
          // The button has its own visible words; the video's label stays the
          // only description of the clip, so a screen reader says it once.
          <button type="button" onClick={play} data-testid={`clip-${name}-play`} style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', alignContent: 'center', gap: 8, background: 'rgba(0,0,0,0.35)', border: 'none', cursor: 'pointer', color: '#fff', fontSize: 15, fontWeight: 700 }}>
            <Play size={40} color="#fff" aria-hidden="true" />
            <span>{playLabel || 'Play'}</span>
          </button>
        ) : null}
      </div>
    </figure>
  );
}

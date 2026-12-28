// OmniFM: the picture of a Discord step (#433). The real clip once it is in
// demo/clips.js, the drawn live demo (#431) until then. Used by the page
// "Erste Schritte" and the start page's how-to. The subtitle lines live in
// the guide texts (i18n/guide/), which load only when a clip is there.
import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n.js';
import ClipLoop from './ClipLoop.js';
import { CLIPS } from './clips.js';
import LiveDemo from './LiveDemo.js';

const GUIDE_TEXTS = import.meta.glob('../../i18n/guide/*.js');

/** The guide texts of a language (English if it has none), or null while they load. */
export function useGuideTexts(locale) {
  const [texts, setTexts] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = GUIDE_TEXTS[`../../i18n/guide/${locale}.js`] || GUIDE_TEXTS['../../i18n/guide/en.js'];
    load().then((module) => { if (alive) setTexts(module.default); });
    return () => { alive = false; };
  }, [locale]);
  return texts;
}

function Clip({ scene, texts }) {
  return (
    <ClipLoop
      name={scene}
      clip={CLIPS[scene]}
      lines={texts?.clips?.[scene] || []}
      label={texts?.clipLabel || ''}
      playLabel={texts?.clipPlay || ''}
      pauseLabel={texts?.clipPause || ''}
    />
  );
}

function ClipWithOwnTexts({ scene }) {
  const { locale } = useI18n();
  return <Clip scene={scene} texts={useGuideTexts(locale)} />;
}

/**
 * The clip of `scene`, or its live demo. `texts` are the guide texts if the
 * caller has them already. `demo: false` shows nothing while there is no clip
 * (for clips without a drawn demo, like /setup).
 */
export default function StepPicture({ scene, size = 'small', texts = null, demo = true }) {
  if (CLIPS[scene]) return texts ? <Clip scene={scene} texts={texts} /> : <ClipWithOwnTexts scene={scene} />;
  return demo ? <LiveDemo scene={scene} size={size} /> : null;
}

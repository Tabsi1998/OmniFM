import { useCallback, useEffect, useRef, useState } from 'react';

// The OmniFM Activity in a Discord voice channel (#308, prototype): what
// plays in this channel, the station's logo, the song, and who listens.
// Discord opens it as https://<app>.discordsays.com/ and passes every
// request on to omnifm.xyz (URL mappings /api, /assets and / -> /activity),
// so all addresses here are relative. German or English, like the bot.
// Part 2: a volume slider per bot, under the /setvolume rule of /perm.
// Part 3: pause, resume and stop per bot, under the /pause, /resume and /stop rules.

const german = /^de\b/i.test(typeof navigator === 'undefined' ? '' : navigator.language || '');
const say = (de, en) => (german ? de : en);

/** Discord starts an Activity with these parameters; without them this is a normal browser. */
export function insideDiscord(search = typeof window === 'undefined' ? '' : window.location.search) {
  const params = new URLSearchParams(search);
  return params.has('frame_id') && params.has('instance_id');
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data?.error || `http_${response.status}`), { status: response.status });
  return data;
}

const MESSAGES = {
  not_in_channel: () => say('Du bist gerade nicht in diesem Sprachkanal.', 'You are not in this voice channel right now.'),
  no_guild: () => say('OmniFM ist auf diesem Server nicht.', 'OmniFM is not on this server.'),
  not_configured: () => say('Die Activity ist bei OmniFM noch nicht eingerichtet.', 'The Activity is not set up at OmniFM yet.'),
  not_allowed: () => say('Du darfst die Lautstärke hier nicht ändern: Eine Rollenregel von /perm erlaubt es dir nicht.', 'You may not change the volume here: a /perm role rule does not allow it.'),
  no_stream: () => say('Dieser Bot spielt hier gerade nicht mehr.', 'This bot is not playing here anymore.'),
  control_not_allowed: () => say('Du darfst das hier nicht: Eine Rollenregel von /perm erlaubt es dir nicht.', 'You may not do that here: a /perm role rule does not allow it.'),
  control_failed: () => say('Das ließ sich gerade nicht ausführen. Versuch es gleich noch einmal.', 'That could not be done right now. Try again in a moment.'),
  volume_failed: () => say('Die Lautstärke ließ sich gerade nicht ändern. Versuch es gleich noch einmal.', 'The volume could not be changed right now. Try again in a moment.'),
  discord_refused: () => say('Discord hat die Anmeldung nicht bestätigt. Bitte die Activity neu starten.', 'Discord did not confirm the sign-in. Please restart the Activity.'),
};
const messageFor = (error) => (MESSAGES[error?.message] || (() => say('Das hat nicht geklappt. Bitte die Activity neu starten.', 'That did not work. Please restart the Activity.')))();

function Initial({ name }) {
  return <div className="act-logo act-logo-initial" aria-hidden="true">{String(name || '?').trim().charAt(0).toUpperCase()}</div>;
}

// The slider sends once it rests for a moment, not on every step of a drag.
const VOLUME_SETTLE_MS = 300;

function Volume({ stream, onSet }) {
  const [level, setLevel] = useState(stream.volume);
  const [pending, setPending] = useState(false);
  // What the server says, unless the person is moving the slider right now.
  useEffect(() => {
    if (!pending) setLevel(stream.volume);
  }, [pending, stream.volume]);
  useEffect(() => {
    if (!pending) return undefined;
    let current = true;
    const timer = setTimeout(async () => {
      const done = await onSet(stream.botId, level);
      if (!current) return;
      if (!done) setLevel(stream.volume);
      setPending(false);
    }, VOLUME_SETTLE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [level, onSet, pending, stream.botId, stream.volume]);
  const label = say('Lautstärke', 'Volume');
  return (
    <label className="act-volume">
      <span className="act-label">{label}</span>
      <input
        type="range"
        min="0"
        max="100"
        step="5"
        value={level}
        aria-label={`${label} ${stream.botName}`}
        data-testid="activity-volume"
        onChange={(event) => {
          setLevel(Number(event.target.value));
          setPending(true);
        }}
      />
      <span className="act-volume-value" data-testid="activity-volume-value">{level} %</span>
    </label>
  );
}

function Controls({ stream, onControl }) {
  const [busy, setBusy] = useState(false);
  const run = async (action) => {
    setBusy(true);
    await onControl(stream.botId, action);
    setBusy(false);
  };
  const toggle = stream.paused ? 'resume' : 'pause';
  return (
    <div className="act-controls">
      <button type="button" className="act-button" disabled={busy} data-testid="activity-toggle" onClick={() => run(toggle)}>
        {stream.paused ? say('▶ Weiter', '▶ Resume') : say('⏸ Pause', '⏸ Pause')}
      </button>
      <button type="button" className="act-button act-button-stop" disabled={busy} data-testid="activity-stop" onClick={() => run('stop')}>
        {say('⏹ Stopp', '⏹ Stop')}
      </button>
    </div>
  );
}

function Stream({ stream, onSetVolume, onControl }) {
  const [broken, setBroken] = useState(false);
  return (
    <section className="act-stream" data-testid="activity-stream">
      {stream.logoUrl && !broken
        ? <img className="act-logo" src={stream.logoUrl} alt="" onError={() => setBroken(true)} />
        : <Initial name={stream.stationName} />}
      <div className="act-stream-text">
        <div className="act-label">{stream.recovering ? say('Verbindet neu …', 'Reconnecting …') : stream.paused ? say('Pausiert', 'Paused') : say('Läuft gerade', 'Now playing')}</div>
        <h1 className="act-station">{stream.stationName || say('Unbekannter Sender', 'Unknown station')}</h1>
        <p className="act-song" data-testid="activity-song">{stream.song || say('Kein Songtitel vom Sender', 'No song title from the station')}</p>
        <p className="act-bot">{stream.botName}</p>
        {stream.botId && Number.isInteger(stream.volume) ? <Volume stream={stream} onSet={onSetVolume} /> : null}
        {stream.botId ? <Controls stream={stream} onControl={onControl} /> : null}
      </div>
    </section>
  );
}

function Listeners({ listeners }) {
  if (!listeners.length) return null;
  return (
    <section className="act-listeners" aria-label={say('Hört gerade zu', 'Listening now')}>
      <div className="act-label">{say('Hört gerade zu', 'Listening now')} · {listeners.length}</div>
      <ul>
        {listeners.map((listener) => (
          <li key={listener.id} data-testid="activity-listener">
            {listener.avatarUrl ? <img src={listener.avatarUrl} alt="" /> : <span className="act-avatar-initial" aria-hidden="true">{listener.name.charAt(0)}</span>}
            <span>{listener.name}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// One loader for the whole page: a new function every render would restart the connection.
const loadDiscordSdk = () => import('@discord/embedded-app-sdk');

/**
 * loadSdk: the Embedded App SDK, loaded only inside Discord; tests pass a stand-in.
 * @param {{ loadSdk?: () => Promise<any> }} props
 */
export default function ActivityApp({ loadSdk = loadDiscordSdk }) {
  const [inDiscord] = useState(() => insideDiscord());
  const [phase, setPhase] = useState(() => (inDiscord ? 'connecting' : 'outside'));
  const [problem, setProblem] = useState('');
  const [now, setNow] = useState(null);
  // A new sign-in when the session ran out; the phase alone must not restart it.
  const [attempt, setAttempt] = useState(0);
  // Who and where, for the volume: the session and the SDK's server and channel.
  const place = useRef(null);

  useEffect(() => {
    if (!inDiscord) return undefined;
    let stopped = false;
    let timer = null;
    (async () => {
      const config = await api('/api/activity/config');
      const { DiscordSDK } = await loadSdk();
      const sdk = new DiscordSDK(config.clientId);
      await sdk.ready();
      const { code } = await sdk.commands.authorize({
        client_id: config.clientId,
        response_type: 'code',
        state: '',
        prompt: 'none',
        scope: ['identify'],
      });
      const token = await api('/api/activity/token', { method: 'POST', body: JSON.stringify({ code }) });
      await sdk.commands.authenticate({ access_token: token.access_token });
      if (!sdk.guildId || !sdk.channelId) {
        if (!stopped) setPhase('no-channel');
        return;
      }
      place.current = { session: token.session, guildId: sdk.guildId, channelId: sdk.channelId };
      const load = async () => {
        if (stopped) return;
        try {
          const data = await api(`/api/activity/now?guildId=${encodeURIComponent(sdk.guildId)}&channelId=${encodeURIComponent(sdk.channelId)}`, {
            headers: { Authorization: `Bearer ${token.session}` },
          });
          if (stopped) return;
          setNow(data);
          setProblem('');
          setPhase('ready');
          timer = setTimeout(load, Number(data.refreshMs) || 10_000);
        } catch (err) {
          if (stopped) return;
          setProblem(messageFor(err));
          // The session lasts an hour; after that the Activity signs in again.
          if (err.status === 401) setAttempt((value) => value + 1);
          else timer = setTimeout(load, 15_000);
        }
      };
      await load();
    })().catch((err) => {
      if (stopped) return;
      setProblem(messageFor(err));
      setPhase('failed');
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [attempt, inDiscord, loadSdk]);

  const setVolume = useCallback(async (botId, volume) => {
    const where = place.current;
    if (!where) return false;
    try {
      const done = await api('/api/activity/volume', {
        method: 'POST',
        headers: { Authorization: `Bearer ${where.session}` },
        body: JSON.stringify({ guildId: where.guildId, channelId: where.channelId, botId, volume }),
      });
      setNow((current) => (current ? { ...current, streams: current.streams.map((stream) => (stream.botId === botId ? { ...stream, volume: done.volume } : stream)) } : current));
      setProblem('');
      return true;
    } catch (err) {
      setProblem(messageFor(err));
      if (err.status === 401) setAttempt((value) => value + 1);
      return false;
    }
  }, []);

  const control = useCallback(async (botId, action) => {
    const where = place.current;
    if (!where) return false;
    try {
      await api('/api/activity/control', {
        method: 'POST',
        headers: { Authorization: `Bearer ${where.session}` },
        body: JSON.stringify({ guildId: where.guildId, channelId: where.channelId, botId, action }),
      });
      // Shown at once; the next load brings what the bot reports.
      setNow((current) => {
        if (!current) return current;
        const streams = action === 'stop'
          ? current.streams.filter((stream) => stream.botId !== botId)
          : current.streams.map((stream) => (stream.botId === botId ? { ...stream, paused: action === 'pause' } : stream));
        return { ...current, streams };
      });
      setProblem('');
      return true;
    } catch (err) {
      setProblem(err?.message === 'not_allowed' ? MESSAGES.control_not_allowed() : messageFor(err));
      if (err.status === 401) setAttempt((value) => value + 1);
      return false;
    }
  }, []);

  if (phase === 'outside') {
    return (
      <main className="act-page act-outside" data-testid="activity-outside">
        <h1>OmniFM</h1>
        <p>{say('Das ist die OmniFM-Activity. Sie läuft in Discord: in einem Sprachkanal auf das Raketen-Symbol tippen und OmniFM wählen.', 'This is the OmniFM Activity. It runs in Discord: tap the rocket icon in a voice channel and choose OmniFM.')}</p>
        <p><a href="https://omnifm.xyz/">omnifm.xyz</a></p>
      </main>
    );
  }

  return (
    <main className="act-page" data-testid="activity-page">
      <header className="act-header">
        <span className="act-brand">OmniFM</span>
        {now?.channelName ? <span className="act-channel">🔊 {now.channelName}</span> : null}
      </header>
      {phase === 'connecting' && !now ? <p className="act-note" data-testid="activity-connecting">{say('Verbinde mit Discord …', 'Connecting to Discord …')}</p> : null}
      {phase === 'no-channel' ? <p className="act-note">{say('Die Activity läuft nur in einem Sprachkanal.', 'The Activity only runs in a voice channel.')}</p> : null}
      {problem ? <p className="act-problem" data-testid="activity-problem">{problem}</p> : null}
      {now ? (
        <>
          {now.streams.length
            ? now.streams.map((stream) => <Stream key={`${stream.botName}-${stream.stationKey}`} stream={stream} onSetVolume={setVolume} onControl={control} />)
            : <p className="act-note" data-testid="activity-silent">{say('In diesem Kanal spielt OmniFM gerade nichts. Starte einen Sender mit /play.', 'OmniFM is not playing in this channel right now. Start a station with /play.')}</p>}
          <Listeners listeners={now.listeners || []} />
        </>
      ) : null}
    </main>
  );
}

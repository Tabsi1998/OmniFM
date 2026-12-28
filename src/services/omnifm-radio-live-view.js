// ============================================================
// OmniFM Radio (#595): the live state for the badges
// ============================================================
// The bot status of OmniFM 1 and the LIVE badge in the now-playing panel
// read it synchronously on every redraw. The commander (or the monolith)
// asks its running live detection; a worker has none and reads the stored
// state from MongoDB (src/omnifm-radio-live-store.js), at most every
// REFRESH_MS and in the background, so a redraw never waits for the
// database. A failed read keeps the last known state.
import { log } from "../lib/logging.js";
import { createOmnifmRadioLiveStore } from "../omnifm-radio-live-store.js";
import { getOmnifmRadioConfig, isOmnifmRadioVisibleForGuild } from "./omnifm-radio-config.js";
import { getOmnifmRadioLiveService } from "./omnifm-radio-live.js";

const REFRESH_MS = 15_000;
// The console's test show ends by itself after 10 minutes; a worker that
// still reads one afterwards (commander gone) does not show it any longer.
const TEST_SHOW_MAX_MS = 10 * 60 * 1000;
const WARN_EVERY_MS = 10 * 60 * 1000;

/** Only what a badge needs, or null when nobody is live. */
function liveOnly(current, nowMs) {
  if (!current || current.isLive !== true) return null;
  const startedMs = Date.parse(String(current.startedAt || ""));
  if (!Number.isFinite(startedMs)) return null;
  const test = current.source === "test";
  if (test && nowMs - startedMs > TEST_SHOW_MAX_MS) return null;
  return {
    streamerName: String(current.streamerName || "").replace(/\s+/g, " ").trim().slice(0, 100),
    startedAt: new Date(startedMs).toISOString(),
    test,
  };
}

/**
 * @param {{ store?: { load: Function }, getService?: () => any, now?: () => number, refreshMs?: number }} [options]
 */
export function createOmnifmRadioLiveView({
  store = null,
  getService = getOmnifmRadioLiveService,
  now = Date.now,
  refreshMs = REFRESH_MS,
} = {}) {
  let stored = null;
  let fetchedAt = Number.NEGATIVE_INFINITY;
  let pending = null;
  let warnedAt = Number.NEGATIVE_INFINITY;
  const liveStore = () => (store ||= createOmnifmRadioLiveStore());

  function refresh() {
    if (pending) return pending;
    fetchedAt = now();
    pending = Promise.resolve()
      .then(() => liveStore().load())
      .then((state) => { stored = state?.current ?? null; })
      .catch((error) => {
        if (now() - warnedAt >= WARN_EVERY_MS) {
          warnedAt = now();
          log("WARN", `[OmniFM Radio] Live-Zustand für die Anzeigen nicht lesbar: ${error?.message || error}`);
        }
      })
      .finally(() => { pending = null; });
    return pending;
  }

  return {
    /** The live show right now ({ streamerName, startedAt, test }) or null; never waits. */
    current() {
      const service = getService();
      if (service?.tracker) return liveOnly(service.tracker.snapshot().current, now());
      if (now() - fetchedAt >= refreshMs) refresh();
      return liveOnly(stored, now());
    },
    /** Reads the stored state now (tests, start of a worker). */
    refresh,
  };
}

let defaultView = null;
const liveView = () => (defaultView ||= createOmnifmRadioLiveView());

/**
 * The show for the bot status: only while OmniFM Radio is public, because
 * every server sees the status. A test show is marked as one.
 * @returns {{ streamerName: string, startedAt: string, test: boolean } | null}
 */
export function omnifmRadioLiveForStatus({ config = getOmnifmRadioConfig(), view = liveView() } = {}) {
  if (!config.enabled || !config.isPublic) return null;
  return view.current();
}

/**
 * The show for the panel of one server: where OmniFM Radio is visible; a
 * test show only on the test servers, like its announcement (#593).
 */
export function omnifmRadioLiveForGuild(guildId, { config = getOmnifmRadioConfig(), view = liveView() } = {}) {
  if (!isOmnifmRadioVisibleForGuild(guildId, config)) return null;
  const show = view.current();
  if (!show) return null;
  if (show.test && !config.testGuildIds.includes(String(guildId || "").trim())) return null;
  return show;
}

/** The bot status while live: "🔴 LIVE: DJ Tabsi", Discord's custom status. */
export function omnifmRadioLiveActivity(show, activityTypeCustom) {
  if (!show) return null;
  const who = show.streamerName || "OmniFM Radio";
  const state = `${show.test ? "🧪 Test · " : ""}🔴 LIVE: ${who}`.slice(0, 128);
  return { type: activityTypeCustom, name: "Custom Status", state };
}

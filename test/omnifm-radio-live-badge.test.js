import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ActivityType, Collection } from "discord.js";
import { botTranslator } from "../src/lib/bot-i18n.js";

// The LIVE badge of OmniFM Radio (#595): the bot status of OmniFM 1 and the
// badge in the now-playing panel come with a show and go with it.
const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "omnifm-radio-live-badge-"));
process.env.OMNIFM_RUNTIME_DATA_DIR = scratchDir;
process.env.LOGS_DIR = path.join(scratchDir, "logs");
process.env.NOW_PLAYING_RECOGNITION_ENABLED = "0";
process.env.OPERATOR_ALERT_RADIO_LIVE = "0";

const TEST_GUILD = "111111111111111111";
const OTHER_GUILD = "222222222222222222";
process.env.OMNIFM_RADIO_TEST_GUILD_IDS = TEST_GUILD;
process.env.OMNIFM_RADIO_PUBLIC = "0";
delete process.env.OMNIFM_RADIO_ENABLED;
delete process.env.OMNIFM_RADIO_STATION_KEY;

const view = await import("../src/services/omnifm-radio-live-view.js");
const { getOmnifmRadioConfig } = await import("../src/services/omnifm-radio-config.js");
const { startOmnifmRadioLiveService, stopOmnifmRadioLiveService } = await import("../src/services/omnifm-radio-live.js");
const { buildNowPlayingPanel } = await import("../src/bot/now-playing/now-playing-panel.js");
const { BotRuntime } = await import("../src/bot/runtime.js");
const ui = await import("../src/discord/ui/index.js");

const MINUTE = 60_000;
const START = Date.parse("2026-12-04T19:00:00Z");
const config = (env = {}) => getOmnifmRadioConfig({ OMNIFM_RADIO_TEST_GUILD_IDS: TEST_GUILD, ...env });
const live = (overrides = {}) => ({ isLive: true, streamerName: "DJ Tabsi", title: "Abendshow", startedAt: new Date(START).toISOString(), source: "webhook", ...overrides });
const serviceWith = (current) => ({ tracker: { snapshot: () => ({ current }) } });
const fixedView = (show) => ({ current: () => show });

function panelText(payload) {
  const out = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.type === 10) out.push(node.content);
    for (const child of node.components || []) walk(child);
    if (node.accessory) walk(node.accessory);
  };
  walk(payload.components[0].toJSON());
  return out.join("\n");
}

function panelInput(overrides = {}) {
  return {
    t: botTranslator("de"),
    applicationId: null,
    workerName: "OmniFM 1",
    planTier: "free",
    station: { name: "OmniFM Radio", key: "omnifm-radio", genre: "OmniFM", tier: "free" },
    track: { hasTrack: true, headline: "Abendshow", artist: "DJ Tabsi", sourceLabel: "Sender-API" },
    playback: { phase: "playing", paused: false, listeners: 3, bitrate: "128k", volume: 80, channelId: "333333333333333333" },
    notices: {},
    ...overrides,
  };
}

test("the view: the running live detection in the commander, the stored state in a worker", async () => {
  let now = START + 5 * MINUTE;
  const inProcess = view.createOmnifmRadioLiveView({ getService: () => serviceWith(live()), now: () => now });
  assert.deepEqual(inProcess.current(), { streamerName: "DJ Tabsi", startedAt: new Date(START).toISOString(), test: false });

  let loads = 0;
  let stored = { current: live() };
  const store = { load: async () => { loads += 1; if (stored instanceof Error) throw stored; return stored; } };
  const worker = view.createOmnifmRadioLiveView({ store, getService: () => null, now: () => now, refreshMs: 15_000 });
  assert.equal(worker.current(), null, "the first call never waits for the database");
  await worker.refresh();
  assert.equal(worker.current().streamerName, "DJ Tabsi");
  assert.equal(loads, 1, "read again only after the refresh time");

  stored = new Error("MongoDB ist nicht verbunden.");
  now += 15_000;
  worker.current();
  await worker.refresh();
  assert.equal(worker.current().streamerName, "DJ Tabsi", "a failed read keeps the last known state");

  stored = { current: { ...live(), isLive: false, endedAt: new Date(now).toISOString() } };
  now += 15_000;
  worker.current();
  await worker.refresh();
  assert.equal(worker.current(), null, "the end switches it off");

  // A test show the worker still reads after its 10 minutes (commander gone) is over.
  stored = { current: live({ source: "test" }) };
  now = START + 11 * MINUTE;
  await worker.refresh();
  assert.equal(worker.current(), null);
  now = START + 9 * MINUTE;
  assert.equal(worker.current().test, true);
});

test("who sees it: the status only while the station is public, the panel where the station is visible", () => {
  const show = { streamerName: "DJ Tabsi", startedAt: new Date(START).toISOString(), test: false };
  const testShow = { ...show, test: true };

  // Private: the status is seen by every server, so it stays as it is.
  assert.equal(view.omnifmRadioLiveForStatus({ config: config(), view: fixedView(show) }), null);
  assert.equal(view.omnifmRadioLiveForStatus({ config: config({ OMNIFM_RADIO_PUBLIC: "1", OMNIFM_RADIO_ENABLED: "0" }), view: fixedView(show) }), null);
  assert.deepEqual(view.omnifmRadioLiveForStatus({ config: config({ OMNIFM_RADIO_PUBLIC: "1" }), view: fixedView(show) }), show);

  assert.deepEqual(view.omnifmRadioLiveForGuild(TEST_GUILD, { config: config(), view: fixedView(show) }), show);
  assert.equal(view.omnifmRadioLiveForGuild(OTHER_GUILD, { config: config(), view: fixedView(show) }), null);
  assert.deepEqual(view.omnifmRadioLiveForGuild(OTHER_GUILD, { config: config({ OMNIFM_RADIO_PUBLIC: "1" }), view: fixedView(show) }), show);
  // A test show only on the test servers, also when the station is public.
  assert.equal(view.omnifmRadioLiveForGuild(OTHER_GUILD, { config: config({ OMNIFM_RADIO_PUBLIC: "1" }), view: fixedView(testShow) }), null);
  assert.deepEqual(view.omnifmRadioLiveForGuild(TEST_GUILD, { config: config({ OMNIFM_RADIO_PUBLIC: "1" }), view: fixedView(testShow) }), testShow);
  assert.equal(view.omnifmRadioLiveForGuild(TEST_GUILD, { config: config(), view: fixedView(null) }), null);
});

test("the status text: 🔴 LIVE with the DJ, a test show marked, never longer than Discord allows", () => {
  assert.deepEqual(view.omnifmRadioLiveActivity({ streamerName: "DJ Tabsi", test: false }, ActivityType.Custom), {
    type: ActivityType.Custom, name: "Custom Status", state: "🔴 LIVE: DJ Tabsi",
  });
  assert.equal(view.omnifmRadioLiveActivity({ streamerName: "DJ Tabsi", test: true }, ActivityType.Custom).state, "🧪 Test · 🔴 LIVE: DJ Tabsi");
  assert.equal(view.omnifmRadioLiveActivity({ streamerName: "", test: false }, ActivityType.Custom).state, "🔴 LIVE: OmniFM Radio");
  assert.ok(view.omnifmRadioLiveActivity({ streamerName: "x".repeat(300), test: true }, ActivityType.Custom).state.length <= 128);
  assert.equal(view.omnifmRadioLiveActivity(null, ActivityType.Custom), null);
});

test("the panel: the LIVE badge on top, the DJ's name escaped, within Discord's limits in every language", () => {
  const without = panelText(buildNowPlayingPanel(panelInput()));
  assert.doesNotMatch(without, /🔴/);

  const payload = buildNowPlayingPanel(panelInput({ radioLive: { streamerName: "DJ Tabsi", test: false } }));
  assert.match(panelText(payload), /🔴 \*\*LIVE mit DJ Tabsi\*\*/);
  assert.match(panelText(buildNowPlayingPanel(panelInput({ radioLive: { streamerName: "", test: false } }))), /LIVE auf OmniFM Radio/);
  assert.match(panelText(buildNowPlayingPanel(panelInput({ radioLive: { streamerName: "DJ Tabsi", test: true } }))), /LIVE mit DJ Tabsi\*\* · 🧪 Test-Sendung/);

  const hostile = panelText(buildNowPlayingPanel(panelInput({ radioLive: { streamerName: "**[x](https://evil.example)** @everyone", test: false } })));
  assert.match(hostile, /\\\[x\]\(https/, "the link from AzuraCast is escaped, Discord shows it as text");
  assert.doesNotMatch(hostile, /@everyone/);

  for (const language of ["de", "en", "fr", "es", "it", "pl", "tr", "pt", "nl"]) {
    const worst = buildNowPlayingPanel(panelInput({
      t: botTranslator(language),
      station: { name: "O".repeat(200), key: "omnifm-radio", genre: "G".repeat(80), tier: "free" },
      track: { hasTrack: true, headline: "T".repeat(300), artist: "A".repeat(300), album: "B".repeat(300), sourceNote: "N".repeat(300), sourceLabel: "Sender-API" },
      recent: ["R".repeat(200), "S".repeat(200), "U".repeat(200)],
      radioLive: { streamerName: "D".repeat(300), test: true },
    }));
    assert.deepEqual(ui.checkDiscordLimits(worst).problems, [], language);
    assert.doesNotMatch(panelText(worst), /\{dj\}/, `${language}: the name is filled in`);
  }
});

function fakeRuntime({ role = "worker", workerSlot = null, firstWorker = false } = {}) {
  const runtime = Object.create(BotRuntime.prototype);
  runtime.role = role;
  runtime.workerSlot = workerSlot;
  if (firstWorker) runtime.firstWorker = true;
  runtime.config = { id: "bot", name: role === "commander" ? "OmniFM DJ" : `OmniFM ${workerSlot || 1}` };
  runtime.client = { user: { id: "bot", displayAvatarURL: () => null }, guilds: { cache: new Collection() } };
  runtime.guildState = new Map();
  runtime.guildSettingsCache = new Map();
  runtime.resolveGuildLanguage = () => "de";
  runtime.getApplicationId = () => null;
  return runtime;
}

test("a test show switches the status of OmniFM 1 and the panel on, and its end switches them off again", async () => {
  process.env.OMNIFM_RADIO_PUBLIC = "1";
  const service = await startOmnifmRadioLiveService({
    env: { ...process.env, OMNIFM_RADIO_POLL_MS: "600000" },
    store: { load: async () => null, save: async () => {} },
    fetchNowPlaying: async () => ({ ok: false }),
  });
  try {
    const first = fakeRuntime({ workerSlot: 1 });
    const monolithFirst = fakeRuntime({ firstWorker: true });
    const second = fakeRuntime({ workerSlot: 2 });
    const commander = fakeRuntime({ role: "commander" });
    const panel = (runtime, guildId) => panelText(runtime.buildNowPlayingPanelPayload(
      guildId,
      { name: "OmniFM Radio", key: "omnifm-radio", genre: "OmniFM" },
      { displayTitle: "Abendshow", title: "Abendshow" },
      { stationKey: "omnifm-radio", phase: "playing", listenerCount: 2, volume: 80 },
    ));
    const before = first.buildPresenceActivity();
    assert.notEqual(before.type, ActivityType.Custom);
    assert.doesNotMatch(panel(first, TEST_GUILD), /🔴/);

    assert.deepEqual(await service.tracker.startTestShow({ streamerName: "DJ Tabsi" }), { ok: true });
    assert.equal(first.buildPresenceActivity().state, "🧪 Test · 🔴 LIVE: DJ Tabsi");
    assert.equal(monolithFirst.buildPresenceActivity().state, "🧪 Test · 🔴 LIVE: DJ Tabsi", "the monolith's first worker too");
    assert.notEqual(second.buildPresenceActivity().type, ActivityType.Custom, "only OmniFM 1");
    assert.notEqual(commander.buildPresenceActivity().type, ActivityType.Custom);
    assert.match(panel(first, TEST_GUILD), /LIVE mit DJ Tabsi/);
    assert.match(panel(second, TEST_GUILD), /LIVE mit DJ Tabsi/, "every bot that plays OmniFM Radio shows the badge");
    assert.doesNotMatch(panel(first, OTHER_GUILD), /🔴/, "a test show only on the test servers");
    // Another station on the same server shows no badge.
    const other = panelText(first.buildNowPlayingPanelPayload(TEST_GUILD, { name: "Groove", key: "groove" }, { displayTitle: "A - B" }, { stationKey: "groove" }));
    assert.doesNotMatch(other, /🔴/);

    // While private nobody else sees the status.
    process.env.OMNIFM_RADIO_PUBLIC = "0";
    assert.notEqual(first.buildPresenceActivity().type, ActivityType.Custom);
    assert.match(panel(first, TEST_GUILD), /LIVE mit DJ Tabsi/);
    process.env.OMNIFM_RADIO_PUBLIC = "1";

    assert.deepEqual(await service.tracker.endTestShow(), { ok: true });
    assert.deepEqual(first.buildPresenceActivity(), before);
    assert.doesNotMatch(panel(first, TEST_GUILD), /🔴/);
  } finally {
    process.env.OMNIFM_RADIO_PUBLIC = "0";
    await stopOmnifmRadioLiveService();
  }
});

import test from "node:test";
import assert from "node:assert/strict";

// The Discord Activity's controls (#308, part 3): someone in the voice channel
// pauses, resumes or stops the bot that plays there, under the same /perm rule
// as /pause, /resume and /stop. Nobody controls a bot in another channel.
const { createActivityRoutes } = await import("../src/api/routes/activity-routes.js");
const { sendJson, methodNotAllowed } = await import("../src/lib/api-helpers.js");

const CLIENT = "100000000000000001";
const USER = "200000000000000001";
const GUILD = "300000000000000001";
const CHANNEL = "400000000000000001";
const ELSEWHERE = "400000000000000002";
const env = { DISCORD_CLIENT_ID: CLIENT, DISCORD_CLIENT_SECRET: "secret" };

const fetchImpl = async (url) => {
  if (String(url).endsWith("/oauth2/token")) return { ok: true, status: 200, json: async () => ({ access_token: "access-1" }) };
  return { ok: true, status: 200, json: async () => ({ id: USER }) };
};

function commander({ userChannel = CHANNEL, refreshes = [] } = {}) {
  const member = { id: USER, roles: { cache: new Map() }, permissions: { has: () => false } };
  const guild = {
    id: GUILD,
    ownerId: "200000000000000009",
    voiceStates: { cache: new Map([[USER, { channelId: userChannel }]]) },
    channels: { cache: new Map([[CHANNEL, { name: "Radio", members: new Map() }]]) },
    members: { cache: new Map([[USER, member]]), fetch: async () => member },
  };
  return {
    role: "commander",
    client: { guilds: { cache: new Map([[GUILD, guild]]) } },
    workerManager: { refreshRemoteStates: async (options) => { refreshes.push(options); } },
  };
}

function worker(id, detail, calls, { fail = false } = {}) {
  const control = (action) => async (guildId) => {
    calls.push({ id, guildId, action });
    return fail ? { ok: false, error: "Es läuft nichts." } : { ok: true };
  };
  return {
    role: "worker",
    config: { id },
    getPublicStatus: () => ({ name: `OmniFM ${id}`, botId: id, guildDetails: [{ guildId: GUILD, ...detail }] }),
    pauseInGuild: control("pause"),
    resumeInGuild: control("resume"),
    stopInGuild: control("stop"),
  };
}

async function setup({ allowed = true } = {}) {
  const checks = [];
  const handle = createActivityRoutes({
    sendJson,
    methodNotAllowed,
    fetchImpl,
    now: () => 1_000_000,
    env,
    mayUseCommand: async (input) => {
      checks.push(input);
      return allowed;
    },
  });
  const call = async (method, pathname, { body, headers = {}, runtimes = [] } = {}) => {
    const res = { status: 0, body: null, writeHead(status) { this.status = status; }, setHeader() {}, end(text) { this.body = text ? JSON.parse(text) : null; } };
    await handle({ req: { method, headers }, res, requestUrl: new URL(`https://omnifm.xyz${pathname}`), readJsonBody: async () => body, runtimes });
    return res;
  };
  const { session } = (await call("POST", "/api/activity/token", { body: { code: "code-1" } })).body;
  return { call, checks, auth: { authorization: `Bearer ${session}` } };
}

const here = { guildId: GUILD, channelId: CHANNEL };

test("pause, resume and stop go to the bot in this channel, each under its own /perm rule", async () => {
  const calls = [];
  const refreshes = [];
  const { call, checks, auth } = await setup();
  const runtimes = [
    commander({ refreshes }),
    worker("bot-2", { channelId: CHANNEL, playing: true, stationKey: "a", playbackPhase: "playing" }, calls),
    worker("bot-3", { channelId: ELSEWHERE, playing: true, stationKey: "b", playbackPhase: "playing" }, calls),
  ];

  for (const action of ["pause", "resume", "stop"]) {
    // One after the other, like a person tapping the buttons.
    // eslint-disable-next-line no-await-in-loop
    const done = await call("POST", "/api/activity/control", { headers: auth, runtimes, body: { ...here, botId: "bot-2", action } });
    assert.equal(done.status, 200, action);
    assert.deepEqual(done.body, { ok: true, botId: "bot-2", action });
  }
  assert.deepEqual(calls, ["pause", "resume", "stop"].map((action) => ({ id: "bot-2", guildId: GUILD, action })));
  assert.deepEqual(checks.map((check) => check.command), ["pause", "resume", "stop"]);
  assert.equal(checks[0].member.id, USER);
  assert.ok(refreshes.length >= 6, "the workers' status is read fresh before and after");

  const other = await call("POST", "/api/activity/control", { headers: auth, runtimes, body: { ...here, botId: "bot-3", action: "stop" } });
  assert.equal(other.status, 404, "a bot in another channel");
  assert.equal(other.body.error, "no_stream");
  assert.equal(calls.length, 3);
});

test("the Activity sees whether a bot is paused", async () => {
  const { call, auth } = await setup();
  const runtimes = [
    commander(),
    worker("bot-2", { channelId: CHANNEL, playing: true, stationKey: "a", playbackPhase: "paused" }, []),
    worker("bot-4", { channelId: CHANNEL, playing: true, stationKey: "c", playbackPhase: "playing" }, []),
  ];
  const now = await call("GET", `/api/activity/now?guildId=${GUILD}&channelId=${CHANNEL}`, { headers: auth, runtimes });
  assert.deepEqual(now.body.streams.map((stream) => [stream.botId, stream.paused]), [["bot-2", true], ["bot-4", false]]);
});

test("no session, an unknown action, the wrong channel, a blocked role or a failing bot change nothing", async () => {
  const calls = [];
  const playing = worker("bot-2", { channelId: CHANNEL, playing: true, stationKey: "a" }, calls);
  const { call, auth } = await setup();
  const body = { ...here, botId: "bot-2", action: "pause" };

  assert.equal((await call("POST", "/api/activity/control", { body, runtimes: [commander(), playing] })).status, 401);
  assert.equal((await call("GET", "/api/activity/control", { headers: auth })).status, 405);
  const wrong = ["", "play", "setvolume", "PAUSE", null];
  const answers = await Promise.all(wrong.map((action) => call("POST", "/api/activity/control", { headers: auth, runtimes: [commander(), playing], body: { ...body, action } })));
  assert.deepEqual(answers.map((answer) => [answer.status, answer.body.error]), wrong.map(() => [400, "bad_action"]));
  const away = await call("POST", "/api/activity/control", { headers: auth, runtimes: [commander({ userChannel: ELSEWHERE }), playing], body });
  assert.equal(away.status, 403);
  assert.equal(away.body.error, "not_in_channel");

  const blocked = await setup({ allowed: false });
  const denied = await blocked.call("POST", "/api/activity/control", { headers: blocked.auth, runtimes: [commander(), playing], body });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error, "not_allowed");
  assert.equal(calls.length, 0);

  const failing = worker("bot-2", { channelId: CHANNEL, playing: true, stationKey: "a" }, calls, { fail: true });
  const broken = await call("POST", "/api/activity/control", { headers: auth, runtimes: [commander(), failing], body });
  assert.equal(broken.status, 502);
  assert.equal(broken.body.error, "control_failed");
});

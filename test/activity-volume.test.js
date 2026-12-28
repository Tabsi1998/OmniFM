import test from "node:test";
import assert from "node:assert/strict";

// The Discord Activity's volume (#308, part 2): someone in the voice channel
// sets the volume of the bot that plays there, under the same /perm rule as
// /setvolume. Nobody changes a bot in another channel.
const { createActivityRoutes } = await import("../src/api/routes/activity-routes.js");
const { memberMayUseCommand } = await import("../src/lib/member-command-permission.js");
const { sendJson, methodNotAllowed } = await import("../src/lib/api-helpers.js");

const CLIENT = "100000000000000001";
const USER = "200000000000000001";
const OWNER = "200000000000000009";
const GUILD = "300000000000000001";
const CHANNEL = "400000000000000001";
const ELSEWHERE = "400000000000000002";
const ROLE = "500000000000000001";
const env = { DISCORD_CLIENT_ID: CLIENT, DISCORD_CLIENT_SECRET: "secret" };

const fetchImpl = async (url) => {
  if (String(url).endsWith("/oauth2/token")) return { ok: true, status: 200, json: async () => ({ access_token: "access-1" }) };
  return { ok: true, status: 200, json: async () => ({ id: USER }) };
};

function commander({ userChannel = CHANNEL } = {}) {
  const member = { id: USER, roles: { cache: new Map([[ROLE, {}]]) }, permissions: { has: () => false } };
  const guild = {
    id: GUILD,
    ownerId: OWNER,
    voiceStates: { cache: new Map([[USER, { channelId: userChannel }]]) },
    channels: { cache: new Map([[CHANNEL, { name: "Radio", members: new Map() }]]) },
    members: { cache: new Map([[USER, member]]), fetch: async () => member },
  };
  return { role: "commander", client: { guilds: { cache: new Map([[GUILD, guild]]) } } };
}

function worker(id, detail, calls) {
  return {
    role: "worker",
    config: { id },
    getPublicStatus: () => ({ name: `OmniFM ${id}`, botId: id, guildDetails: [{ guildId: GUILD, ...detail }] }),
    async setVolumeInGuild(guildId, value) {
      calls.push({ id, guildId, value });
      return { ok: true };
    },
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

test("the volume goes to the bot that plays in this channel, and only to it", async () => {
  const calls = [];
  const { call, checks, auth } = await setup();
  const runtimes = [
    commander(),
    worker("bot-2", { channelId: CHANNEL, playing: true, stationKey: "a", volume: 80 }, calls),
    worker("bot-3", { channelId: ELSEWHERE, playing: true, stationKey: "b", volume: 50 }, calls),
  ];

  const now = await call("GET", `/api/activity/now?guildId=${GUILD}&channelId=${CHANNEL}`, { headers: auth, runtimes });
  assert.deepEqual(now.body.streams.map((stream) => [stream.botId, stream.volume]), [["bot-2", 80]]);

  const done = await call("POST", "/api/activity/volume", { headers: auth, runtimes, body: { ...here, botId: "bot-2", volume: 35 } });
  assert.equal(done.status, 200);
  assert.deepEqual(done.body, { ok: true, botId: "bot-2", volume: 35 });
  assert.deepEqual(calls, [{ id: "bot-2", guildId: GUILD, value: 35 }]);
  assert.equal(checks[0].command, "setvolume", "the /setvolume rule");
  assert.equal(checks[0].member.id, USER);

  const other = await call("POST", "/api/activity/volume", { headers: auth, runtimes, body: { ...here, botId: "bot-3", volume: 10 } });
  assert.equal(other.status, 404, "a bot in another channel");
  assert.equal(other.body.error, "no_stream");
  assert.equal(calls.length, 1);
});

test("no session, a wrong value, the wrong channel or a blocked role change nothing", async () => {
  const calls = [];
  const playing = worker("bot-2", { channelId: CHANNEL, playing: true, stationKey: "a", volume: 80 }, calls);
  const { call, auth } = await setup();
  const body = { ...here, botId: "bot-2", volume: 40 };

  assert.equal((await call("POST", "/api/activity/volume", { body, runtimes: [commander(), playing] })).status, 401);
  assert.equal((await call("GET", "/api/activity/volume", { headers: auth })).status, 405);
  const wrong = [-1, 101, 12.5, "50", null];
  const answers = await Promise.all(wrong.map((volume) => call("POST", "/api/activity/volume", { headers: auth, runtimes: [commander(), playing], body: { ...body, volume } })));
  assert.deepEqual(answers.map((answer) => answer.status), wrong.map(() => 400));
  assert.equal((await call("POST", "/api/activity/volume", { headers: auth, runtimes: [commander(), playing], body: { ...body, channelId: "x" } })).status, 400);
  const away = await call("POST", "/api/activity/volume", { headers: auth, runtimes: [commander({ userChannel: ELSEWHERE }), playing], body });
  assert.equal(away.status, 403);
  assert.equal(away.body.error, "not_in_channel");

  const blocked = await setup({ allowed: false });
  const denied = await blocked.call("POST", "/api/activity/volume", { headers: blocked.auth, runtimes: [commander(), playing], body });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error, "not_allowed");
  assert.equal(calls.length, 0);
});

test("a worker's status is read fresh: a bot that just moved away stays untouched", async () => {
  const calls = [];
  const { call, auth } = await setup();
  const moving = worker("bot-2", { channelId: CHANNEL, playing: true, stationKey: "a", volume: 80 }, calls);
  const refreshes = [];
  const boss = commander();
  boss.workerManager = {
    async refreshRemoteStates(options) {
      refreshes.push(options);
      // The heartbeat in MongoDB already says: bot-2 plays in another channel now.
      moving.getPublicStatus = () => ({ name: "OmniFM bot-2", botId: "bot-2", guildDetails: [{ guildId: GUILD, channelId: ELSEWHERE, playing: true, stationKey: "a" }] });
    },
  };

  const res = await call("POST", "/api/activity/volume", { headers: auth, runtimes: [boss, moving], body: { ...here, botId: "bot-2", volume: 30 } });
  assert.deepEqual(refreshes, [{ force: true }]);
  assert.equal(res.status, 404);
  assert.equal(res.body.error, "no_stream");
  assert.deepEqual(calls, []);
});

test("a bot that cannot set it answers an error, not ok", async () => {
  const { call, auth } = await setup();
  const failing = { ...worker("bot-2", { channelId: CHANNEL, playing: true, stationKey: "a" }, []), setVolumeInGuild: async () => ({ ok: false, error: "boom" }) };
  const res = await call("POST", "/api/activity/volume", { headers: auth, runtimes: [commander(), failing], body: { ...here, botId: "bot-2", volume: 20 } });
  assert.equal(res.status, 502);
  assert.equal(res.body.error, "volume_failed");
});

test("the /perm rule for a member: owner and managers always, otherwise the role rule", () => {
  const guild = { id: GUILD, ownerId: OWNER };
  const member = (id, { manage = false, roles = [] } = {}) => ({ id, permissions: { has: () => manage }, roles: { cache: new Map(roles.map((role) => [role, {}])) } });
  const seen = [];
  const evaluate = (guildId, command, roleIds) => {
    seen.push({ guildId, command, roleIds });
    return { allowed: roleIds.includes(ROLE) };
  };
  const deps = { capability: () => ({ ok: true }), evaluate };

  assert.equal(memberMayUseCommand({ guild, member: member(USER, { roles: [ROLE] }), command: "setvolume" }, deps), true);
  assert.deepEqual(seen[0], { guildId: GUILD, command: "setvolume", roleIds: [ROLE, GUILD] }, "@everyone counts as a role");
  assert.equal(memberMayUseCommand({ guild, member: member(USER), command: "setvolume" }, deps), false);
  assert.equal(memberMayUseCommand({ guild, member: member(OWNER), command: "setvolume" }, deps), true, "the owner");
  assert.equal(memberMayUseCommand({ guild, member: member(USER, { manage: true }), command: "setvolume" }, deps), true, "Manage Server");
  assert.equal(memberMayUseCommand({ guild, member: member(USER), command: "setvolume" }, { ...deps, capability: () => ({ ok: false }) }), true, "no /perm in the plan: open");
  assert.equal(memberMayUseCommand({ guild, member: null, command: "setvolume" }, deps), false, "no member, no change");
});

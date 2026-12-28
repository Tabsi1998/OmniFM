import test, { after } from "node:test";
import assert from "node:assert/strict";
import { ChannelType } from "discord.js";

// #637: the welcome after the invite comes once per server. Removed and
// invited again within the 30 days (#285), no second welcome; the mark alone
// is no server data, so the server owner gets no removal DM for it.
const hasMongoConfig = Boolean(String(process.env.MONGO_URL || "").trim());
const DAY_MS = 24 * 60 * 60 * 1000;

after(async () => {
  const { stopServerDataRetention } = await import("../src/services/server-data-retention.js");
  stopServerDataRetention();
  const { close } = await import("../src/lib/db.js");
  await close().catch(() => null);
});

function snowflake() {
  return String(100000000000000000n + BigInt(Math.floor(Math.random() * 1e15)));
}

async function commander() {
  const { BotRuntime } = await import("../src/bot/runtime.js");
  const runtime = Object.create(BotRuntime.prototype);
  const dms = [];
  runtime.role = "commander";
  runtime.config = { id: "commander", name: "Commander", clientId: "123456789012345678" };
  runtime.guildSettingsCache = new Map();
  runtime.client = {
    application: { id: null },
    guilds: { cache: new Map() },
    users: { fetch: async (id) => ({ id, send: async (payload) => { dms.push(payload); } }) },
  };
  runtime.resolveBotMember = async () => ({ id: "me" });
  runtime.resolveGuildLanguage = () => "de";
  return { runtime, dms };
}

function joinedGuild(id, sent) {
  const system = {
    id: snowflake(),
    name: "willkommen",
    type: ChannelType.GuildText,
    permissionsFor: () => ({ has: () => true }),
    send: async (payload) => { sent.push(payload); },
  };
  return { id, name: "Club", ownerId: snowflake(), systemChannel: system, channels: { cache: new Map() } };
}

test("without MongoDB nothing is kept and nothing blocks the welcome (#637)", async () => {
  const { isConnected } = await import("../src/lib/db.js");
  assert.equal(isConnected(), false, "runs before any test connects");
  const store = await import("../src/guild-welcome-store.js");
  const guildId = snowflake();
  assert.deepEqual(await store.markGuildWelcomeSent(guildId), { ok: false, error: "db_unavailable" });
  assert.equal(await store.recallGuildWelcome(guildId), false);
  assert.equal(await store.expireGuildWelcome(guildId), false);
  assert.equal(await store.deleteGuildWelcome(guildId), 0);
});

test("invited, removed, invited again within the 30 days: one welcome, no removal DM (#637)", { skip: !hasMongoConfig }, async () => {
  const { connect, getDb } = await import("../src/lib/db.js");
  await connect();
  const { GUILD_WELCOMES_COLLECTION } = await import("../src/guild-welcome-store.js");
  const { handleCommanderGuildLeft, hasServerData } = await import("../src/services/server-data-retention.js");
  const welcomes = getDb().collection(GUILD_WELCOMES_COLLECTION);
  const { runtime, dms } = await commander();
  const guildId = snowflake();
  const sent = [];
  const guild = joinedGuild(guildId, sent);

  await runtime.sendGuildOnboardingMessage(guild);
  assert.equal(sent.length, 1);
  const mark = await welcomes.findOne({ _id: guildId });
  assert.ok(mark?.sentAt instanceof Date);
  assert.equal(mark.expiresAt, undefined, "no expiry while OmniFM is on the server");
  assert.equal(await hasServerData(guildId), false, "the mark alone is no server data");

  const now = new Date();
  const left = await handleCommanderGuildLeft(runtime, guild, { now });
  assert.equal(left.recorded, false);
  assert.equal(dms.length, 0, "no removal DM for a server that only got the welcome");
  const leaving = await welcomes.findOne({ _id: guildId });
  assert.equal(leaving.expiresAt.getTime(), now.getTime() + 30 * DAY_MS);

  await runtime.sendGuildOnboardingMessage(guild);
  assert.equal(sent.length, 1, "no second welcome");
  const back = await welcomes.findOne({ _id: guildId });
  assert.equal(back.expiresAt, undefined, "back on the server: the mark stays");
  assert.equal(back.sentAt.getTime(), mark.sentAt.getTime());

  const indexes = await welcomes.indexes();
  assert.ok(indexes.some((index) => index.key?.expiresAt === 1 && index.expireAfterSeconds === 0), "TTL index on expiresAt");
});

test("a failed send leaves no mark; the data purge takes the mark with it (#637)", { skip: !hasMongoConfig }, async () => {
  const { connect, getDb } = await import("../src/lib/db.js");
  await connect();
  const { GUILD_WELCOMES_COLLECTION, markGuildWelcomeSent } = await import("../src/guild-welcome-store.js");
  const { purgeServerData } = await import("../src/services/server-data-retention.js");
  const welcomes = getDb().collection(GUILD_WELCOMES_COLLECTION);
  const { runtime } = await commander();
  const guildId = snowflake();
  const guild = joinedGuild(guildId, []);
  guild.systemChannel.send = async () => { throw new Error("Missing Access"); };

  await assert.rejects(runtime.sendGuildOnboardingMessage(guild), /Missing Access/);
  assert.equal(await welcomes.findOne({ _id: guildId }), null);

  assert.deepEqual(await markGuildWelcomeSent(guildId), { ok: true });
  const counts = await purgeServerData(guildId);
  assert.equal(counts.welcome, 1);
  assert.equal(await welcomes.findOne({ _id: guildId }), null);
});

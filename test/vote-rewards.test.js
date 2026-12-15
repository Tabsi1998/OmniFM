import test, { after, before } from "node:test";
import assert from "node:assert/strict";

// #639: a vote on top.gg or discordbotlist.com brings Pro days, redeemed on a server.
const hasMongoConfig = Boolean(String(process.env.MONGO_URL || "").trim());
const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = new Date("2026-12-15T12:00:00.000Z");
const ON = { days: 2, maxDays: 10 };

const store = await import("../src/vote-rewards-store.js");
const { voteRewardSettings, grantVoteReward, getVoteRewardBalance } = store;

let snowflakeCounter = 0n;
function snowflake() {
  snowflakeCounter += 1n;
  return String(300000000000000000n + BigInt(Date.now()) * 1000n + snowflakeCounter);
}

function vote(userId, { provider = "topgg", at = NOW, weight = 1 } = {}) {
  return { provider, userId, votedAt: new Date(at).toISOString(), weight };
}

before(async () => {
  if (!hasMongoConfig) return;
  const { connect } = await import("../src/lib/db.js");
  await connect();
});

after(async () => {
  await store.flushVoteRewards();
  const { flushPremiumStoreWrites } = await import("../src/premium-store.js");
  await flushPremiumStoreWrites().catch(() => null);
  const { close } = await import("../src/lib/db.js");
  await close().catch(() => null);
});

test("settings: off unless days are set, numbers clamped", () => {
  assert.deepEqual(voteRewardSettings({}), { days: 0, maxDays: 30 });
  assert.deepEqual(voteRewardSettings({ OMNIFM_VOTE_REWARD_DAYS: "1", OMNIFM_VOTE_REWARD_MAX_DAYS: "14" }), { days: 1, maxDays: 14 });
  assert.deepEqual(voteRewardSettings({ OMNIFM_VOTE_REWARD_DAYS: "-3", OMNIFM_VOTE_REWARD_MAX_DAYS: "abc" }), { days: 0, maxDays: 30 });
  assert.deepEqual(voteRewardSettings({ OMNIFM_VOTE_REWARD_DAYS: "500", OMNIFM_VOTE_REWARD_MAX_DAYS: "0" }), { days: 30, maxDays: 1 });
});

test("grant: nothing while off, for invalid votes and for votes older than a day", async () => {
  const user = snowflake();
  assert.equal((await grantVoteReward(vote(user), { now: NOW, settings: { days: 0, maxDays: 10 } })).reason, "disabled");
  assert.equal((await grantVoteReward(vote("abc"), { now: NOW, settings: ON })).reason, "invalid");
  assert.equal((await grantVoteReward(vote(user, { provider: "botsgg" }), { now: NOW, settings: ON })).reason, "invalid");
  assert.equal((await grantVoteReward(vote(user, { at: NOW.getTime() - 25 * HOUR }), { now: NOW, settings: ON })).reason, "too-old");
});

test("grant: once per provider and person within the vote interval", { skip: !hasMongoConfig }, async () => {
  const user = snowflake();
  assert.deepEqual(await grantVoteReward(vote(user), { now: NOW, settings: ON }), { granted: true, days: 2 });
  // The same vote again from the sync, with a slightly different time and key.
  const again = await grantVoteReward(vote(user, { at: NOW.getTime() - 60_000 }), { now: NOW, settings: ON });
  assert.equal(again.reason, "already-rewarded");
  // The other directory is a vote of its own.
  assert.equal((await grantVoteReward(vote(user, { provider: "discordbotlist" }), { now: NOW, settings: ON })).granted, true);
  // The next vote after 12 hours counts, weekend votes twice.
  const later = new Date(NOW.getTime() + 12 * HOUR);
  assert.deepEqual(await grantVoteReward(vote(user, { at: later, weight: 2 }), { now: later, settings: ON }), { granted: true, days: 4 });
  assert.deepEqual(await getVoteRewardBalance(user), { days: 8, earnedDays: 8, redeemedDays: 0 });
});

test("grant: two processes seeing one vote at once credit it once", { skip: !hasMongoConfig }, async () => {
  const user = snowflake();
  const results = await Promise.all(Array.from({ length: 5 }, () => grantVoteReward(vote(user), { now: NOW, settings: ON })));
  assert.equal(results.filter((result) => result.granted).length, 1);
  assert.equal((await getVoteRewardBalance(user)).days, 2);
});

test("grant: the balance stops at maxDays", { skip: !hasMongoConfig }, async () => {
  const user = snowflake();
  for (let i = 0; i < 8; i += 1) {
    const at = new Date(NOW.getTime() - 23 * HOUR + i * 12 * HOUR);
    // eslint-disable-next-line no-await-in-loop -- votes one after the other
    await grantVoteReward(vote(user, { at }), { now: at, settings: ON });
  }
  const balance = await getVoteRewardBalance(user);
  assert.equal(balance.days, 10);
  assert.equal(balance.earnedDays, 16);
});

test("webhook: a new top.gg vote is credited, a repeat is not", { skip: !hasMongoConfig }, async () => {
  const snapshot = { days: process.env.OMNIFM_VOTE_REWARD_DAYS, secret: process.env.TOPGG_WEBHOOK_SECRET };
  process.env.OMNIFM_VOTE_REWARD_DAYS = "1";
  process.env.TOPGG_WEBHOOK_SECRET = "test-webhook-secret";
  try {
    const { handleTopGGWebhook } = await import("../src/services/topgg.js");
    const user = snowflake();
    const body = JSON.stringify({ bot: snowflake(), user, type: "upvote", isWeekend: false });
    const headers = { authorization: "test-webhook-secret" };
    assert.equal(handleTopGGWebhook(headers, body).ok, true);
    await store.flushVoteRewards();
    // A legacy webhook has no vote id: the second delivery is a new key, but not a new reward.
    assert.equal(handleTopGGWebhook(headers, body).ok, true);
    await store.flushVoteRewards();
    assert.equal((await getVoteRewardBalance(user)).days, 1);
  } finally {
    for (const [key, name] of [["days", "OMNIFM_VOTE_REWARD_DAYS"], ["secret", "TOPGG_WEBHOOK_SECRET"]]) {
      if (snapshot[key] === undefined) delete process.env[name];
      else process.env[name] = snapshot[key];
    }
  }
});

test("redeem: the balance becomes a Pro license for the server, extended up to maxDays", { skip: !hasMongoConfig }, async () => {
  const { redeemVoteReward } = await import("../src/premium/vote-rewards.js");
  const { getServerPlan, getServerLicense } = await import("../src/premium/licenses.js");
  const user = snowflake();
  const guild = snowflake();

  assert.equal((await redeemVoteReward(user, guild, { now: NOW, settings: ON })).reason, "no-balance");
  assert.equal((await redeemVoteReward("x", guild, { now: NOW, settings: ON })).reason, "invalid");
  assert.equal((await redeemVoteReward(user, guild, { now: NOW, settings: { days: 0, maxDays: 10 } })).reason, "disabled");

  await grantVoteReward(vote(user), { now: NOW, settings: ON });
  const first = await redeemVoteReward(user, guild, { now: NOW, settings: ON });
  assert.deepEqual(first, { ok: true, days: 2, expiresAt: new Date(NOW.getTime() + 2 * DAY).toISOString(), leftover: 0 });
  assert.equal(getServerPlan(guild), "pro");
  assert.equal(getServerLicense(guild).id, `vote-${guild}`);
  assert.equal(getServerLicense(guild).activatedBy, "vote");
  assert.deepEqual(await getVoteRewardBalance(user), { days: 0, earnedDays: 2, redeemedDays: 2 });

  // More votes: the license runs on from its end, never beyond maxDays from now.
  for (let i = 1; i <= 5; i += 1) {
    const at = new Date(NOW.getTime() + i * 12 * HOUR);
    // eslint-disable-next-line no-await-in-loop -- votes one after the other
    await grantVoteReward(vote(user, { at }), { now: at, settings: ON });
  }
  const later = new Date(NOW.getTime() + 3 * DAY);
  const second = await redeemVoteReward(user, guild, { now: later, settings: ON });
  // The license ended on day 2, so it starts again from now: 10 days possible of the 10 credited.
  assert.equal(second.ok, true);
  assert.equal(second.days, 10);
  assert.equal(second.leftover, 0);
  assert.equal(second.expiresAt, new Date(later.getTime() + 10 * DAY).toISOString());

  // At the limit the days stay in the balance.
  const at = new Date(later.getTime() + HOUR);
  await grantVoteReward(vote(user, { at, provider: "discordbotlist" }), { now: at, settings: ON });
  const third = await redeemVoteReward(user, guild, { now: at, settings: ON });
  assert.equal(third.reason, "at-limit");
  assert.equal((await getVoteRewardBalance(user)).days, 2);

  // A day later one day fits, one goes back.
  const dayLater = new Date(at.getTime() + DAY);
  const fourth = await redeemVoteReward(user, guild, { now: dayLater, settings: ON });
  assert.equal(fourth.ok, true);
  assert.equal(fourth.days, 1);
  assert.equal(fourth.leftover, 1);
  assert.equal((await getVoteRewardBalance(user)).days, 1);
});

test("redeem: a server with a running paid license keeps it and the days stay", { skip: !hasMongoConfig }, async () => {
  const { redeemVoteReward } = await import("../src/premium/vote-rewards.js");
  const { addLicenseForServer, getServerLicense } = await import("../src/premium/licenses.js");
  const user = snowflake();
  const guild = snowflake();
  const paid = addLicenseForServer(guild, "ultimate", 1, "test");
  await grantVoteReward(vote(user), { now: NOW, settings: ON });
  const result = await redeemVoteReward(user, guild, { now: NOW, settings: ON });
  assert.deepEqual(result, { ok: false, reason: "server-licensed", plan: "ultimate" });
  assert.equal(getServerLicense(guild).id, paid.id);
  assert.equal((await getVoteRewardBalance(user)).days, 2);
});

test("/mydata: the balance is shown and deleted", { skip: !hasMongoConfig }, async () => {
  const user = snowflake();
  assert.equal(await store.getVoteRewardsOfUser(user), null);
  await grantVoteReward(vote(user), { now: NOW, settings: ON });
  const data = await store.getVoteRewardsOfUser(user);
  assert.equal(data.days, 2);
  assert.deepEqual(data.lastRewardedVotes, [{ provider: "topgg", votedAt: NOW.toISOString() }]);
  assert.equal(await store.forgetVoteRewardsOfUser(user), 2);
  assert.equal(await store.getVoteRewardsOfUser(user), null);
  assert.deepEqual(await getVoteRewardBalance(user), { days: 0, earnedDays: 0, redeemedDays: 0 });
});

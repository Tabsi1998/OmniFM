// ============================================================
// OmniFM: vote rewards, the balance of Pro days per person (#639)
// ============================================================
// A new vote on top.gg or discordbotlist.com brings the voter
// OMNIFM_VOTE_REWARD_DAYS Pro days (0 = off). The days wait as a balance until
// the person redeems them on a server (src/premium/vote-rewards.js).
//
// Webhook and vote sync may both see one vote, and a legacy top.gg webhook
// carries no vote id, so the same vote can come with two keys. A reward is
// therefore granted at most once per provider and person within
// VOTE_COOLDOWN_MS (both directories allow one vote every 12 hours):
// vote_reward_claims holds the last rewarded vote, and the update that moves
// it forward is the lock. Votes older than MAX_VOTE_AGE_MS bring nothing, so
// a first sync does not pay out the past. MongoDB only: without it there is
// no reward, in both the split and the monolith mode.
import { getDb, isConnected } from "./lib/db.js";
import { log } from "./lib/logging.js";

export const VOTE_REWARD_CLAIMS = "vote_reward_claims";
export const VOTE_REWARD_BALANCES = "vote_reward_balances";
export const VOTE_COOLDOWN_MS = 11 * 3_600_000;
export const MAX_VOTE_AGE_MS = 24 * 3_600_000;
const DAY_MS = 86_400_000;
const PROVIDERS = new Set(["topgg", "discordbotlist"]);

function readInt(raw, fallback, min, max) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** Days per vote (0 = off) and the most days a balance or a vote license may reach. */
export function voteRewardSettings(env = process.env) {
  return {
    days: readInt(env.OMNIFM_VOTE_REWARD_DAYS, 0, 0, 30),
    maxDays: readInt(env.OMNIFM_VOTE_REWARD_MAX_DAYS, 30, 1, 365),
  };
}

function cleanUserId(userId) {
  const id = String(userId || "").trim();
  return /^\d{17,22}$/.test(id) ? id : "";
}

function collections() {
  if (!isConnected() || !getDb()) return null;
  const db = getDb();
  return { claims: db.collection(VOTE_REWARD_CLAIMS), balances: db.collection(VOTE_REWARD_BALANCES) };
}

/**
 * Credits one vote. Returns `{ granted, days }` or `{ granted: false, reason }`
 * (disabled, invalid, too-old, no-database, already-rewarded).
 */
export async function grantVoteReward(vote, { now = new Date(), settings = voteRewardSettings() } = {}) {
  if (!settings.days) return { granted: false, reason: "disabled" };
  const userId = cleanUserId(vote?.userId);
  const provider = String(vote?.provider || "").trim().toLowerCase();
  const votedMs = Date.parse(vote?.votedAt || "");
  if (!userId || !PROVIDERS.has(provider) || !Number.isFinite(votedMs)) return { granted: false, reason: "invalid" };
  const nowMs = now.getTime();
  if (nowMs - votedMs > MAX_VOTE_AGE_MS) return { granted: false, reason: "too-old" };
  const stores = collections();
  if (!stores) return { granted: false, reason: "no-database" };

  const votedAt = new Date(Math.min(votedMs, nowMs));
  try {
    // Matches an older claim or none; a newer claim makes the upsert collide on _id.
    await stores.claims.updateOne(
      { _id: `${provider}:${userId}`, lastVotedAt: { $lte: new Date(votedAt.getTime() - VOTE_COOLDOWN_MS) } },
      { $set: { provider, userId, lastVotedAt: votedAt, updatedAt: now } },
      { upsert: true },
    );
  } catch (err) {
    if (err?.code === 11000) return { granted: false, reason: "already-rewarded" };
    throw err;
  }

  // top.gg counts weekend votes twice.
  const days = settings.days * Math.min(2, Math.max(1, Number.parseInt(String(vote.weight || 1), 10) || 1));
  await stores.balances.updateOne(
    { _id: userId },
    [{
      $set: {
        userId,
        days: { $min: [settings.maxDays, { $add: [{ $ifNull: ["$days", 0] }, days] }] },
        earnedDays: { $add: [{ $ifNull: ["$earnedDays", 0] }, days] },
        redeemedDays: { $ifNull: ["$redeemedDays", 0] },
        updatedAt: now,
      },
    }],
    { upsert: true },
  );
  return { granted: true, days };
}

let pending = Promise.resolve();

/** Credits the votes one after the other, in the background of a webhook or sync. */
export function queueVoteRewards(votes, options = {}) {
  const list = (Array.isArray(votes) ? votes : [votes]).filter(Boolean);
  if (!list.length || !voteRewardSettings().days) return pending;
  pending = pending.then(async () => {
    for (const vote of list) {
      try {
        // eslint-disable-next-line no-await-in-loop -- one vote after the other, the claim decides
        const result = await grantVoteReward(vote, options);
        if (result.granted) log("INFO", `[vote-rewards] ${result.days} Pro-Tag(e) gutgeschrieben (${vote.provider}).`);
      } catch (err) {
        log("ERROR", `[vote-rewards] Gutschrift fehlgeschlagen: ${err?.message || err}`);
      }
    }
  });
  return pending;
}

/** Resolves when every queued credit is written (tests, shutdown). */
export function flushVoteRewards() {
  return pending;
}

/** The balance of one person; zero without an entry or a database. */
export async function getVoteRewardBalance(userId) {
  const id = cleanUserId(userId);
  const stores = collections();
  const empty = { days: 0, earnedDays: 0, redeemedDays: 0 };
  if (!id || !stores) return empty;
  const row = await stores.balances.findOne({ _id: id });
  if (!row) return empty;
  return { days: row.days || 0, earnedDays: row.earnedDays || 0, redeemedDays: row.redeemedDays || 0 };
}

/** Takes the whole balance at once; the number of days taken, 0 when there was none. */
export async function takeVoteRewardBalance(userId, { now = new Date() } = {}) {
  const id = cleanUserId(userId);
  const stores = collections();
  if (!id || !stores) return 0;
  const before = await stores.balances.findOneAndUpdate(
    { _id: id, days: { $gt: 0 } },
    [{ $set: { redeemedDays: { $add: [{ $ifNull: ["$redeemedDays", 0] }, "$days"] }, days: 0, updatedAt: now } }],
    { returnDocument: "before" },
  );
  return before?.days || 0;
}

/** Gives days back that a redemption could not use (the license reached its limit). */
export async function returnVoteRewardDays(userId, days, { now = new Date() } = {}) {
  const id = cleanUserId(userId);
  const stores = collections();
  const back = Math.max(0, Math.floor(Number(days) || 0));
  if (!id || !stores || !back) return;
  await stores.balances.updateOne({ _id: id }, { $inc: { days: back, redeemedDays: -back }, $set: { updatedAt: now } });
}

/** For /mydata (#285): the balance and when each directory last rewarded a vote. */
export async function getVoteRewardsOfUser(userId) {
  const id = cleanUserId(userId);
  const stores = collections();
  if (!id || !stores) return null;
  const [balance, claims] = await Promise.all([
    stores.balances.findOne({ _id: id }),
    stores.claims.find({ userId: id }).toArray(),
  ]);
  if (!balance && !claims.length) return null;
  return {
    days: balance?.days || 0,
    earnedDays: balance?.earnedDays || 0,
    redeemedDays: balance?.redeemedDays || 0,
    lastRewardedVotes: claims.map((claim) => ({ provider: claim.provider, votedAt: claim.lastVotedAt?.toISOString?.() || null })),
  };
}

/** Deletes the balance and the claims of one person (#285); the number of entries. */
export async function forgetVoteRewardsOfUser(userId) {
  const id = cleanUserId(userId);
  const stores = collections();
  if (!id || !stores) return 0;
  const [balance, claims] = await Promise.all([
    stores.balances.deleteOne({ _id: id }),
    stores.claims.deleteMany({ userId: id }),
  ]);
  return (balance.deletedCount || 0) + (claims.deletedCount || 0);
}

export { DAY_MS };

// OmniFM: redeeming vote reward days on a server (#639).
// The days of src/vote-rewards-store.js become a Pro license `vote-<server>`:
// one per server, every redemption extends it, never beyond maxDays from now.
// A server with a running paid license (or a Discord subscription) keeps it;
// the days stay in the balance. When a Discord subscription starts later, it
// remembers the vote license and links it again when it ends (discord-shop.js).
import { getDefaultLanguage } from "../i18n.js";
import { load, save } from "../premium-store.js";
import { getServerLicense, isExpired, linkServerToLicense } from "./licenses.js";
import {
  DAY_MS,
  returnVoteRewardDays,
  takeVoteRewardBalance,
  voteRewardSettings,
} from "../vote-rewards-store.js";

export const VOTE_LICENSE_PREFIX = "vote-";

function cleanSnowflake(value) {
  const id = String(value || "").trim();
  return /^\d{17,22}$/.test(id) ? id : "";
}

/**
 * Returns `{ ok: true, days, expiresAt, leftover }` or `{ ok: false, reason }`:
 * invalid, disabled, server-licensed (plus `plan`), no-balance, at-limit.
 */
export async function redeemVoteReward(userId, guildId, { now = new Date(), settings = voteRewardSettings() } = {}) {
  const user = cleanSnowflake(userId);
  const guild = cleanSnowflake(guildId);
  if (!user || !guild) return { ok: false, reason: "invalid" };
  if (!settings.days) return { ok: false, reason: "disabled" };

  const licenseId = `${VOTE_LICENSE_PREFIX}${guild}`;
  const current = getServerLicense(guild);
  if (current && !current.expired && current.active !== false && current.id !== licenseId) {
    return { ok: false, reason: "server-licensed", plan: current.plan || "pro" };
  }

  const taken = await takeVoteRewardBalance(user, { now });
  if (!taken) return { ok: false, reason: "no-balance" };

  const nowMs = now.getTime();
  const data = load();
  const existing = data.licenses[licenseId];
  const running = existing && existing.active !== false && !isExpired(existing, nowMs);
  const baseMs = running ? Math.max(nowMs, Date.parse(existing.expiresAt)) : nowMs;
  const limitMs = nowMs + settings.maxDays * DAY_MS;
  const used = Math.max(0, Math.min(taken, Math.floor((limitMs - baseMs) / DAY_MS)));
  if (!used) {
    await returnVoteRewardDays(user, taken, { now });
    return { ok: false, reason: "at-limit", expiresAt: new Date(baseMs).toISOString() };
  }

  const nowIso = now.toISOString();
  const expiresAt = new Date(baseMs + used * DAY_MS).toISOString();
  data.licenses[licenseId] = {
    ...(existing || {
      id: licenseId,
      seats: 1,
      billingPeriod: "monthly",
      linkedServerIds: [],
      createdAt: nowIso,
      durationMonths: 0,
      contactEmail: "",
      preferredLanguage: getDefaultLanguage(),
    }),
    plan: "pro",
    active: true,
    activatedBy: "vote",
    note: "Stimm-Belohnung (top.gg, discordbotlist.com)",
    updatedAt: nowIso,
    expiresAt,
  };
  save(data);
  const linked = linkServerToLicense(guild, licenseId);
  if (!linked.ok) {
    const restore = load();
    if (existing) restore.licenses[licenseId] = existing;
    else delete restore.licenses[licenseId];
    save(restore);
    await returnVoteRewardDays(user, taken, { now });
    return { ok: false, reason: "link-failed" };
  }
  if (taken > used) await returnVoteRewardDays(user, taken - used, { now });
  return { ok: true, days: used, expiresAt, leftover: taken - used };
}

// OmniFM: where do new servers drop off? (#527)
// Only sums per day, no profiles: funnel_daily holds one document per UTC day
// ("YYYY-MM-DD") with counters. The one thing that names a server is
// funnel_new_guilds: a server that just added the commander, kept for 24 hours
// (TTL) so its first stream can be counted, then gone.
//
// Stages (owner cockpit): servers added → first stream within 24 h → trial
// months started → paid (Discord shop), of those from a trial; next to them
// servers removed, subscriptions ended and the active servers per week (from
// daily_stats, which the listening stats keep anyway).
import { getDb, isConnected } from "../lib/db.js";

export const FUNNEL_COUNTERS = Object.freeze([
  "guildsJoined",
  "guildsLeft",
  "firstStream24h",
  "trialsStarted",
  "paidStarted",
  "trialsConverted",
  "subscriptionsEnded",
]);
export const FUNNEL_WINDOWS = Object.freeze([7, 30, 90]);
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const FIRST_STREAM_MS = DAY_MS;

/** The UTC day of a moment, as funnel_daily keys it. */
export function funnelDay(at = Date.now()) {
  return new Date(at).toISOString().slice(0, 10);
}

function defaultDatabase() {
  return isConnected() ? getDb() : null;
}

let indexesReady = null;
function ensureIndexes(database) {
  if (!indexesReady) {
    indexesReady = database.collection("funnel_new_guilds")
      .createIndex({ joinedAt: 1 }, { name: "joined_ttl", expireAfterSeconds: FIRST_STREAM_MS / 1000 })
      .catch(() => { indexesReady = null; });
  }
  return indexesReady;
}

/** Adds 1 (or `by`) to one counter of the day. Never throws: a lost count must not stop the bot. */
export async function countFunnel(counter, { at = Date.now(), by = 1, getDatabase = defaultDatabase } = {}) {
  if (!FUNNEL_COUNTERS.includes(counter)) return false;
  try {
    const database = getDatabase();
    if (!database) return false;
    await database.collection("funnel_daily").updateOne(
      { _id: funnelDay(at) },
      { $inc: { [counter]: by } },
      { upsert: true },
    );
    return true;
  } catch {
    return false;
  }
}

/** The commander was added to a server: count it and wait 24 hours for its first stream. */
export async function noteGuildJoined(guildId, { at = Date.now(), getDatabase = defaultDatabase } = {}) {
  const id = String(guildId || "").trim();
  if (!id) return false;
  try {
    const database = getDatabase();
    if (!database) return false;
    await ensureIndexes(database);
    await database.collection("funnel_new_guilds").updateOne(
      { _id: id },
      { $set: { joinedAt: new Date(at) } },
      { upsert: true },
    );
  } catch {
    // The join still counts below.
  }
  return countFunnel("guildsJoined", { at, getDatabase });
}

/** The commander left a server. */
export async function noteGuildLeft(guildId, { at = Date.now(), getDatabase = defaultDatabase } = {}) {
  const id = String(guildId || "").trim();
  if (!id) return false;
  try {
    const database = getDatabase();
    if (database) await database.collection("funnel_new_guilds").deleteOne({ _id: id });
  } catch {
    // Nothing to forget; the TTL clears it anyway.
  }
  return countFunnel("guildsLeft", { at, getDatabase });
}

/** A stream started on a server: its first within 24 hours of the join counts once. */
export async function noteStreamStarted(guildId, { at = Date.now(), getDatabase = defaultDatabase } = {}) {
  const id = String(guildId || "").trim();
  if (!id) return false;
  try {
    const database = getDatabase();
    if (!database) return false;
    const removed = await database.collection("funnel_new_guilds").deleteOne({
      _id: id,
      joinedAt: { $gte: new Date(at - FIRST_STREAM_MS) },
    });
    if (!removed?.deletedCount) return false;
  } catch {
    return false;
  }
  return countFunnel("firstStream24h", { at, getDatabase });
}

function share(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

/** Sums the days of a window, oldest first, with every counter present. */
export function sumFunnelDays(rows, { days, now = Date.now() }) {
  const byDay = new Map((Array.isArray(rows) ? rows : []).map((row) => [String(row?._id || ""), row]));
  const series = [];
  const totals = Object.fromEntries(FUNNEL_COUNTERS.map((key) => [key, 0]));
  for (let index = days - 1; index >= 0; index -= 1) {
    const day = funnelDay(now - index * DAY_MS);
    const row = byDay.get(day) || {};
    const entry = { day };
    for (const key of FUNNEL_COUNTERS) {
      const value = Math.max(0, Number(row[key]) || 0);
      entry[key] = value;
      totals[key] += value;
    }
    series.push(entry);
  }
  return { series, totals };
}

/**
 * Active servers per week: a server counts in a week when daily_stats has a
 * day of it in that week. Weeks end today and go back seven days each.
 * @param {{ _id: string, dates: string[] }[]} rows  one row per server
 */
export function activeServersPerWeek(rows, { days, now = Date.now() }) {
  const weeks = Math.max(1, Math.ceil(days / 7));
  const today = Date.parse(`${funnelDay(now)}T00:00:00.000Z`);
  const buckets = Array.from({ length: weeks }, (_, index) => {
    const end = today + DAY_MS - (weeks - 1 - index) * WEEK_MS;
    return { from: funnelDay(end - WEEK_MS), to: funnelDay(end - DAY_MS), servers: 0 };
  });
  for (const row of Array.isArray(rows) ? rows : []) {
    const seen = new Set();
    for (const date of Array.isArray(row?.dates) ? row.dates : []) {
      const bucket = buckets.findIndex((entry) => date >= entry.from && date <= entry.to);
      if (bucket >= 0) seen.add(bucket);
    }
    for (const bucket of seen) buckets[bucket].servers += 1;
  }
  return buckets;
}

/** The stages of a window as the cockpit shows them, with the shares between them. */
export function funnelStages(totals) {
  return {
    guildsJoined: totals.guildsJoined,
    firstStream24h: totals.firstStream24h,
    trialsStarted: totals.trialsStarted,
    paidStarted: totals.paidStarted,
    trialsConverted: totals.trialsConverted,
    guildsLeft: totals.guildsLeft,
    subscriptionsEnded: totals.subscriptionsEnded,
    firstStreamShare: share(totals.firstStream24h, totals.guildsJoined),
    trialConversionShare: share(totals.trialsConverted, totals.trialsStarted),
  };
}

/** Everything the cockpit shows for 7, 30 or 90 days. */
export async function readFunnel({ days = 30, now = Date.now(), getDatabase = defaultDatabase } = {}) {
  const window = FUNNEL_WINDOWS.includes(Number(days)) ? Number(days) : 30;
  const database = getDatabase();
  if (!database) return { available: false, days: window };
  const from = funnelDay(now - (window - 1) * DAY_MS);
  const weekFrom = funnelDay(now - (Math.ceil(window / 7) * 7 - 1) * DAY_MS);
  const [rows, first, active] = await Promise.all([
    database.collection("funnel_daily").find({ _id: { $gte: from } }).toArray(),
    database.collection("funnel_daily").find({}, { projection: { _id: 1 } }).sort({ _id: 1 }).limit(1).toArray(),
    database.collection("daily_stats").aggregate([
      { $match: { date: { $gte: weekFrom } } },
      { $group: { _id: "$guildId", dates: { $addToSet: "$date" } } },
    ]).toArray(),
  ]);
  const { series, totals } = sumFunnelDays(rows, { days: window, now });
  return {
    available: true,
    days: window,
    since: first[0]?._id || null,
    stages: funnelStages(totals),
    series,
    activeWeeks: activeServersPerWeek(active, { days: window, now }),
  };
}

// ============================================================
// OmniFM: which servers already had the welcome after the invite (#637)
// ============================================================
// One document per server in guild_welcomes: { _id: guildId, sentAt,
// expiresAt? }. While OmniFM is on the server there is no expiresAt; when the
// commander leaves, expiresAt is set to 30 days later (as the server's data,
// #285) and a TTL index deletes the mark then. Invited again before that, the
// mark stays and no second welcome comes.
// On purpose apart from guild_settings: the mark alone is no server data, so
// a server that only got the welcome is not announced as removed (#285).
// Without MongoDB nothing is kept and the welcome comes as before.
import { getDb, isConnected } from "./lib/db.js";
import { SERVER_DATA_RETENTION_DAYS } from "./guild-departures-store.js";

export const GUILD_WELCOMES_COLLECTION = "guild_welcomes";
const DAY_MS = 24 * 60 * 60 * 1000;

function sanitizeId(value) {
  const text = String(value || "").trim();
  return /^\d{17,22}$/.test(text) ? text : "";
}

let indexed = false;
function collection() {
  if (!isConnected() || !getDb()) return null;
  const welcomes = getDb().collection(GUILD_WELCOMES_COLLECTION);
  if (!indexed) {
    indexed = true;
    welcomes.createIndex({ expiresAt: 1 }, { name: "ttl", expireAfterSeconds: 0 }).catch(() => { indexed = false; });
  }
  return welcomes;
}

/**
 * Whether the server already had its welcome. A mark that was waiting to
 * expire stays from now on (OmniFM is back). Without MongoDB, or when the
 * read fails, false: the welcome comes.
 */
export async function recallGuildWelcome(guildId) {
  const gid = sanitizeId(guildId);
  const welcomes = gid ? collection() : null;
  if (!welcomes) return false;
  try {
    const result = await welcomes.updateOne({ _id: gid }, { $unset: { expiresAt: "" } });
    return Boolean(result?.matchedCount);
  } catch {
    return false;
  }
}

/** The welcome was posted on the server. */
export async function markGuildWelcomeSent(guildId, at = new Date()) {
  const gid = sanitizeId(guildId);
  const welcomes = gid ? collection() : null;
  if (!welcomes) return { ok: false, error: "db_unavailable" };
  try {
    await welcomes.updateOne({ _id: gid }, { $set: { sentAt: at }, $unset: { expiresAt: "" } }, { upsert: true });
    return { ok: true };
  } catch {
    return { ok: false, error: "db_write_failed" };
  }
}

/** The commander left the server: the mark goes after the same 30 days as its data. */
export async function expireGuildWelcome(guildId, now = new Date()) {
  const gid = sanitizeId(guildId);
  const welcomes = gid ? collection() : null;
  if (!welcomes) return false;
  try {
    const result = await welcomes.updateOne(
      { _id: gid },
      { $set: { expiresAt: new Date(now.getTime() + SERVER_DATA_RETENTION_DAYS * DAY_MS) } },
    );
    return Boolean(result?.matchedCount);
  } catch {
    return false;
  }
}

/** The server's data is deleted (#285): the mark goes with it. */
export async function deleteGuildWelcome(guildId) {
  const gid = sanitizeId(guildId);
  const welcomes = gid ? collection() : null;
  if (!welcomes) return 0;
  const result = await welcomes.deleteOne({ _id: gid }).catch(() => null);
  return result?.deletedCount || 0;
}

// OmniFM: the owner's weekly usage report (#638).
// One completed calendar week (Monday to Monday in UTC, like the charts)
// against the week before, read only from what OmniFM keeps anyway:
//   servers     funnel_daily (added, removed), daily_stats (active), runtime_health (now)
//   listening   daily_stats (listening time of people, sessions)
//   stations    listening_sessions, only stations of the public catalogue
//   premium     the license store (active licenses per plan, trials apart), funnel_daily (trials, subscriptions)
// Only sums leave this file: no server, no person, no ID, no own stream of a server.
import { getDb, isConnected } from "../lib/db.js";
import { STATION_CHART_SIZE, chartWeek, rankStations } from "../lib/charts.js";
import { liveRuntimeTotals, readRuntimeHealthFresh } from "../lib/owner-monitoring.js";
import { LICENSE_TIER_NAMES, isLicenseExpired, licenseRows } from "../lib/owner-licenses.js";
import { reloadPremiumStore } from "../premium-store.js";
import { FUNNEL_COUNTERS } from "./funnel-metrics.js";
import { publicCatalog, stationRows } from "./charts.js";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
export const REPORT_STATIONS = 5;

function defaultDatabase() {
  return isConnected() ? getDb() : null;
}

async function defaultLicenses() {
  return reloadPremiumStore();
}

/** The report week: `weeksBack` 1 is the last completed one; `from`/`to` are its first and last day. */
export function reportWeekDays(now = Date.now(), weeksBack = 1) {
  const week = chartWeek(now, weeksBack);
  return {
    id: week.id,
    from: week.start.slice(0, 10),
    to: new Date(Date.parse(week.end) - DAY_MS).toISOString().slice(0, 10),
    start: week.start,
    end: week.end,
  };
}

/** Sums the funnel counters of the days in the week. */
export function sumWeekFunnel(rows, week) {
  const totals = Object.fromEntries(FUNNEL_COUNTERS.map((key) => [key, 0]));
  for (const row of Array.isArray(rows) ? rows : []) {
    const day = String(row?._id || "");
    if (day < week.from || day > week.to) continue;
    for (const key of FUNNEL_COUNTERS) totals[key] += Math.max(0, Number(row[key]) || 0);
  }
  return totals;
}

const isTrial = (license) => license?.activatedBy === "trial";

/**
 * Active licenses, the servers linked to them and the seats, in total and per
 * plan, from the license store (`data.licenses`). A running trial month is a
 * real Pro license (payment-trial.js) but no customer who pays, so it counts
 * under `trials` and not under the plans. `trialsEnded`: trials whose month
 * ran out in the week without a subscription that followed them.
 */
export function premiumUsage(data, week = null, now = Date.now()) {
  const usage = { licenses: 0, servers: 0, seats: 0, byPlan: {}, trials: { licenses: 0, servers: 0 }, trialsEnded: 0 };
  const licenses = data && typeof data === "object" && data.licenses && typeof data.licenses === "object" ? data.licenses : {};
  const entries = Object.entries(licenses).filter(([, license]) => license && typeof license === "object");
  const followed = new Set(entries.map(([, license]) => String(license.previousLicenseId || "")).filter(Boolean));
  const rows = new Map(licenseRows({ licenses: Object.fromEntries(entries) }, now).map((row) => [row.id, row]));
  for (const [key, license] of entries) {
    const row = rows.get(String(license.id || key));
    if (!row) continue;
    if (isTrial(license) && week) {
      const endsAt = Date.parse(String(license.expiresAt || ""));
      const ended = endsAt >= Date.parse(week.start) && endsAt < Date.parse(week.end) && isLicenseExpired(license, now);
      if (ended && !followed.has(String(key)) && !followed.has(String(license.id || ""))) usage.trialsEnded += 1;
    }
    const plan = String(row.plan || "free");
    if (!row.active || row.expired || plan === "free") continue;
    const servers = Math.max(0, Number(row.seatsUsed) || 0);
    const seats = Math.max(0, Number(row.seats) || 0);
    if (isTrial(license)) {
      usage.trials.licenses += 1;
      usage.trials.servers += servers;
      continue;
    }
    const entry = usage.byPlan[plan] || (usage.byPlan[plan] = { licenses: 0, servers: 0, seats: 0 });
    entry.licenses += 1;
    entry.servers += servers;
    entry.seats += seats;
    usage.licenses += 1;
    usage.servers += servers;
    usage.seats += seats;
  }
  return usage;
}

/** Listening time, sessions and active servers of a week from daily_stats. */
async function listeningOf(db, week) {
  const [row] = await db.collection("daily_stats").aggregate([
    { $match: { date: { $gte: week.from, $lte: week.to } } },
    {
      $group: {
        _id: null,
        listeningMs: { $sum: { $ifNull: ["$totalListeningMs", 0] } },
        sessions: { $sum: { $ifNull: ["$totalSessions", 0] } },
        guilds: {
          $addToSet: {
            $cond: [{ $or: [{ $gt: ["$totalStarts", 0] }, { $gt: ["$totalListeningMs", 0] }, { $gt: ["$totalSessions", 0] }] }, "$guildId", "$$REMOVE"],
          },
        },
      },
    },
    { $project: { _id: 0, listeningMs: 1, sessions: 1, servers: { $size: "$guilds" } } },
  ]).toArray();
  return {
    hours: Math.round((Math.max(0, Number(row?.listeningMs) || 0) / HOUR_MS) * 10) / 10,
    sessions: Math.max(0, Number(row?.sessions) || 0),
    servers: Math.max(0, Number(row?.servers) || 0),
  };
}

/** Everything the report shows, or `{ available: false }` without MongoDB. */
export async function readUsageReport({
  now = Date.now(),
  getDatabase = defaultDatabase,
  loadLicenses = defaultLicenses,
  catalog = null,
} = {}) {
  const db = getDatabase();
  if (!db) return { available: false };
  const week = reportWeekDays(now, 1);
  const before = reportWeekDays(now, 2);
  const stations = catalog || publicCatalog();
  const stationQuery = { minServers: 1, stationKeys: Object.keys(stations) };
  const [funnelRows, current, previous, stationWeek, stationBefore, health, licenses] = await Promise.all([
    db.collection("funnel_daily").find({ _id: { $gte: week.from, $lte: week.to } }).toArray(),
    listeningOf(db, week),
    listeningOf(db, before),
    stationRows(db, week, stationQuery),
    stationRows(db, before, stationQuery),
    readRuntimeHealthFresh(db, { now }),
    loadLicenses(),
  ]);
  const funnel = sumWeekFunnel(funnelRows, week);
  const live = liveRuntimeTotals(health);
  // Both weeks ranked in full (stationRows holds at most 30 rows), so a station
  // that was 8th the week before shows as "up" and only one missing then as "new".
  const topStations = rankStations(stationWeek, stationBefore, stations, { minServers: 1, size: STATION_CHART_SIZE * 3 })
    .slice(0, REPORT_STATIONS)
    .map(({ rank, key, name, hours, servers, movement }) => ({ rank, key, name, hours, servers, movement }));
  return {
    available: true,
    generatedAt: new Date(now).toISOString(),
    week: { id: week.id, from: week.from, to: week.to },
    servers: {
      joined: funnel.guildsJoined,
      left: funnel.guildsLeft,
      net: funnel.guildsJoined - funnel.guildsLeft,
      active: current.servers,
      activeBefore: previous.servers,
      total: live.servers,
      live: live.live,
    },
    listening: { hours: current.hours, hoursBefore: previous.hours, sessions: current.sessions, sessionsBefore: previous.sessions },
    topStations,
    premium: {
      ...premiumUsage(licenses, week, now),
      trialsStarted: funnel.trialsStarted,
      paidStarted: funnel.paidStarted,
      trialsConverted: funnel.trialsConverted,
      subscriptionsEnded: funnel.subscriptionsEnded,
    },
  };
}

const number = (value) => new Intl.NumberFormat("de-AT", { maximumFractionDigits: 1 }).format(value);
const signed = (value) => (value > 0 ? `+${number(value)}` : value < 0 ? `−${number(-value)}` : "±0");
const day = (iso) => iso.split("-").reverse().join(".");
const MOVEMENT = { up: "↑", down: "↓", same: "=", new: "neu" };

/** "(+15 %)" against the week before, nothing when there is no week before to compare with. */
function change(value, before) {
  if (!(before > 0)) return "";
  return ` (${signed(Math.round(((value - before) / before) * 100))} %)`;
}

/** The report as plain German text for the owner (a webhook, a mail, the console). */
export function formatUsageReport(report) {
  if (!report?.available) return "Der Nutzungsbericht braucht MongoDB.";
  const { week, servers, listening, topStations, premium } = report;
  const [year, weekNumber] = String(week.id).split("-W");
  const lines = [
    `OmniFM – Nutzungsbericht KW ${Number(weekNumber)}/${year} (${day(week.from)} – ${day(week.to)})`,
    "",
    "Server",
    `Neu: ${servers.joined} · Entfernt: ${servers.left} · Netto: ${signed(servers.net)}`,
    `Aktiv: ${servers.active} (${signed(servers.active - servers.activeBefore)} zur Vorwoche)`,
    `Gesamt jetzt: ${servers.live ? servers.total : "– (kein Bot meldet sich)"}`,
    "",
    "Hören",
    `Hörstunden: ${number(listening.hours)}${change(listening.hours, listening.hoursBefore)}`,
    `Sitzungen: ${listening.sessions}${change(listening.sessions, listening.sessionsBefore)}`,
    "",
    "Beliebteste Sender",
    ...(topStations.length
      ? topStations.map((row) => `${row.rank}. ${row.name} – ${number(row.hours)} h auf ${row.servers} ${row.servers === 1 ? "Server" : "Servern"} ${MOVEMENT[row.movement] || ""}`.trimEnd())
      : ["Kein Sender mit mindestens einer Hörstunde."]),
    "",
    "Premium",
    ...(premium.licenses
      ? Object.entries(premium.byPlan).map(([plan, entry]) => `${LICENSE_TIER_NAMES[plan] || plan}: ${entry.licenses} ${entry.licenses === 1 ? "Lizenz" : "Lizenzen"}, ${entry.servers} Server`)
      : ["Keine aktive Lizenz (ohne Probemonate)."]),
    `Probemonate laufend: ${premium.trials.licenses} (${premium.trials.servers} Server)`,
    `Probemonate gestartet: ${premium.trialsStarted} · ausgelaufen ohne Abo: ${premium.trialsEnded}`,
    `Abos neu: ${premium.paidStarted} (davon aus Probe: ${premium.trialsConverted}) · Abos beendet: ${premium.subscriptionsEnded}`,
  ];
  return lines.join("\n");
}

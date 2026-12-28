import test, { after } from "node:test";
import assert from "node:assert/strict";
import { MongoClient } from "mongodb";
import {
  activeServersPerWeek,
  countFunnel,
  funnelDay,
  funnelStages,
  noteGuildJoined,
  noteGuildLeft,
  noteStreamStarted,
  readFunnel,
  sumFunnelDays,
} from "../src/services/funnel-metrics.js";
import { createOwnerFunnelRoutesHandler } from "../src/api/routes/owner-funnel-routes.js";
import { activeWeekBars, funnelLosses, funnelRows, funnelSinceText } from "../frontend/src/lib/ownerFunnel.js";

// #527: where do new servers drop off? Sums per day, nothing about a person.
const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-08T12:00:00.000Z");
const hasMongoConfig = Boolean(String(process.env.MONGO_URL || "").trim());
let client = null;
let database = null;

after(async () => {
  if (database) await database.dropDatabase().catch(() => null);
  if (client) await client.close().catch(() => null);
});

test("days are UTC days; the window sums every counter and fills missing days with zero", () => {
  assert.equal(funnelDay(Date.parse("2026-12-08T23:30:00.000Z")), "2026-12-08");
  const rows = [
    { _id: "2026-12-08", guildsJoined: 3, firstStream24h: 2 },
    { _id: "2026-12-02", guildsJoined: 1, trialsStarted: 1 },
    { _id: "2026-11-01", guildsJoined: 50 },
  ];
  const { series, totals } = sumFunnelDays(rows, { days: 7, now: NOW });
  assert.equal(series.length, 7);
  assert.equal(series[0].day, "2026-12-02");
  assert.equal(series[6].day, "2026-12-08");
  assert.equal(series[3].guildsJoined, 0);
  assert.equal(totals.guildsJoined, 4, "the day outside the window does not count");
  assert.equal(totals.firstStream24h, 2);
  assert.equal(totals.trialsStarted, 1);
  assert.equal(totals.paidStarted, 0);
});

test("the stages carry the shares: first stream of the servers added, converted of the trials", () => {
  const stages = funnelStages({ guildsJoined: 8, guildsLeft: 1, firstStream24h: 6, trialsStarted: 3, paidStarted: 2, trialsConverted: 1, subscriptionsEnded: 0 });
  assert.equal(stages.firstStreamShare, 75);
  assert.equal(stages.trialConversionShare, 33.3);
  assert.equal(funnelStages({ guildsJoined: 0, firstStream24h: 0, trialsStarted: 0, trialsConverted: 0 }).firstStreamShare, null);
});

test("active servers per week: a server counts once per week it played, weeks end today", () => {
  const weeks = activeServersPerWeek([
    { _id: "a", dates: ["2026-12-08", "2026-12-07", "2026-11-30"] },
    { _id: "b", dates: ["2026-12-01"] },
    { _id: "c", dates: ["2026-11-20"] },
  ], { days: 14, now: NOW });
  assert.deepEqual(weeks, [
    { from: "2026-11-25", to: "2026-12-01", servers: 2 },
    { from: "2026-12-02", to: "2026-12-08", servers: 1 },
  ]);
  assert.equal(activeServersPerWeek([], { days: 90, now: NOW }).length, 13);
});

test("the cockpit rows: widths against the widest stage, shares only where a stage has a base", () => {
  const rows = funnelRows({ guildsJoined: 10, firstStream24h: 5, trialsStarted: 2, paidStarted: 1, trialsConverted: 1 });
  assert.deepEqual(rows.map((row) => [row.key, row.width, row.share]), [
    ["guildsJoined", 100, ""],
    ["firstStream24h", 50, "50 %"],
    ["trialsStarted", 20, ""],
    ["paidStarted", 10, ""],
    ["trialsConverted", 10, "50 %"],
  ]);
  assert.equal(funnelRows({})[1].share, "", "no share of nothing");
  assert.equal(funnelLosses({ guildsLeft: 1, subscriptionsEnded: 2 }), "1 Server hat OmniFM entfernt · 2 Abos sind ausgelaufen");
  assert.deepEqual(activeWeekBars([{ from: "2026-12-02", to: "2026-12-08", servers: 4 }, { servers: 0 }]).map((bar) => bar.height), [100, 4]);
  assert.equal(funnelSinceText("2026-12-01"), "Gezählt seit 01.12.2026");
  assert.equal(funnelSinceText(null), "Noch nichts gezählt.");
});

test("without MongoDB nothing is counted and nothing throws", async () => {
  assert.equal(await countFunnel("guildsJoined", { getDatabase: () => null }), false);
  assert.equal(await noteGuildJoined("1", { getDatabase: () => null }), false);
  assert.equal(await noteStreamStarted("1", { getDatabase: () => { throw new Error("down"); } }), false);
  assert.equal(await countFunnel("unknownCounter", { getDatabase: () => { throw new Error("never asked"); } }), false);
  assert.deepEqual(await readFunnel({ getDatabase: () => null, days: 7 }), { available: false, days: 7 });
});

test("the route: owner roles only, GET only, the window from ?days", async () => {
  const calls = [];
  const handler = createOwnerFunnelRoutesHandler({
    read: async (options) => { calls.push(options); return { available: true, days: options.days }; },
    resolveIdentity: async (req) => (req.headers.owner ? { role: "support" } : null),
  });
  const respond = () => {
    const res = { statusCode: 0, body: "", headers: {}, setHeader(name, value) { this.headers[name] = value; }, writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); }, end(body) { this.body = String(body || ""); } };
    return res;
  };
  const call = async (method, url, headers = {}) => {
    const res = respond();
    const handled = await handler({ req: { method, headers }, res, requestUrl: new URL(url, "http://localhost") });
    return { handled, res };
  };
  assert.equal((await call("GET", "/api/owner/status")).handled, false);
  assert.equal((await call("GET", "/api/owner/funnel")).res.statusCode, 401);
  assert.equal((await call("POST", "/api/owner/funnel", { owner: "1" })).res.statusCode, 405);
  const ok = await call("GET", "/api/owner/funnel?days=90", { owner: "1" });
  assert.equal(ok.res.statusCode, 200);
  assert.deepEqual(calls, [{ days: 90 }]);
});

test("counted in MongoDB: join, first stream within 24 h once, leave, and the 30-day window", { skip: !hasMongoConfig }, async () => {
  client = new MongoClient(process.env.MONGO_URL);
  await client.connect();
  database = client.db(`omnifm_funnel_test_${process.pid}`);
  const getDatabase = () => database;
  const quick = "400000000000000001";
  const slow = "400000000000000002";
  const leaver = "400000000000000003";

  await noteGuildJoined(quick, { at: NOW - 2 * HOUR, getDatabase });
  await noteGuildJoined(slow, { at: NOW - 30 * HOUR, getDatabase });
  await noteGuildJoined(leaver, { at: NOW - HOUR, getDatabase });
  assert.equal(await noteStreamStarted(quick, { at: NOW, getDatabase }), true);
  assert.equal(await noteStreamStarted(quick, { at: NOW + HOUR, getDatabase }), false, "only the first stream counts");
  assert.equal(await noteStreamStarted(slow, { at: NOW, getDatabase }), false, "later than 24 h");
  await noteGuildLeft(leaver, { at: NOW, getDatabase });
  assert.equal(await noteStreamStarted(leaver, { at: NOW, getDatabase }), false, "gone again");
  await countFunnel("trialsStarted", { at: NOW - 40 * DAY, getDatabase });
  await database.collection("daily_stats").insertMany([
    { guildId: quick, date: "2026-12-08" },
    { guildId: slow, date: "2026-12-01" },
  ]);

  const funnel = await readFunnel({ days: 30, now: NOW, getDatabase });
  assert.equal(funnel.available, true);
  assert.equal(funnel.days, 30);
  assert.equal(funnel.since, funnelDay(NOW - 40 * DAY));
  assert.equal(funnel.stages.guildsJoined, 3);
  assert.equal(funnel.stages.firstStream24h, 1);
  assert.equal(funnel.stages.guildsLeft, 1);
  assert.equal(funnel.stages.trialsStarted, 0, "40 days ago is outside the window");
  assert.equal(funnel.series.length, 30);
  assert.equal(funnel.activeWeeks.length, 5);
  assert.equal(funnel.activeWeeks.at(-1).servers, 1);
  assert.equal(funnel.activeWeeks.at(-2).servers, 1);
  // Nothing in the answer names a server.
  for (const guildId of [quick, slow, leaver]) assert.equal(JSON.stringify(funnel).includes(guildId), false);
  assert.equal((await readFunnel({ days: 12, now: NOW, getDatabase })).days, 30, "only 7, 30 or 90 days");
});

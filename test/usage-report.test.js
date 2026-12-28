import test, { after } from "node:test";
import assert from "node:assert/strict";
import { MongoClient } from "mongodb";
import {
  formatUsageReport,
  premiumUsage,
  readUsageReport,
  reportWeekDays,
  sumWeekFunnel,
} from "../src/services/usage-report.js";
import { createOwnerUsageReportRoutesHandler } from "../src/api/routes/owner-usage-report-routes.js";

// #638: the owner's weekly usage report, sums only, no server and no person.
const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-15T09:00:00.000Z"); // a Tuesday: the last week is 07.12. to 13.12.
const hasMongoConfig = Boolean(String(process.env.MONGO_URL || "").trim());
let client = null;
let database = null;

after(async () => {
  if (database) await database.dropDatabase().catch(() => null);
  if (client) await client.close().catch(() => null);
});

test("the week is the last completed calendar week, Monday to Sunday in UTC", () => {
  assert.deepEqual(reportWeekDays(NOW), {
    id: "2026-W50",
    from: "2026-12-07",
    to: "2026-12-13",
    start: "2026-12-07T00:00:00.000Z",
    end: "2026-12-14T00:00:00.000Z",
  });
  assert.equal(reportWeekDays(NOW, 2).from, "2026-11-30");
});

test("the funnel days of the week add up, days outside it do not count", () => {
  const totals = sumWeekFunnel([
    { _id: "2026-12-07", guildsJoined: 3, guildsLeft: 1, trialsStarted: 1 },
    { _id: "2026-12-13", guildsJoined: 2, paidStarted: 1, subscriptionsEnded: 1 },
    { _id: "2026-12-14", guildsJoined: 40 },
    { _id: "2026-12-06", guildsLeft: 9 },
  ], reportWeekDays(NOW));
  assert.equal(totals.guildsJoined, 5);
  assert.equal(totals.guildsLeft, 1);
  assert.equal(totals.trialsStarted, 1);
  assert.equal(totals.paidStarted, 1);
  assert.equal(totals.subscriptionsEnded, 1);
  assert.equal(totals.trialsConverted, 0);
});

test("premium: active licenses, servers and seats per plan; expired and inactive ones do not count", () => {
  const usage = premiumUsage([
    { plan: "pro", active: true, seats: 2, seatsUsed: 1 },
    { plan: "pro", active: true, seats: 1, seatsUsed: 1 },
    { plan: "ultimate", active: true, seats: 5, seatsUsed: 3 },
    { plan: "ultimate", active: false, expired: true, seats: 5, seatsUsed: 5 },
    { plan: "free", active: true, seats: 1, seatsUsed: 1 },
  ]);
  assert.deepEqual(usage, {
    licenses: 3,
    servers: 5,
    seats: 8,
    byPlan: {
      pro: { licenses: 2, servers: 2, seats: 3 },
      ultimate: { licenses: 1, servers: 3, seats: 5 },
    },
  });
});

const SAMPLE = {
  available: true,
  week: { id: "2026-W50", from: "2026-12-07", to: "2026-12-13" },
  servers: { joined: 5, left: 1, net: 4, active: 12, activeBefore: 10, total: 120, live: true },
  listening: { hours: 345.6, hoursBefore: 300, sessions: 80, sessionsBefore: 90 },
  topStations: [
    { rank: 1, key: "one", name: "Station One", hours: 120.5, servers: 7, movement: "up" },
    { rank: 2, key: "two", name: "Station Two", hours: 80, servers: 4, movement: "new" },
  ],
  premium: {
    licenses: 3, servers: 5, seats: 8,
    byPlan: { pro: { licenses: 2, servers: 2, seats: 3 }, ultimate: { licenses: 1, servers: 3, seats: 5 } },
    trialsStarted: 2, paidStarted: 1, trialsConverted: 1, subscriptionsEnded: 0,
  },
};

test("the text: every section, changes against the week before, nothing that names a server", () => {
  const text = formatUsageReport(SAMPLE);
  assert.match(text, /KW 50\/2026 \(07\.12\.2026 – 13\.12\.2026\)/);
  assert.match(text, /Neu: 5 · Entfernt: 1 · Netto: \+4/);
  assert.match(text, /Aktiv: 12 \(\+2 zur Vorwoche\)/);
  assert.match(text, /Gesamt jetzt: 120/);
  assert.match(text, /Hörstunden: 345,6 \(\+15 %\)/);
  assert.match(text, /Sitzungen: 80 \(−11 %\)/);
  assert.match(text, /1\. Station One – 120,5 h auf 7 Servern ↑/);
  assert.match(text, /2\. Station Two – 80 h auf 4 Servern neu/);
  assert.match(text, /Pro: 2 Lizenzen, 2 Server/);
  assert.match(text, /Ultimate: 1 Lizenz, 3 Server/);
  assert.match(text, /Probemonate gestartet: 2 · Abos neu: 1 \(davon aus Probe: 1\) · Abos beendet: 0/);
  assert.doesNotMatch(text, /\d{17,20}/, "no Discord ID");
});

test("the text without data: no division by zero, no stations, no live number", () => {
  const text = formatUsageReport({
    ...SAMPLE,
    servers: { joined: 0, left: 0, net: 0, active: 0, activeBefore: 0, total: 0, live: false },
    listening: { hours: 0, hoursBefore: 0, sessions: 0, sessionsBefore: 0 },
    topStations: [],
    premium: { licenses: 0, servers: 0, seats: 0, byPlan: {}, trialsStarted: 0, paidStarted: 0, trialsConverted: 0, subscriptionsEnded: 0 },
  });
  assert.match(text, /Hörstunden: 0$/m);
  assert.match(text, /Gesamt jetzt: – \(kein Bot meldet sich\)/);
  assert.match(text, /Kein Sender mit mindestens einer Hörstunde\./);
  assert.match(text, /Keine aktive Lizenz\./);
  assert.equal(formatUsageReport({ available: false }), "Der Nutzungsbericht braucht MongoDB.");
});

test("without MongoDB the report says so and nothing throws", async () => {
  assert.deepEqual(await readUsageReport({ getDatabase: () => null, now: NOW }), { available: false });
});

test("the route: owner roles only, GET only, JSON or text", async () => {
  const handler = createOwnerUsageReportRoutesHandler({
    read: async () => SAMPLE,
    resolveIdentity: async (req) => (req.headers.owner ? { role: "support" } : null),
  });
  const call = async (method, url, headers = {}) => {
    const res = { statusCode: 0, body: "", headers: {}, setHeader(name, value) { this.headers[name] = value; }, writeHead(status, head) { this.statusCode = status; Object.assign(this.headers, head || {}); }, end(body) { this.body = String(body || ""); } };
    const handled = await handler({ req: { method, headers }, res, requestUrl: new URL(url, "http://localhost") });
    return { handled, res };
  };
  assert.equal((await call("GET", "/api/owner/funnel")).handled, false);
  assert.equal((await call("GET", "/api/owner/usage-report")).res.statusCode, 401);
  assert.equal((await call("POST", "/api/owner/usage-report", { owner: "1" })).res.statusCode, 405);
  const json = await call("GET", "/api/owner/usage-report", { owner: "1" });
  assert.equal(json.res.statusCode, 200);
  assert.equal(JSON.parse(json.res.body).week.id, "2026-W50");
  const text = await call("GET", "/api/owner/usage-report?format=text", { owner: "1" });
  assert.equal(text.res.statusCode, 200);
  assert.match(String(text.res.headers["Content-Type"]), /text\/plain/);
  assert.match(text.res.body, /Station One/);

  const down = createOwnerUsageReportRoutesHandler({ read: async () => ({ available: false }), resolveIdentity: async () => ({ role: "owner" }) });
  const res = { statusCode: 0, body: "", headers: {}, setHeader() {}, writeHead(status) { this.statusCode = status; }, end(body) { this.body = String(body || ""); } };
  await down({ req: { method: "GET", headers: {} }, res, requestUrl: new URL("/api/owner/usage-report", "http://localhost") });
  assert.equal(res.statusCode, 503);
});

test("read from MongoDB: servers, listening hours, top stations of the catalogue, premium", { skip: !hasMongoConfig }, async () => {
  client = new MongoClient(process.env.MONGO_URL);
  await client.connect();
  database = client.db(`omnifm_usage_report_test_${process.pid}`);
  await database.collection("funnel_daily").insertMany([
    { _id: "2026-12-08", guildsJoined: 2, guildsLeft: 1, trialsStarted: 1 },
    { _id: "2026-12-01", guildsJoined: 7 },
  ]);
  await database.collection("daily_stats").insertMany([
    { guildId: "a", date: "2026-12-07", totalListeningMs: 2 * HOUR, totalSessions: 2, totalStarts: 2 },
    { guildId: "a", date: "2026-12-10", totalListeningMs: HOUR, totalSessions: 1, totalStarts: 1 },
    { guildId: "b", date: "2026-12-13", totalListeningMs: 3 * HOUR, totalSessions: 1, totalStarts: 1 },
    { guildId: "c", date: "2026-12-14", totalListeningMs: 50 * HOUR, totalSessions: 9, totalStarts: 9 },
    { guildId: "a", date: "2026-12-02", totalListeningMs: 4 * HOUR, totalSessions: 3, totalStarts: 3 },
  ]);
  const session = (guildId, stationKey, hours, day) => ({
    guildId,
    stationKey,
    startedAt: new Date(`${day}T10:00:00.000Z`),
    endedAt: new Date(Date.parse(`${day}T10:00:00.000Z`) + hours * HOUR),
    humanListeningMs: hours * HOUR,
  });
  await database.collection("listening_sessions").insertMany([
    session("a", "one", 3, "2026-12-08"),
    session("b", "one", 1, "2026-12-09"),
    session("a", "two", 2, "2026-12-10"),
    session("b", "custom-own", 9, "2026-12-10"),
    session("c", "two", 20, "2026-12-14"),
    // More own streams with more listening than the catalogue's row limit (30) holds.
    ...Array.from({ length: 35 }, (_, index) => session(`own-${index}`, `custom-${index}`, 10, "2026-12-11")),
  ]);
  await database.collection("runtime_health").insertOne({ _id: "latest", at: new Date(NOW).toISOString(), nodes: [{ status: "online", guildIds: ["a", "b", "c"] }] });

  const report = await readUsageReport({
    now: NOW,
    getDatabase: () => database,
    loadLicenses: async () => [{ plan: "pro", active: true, seats: 1, seatsUsed: 1 }],
    catalog: { one: { name: "Station One" }, two: { name: "Station Two" } },
  });
  assert.equal(report.available, true);
  assert.equal(report.week.id, "2026-W50");
  assert.deepEqual(report.servers, { joined: 2, left: 1, net: 1, active: 2, activeBefore: 1, total: 3, live: true });
  assert.deepEqual(report.listening, { hours: 6, hoursBefore: 4, sessions: 4, sessionsBefore: 3 });
  assert.deepEqual(report.topStations.map((row) => [row.name, row.hours, row.servers]), [
    ["Station One", 4, 2],
    ["Station Two", 2, 1],
  ], "only catalogue stations, only the week");
  assert.equal(report.premium.licenses, 1);
  assert.equal(report.premium.trialsStarted, 1);
  assert.doesNotMatch(JSON.stringify(report), /"guildId"|custom-own/);
});

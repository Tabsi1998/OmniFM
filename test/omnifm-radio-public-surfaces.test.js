import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// #596: once OmniFM Radio is public (OMNIFM_RADIO_PUBLIC=1) it appears like
// any catalog station in the charts, the website's logos, the share pages and
// the plan texts; while it is private none of them names it.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "omnifm-radio-public-"));
process.env.OMNIFM_RUNTIME_DATA_DIR = dataDir;
process.env.LOGS_DIR = path.join(dataDir, "logs");
process.env.NOW_PLAYING_RECOGNITION_ENABLED = "0";
process.env.OMNIFM_RADIO_TEST_GUILD_IDS = "111111111111111111";
process.env.OMNIFM_RADIO_PUBLIC = "0";
process.env.WEBSITE_URL = "https://omnifm.example.test";
process.env.PUBLIC_WEB_URL = "https://omnifm.example.test";
for (const name of ["OMNIFM_RADIO_ENABLED", "OMNIFM_RADIO_STATION_KEY", "OMNIFM_RADIO_STREAM_URL", "OMNIFM_RADIO_BASE_URL", "OMNIFM_RADIO_STATION"]) {
  delete process.env[name];
}

fs.writeFileSync(path.join(dataDir, "stations.json"), JSON.stringify({
  defaultStationKey: "ultimateonly",
  stations: {
    groove: { name: "Groove Salad", url: "https://radio.example.test/groove.mp3", tier: "free", genre: "Ambient", logo: "https://logos.example.test/groove.png" },
    jazzpro: { name: "Jazz Pro", url: "https://radio.example.test/jazz.mp3", tier: "pro", genre: "Jazz" },
    ultimateonly: { name: "Ultimate Only", url: "https://radio.example.test/u.mp3", tier: "ultimate", genre: "Pop" },
  },
}));

const { loadStations } = await import("../src/stations-store.js");
const { buildPublicStationCatalog, getPublicStationEntries, publicStationMap } = await import("../src/lib/public-stations.js");
const { createImageRoutesHandler } = await import("../src/api/routes/image-routes.js");
const { createShareRoutesHandler } = await import("../src/api/routes/share-routes.js");
const { catalogPlanContext } = await import("../src/bot/plan-texts.js");
const { fetchCardImage } = await import("../src/lib/share-card.js");
const { getOmnifmRadioConfig } = await import("../src/services/omnifm-radio-config.js");

function withEnv(patch, fn) {
  const before = Object.fromEntries(Object.keys(patch).map((name) => [name, process.env[name]]));
  Object.assign(process.env, patch);
  const restore = () => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  return Promise.resolve().then(fn).finally(restore);
}

const isPublic = (patch) => (fn) => withEnv({ OMNIFM_RADIO_PUBLIC: patch }, fn);
const publicRadio = isPublic("1");
const privateRadio = isPublic("0");

function fakeResponse() {
  const res = { status: 0, headers: {}, body: undefined };
  res.writeHead = (status, headers = {}) => { res.status = status; res.headers = headers; };
  res.end = (body) => { res.body = body; };
  return res;
}

async function call(handler, pathname) {
  const res = fakeResponse();
  const requestUrl = new URL(`https://omnifm.example.test${pathname}`);
  await handler({ req: { method: "GET", headers: {} }, res, requestUrl, runtimes: [] });
  return res;
}

const radioKey = () => getOmnifmRadioConfig().stationKey;

test("the public catalogue names OmniFM Radio only once it is public", async () => {
  await privateRadio(() => {
    const keys = getPublicStationEntries(publicStationMap(loadStations().stations)).map(([key]) => key);
    assert.deepEqual(keys.sort(), ["groove", "jazzpro"]);
  });
  await publicRadio(() => {
    const keys = getPublicStationEntries(publicStationMap(loadStations().stations)).map(([key]) => key);
    assert.ok(keys.includes(radioKey()), keys.join(","));
  });
});

test("first in the website's list, but never its default station", () => publicRadio(() => {
  const catalog = buildPublicStationCatalog(loadStations());
  assert.equal(catalog.stations[0].key, radioKey());
  // The stored default is Ultimate only, so the website picks the first public one: not the radio.
  assert.equal(catalog.defaultStationKey, "groove");
}));

test("the logo route sends the website's own OmniFM picture, and nothing while it is private", async () => {
  const fetchImpl = async () => { throw new Error("must not fetch"); };
  const handler = createImageRoutesHandler({ fetchImpl });
  await publicRadio(async () => {
    const res = await call(handler, `/api/image/station/${radioKey()}`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.Location, "/brand/omnifm-discord-avatar-192.png");
  });
  await privateRadio(async () => {
    const res = await call(handler, `/api/image/station/${radioKey()}`);
    assert.equal(res.status, 404);
  });
});

test("the share page exists once it is public, under any spelling of the key", async () => {
  const handler = createShareRoutesHandler({ websiteUrl: "https://omnifm.example.test", fetchImage: async () => null });
  await publicRadio(async () => {
    for (const spelling of [radioKey(), "omnifm_radio", "omnifmradio"]) {
      // eslint-disable-next-line no-await-in-loop -- one spelling after the other
      const res = await call(handler, `/api/share/station/${spelling}`);
      assert.equal(res.status, 200, spelling);
      assert.match(String(res.body), /OmniFM Radio/);
    }
  });
  await privateRadio(async () => {
    const res = await call(handler, `/api/share/station/${radioKey()}`);
    assert.equal(res.status, 404);
  });
});

test("the plan texts count OmniFM Radio once it is public", async () => {
  const before = await privateRadio(() => catalogPlanContext());
  const after = await publicRadio(() => catalogPlanContext());
  assert.deepEqual(before, { freeStations: 1, allStations: 3 });
  assert.deepEqual(after, { freeStations: 2, allStations: 4 });
});

test("a share card takes the website's own brand picture from the disk, not over the network", async () => {
  const fetchImpl = async () => { throw new Error("must not fetch"); };
  const own = await fetchCardImage("https://omnifm.example.test/brand/omnifm-discord-avatar-192.png", {
    fetchImpl, website: "https://omnifm.example.test",
  });
  assert.ok(own && own.length > 100, "the PNG from frontend/public/brand");
  // Not the own site, not a picture of /brand/, or a path out of the folder: the normal way.
  for (const url of [
    "https://other.example.test/brand/omnifm-discord-avatar-192.png",
    "https://omnifm.example.test/brand/../package.json",
    "https://omnifm.example.test/brand/missing.png",
  ]) {
    // eslint-disable-next-line no-await-in-loop -- one address after the other
    assert.equal(await fetchCardImage(url, { fetchImpl, website: "https://omnifm.example.test" }), null, url);
  }
});

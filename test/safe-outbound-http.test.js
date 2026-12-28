import assert from "node:assert/strict";
import net from "node:net";
import { Readable } from "node:stream";
import test from "node:test";

import {
  isPublicOutboundAddress,
  parseDnsLookupTimeoutMs,
  requestPinnedTarget,
  safeFetch,
  validateOutboundUrl,
  validateOutboundUrlWithDns,
} from "../src/lib/safe-outbound-http.js";

function createIncomingResponse(statusCode = 200, { headers = {}, body = "", statusMessage = "OK" } = {}) {
  const incoming = Readable.from(body === "" ? [] : [Buffer.from(body)]);
  incoming.statusCode = statusCode;
  incoming.statusMessage = statusMessage;
  incoming.headers = headers;
  return incoming;
}

test("outbound URL policy rejects private, local, and credential-bearing targets", () => {
  for (const url of [
    "http://127.0.0.1/admin",
    "http://10.0.0.1/",
    "http://169.254.169.254/latest/meta-data",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[fe80::1]/",
    "http://[fd00::1]/",
    "http://[::ffff:127.0.0.1]/",
    // IPv4-compatible IPv6 (::/96): ipaddr.js calls these unicast.
    "http://[::7f00:1]/",
    "http://[::a00:1]/",
    "http://[::808:808]/",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://0177.0.0.1/",
    "http://localhost/",
    "https://metadata.google.internal/",
    "https://user:secret@radio.example/live",
  ]) {
    assert.equal(validateOutboundUrl(url).ok, false, url);
  }

  assert.equal(validateOutboundUrl("https://1.1.1.1/live").ok, true);
  assert.equal(isPublicOutboundAddress("1.1.1.1"), true);
  assert.equal(isPublicOutboundAddress("127.0.0.1"), false);
  assert.equal(isPublicOutboundAddress("::ffff:127.0.0.1"), false);
  assert.equal(isPublicOutboundAddress("::7f00:1"), false, "a DNS answer in ::/96 counts as private too");
  assert.equal(isPublicOutboundAddress("2606:4700::1111"), true, "an ordinary public IPv6 address stays allowed");
});

test("outbound DNS validation rejects mixed public and private answers", async () => {
  const result = await validateOutboundUrlWithDns("https://radio.example/live", {
    retryCount: 1,
    lookupFn: async () => [
      { address: "1.1.1.1", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ],
  });

  assert.deepEqual(result, {
    ok: false,
    error: "Lokale/private Hosts sind nicht erlaubt.",
  });
});

test("safe fetch pins a freshly validated address for the request", async () => {
  let lookupCalls = 0;
  let receivedTarget = null;
  let receivedRequest = null;

  const response = await safeFetch("https://radio.example/live", {
    lookupFn: async () => {
      lookupCalls += 1;
      return [{ address: "1.1.1.1", family: 4 }];
    },
    requestImpl: async (target, request) => {
      receivedTarget = target;
      receivedRequest = request;
      return createIncomingResponse(200, { body: "pinned-stream" });
    },
  });

  assert.equal(lookupCalls, 1);
  assert.equal(receivedTarget.address, "1.1.1.1");
  assert.equal(receivedTarget.family, 4);
  assert.equal(receivedRequest.method, "GET");
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "pinned-stream");
});

test("safe fetch revalidates every redirect and blocks a private redirect before connecting", async () => {
  let requestCalls = 0;

  await assert.rejects(
    () => safeFetch("https://radio.example/start", {
      maxRedirects: 0,
      lookupFn: async () => [{ address: "1.1.1.1", family: 4 }],
      requestImpl: async () => {
        requestCalls += 1;
        return createIncomingResponse(302, {
          headers: { location: "http://127.0.0.1/internal" },
          statusMessage: "Found",
        });
      },
    }),
    (error) => error?.code === "OUTBOUND_REDIRECT_NOT_ALLOWED"
  );
  assert.equal(requestCalls, 1);

  requestCalls = 0;
  await assert.rejects(
    () => safeFetch("https://radio.example/start", {
      lookupFn: async () => [{ address: "1.1.1.1", family: 4 }],
      requestImpl: async () => {
        requestCalls += 1;
        return createIncomingResponse(302, {
          headers: { location: "http://127.0.0.1/internal" },
          statusMessage: "Found",
        });
      },
    }),
    (error) => error?.code === "OUTBOUND_ADDRESS_NOT_ALLOWED"
  );
  assert.equal(requestCalls, 1);
});

test("safe fetch removes credential headers when a redirect changes origin", async () => {
  const requests = [];

  const response = await safeFetch("https://radio.example/start", {
    headers: {
      Authorization: "Bearer secret",
      Cookie: "session=secret",
      Host: "radio.example",
      "User-Agent": "OmniFM test",
    },
    lookupFn: async () => [{ address: "1.1.1.1", family: 4 }],
    requestImpl: async (target, request) => {
      requests.push({ url: target.url.toString(), headers: request.headers });
      if (requests.length === 1) {
        return createIncomingResponse(302, {
          headers: { location: "https://cdn.example/live" },
          statusMessage: "Found",
        });
      }
      return createIncomingResponse(200, { body: "safe-stream" });
    },
  });

  assert.equal(await response.text(), "safe-stream");
  assert.equal(requests.length, 2);
  assert.equal(requests[0].headers.Authorization, "Bearer secret");
  assert.equal(requests[0].headers.Cookie, "session=secret");
  assert.equal(requests[1].headers.Authorization, undefined);
  assert.equal(requests[1].headers.Cookie, undefined);
  assert.equal(requests[1].headers.Host, undefined);
  assert.equal(requests[1].headers["User-Agent"], "OmniFM test");
});

test("safe fetch does not expose low-level transport details", async () => {
  await assert.rejects(
    () => safeFetch("https://radio.example/live", {
      lookupFn: async () => [{ address: "1.1.1.1", family: 4 }],
      requestImpl: async () => {
        throw new Error("connect ECONNREFUSED 127.0.0.1:2375");
      },
    }),
    (error) => error?.code === "OUTBOUND_REQUEST_FAILED"
      && error?.message === "Ziel-URL konnte nicht erreicht werden."
      && !error.message.includes("127.0.0.1")
  );
});

// StreamABC (Life Radio Tirol, SUNSHINE LIVE) ends its status line with a bare
// LF and every header line with CRLF, captured byte for byte on 11.11.2026 (#536).
async function withBareLfRadioServer(run) {
  const server = net.createServer((socket) => {
    socket.once("data", () => {
      socket.end("HTTP/1.1 200 OK\nContent-Type: audio/mpeg\r\nContent-Length: 4\r\n\r\n\xff\xfb\xb0\x64", "latin1");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  const target = { url: new URL(`http://127.0.0.1:${port}/live`), hostname: "127.0.0.1", address: "127.0.0.1", family: 4 };
  try {
    return await run(target);
  } finally {
    server.close();
  }
}

test("a radio server with a bare-LF status line plays with the lenient parser only (#536)", async () => {
  await withBareLfRadioServer(async (target) => {
    await assert.rejects(() => requestPinnedTarget(target), (error) => error?.code === "OUTBOUND_REQUEST_FAILED");

    const incoming = await requestPinnedTarget(target, { lenientHttpParser: true });
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    assert.equal(incoming.statusCode, 200);
    assert.equal(incoming.headers["content-type"], "audio/mpeg");
    assert.equal(Buffer.concat(chunks).toString("hex"), "fffbb064");
  });
});

test("a station that redirects to a bare-LF StreamABC target plays, and each restart starts at the station URL (#536)", async () => {
  await withBareLfRadioServer(async (radio) => {
    const firstHops = [];
    let signature = 0;
    const fetchStation = (options) => safeFetch("https://stream.liferadio.example/live/mp3-192/link", {
      ...options,
      lookupFn: async () => [{ address: "1.1.1.1", family: 4 }],
      requestImpl: async (target, request) => {
        if (target.hostname === "stream.liferadio.example") {
          firstHops.push(target.url.toString());
          signature += 1;
          return createIncomingResponse(302, {
            headers: { location: `https://liferadio.streamabc.example/43-mp3-192?sABC=sig${signature}` },
            statusMessage: "Found",
          });
        }
        // The signed StreamABC target, answered by a real socket with its bare-LF status line.
        return requestPinnedTarget(radio, request);
      },
    });

    await assert.rejects(() => fetchStation({}), (error) => error?.code === "OUTBOUND_REQUEST_FAILED");
    const response = await fetchStation({ lenientHttpParser: true });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(Buffer.from(await response.arrayBuffer()).toString("hex"), "fffbb064");
    // Never the signed target from before: every start asks the station URL again.
    assert.deepEqual(firstHops, [
      "https://stream.liferadio.example/live/mp3-192/link",
      "https://stream.liferadio.example/live/mp3-192/link",
    ]);
  });
});

test("safe fetch hands the lenient parser to every redirect hop and keeps it off by default (#536)", async () => {
  const run = async (options) => {
    const seen = [];
    await safeFetch("https://stream.radio.example/live", {
      ...options,
      lookupFn: async () => [{ address: "1.1.1.1", family: 4 }],
      requestImpl: async (_target, request) => {
        seen.push(request.lenientHttpParser);
        return seen.length === 1
          ? createIncomingResponse(302, { headers: { location: "https://radio.streamabc.example/live?sABC=x" }, statusMessage: "Found" })
          : createIncomingResponse(200, { body: "audio" });
      },
    });
    return seen;
  };

  assert.deepEqual(await run({ lenientHttpParser: true }), [true, true]);
  assert.deepEqual(await run({}), [false, false]);
});

test("only the test harness's local test sender passes, exactly that origin (#542)", async (t) => {
  const previous = process.env.OMNIFM_TEST_STREAM_ORIGIN;
  t.after(() => {
    if (previous === undefined) delete process.env.OMNIFM_TEST_STREAM_ORIGIN;
    else process.env.OMNIFM_TEST_STREAM_ORIGIN = previous;
  });

  delete process.env.OMNIFM_TEST_STREAM_ORIGIN;
  assert.equal(validateOutboundUrl("http://127.0.0.1:18008/test.mp3").ok, false, "unset: blocked as always");

  process.env.OMNIFM_TEST_STREAM_ORIGIN = "http://127.0.0.1:18008";
  assert.equal(validateOutboundUrl("http://127.0.0.1:18008/test.mp3").ok, true);
  assert.equal((await validateOutboundUrlWithDns("http://127.0.0.1:18008/test.mp3")).ok, true);
  const others = ["http://127.0.0.1/x", "http://127.0.0.1:18009/x", "https://127.0.0.1:18008/x", "http://localhost:18008/x", "http://10.0.0.1:18008/x"];
  for (const url of others) assert.equal(validateOutboundUrl(url).ok, false, url);
  const checked = await Promise.all(others.map((url) => validateOutboundUrlWithDns(url)));
  checked.forEach((result, index) => assert.equal(result.ok, false, others[index]));

  // Only a loopback origin with a port can be named at all.
  for (const origin of ["http://10.0.0.1:18008", "http://127.0.0.1", "not a url"]) {
    process.env.OMNIFM_TEST_STREAM_ORIGIN = origin;
    assert.equal(validateOutboundUrl("http://10.0.0.1:18008/x").ok, false, origin);
    assert.equal(validateOutboundUrl("http://127.0.0.1/x").ok, false, origin);
  }
});

test("the owner's stream test plays the local test sender of the contract suite (#542)", async (t) => {
  const http = await import("node:http");
  const { once } = await import("node:events");
  const { testStationStream } = await import("../src/lib/owner-stations.js");
  const { mp3Frames } = await import("./support/stream-probe-server.mjs");
  // What test/contract/conftest.py serves: MP3 frames with an icy-name.
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "audio/mpeg", "icy-name": "OmniFM Test Stream", "icy-br": "128" });
    res.end(mp3Frames(24));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const previous = process.env.OMNIFM_TEST_STREAM_ORIGIN;
  t.after(() => {
    server.close();
    if (previous === undefined) delete process.env.OMNIFM_TEST_STREAM_ORIGIN;
    else process.env.OMNIFM_TEST_STREAM_ORIGIN = previous;
  });
  const origin = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;

  delete process.env.OMNIFM_TEST_STREAM_ORIGIN;
  await assert.rejects(testStationStream(`${origin}/test.mp3`), (error) => error?.status === 400);

  process.env.OMNIFM_TEST_STREAM_ORIGIN = origin;
  const result = await testStationStream(`${origin}/test.mp3`);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.isAudioStream, true);
  assert.equal(result.format, "mp3");
  assert.equal(result.icyName, "OmniFM Test Stream");
});

// ---- #573: a hanging name server ----

test("the DNS time limit defaults to 7 s and stays between 500 ms and 30 s", () => {
  // 7 s: a failed first name server costs the system resolver about 5 s.
  assert.equal(parseDnsLookupTimeoutMs(undefined), 7_000);
  assert.equal(parseDnsLookupTimeoutMs(""), 7_000);
  assert.equal(parseDnsLookupTimeoutMs("abc"), 7_000);
  assert.equal(parseDnsLookupTimeoutMs("0"), 7_000);
  assert.equal(parseDnsLookupTimeoutMs("100"), 500);
  assert.equal(parseDnsLookupTimeoutMs("12000"), 12_000);
  // setTimeout turns anything above 2^31-1 ms into 1 ms; the cap keeps a huge value huge.
  assert.equal(parseDnsLookupTimeoutMs("99999999999"), 30_000);
  assert.equal(parseDnsLookupTimeoutMs("1e12"), 30_000);
});

test("a huge DNS time limit passed in still waits instead of ending after 1 ms", async () => {
  let settled = false;
  const pending = validateOutboundUrlWithDns("https://slow-dns.example/live", {
    retryCount: 1,
    retryDelayMs: 0,
    dnsTimeoutMs: 99_999_999_999,
    lookupFn: () => new Promise((resolve) => {
      setTimeout(() => resolve([{ address: "93.184.216.34", family: 4 }]), 30);
    }),
  }).finally(() => { settled = true; });

  const result = await pending;
  assert.equal(settled, true);
  assert.equal(result.ok, true, JSON.stringify(result));
});

test("a hanging DNS lookup ends after the DNS time limit and is not tried again", async () => {
  let lookupCalls = 0;
  const startedAt = Date.now();
  const result = await validateOutboundUrlWithDns("https://hanging-dns.example/live", {
    retryCount: 3,
    retryDelayMs: 0,
    dnsTimeoutMs: 50,
    lookupFn: () => {
      lookupCalls += 1;
      return new Promise(() => {});
    },
  });

  assert.deepEqual(result, { ok: false, error: "Host konnte nicht aufgelöst werden." });
  assert.equal(lookupCalls, 1, "a timed-out lookup still holds its thread; no second one");
  assert.ok(Date.now() - startedAt < 2_000, "the caller is not held by the hanging lookup");
});

test("an abort during the DNS lookup ends safeFetch at once, without a retry or a request", async () => {
  let lookupCalls = 0;
  let requestCalls = 0;
  const controller = new AbortController();
  const pending = safeFetch("https://hanging-dns.example/live", {
    signal: controller.signal,
    retryCount: 3,
    retryDelayMs: 0,
    dnsTimeoutMs: 60_000,
    lookupFn: () => {
      lookupCalls += 1;
      return new Promise(() => {});
    },
    requestImpl: async () => {
      requestCalls += 1;
      return createIncomingResponse(200);
    },
  });
  setTimeout(() => controller.abort(), 20);

  await assert.rejects(pending, (error) => error?.name === "AbortError");
  assert.equal(lookupCalls, 1);
  assert.equal(requestCalls, 0);
});

test("an aborted signal is not resolved at all, and a retryable DNS error still gets its retry", async () => {
  let lookupCalls = 0;
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    safeFetch("https://radio.example/live", {
      signal: controller.signal,
      lookupFn: async () => {
        lookupCalls += 1;
        return [{ address: "1.1.1.1", family: 4 }];
      },
      requestImpl: async () => createIncomingResponse(200),
    }),
    (error) => error?.name === "AbortError",
  );
  assert.equal(lookupCalls, 0);

  let flakyCalls = 0;
  const result = await validateOutboundUrlWithDns("https://radio.example/live", {
    retryCount: 2,
    retryDelayMs: 0,
    lookupFn: async () => {
      flakyCalls += 1;
      if (flakyCalls === 1) {
        const error = new Error("temporary failure in name resolution");
        error.code = "EAI_AGAIN";
        throw error;
      }
      return [{ address: "1.1.1.1", family: 4 }];
    },
  });
  assert.equal(result.ok, true);
  assert.equal(flakyCalls, 2);
});

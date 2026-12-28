import http from "node:http";
import https from "node:https";
import net from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import { Readable } from "node:stream";
import ipaddr from "ipaddr.js";
import { getOmnifmRadioConfig } from "../services/omnifm-radio-config.js";

const DEFAULT_ALLOWED_PROTOCOLS = Object.freeze(["http:", "https:"]);
const DEFAULT_MAX_URL_LENGTH = 2_048;
const DEFAULT_TIMEOUT_MS = 10_000;
// dns.lookup cannot be cancelled and holds one of libuv's four threadpool
// threads while it waits; a hanging name server of a custom station must not
// hold the caller as well (#573). The thread itself stays busy until the
// system resolver gives up, so a lookup that timed out is not tried again.
// 7 s by default: a failed first name server costs the system resolver about
// 5 s before it asks the next one. The cap keeps setTimeout from turning a
// huge value into 1 ms.
const DNS_LOOKUP_TIMEOUT_DEFAULT_MS = 7_000;
const DNS_LOOKUP_TIMEOUT_MIN_MS = 500;
const DNS_LOOKUP_TIMEOUT_MAX_MS = 30_000;

/** @param {unknown} rawValue */
function parseDnsLookupTimeoutMs(rawValue) {
  const parsed = Number(String(rawValue ?? "").trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return DNS_LOOKUP_TIMEOUT_DEFAULT_MS;
  return Math.min(DNS_LOOKUP_TIMEOUT_MAX_MS, Math.max(DNS_LOOKUP_TIMEOUT_MIN_MS, Math.floor(parsed)));
}

const DNS_LOOKUP_TIMEOUT_MS = parseDnsLookupTimeoutMs(process.env.DNS_LOOKUP_TIMEOUT_MS);
const DEFAULT_MAX_REDIRECTS = 3;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const BODYLESS_RESPONSE_STATUS_CODES = new Set([204, 205, 304]);
const PRIVATE_HOST_SUFFIXES = Object.freeze([".local", ".internal", ".lan", ".home", ".nip.io", ".sslip.io"]);
const SENSITIVE_REDIRECT_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "cookie2",
  "host",
  "x-api-key",
  "x-auth-token",
  "x-access-token",
]);

class SafeOutboundError extends Error {
  constructor(code, message, cause = null) {
    super(message, cause ? { cause } : undefined);
    this.name = "SafeOutboundError";
    this.code = code;
  }
}

function normalizeOutboundIpAddress(rawValue) {
  let value = String(rawValue || "").trim().toLowerCase();
  if (value.startsWith("[") && value.endsWith("]")) {
    value = value.slice(1, -1);
  }
  if (!value || !ipaddr.isValid(value)) return "";

  let parsed = ipaddr.parse(value);
  // Only an IPv6 address has the IPv4-mapped form.
  const ipv6 = /** @type {any} */ (parsed);
  if (typeof ipv6.isIPv4MappedAddress === "function" && ipv6.isIPv4MappedAddress()) {
    parsed = ipv6.toIPv4Address();
  }
  return parsed.toString();
}

function isPublicOutboundAddress(rawValue) {
  const normalized = normalizeOutboundIpAddress(rawValue);
  if (!normalized) return false;
  const parsed = ipaddr.parse(normalized);
  // IPv4-compatible IPv6 (::/96, deprecated): ipaddr.js calls ::7f00:1
  // unicast, but some stacks route it to 127.0.0.1. No public host uses it.
  const ipv6 = /** @type {any} */ (parsed);
  if (parsed.kind() === "ipv6" && ipv6.parts.slice(0, 6).every((part) => part === 0)) return false;
  return parsed.range() === "unicast";
}

function normalizeHostname(rawValue) {
  let hostname = String(rawValue || "").trim().toLowerCase();
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    hostname = hostname.slice(1, -1);
  }
  return hostname.replace(/\.$/, "");
}

function normalizeAllowedProtocols(rawProtocols) {
  const source = Array.isArray(rawProtocols) ? rawProtocols : DEFAULT_ALLOWED_PROTOCOLS;
  return new Set(source.map((value) => String(value || "").trim().toLowerCase()).filter(Boolean));
}

function createSafeOutboundError(code, message, cause = null) {
  return new SafeOutboundError(code, message, cause);
}

/**
 * Test only (#542): the contract suite's local test sender. The test harness
 * sets OMNIFM_TEST_STREAM_ORIGIN to one loopback origin with a port
 * (http://127.0.0.1:18008); exactly that origin passes, nothing else on the
 * machine. Unset, as in production, nothing changes.
 */
function isTestStreamOrigin(parsedUrl) {
  const allowed = String(process.env.OMNIFM_TEST_STREAM_ORIGIN || "").trim();
  if (!allowed) return false;
  try {
    const origin = new URL(allowed);
    return origin.hostname === "127.0.0.1" && Boolean(origin.port) && parsedUrl.origin === origin.origin;
  } catch {
    return false;
  }
}

// #599: the server may not reach its own public address (no hairpin NAT).
// OMNIFM_RADIO_INTERNAL_URL names where it reaches AzuraCast in its own
// network instead (e.g. http://192.168.2.253:8080). Only what the bot itself
// needs from the public radio host goes there: GET/HEAD on the station's
// now-playing API and its /listen/<station>/ streams (plus the path of
// OMNIFM_RADIO_STREAM_URL on that host), with the same scheme and port and no
// credentials. Everything else on that host is asked publicly as before.
// Only a rerouted request may reach that one private origin: the mark is a
// symbol no caller can pass, so a custom station, a stream test or a webhook
// naming the internal address stays refused. OMNIFM_RADIO_ENABLED=0 turns it off.
const RADIO_INTERNAL_ROUTE = Symbol("omnifm-radio-internal-route");

// One plain file name after /listen/<station>/: no further segments, no
// percent-encoding (an encoded "/" or ".." would be decoded later by the proxy).
const RADIO_STREAM_FILE = /^[A-Za-z0-9._-]+$/;

function radioPathAllowed(pathname, config, base) {
  const basePath = base.pathname.replace(/\/+$/, "");
  const station = encodeURIComponent(config.station);
  try {
    if (pathname === new URL(config.nowPlayingUrl).pathname) return true;
  } catch {
    // no now-playing path: nothing to allow here
  }
  const listen = `${basePath}/listen/${station}/`;
  if (pathname.startsWith(listen)) {
    const file = pathname.slice(listen.length);
    return RADIO_STREAM_FILE.test(file) && !/^\.+$/.test(file);
  }
  try {
    const stream = new URL(config.streamUrl);
    return normalizeHostname(stream.hostname) === normalizeHostname(base.hostname) && pathname === stream.pathname;
  } catch {
    return false;
  }
}

/** The internal address for a request the bot makes to its own radio, or null. */
function radioInternalRoute(rawUrl, method, policyOptions = {}) {
  if (!String(process.env.OMNIFM_RADIO_INTERNAL_URL || "").trim()) return null;
  if (method !== "GET" && method !== "HEAD") return null;
  if (policyOptions?.requireHttps) return null;
  const config = getOmnifmRadioConfig();
  if (Array.isArray(policyOptions?.allowedProtocols)
    && !normalizeAllowedProtocols(policyOptions.allowedProtocols).has(new URL(config.internalUrl || "http://invalid").protocol)) {
    return null;
  }
  if (!config.enabled || !config.internalUrl) return null;
  let parsed;
  let base;
  try {
    parsed = new URL(String(rawUrl || "").trim());
    base = new URL(config.baseUrl);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  const baseHost = normalizeHostname(base.hostname);
  if (parsed.protocol !== base.protocol || parsed.port !== base.port || normalizeHostname(parsed.hostname) !== baseHost) return null;
  if (!radioPathAllowed(parsed.pathname, config, base)) return null;
  // Built from parts: a path such as "//other.host/x" can never become a host.
  const hop = new URL(config.internalUrl);
  hop.pathname = parsed.pathname;
  hop.search = parsed.search;
  return hop.toString();
}

function isRadioInternalRequest(parsedUrl, options) {
  if (options?.[RADIO_INTERNAL_ROUTE] !== true) return false;
  const internal = getOmnifmRadioConfig().internalUrl;
  return Boolean(internal) && parsedUrl.origin === internal;
}

function validateOutboundUrl(rawUrl, {
  allowedProtocols = DEFAULT_ALLOWED_PROTOCOLS,
  requireHttps = false,
  maxUrlLength = DEFAULT_MAX_URL_LENGTH,
  [RADIO_INTERNAL_ROUTE]: radioInternal = false,
} = {}) {
  const raw = String(rawUrl || "").trim();
  const maxLength = Math.max(1, Number.parseInt(String(maxUrlLength), 10) || DEFAULT_MAX_URL_LENGTH);
  if (!raw) {
    return { ok: false, error: "URL-Format ungültig.", code: "OUTBOUND_URL_INVALID" };
  }
  if (raw.length > maxLength) {
    return { ok: false, error: "URL ist zu lang.", code: "OUTBOUND_URL_TOO_LONG" };
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: "URL-Format ungültig.", code: "OUTBOUND_URL_INVALID" };
  }

  const protocols = normalizeAllowedProtocols(allowedProtocols);
  if (requireHttps && parsed.protocol.toLowerCase() !== "https:") {
    return { ok: false, error: "URL muss HTTPS verwenden.", code: "OUTBOUND_HTTPS_REQUIRED" };
  }
  if (!protocols.has(parsed.protocol.toLowerCase())) {
    return { ok: false, error: "URL muss http:// oder https:// verwenden.", code: "OUTBOUND_PROTOCOL_NOT_ALLOWED" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "URLs mit Benutzername/Passwort sind nicht erlaubt.", code: "OUTBOUND_CREDENTIALS_NOT_ALLOWED" };
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname) {
    return { ok: false, error: "URL-Host fehlt.", code: "OUTBOUND_HOST_INVALID" };
  }
  if (isRadioInternalRequest(parsed, { [RADIO_INTERNAL_ROUTE]: radioInternal })) {
    parsed.hash = "";
    return { ok: true, url: parsed.toString(), parsedUrl: parsed };
  }
  const address = normalizeOutboundIpAddress(hostname);
  if (address) {
    if (!isPublicOutboundAddress(address) && !isTestStreamOrigin(parsed)) {
      return { ok: false, error: "Lokale/private Hosts sind nicht erlaubt.", code: "OUTBOUND_ADDRESS_NOT_ALLOWED" };
    }
  } else {
    if (!hostname.includes(".")) {
      return { ok: false, error: "Lokale/private Hosts sind nicht erlaubt.", code: "OUTBOUND_HOST_NOT_ALLOWED" };
    }
    if (hostname === "localhost" || PRIVATE_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
      return { ok: false, error: "Lokale/private Hosts sind nicht erlaubt.", code: "OUTBOUND_HOST_NOT_ALLOWED" };
    }
  }

  parsed.hash = "";
  return { ok: true, url: parsed.toString(), parsedUrl: parsed };
}

function isRetryableDnsLookupError(error) {
  const code = String(error?.code || "").trim().toUpperCase();
  if (["EAI_AGAIN", "ETIMEDOUT", "ETIME", "ESERVFAIL", "EREFUSED"].includes(code)) return true;
  const message = String(error?.message || error || "").toLowerCase();
  return message.includes("temporary failure")
    || message.includes("try again")
    || message.includes("timed out")
    || message.includes("timeout")
    || message.includes("servfail")
    || message.includes("refused");
}

function waitForDnsRetry(delayMs) {
  const delay = Math.max(0, Number(delayMs) || 0);
  if (delay <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, delay));
}

/**
 * One lookup, bounded by `timeoutMs` and the caller's abort signal. Neither
 * stops the lookup itself; its late answer is ignored.
 */
function lookupWithDeadline(activeResolver, hostname, { timeoutMs, signal }) {
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    let timer = null;
    const onAbort = () => finish(reject, createAbortError());
    function finish(settle, value) {
      if (timer === null) return;
      clearTimeout(timer);
      timer = null;
      signal?.removeEventListener?.("abort", onAbort);
      settle(value);
    }
    timer = setTimeout(() => finish(
      reject,
      createSafeOutboundError("OUTBOUND_DNS_TIMEOUT", "Host konnte nicht rechtzeitig aufgelöst werden."),
    ), timeoutMs);
    signal?.addEventListener?.("abort", onAbort, { once: true });
    Promise.resolve()
      .then(() => activeResolver(hostname, { all: true, verbatim: true }))
      .then((records) => finish(resolve, records), (error) => finish(reject, error));
  });
}

/**
 * @param {string} hostname
 * @param {{ resolver?: Function, lookupFn?: Function, retryCount?: number, retryDelayMs?: number, dnsTimeoutMs?: number, signal?: AbortSignal }} [options]
 */
async function resolveHostnameForOutboundRequest(hostname, {
  resolver = dnsLookup,
  lookupFn,
  retryCount = 2,
  retryDelayMs = 250,
  dnsTimeoutMs = DNS_LOOKUP_TIMEOUT_MS,
  signal,
} = {}) {
  const activeResolver = typeof lookupFn === "function"
    ? lookupFn
    : (typeof resolver === "function" ? resolver : dnsLookup);
  const attempts = Math.max(1, Math.min(6, Number.parseInt(String(retryCount), 10) || 1));
  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop -- DNS retries wait for each other
      const records = await lookupWithDeadline(activeResolver, hostname, {
        timeoutMs: Math.min(DNS_LOOKUP_TIMEOUT_MAX_MS, dnsTimeoutMs),
        signal,
      });
      const addresses = (Array.isArray(records) ? records : [])
        .map((entry) => {
          const address = normalizeOutboundIpAddress(entry?.address);
          return address ? { address, family: net.isIP(address) } : null;
        })
        .filter(Boolean);
      if (addresses.length > 0) return addresses;
      lastError = createSafeOutboundError("OUTBOUND_DNS_EMPTY", "Host konnte nicht aufgelöst werden.");
    } catch (error) {
      // The caller gave up: no further try, and the abort stays an abort.
      if (error?.name === "AbortError") throw error;
      lastError = error;
    }

    // A lookup that timed out still holds its thread; another try would hold a second one.
    if (lastError?.code === "OUTBOUND_DNS_TIMEOUT") break;
    if (attempt < attempts && isRetryableDnsLookupError(lastError)) {
      // eslint-disable-next-line no-await-in-loop -- DNS retries wait for each other
      await waitForDnsRetry(retryDelayMs);
      if (signal?.aborted) throw createAbortError();
    } else {
      break;
    }
  }

  throw createSafeOutboundError("OUTBOUND_DNS_LOOKUP_FAILED", "Host konnte nicht aufgelöst werden.", lastError);
}

async function resolveSafeOutboundTarget(rawUrl, options = {}) {
  const validation = validateOutboundUrl(rawUrl, options);
  if (!validation.ok) {
    throw createSafeOutboundError(validation.code, validation.error);
  }

  const hostname = normalizeHostname(validation.parsedUrl.hostname);
  const literalAddress = normalizeOutboundIpAddress(hostname);
  const addresses = literalAddress
    ? [{ address: literalAddress, family: net.isIP(literalAddress) }]
    : await resolveHostnameForOutboundRequest(hostname, options);

  const publicOnly = addresses.length && addresses.every((entry) => isPublicOutboundAddress(entry.address));
  if (!publicOnly && !isTestStreamOrigin(validation.parsedUrl) && !isRadioInternalRequest(validation.parsedUrl, options)) {
    throw createSafeOutboundError("OUTBOUND_ADDRESS_NOT_ALLOWED", "Lokale/private Hosts sind nicht erlaubt.");
  }

  // Pin one verified address for this individual connection. Do not cache it
  // across requests: every real egress gets a fresh policy check and can never
  // fall back to stale DNS data after a failed lookup.
  return {
    url: validation.parsedUrl,
    hostname,
    address: addresses[0].address,
    family: addresses[0].family,
  };
}

async function validateOutboundUrlWithDns(rawUrl, options = {}) {
  try {
    const target = await resolveSafeOutboundTarget(rawUrl, options);
    return { ok: true, url: target.url.toString() };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof SafeOutboundError ? error.message : "Host konnte nicht aufgelöst werden.",
    };
  }
}

function createAbortError() {
  const error = new Error("Outbound request aborted");
  error.name = "AbortError";
  return error;
}

function serializeRequestBody(rawBody) {
  if (rawBody == null) return null;
  if (rawBody instanceof URLSearchParams) return rawBody.toString();
  if (typeof rawBody === "string" || Buffer.isBuffer(rawBody) || rawBody instanceof Uint8Array) return rawBody;
  throw createSafeOutboundError("OUTBOUND_BODY_UNSUPPORTED", "Nicht unterstützter ausgehender Request-Body.");
}

function toSafeOutboundTransportError(error) {
  if (error instanceof SafeOutboundError || error?.name === "AbortError") return error;
  return createSafeOutboundError(
    "OUTBOUND_REQUEST_FAILED",
    "Ziel-URL konnte nicht erreicht werden.",
    error
  );
}

/**
 * @param {any} target
 * @param {{ method?: string, headers?: Record<string, any>, body?: any, signal?: AbortSignal,
 *   timeoutMs?: number, lenientHttpParser?: boolean }} [options]
 */
function requestPinnedTarget(target, {
  method = "GET",
  headers = {},
  body = null,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  lenientHttpParser = false,
} = {}) {
  const requestBody = serializeRequestBody(body);
  const isHttps = target.url.protocol === "https:";
  const transport = isHttps ? https : http;
  const hostnameIsIp = net.isIP(target.hostname) !== 0;

  return new Promise((resolve, reject) => {
    let settled = false;
    let response = null;
    let removeAbortListener = () => {};

    const fail = (rawError) => {
      const error = toSafeOutboundTransportError(rawError);
      if (settled) {
        response?.destroy?.(error);
        return;
      }
      settled = true;
      removeAbortListener();
      reject(error);
    };

    const request = transport.request({
      protocol: target.url.protocol,
      hostname: target.hostname,
      port: target.url.port || undefined,
      path: `${target.url.pathname}${target.url.search}`,
      method: String(method || "GET").toUpperCase(),
      headers,
      agent: false,
      // Some radio servers end the status line with a bare LF (StreamABC,
      // #536); curl, browsers and FFmpeg accept that, Node's strict parser
      // does not. Only stream fetches ask for it, each on its own socket.
      insecureHTTPParser: lenientHttpParser === true,
      family: target.family,
      servername: isHttps && !hostnameIsIp ? target.hostname : undefined,
      lookup: (_hostname, _options, callback) => callback(null, target.address, target.family),
    }, (incoming) => {
      response = incoming;
      if (settled) {
        incoming.resume?.();
        return;
      }
      settled = true;
      incoming.once("close", () => removeAbortListener());
      resolve(incoming);
    });

    const normalizedTimeoutMs = Math.max(1_000, Number.parseInt(String(timeoutMs), 10) || DEFAULT_TIMEOUT_MS);
    request.setTimeout(normalizedTimeoutMs, () => {
      request.destroy(createSafeOutboundError("OUTBOUND_TIMEOUT", "Ausgehende Anfrage hat das Zeitlimit überschritten."));
    });
    request.once("error", fail);

    if (signal) {
      const abortRequest = () => request.destroy(createAbortError());
      if (signal.aborted) {
        abortRequest();
      } else {
        signal.addEventListener("abort", abortRequest, { once: true });
        removeAbortListener = () => signal.removeEventListener("abort", abortRequest);
      }
    }

    try {
      request.end(requestBody);
    } catch (error) {
      request.destroy(error);
    }
  });
}

function createResponseFromIncoming(incoming) {
  const status = Number(incoming?.statusCode || 502) || 502;
  const body = BODYLESS_RESPONSE_STATUS_CODES.has(status)
    ? (incoming.resume?.(), null)
    : Readable.toWeb(incoming);
  return new Response(body, {
    status,
    statusText: String(incoming?.statusMessage || ""),
    headers: incoming?.headers || {},
  });
}

function drainIncomingResponse(incoming) {
  try {
    incoming?.resume?.();
  } catch {
    incoming?.destroy?.();
  }
}

function stripSensitiveRedirectHeaders(headers) {
  const next = {};
  for (const [name, value] of Object.entries(headers || {})) {
    if (!SENSITIVE_REDIRECT_HEADER_NAMES.has(String(name).toLowerCase())) {
      next[name] = value;
    }
  }
  return next;
}

/**
 * @param {string | URL} rawUrl
 * @param {{ method?: string, headers?: Record<string, any>, body?: any, signal?: AbortSignal,
 *   timeoutMs?: number, redirect?: string, maxRedirects?: number, requestImpl?: Function,
 *   lenientHttpParser?: boolean, [policyOption: string]: any }} [options]
 */
async function safeFetch(rawUrl, {
  method = "GET",
  headers = {},
  body = null,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  redirect = "follow",
  maxRedirects = DEFAULT_MAX_REDIRECTS,
  requestImpl = requestPinnedTarget,
  lenientHttpParser = false,
  ...policyOptions
} = {}) {
  const normalizedMethod = String(method || "GET").toUpperCase();
  const parsedRedirectLimit = Number.parseInt(String(maxRedirects), 10);
  const redirectLimit = Number.isFinite(parsedRedirectLimit)
    ? Math.max(0, Math.min(5, parsedRedirectLimit))
    : DEFAULT_MAX_REDIRECTS;
  let currentUrl = String(rawUrl || "").trim();
  let requestHeaders = headers;

  for (let redirectCount = 0; ; redirectCount += 1) {
    // #599: the public radio host is reached over the own network when configured.
    const internalUrl = radioInternalRoute(currentUrl, normalizedMethod, policyOptions);
    const hopUrl = internalUrl || currentUrl;
    const hopPolicy = internalUrl ? { ...policyOptions, [RADIO_INTERNAL_ROUTE]: true } : policyOptions;
    // eslint-disable-next-line no-await-in-loop -- each redirect hop depends on the one before
    const target = await resolveSafeOutboundTarget(hopUrl, { ...hopPolicy, signal });
    let incoming;
    try {
      // eslint-disable-next-line no-await-in-loop -- each redirect hop depends on the one before
      incoming = await requestImpl(target, {
        method: normalizedMethod,
        headers: requestHeaders,
        body,
        signal,
        timeoutMs,
        lenientHttpParser,
      });
    } catch (error) {
      throw toSafeOutboundTransportError(error);
    }
    const status = Number(incoming?.statusCode || 0);
    const location = String(incoming?.headers?.location || "").trim();

    if (!REDIRECT_STATUS_CODES.has(status)) {
      return createResponseFromIncoming(incoming);
    }

    if (redirect === "manual") {
      return createResponseFromIncoming(incoming);
    }

    drainIncomingResponse(incoming);
    if (redirect !== "follow") {
      throw createSafeOutboundError("OUTBOUND_REDIRECT_NOT_ALLOWED", "Weiterleitung zu einem nicht erlaubten Ziel.");
    }
    if (!location || redirectCount >= redirectLimit) {
      throw createSafeOutboundError("OUTBOUND_REDIRECT_NOT_ALLOWED", "Weiterleitung zu einem nicht erlaubten Ziel.");
    }
    if (normalizedMethod !== "GET" && normalizedMethod !== "HEAD") {
      throw createSafeOutboundError("OUTBOUND_REDIRECT_NOT_ALLOWED", "Weiterleitung zu einem nicht erlaubten Ziel.");
    }

    try {
      // #599: a rerouted hop answers for the public address, so its redirects count from there.
      const base = internalUrl ? new URL(currentUrl) : target.url;
      const nextUrl = new URL(location, base);
      if (nextUrl.origin !== base.origin) {
        requestHeaders = stripSensitiveRedirectHeaders(requestHeaders);
      }
      currentUrl = nextUrl.toString();
    } catch (error) {
      throw createSafeOutboundError("OUTBOUND_REDIRECT_INVALID", "Weiterleitung zu einem nicht erlaubten Ziel.", error);
    }
  }
}

export {
  SafeOutboundError,
  isPublicOutboundAddress,
  normalizeOutboundIpAddress,
  parseDnsLookupTimeoutMs,
  validateOutboundUrl,
  validateOutboundUrlWithDns,
  resolveSafeOutboundTarget,
  requestPinnedTarget,
  safeFetch,
};

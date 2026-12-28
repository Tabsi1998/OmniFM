// ============================================================
// OmniFM: the owner cockpit's checks (#355)
// ============================================================
// Each check answers "does it work?", not "is something entered?":
//   ok   green  – checked and working
//   off  yellow – not set up (the summary says what is missing then)
//   warn yellow – set up, but could not be confirmed or only partly works
//   fail red    – set up and broken
// Every check gets everything from outside (config, env, fetch, runtimes),
// so the tests can feed valid, invalid and missing answers.
import { resolveDiscordRedirectUri, publicWebsiteOrigin } from "../../lib/discord-oauth-settings.js";
import { isPublicOrigin, originOf } from "../../lib/public-origin.js";
import { legalNotice, privacyNotice, termsNotice } from "../../lib/owner-public.js";
import { LEGAL_PAGES, legalChecklist } from "../../config/legal-requirements.js";
import { PROXY_NOTICE_COLLECTION, PROXY_NOTICE_FRESH_MS, PROXY_NOTICE_ID, trustLinesFor } from "../../lib/proxy-notice.js";
import { checkStoredSecrets } from "../../lib/stored-secrets.js";
import { tokenKeyFrom, tokenKeysFrom } from "../../lib/token-crypto.js";

const REQUEST_TIMEOUT_MS = 10_000;

function result(key, state, summary, detail = null) {
  return { key, state, summary, detail };
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

async function request(fetchImpl, url, options = {}) {
  return fetchImpl(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

/** A version like "3.2.0" or "v3.10.1" as numbers, for comparing. */
export function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(value || "").trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

export function isOlderVersion(running, latest) {
  const a = parseVersion(running);
  const b = parseVersion(latest);
  if (!a || !b) return false;
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index];
  }
  return false;
}

// ---- the checks ----

export async function checkMongo({ db }) {
  if (!db) return result("mongo", "fail", "MongoDB ist nicht verbunden – Einstellungen, Lizenzen und Verlauf fehlen.");
  try {
    await db.command({ ping: 1 });
    return result("mongo", "ok", "MongoDB antwortet.");
  } catch (err) {
    return result("mongo", "fail", "MongoDB antwortet nicht.", String(err?.message || err));
  }
}

/**
 * Whether the API sees every visitor (#484): a proxy in front that
 * backend/.env does not name makes all visitors one, with one request budget.
 */
export async function checkProxy({ db, now = Date.now() }) {
  if (!db) return result("proxy", "warn", "Ohne MongoDB lässt sich das nicht prüfen.");
  const notice = await db.collection(PROXY_NOTICE_COLLECTION).findOne({ _id: PROXY_NOTICE_ID }).catch(() => null);
  const seenAt = notice?.lastSeenAt ? new Date(notice.lastSeenAt).getTime() : 0;
  if (!seenAt || now - seenAt > PROXY_NOTICE_FRESH_MS) {
    return result("proxy", "ok", "Die API sieht jeden Besucher einzeln; kein Proxy, dem sie nicht vertraut.");
  }
  const address = text(notice.address);
  return result("proxy", "warn",
    `Anfragen kommen über einen Proxy (${address}), dem die API nicht vertraut: alle Besucher teilen sich ein Limit von 60 Anfragen pro Minute. `
    + "Diese zwei Zeilen in backend/.env eintragen, dann ./update.sh.", trustLinesFor(address));
}

/**
 * The owner console's secrets in MongoDB (#284): sealed with OMNIFM_TOKEN_KEY,
 * still plain, or sealed with a key that is not in backend/.env any more.
 */
export async function checkSecrets({ db, env = process.env }) {
  if (!db) return result("secrets", "warn", "Ohne MongoDB lässt sich das nicht prüfen.");
  let report;
  try {
    report = await checkStoredSecrets(db, tokenKeysFrom(env));
  } catch (err) {
    return result("secrets", "warn", "Die Einstellungen ließen sich nicht lesen.", String(err?.message || err));
  }
  const count = (list) => `${list.length} ${list.length === 1 ? "Geheimnis" : "Geheimnisse"}`;
  if (report.unopenable.length) {
    return result("secrets", "fail", `${count(report.unopenable)} öffnet der Schlüssel in backend/.env nicht (OMNIFM_TOKEN_KEY). Den bisherigen Schlüssel wieder eintragen.`,
      report.unopenable.join("\n"));
  }
  if (report.plain.length && !tokenKeyFrom(env)) {
    return result("secrets", "warn", `OMNIFM_TOKEN_KEY fehlt in backend/.env: ${count(report.plain)} bleiben unverschlüsselt. ./update.sh legt den Schlüssel an.`,
      report.plain.join("\n"));
  }
  if (report.plain.length) {
    return result("secrets", "warn", `${count(report.plain)} noch unverschlüsselt in MongoDB; ./update.sh verschlüsselt sie.`, report.plain.join("\n"));
  }
  if (report.previousKey.length) {
    return result("secrets", "warn", "Ein Schlüsselwechsel ist nicht fertig; ./update.sh --rotate-key setzt ihn fort.", report.previousKey.join("\n"));
  }
  return result("secrets", "ok", report.sealed
    ? `Alle ${report.sealed} Geheimnisse (Bot-Tokens, Passwörter, Schlüssel) liegen verschlüsselt in MongoDB.`
    : "Noch keine Geheimnisse gespeichert; neue werden verschlüsselt.");
}

/** Commander and workers: logged in or not, servers, streams. */
export async function checkBots({ runtimes = [] }) {
  const commander = runtimes.find((runtime) => runtime?.role === "commander") || runtimes[0] || null;
  const bots = [];
  if (commander) {
    bots.push({
      name: commander.config?.name || "Commander",
      online: Boolean(commander.client?.isReady?.()),
      guilds: commander.client?.guilds?.cache?.size || 0,
      streams: 0,
      pingMs: Number.isFinite(commander.client?.ws?.ping) && commander.client.ws.ping >= 0 ? commander.client.ws.ping : null,
    });
  }
  for (const worker of commander?.workerManager?.getAllStatuses?.() || []) {
    bots.push({ name: worker.name, online: worker.online, guilds: worker.totalGuilds || 0, streams: worker.activeStreams || 0, pingMs: null });
  }
  if (!bots.length) return result("bots", "fail", "Kein Bot läuft.");
  const offline = bots.filter((bot) => !bot.online);
  const streams = bots.reduce((sum, bot) => sum + bot.streams, 0);
  const detail = bots.map((bot) => `${bot.online ? "●" : "○"} ${bot.name}: ${bot.online ? `${bot.guilds} Server, ${bot.streams} Streams${bot.pingMs !== null ? `, ${bot.pingMs} ms` : ""}` : "offline"}`).join("\n");
  if (offline.length) {
    return result("bots", "fail", `${offline.length} von ${bots.length} Bots offline: ${offline.map((bot) => bot.name).join(", ")}.`, detail);
  }
  return result("bots", "ok", `Alle ${bots.length} Bots online · ${streams} Streams.`, detail);
}

/**
 * The dashboard login: client ID and secret are tried at Discord itself
 * (client credentials, gives only the developer's own token), and the
 * redirect URI has to be the public website.
 */
export async function checkDiscordLogin({ env, fetchImpl, storedRedirectUri = "" }) {
  const clientId = text(env.DISCORD_CLIENT_ID);
  const secret = text(env.DISCORD_CLIENT_SECRET);
  if (!clientId || !secret) {
    return result("discordLogin", "off", "Client-ID oder Secret fehlt – niemand kann sich im Dashboard anmelden.");
  }
  const redirectUri = resolveDiscordRedirectUri(env, { stored: storedRedirectUri });
  const website = publicWebsiteOrigin(env, { stored: storedRedirectUri });
  if (!isPublicOrigin(originOf(redirectUri)) || originOf(redirectUri) !== website) {
    return result("discordLogin", "fail", `Die Redirect-URI zeigt auf ${redirectUri}, nicht auf ${website}.`);
  }
  let response;
  try {
    response = await request(fetchImpl, "https://discord.com/api/v10/oauth2/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials&scope=identify",
    });
  } catch (err) {
    return result("discordLogin", "warn", "Discord war für die Prüfung nicht erreichbar.", String(err?.message || err));
  }
  if (response.status === 401 || response.status === 400) {
    return result("discordLogin", "fail", "Discord lehnt Client-ID oder Secret ab – das Secret wurde vermutlich neu erzeugt. Neues Secret in den Einstellungen eintragen.");
  }
  if (!response.ok) return result("discordLogin", "warn", `Discord antwortet mit HTTP ${response.status}.`);
  return result("discordLogin", "ok", `Secret gültig · Weiterleitung ${redirectUri}`);
}

/** E-mail: connect and log in, no mail is sent. */
export async function checkSmtp({ ownerConfig, env, createTransport }) {
  const smtp = ownerConfig?.system?.smtp || {};
  const host = text(smtp.host) || text(env.SMTP_HOST);
  if (!host) return result("smtp", "off", "Kein Mailserver – OmniFM verschickt keine E-Mails (z. B. Lizenzschlüssel).");
  const port = Number(smtp.port || env.SMTP_PORT || 587) || 587;
  const secure = smtp.secure === true || String(env.SMTP_SECURE || "") === "1" || port === 465;
  const user = text(smtp.user) || text(env.SMTP_USER);
  const pass = text(smtp.password) || text(env.SMTP_PASS);
  try {
    const transport = createTransport({
      host, port, secure,
      auth: user ? { user, pass } : undefined,
      connectionTimeout: REQUEST_TIMEOUT_MS,
      greetingTimeout: REQUEST_TIMEOUT_MS,
    });
    await transport.verify();
    transport.close?.();
    return result("smtp", "ok", `Anmeldung bei ${host}:${port} klappt.`);
  } catch (err) {
    return result("smtp", "fail", `Der Mailserver ${host}:${port} lehnt ab oder antwortet nicht.`, String(err?.message || err));
  }
}

/** Song recognition for stations without titles (AcoustID). */
export async function checkRecognition({ ownerConfig, env, fetchImpl }) {
  const recognition = ownerConfig?.system?.audioRecognition || {};
  const enabled = recognition.enabled === true || String(env.NOW_PLAYING_RECOGNITION_ENABLED || "") === "1";
  const apiKey = text(recognition.apiKey) || text(env.ACOUSTID_API_KEY);
  if (!enabled) return result("recognition", "off", "Song-Erkennung ist aus – Sender ohne Titel zeigen keinen Song.");
  if (!apiKey) return result("recognition", "off", "Song-Erkennung ist an, aber der AcoustID-Schlüssel fehlt.");
  let payload;
  try {
    const response = await request(fetchImpl, `https://api.acoustid.org/v2/lookup?format=json&client=${encodeURIComponent(apiKey)}&trackid=9ff43b6a-4f16-427c-93c2-92307ca505e0`);
    payload = await response.json();
  } catch (err) {
    return result("recognition", "warn", "AcoustID war für die Prüfung nicht erreichbar.", String(err?.message || err));
  }
  if (payload?.status === "ok") return result("recognition", "ok", "AcoustID-Schlüssel gültig.");
  if (payload?.error?.code === 4) return result("recognition", "fail", "AcoustID lehnt den Schlüssel ab.");
  return result("recognition", "warn", `AcoustID antwortet unerwartet: ${payload?.error?.message || "ohne Status"}.`);
}

/** Top.gg, Discord Bot List, Bots.gg: did the last server count arrive? */
export async function checkBotLists({ lists = [], now = Date.now() }) {
  const enabled = lists.filter((list) => list.enabled);
  if (!enabled.length) return result("botLists", "off", "Keine Bot-Liste eingerichtet.");
  const lines = [];
  let state = "ok";
  for (const list of enabled) {
    const sync = list.lastStatsSync;
    const at = sync?.at ? Date.parse(sync.at) : Number.NaN;
    if (!sync || !Number.isFinite(at)) {
      lines.push(`${list.name}: noch nichts gemeldet`);
      if (state === "ok") state = "warn";
    } else if (sync.ok === false) {
      lines.push(`${list.name}: Fehler – ${sync.error || "unbekannt"}`);
      state = "fail";
    } else if (now - at > 3 * 60 * 60_000) {
      lines.push(`${list.name}: letzte Meldung vor ${Math.round((now - at) / 3_600_000)} Std.`);
      if (state === "ok") state = "warn";
    } else {
      lines.push(`${list.name}: ok`);
    }
  }
  const summary = state === "ok"
    ? `${enabled.map((list) => list.name).join(", ")} bekommen die Server-Zahlen.`
    : lines.filter((line) => !line.endsWith(": ok")).join(" · ");
  return result("botLists", state, summary, lines.join("\n"));
}

/** The operator's alarm channel: the webhook still exists (nothing is posted). */
export async function checkOperatorWebhook({ env, fetchImpl }) {
  const url = text(env.OPERATOR_WEBHOOK_URL);
  if (!url) return result("operatorWebhook", "off", "Kein Alarm-Kanal – rote Kacheln melden sich nirgends.");
  let response;
  try {
    response = await request(fetchImpl, url);
  } catch (err) {
    return result("operatorWebhook", "warn", "Discord war für die Prüfung nicht erreichbar.", String(err?.message || err));
  }
  if (response.status === 404 || response.status === 401) {
    return result("operatorWebhook", "fail", "Den Alarm-Webhook gibt es nicht mehr – in Discord neu anlegen und eintragen.");
  }
  if (!response.ok) return result("operatorWebhook", "warn", `Discord antwortet mit HTTP ${response.status}.`);
  return result("operatorWebhook", "ok", "Alarm-Kanal erreichbar.");
}

/**
 * The website from outside: the login link lands at Discord with the right
 * redirect URI, share links point at the website.
 */
export async function checkWebsite({ env, fetchImpl, storedRedirectUri = "" }) {
  const origin = publicWebsiteOrigin(env, { stored: storedRedirectUri });
  const problems = [];
  let loginResponse;
  try {
    loginResponse = await request(fetchImpl, `${origin}/api/auth/discord/login?redirect=1&nextPage=dashboard`, { redirect: "manual" });
  } catch (err) {
    return result("website", "warn", `Der Server erreicht ${origin} nicht selbst (z. B. im Heimnetz ohne Hairpin-NAT).`, String(err?.message || err));
  }
  const location = loginResponse.headers.get("location") || "";
  if (loginResponse.status !== 302 || !location.startsWith("https://discord.com/")) {
    problems.push(`Login-Link: HTTP ${loginResponse.status} statt Weiterleitung zu Discord`);
  } else {
    const redirect = new URL(location).searchParams.get("redirect_uri") || "";
    if (originOf(redirect) !== origin) problems.push(`Login schickt Discord zu ${redirect}`);
  }
  try {
    const share = await request(fetchImpl, `${origin}/api/share/page/premium`);
    const html = await share.text();
    const ogUrl = /<meta property="og:url" content="([^"]+)"/.exec(html)?.[1] || "";
    if (share.status === 200 && ogUrl && !ogUrl.startsWith(`${origin}/`)) problems.push(`Share-Links zeigen auf ${originOf(ogUrl)}`);
  } catch {
    // The login answered, so a failing share page is its own problem.
    problems.push("Share-Seite antwortet nicht");
  }
  if (problems.length) return result("website", "fail", problems.join(" · "));
  return result("website", "ok", `${origin}: Login und Share-Links in Ordnung.`);
}

/** The running version against the newest release on GitHub. */
export async function checkVersion({ runningVersion, fetchImpl, repo = "Tabsi1998/OmniFM" }) {
  let latest = "";
  try {
    const response = await request(fetchImpl, `https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
    if (response.ok) latest = text((await response.json())?.tag_name);
  } catch {
    latest = "";
  }
  if (!latest) return result("version", "warn", `Läuft: ${runningVersion || "?"} · GitHub war nicht erreichbar.`);
  if (isOlderVersion(runningVersion, latest)) {
    return result("version", "warn", `Läuft: ${runningVersion} · Update auf ${latest.replace(/^v/, "")} verfügbar.`);
  }
  return result("version", "ok", `Läuft: ${runningVersion} – aktuell.`);
}

/** The station catalogue: streams the station check finds down or suddenly named otherwise. */
export async function checkStations({ report = [] }) {
  if (!report.length) return result("stations", "off", "Die Stream-Prüfung läuft nicht oder hat noch nichts geprüft.");
  const down = report.filter((entry) => entry?.status === "down" && Number(entry.consecutiveFailures) >= 2);
  // #325: a stream that suddenly sends another name may play something else now.
  const renamed = report.filter((entry) => entry?.streamNameChange?.to);
  if (!down.length && !renamed.length) return result("stations", "ok", `Alle ${report.length} geprüften Sender erreichbar.`);
  const label = (entry) => entry.name || entry.key;
  const listed = (entries) => `${entries.slice(0, 3).map(label).join(", ")}${entries.length > 3 ? " …" : ""}`;
  const parts = [];
  if (down.length) parts.push(`${down.length} von ${report.length} Sendern ausgefallen: ${listed(down)}.`);
  if (renamed.length) {
    parts.push(`${renamed.length} ${renamed.length === 1 ? "Stream heißt" : "Streams heißen"} jetzt anders: ${listed(renamed)} – prüfen, ob noch das Richtige läuft.`);
  }
  const detail = [
    ...down.map((entry) => `${label(entry)}: ${entry.error || "keine Antwort"}`),
    ...renamed.map((entry) => `${label(entry)}: "${entry.streamNameChange.from}" → "${entry.streamNameChange.to}"`),
  ].join("\n");
  return result("stations", "warn", parts.join(" "), detail);
}

/**
 * The imprint, the privacy policy and the terms (#424): what visitors see,
 * against what has to be there. Yellow, not red: nothing is broken, and a
 * red check would page the operator.
 */
/** @param {{ ownerConfig?: any, env?: NodeJS.ProcessEnv }} options */
export function checkLegal({ ownerConfig = {}, env = process.env }) {
  const answers = { legal: legalNotice(ownerConfig, env), privacy: privacyNotice(ownerConfig, env), terms: termsNotice(ownerConfig, env) };
  const items = legalChecklist(answers, ownerConfig?.company?.legalNotApplicable);
  const missing = items.filter((item) => item.state === "missing");
  const open = items.filter((item) => item.state === "open");
  const pageOf = (item) => LEGAL_PAGES.find((page) => page.key === item.page)?.label || item.page;
  const detail = [...missing, ...open]
    .map((item) => `${item.state === "missing" ? "✕ fehlt" : "? prüfen"}: ${item.label} (${pageOf(item)})`)
    .join("\n") || null;
  if (missing.length) {
    return result("legal", "warn", `${missing.length} ${missing.length === 1 ? "Pflichtangabe fehlt" : "Pflichtangaben fehlen"}: ${missing.map((item) => item.label).join(", ")}.`, detail);
  }
  if (open.length) {
    return result("legal", "warn", `${open.length} ${open.length === 1 ? "Punkt ist" : "Punkte sind"} offen: trifft das auf dich zu? Eintragen oder „Trifft nicht zu“ wählen.`, detail);
  }
  return result("legal", "ok", "Impressum, Datenschutzerklärung und Nutzungsbedingungen haben alles, was hinein muss.");
}

/** What the cockpit shows, in order, with the one page to fix it (frontend/src/lib/ownerNavigation.js). */
export const OWNER_STATUS_CHECKS = Object.freeze([
  { key: "bots", label: "Bots", area: "monitoring" },
  { key: "discordLogin", label: "Discord-Login", area: "cfg-login" },
  { key: "website", label: "Website", area: "cfg-login" },
  { key: "proxy", label: "Besucher-Adressen", area: null },
  { key: "mongo", label: "Datenbank", area: null },
  { key: "secrets", label: "Geheimnisse", area: null },
  { key: "smtp", label: "E-Mail (SMTP)", area: "cfg-email" },
  { key: "recognition", label: "Song-Erkennung", area: "cfg-recognition" },
  { key: "operatorWebhook", label: "Alarm-Kanal", area: "cfg-alerts" },
  { key: "botLists", label: "Bot-Listen", area: "cfg-directories" },
  { key: "stations", label: "Sender", area: "stations" },
  { key: "legal", label: "Rechtliches", area: "company" },
  { key: "version", label: "Version", area: null },
]);

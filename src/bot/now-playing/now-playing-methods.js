// Now-playing message: embed, buttons, channel choice, upsert, refresh loop,
// song history and listening stats embeds, and the now-playing buttons.
// BotRuntime methods, moved out of runtime.js unchanged (#210) and mixed into
// BotRuntime.prototype there, so `this` is the runtime as before.
import {
  ChannelType,
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from "discord.js";
import { log } from "../../lib/logging.js";
import {
  buildNowPlayingSignature,
  getNowPlayingCandidateIds,
} from "../../lib/now-playing-target.js";
import { recordSongPlay } from "../../song-plays-store.js";
import { nowPlayingTrackFields } from "./track-fields.js";
import {
  clipText,
  applyJitter,
  NOW_PLAYING_ENABLED,
  NOW_PLAYING_POLL_MS,
  SONG_HISTORY_ENABLED,
  SONG_HISTORY_MAX_PER_GUILD,
  SONG_HISTORY_DEDUPE_WINDOW_MS,
  NOW_PLAYING_COVER_ENABLED,
} from "../../lib/helpers.js";
import { normalizeTrackSearchText } from "../../services/now-playing.js";
import { fetchStationSnapshot } from "../../services/omnifm-radio-now-playing.js";
import { appendSongHistory, getSongHistory } from "../../song-history-store.js";
import { STATIONS_COMPONENT_ID_OPEN } from "../runtime-links.js";
import { getRuntimeConnectedChannelId, isRuntimePlaybackActive } from "../runtime-live-state.js";
import { NP_PREFIX, getTierConfig } from "../runtime-shared.js";
import { derivePlaybackPhase } from "../playback-phase.js";
import { isComponentsV2Message } from "../../discord/ui/index.js";
import { effectivePanelDesign, panelDesignSignature } from "../../lib/panel-design.js";
import { seasonSignature, serverSeason } from "../season-look.js";
import { sendNewYearGreeting } from "../season-greeting.js";
import { adventDoorFor } from "../advent-calendar.js";
import { eggSignature } from "../easter-eggs.js";
import { ownerSettings } from "../../lib/owner-settings-cache.js";
import { botTranslator } from "../../lib/bot-i18n.js";

// #266: the panel is a Components V2 container. NOW_PLAYING_LAYOUT=classic
// keeps the old embed for one release as a way back.
export const NOW_PLAYING_LAYOUT = String(process.env.NOW_PLAYING_LAYOUT || "panel").trim().toLowerCase();

export function hexColor(value) {
  const match = String(value || "").trim().match(/^#?([0-9a-f]{6})$/i);
  return match ? Number.parseInt(match[1], 16) : null;
}

export function musicBrainzUrlFor(meta) {
  if (meta?.musicBrainzReleaseId) return `https://musicbrainz.org/release/${encodeURIComponent(meta.musicBrainzReleaseId)}`;
  if (meta?.musicBrainzRecordingId) return `https://musicbrainz.org/recording/${encodeURIComponent(meta.musicBrainzRecordingId)}`;
  return null;
}

/** The last three songs before the current one, newest first. */
export function recentSongTitles(guildId, currentDisplayTitle) {
  const current = String(currentDisplayTitle || "").trim().toLowerCase();
  try {
    return getSongHistory(guildId, { limit: 4 })
      .map((entry) => String(entry?.displayTitle || "").trim())
      .filter((entry) => entry && entry.toLowerCase() !== current)
      .slice(0, 3);
  } catch {
    return [];
  }
}

export function httpsUrlOrNull(value) {
  const url = String(value || "").trim();
  return url.toLowerCase().startsWith("https://") ? url : null;
}

const nowPlayingMethods = {
  logNowPlayingIssue(guildId, state, message) {
    const now = Date.now();
    const cooldownMs = 120_000;
    if (state.nowPlayingLastErrorAt && now - state.nowPlayingLastErrorAt < cooldownMs) return;
    state.nowPlayingLastErrorAt = now;
    log("INFO", `[${this.config.name}] NowPlaying guild=${guildId}: ${message}`);
  },

  markNowPlayingTargetDirty(state, preferredChannelId = null) {
    const normalizedPreferredChannelId = String(preferredChannelId || "").trim();
    const currentTargetChannelId = String(state?.nowPlayingChannelId || "").trim();
    if (normalizedPreferredChannelId && currentTargetChannelId === normalizedPreferredChannelId) {
      return false;
    }

    state.nowPlayingMessageId = null;
    state.nowPlayingSignature = null;
    if (!normalizedPreferredChannelId || currentTargetChannelId !== normalizedPreferredChannelId) {
      state.nowPlayingChannelId = null;
    }
    return true;
  },

  canSendNowPlayingToChannel(channel, me) {
    if (!channel || typeof channel.send !== "function") return false;
    if (!me) return false;
    if (channel.isThread?.() && channel.archived) return false;
    const perms = channel.permissionsFor?.(me);
    return Boolean(perms?.has(PermissionFlagsBits.ViewChannel) && perms?.has(PermissionFlagsBits.SendMessages));
  },

  async fetchGuildChannelById(guild, channelId) {
    const normalizedChannelId = String(channelId || "").trim();
    if (!normalizedChannelId) return null;
    return guild.channels.cache.get(normalizedChannelId)
      || await guild.channels.fetch(normalizedChannelId).catch(() => null);
  },

  scoreNowPlayingFallbackChannel(channel) {
    const name = String(channel?.name || "").toLowerCase();
    let score = 0;
    if (name.includes("now-playing") || name.includes("nowplaying")) score += 500;
    if (name.includes("music") || name.includes("radio") || name.includes("musik")) score += 420;
    if (name.includes("bot") || name.includes("command") || name.includes("kommando")) score += 260;
    if (name.includes("general") || name.includes("allgemein")) score += 180;
    if (channel?.type === ChannelType.GuildText || channel?.type === ChannelType.GuildAnnouncement) score += 120;
    score -= Number(channel?.rawPosition || 0);
    return score;
  },

  normalizeNowPlayingValue(value, station, meta = null, maxLength = 240) {
    const normalized = clipText(String(value || "").trim(), maxLength);
    if (!normalized) return null;

    const lower = normalized.toLowerCase();
    const blockedValues = new Set(["-", "--", "n/a", "na", "none", "null", "undefined", "unknown"]);
    if (blockedValues.has(lower)) return null;

    const knownStationTexts = [
      station?.name,
      meta?.name,
      meta?.description,
    ]
      .map((item) => String(item || "").trim().toLowerCase())
      .filter(Boolean);

    if (knownStationTexts.includes(lower)) return null;
    return normalized;
  },

  isFreshNowPlayingTrack(meta) {
    const detectedAtMs = Number.parseInt(String(meta?.trackDetectedAtMs || 0), 10);
    if (!Number.isFinite(detectedAtMs) || detectedAtMs <= 0) return false;
    return (Date.now() - detectedAtMs) <= (NOW_PLAYING_POLL_MS * 4);
  },

  buildTrackSearchQuery(station, meta) {
    const artist = normalizeTrackSearchText(this.normalizeNowPlayingValue(meta?.artist, station, meta, 100));
    const title = normalizeTrackSearchText(this.normalizeNowPlayingValue(meta?.title, station, meta, 120));
    const displayTitle = normalizeTrackSearchText(this.normalizeNowPlayingValue(meta?.displayTitle || meta?.streamTitle, station, meta, 180));
    const query = artist && title ? `${artist} ${title}` : displayTitle;
    return clipText(query || "", 180) || null;
  },

  buildTrackLinkComponentsLegacy(guildId, station, meta) {
    const query = this.buildTrackSearchQuery(station, meta);
    if (!query) return [];

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel("▶ YouTube")
        .setEmoji("\u25b6")
        .setURL(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`),
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel("♫ Spotify")
        .setURL(`https://open.spotify.com/search/${encodeURIComponent(query)}`)
    );

    return [row];
  },

  buildTrackLinkComponents(guildId, station, meta) {
    const language = this.resolveGuildLanguage(guildId);
    const t = botTranslator(language);
    const rows = [];

    // Steuerungs-Row (immer sichtbar): Pause/Weiter · Stop · Lautstärke -/+ · Sender wechseln.
    const state = this.guildState.get(guildId);
    const status = state?.player?.state?.status;
    const paused = status === "paused" || status === "autopaused";
    const controlRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${NP_PREFIX}toggle`)
        .setStyle(paused ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setEmoji(paused ? "\u25b6" : "\u23f8")
        .setLabel(paused ? (t("Weiter", "Resume")) : "Pause"),
      new ButtonBuilder()
        .setCustomId(`${NP_PREFIX}stop`)
        .setStyle(ButtonStyle.Danger)
        .setEmoji("\u23f9")
        .setLabel("Stop"),
      new ButtonBuilder()
        .setCustomId(`${NP_PREFIX}voldown`)
        .setStyle(ButtonStyle.Secondary)
        .setEmoji("\u{1f509}"),
      new ButtonBuilder()
        .setCustomId(`${NP_PREFIX}volup`)
        .setStyle(ButtonStyle.Secondary)
        .setEmoji("\u{1f50a}"),
      new ButtonBuilder()
        .setCustomId(STATIONS_COMPONENT_ID_OPEN)
        .setStyle(ButtonStyle.Primary)
        .setEmoji("\u{1f4fb}")
        .setLabel(t("Sender", "Stations")),
    );
    rows.push(controlRow);

    // Backup station active: one click brings the preferred station back or
    // keeps the backup for good (#216).
    if (
      state?.failoverActive === true
      && state.desiredStationKey
      && state.desiredStationKey !== state.currentStationKey
    ) {
      const desiredName = clipText(state.desiredStationName || state.desiredStationKey, 50);
      const currentName = clipText(state.currentStationName || state.currentStationKey, 50);
      rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`${NP_PREFIX}failback`)
          .setStyle(ButtonStyle.Primary)
          .setEmoji("\u21a9")
          .setLabel(clipText(t("Zurück zu {station}", "Back to {station}", { station: desiredName }), 80)),
        new ButtonBuilder()
          .setCustomId(`${NP_PREFIX}keepstation`)
          .setStyle(ButtonStyle.Secondary)
          .setEmoji("\u2714")
          .setLabel(clipText(t("{station} behalten", "Keep {station}", { station: currentName }), 80)),
      ));
    }

    // Link-Row (nur wenn ein Track erkannt wurde): YouTube / Spotify / MusicBrainz.
    const query = this.buildTrackSearchQuery(station, meta);
    if (query) {
      const buttons = [
        new ButtonBuilder()
          .setCustomId(`${NP_PREFIX}save`)
          .setStyle(ButtonStyle.Secondary)
          .setEmoji("\u{1f4be}")
          .setLabel(t("Merken", "Save")),
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setLabel(t("YouTube-Suche", "YouTube search"))
          .setURL(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`)
          .setEmoji("\u{1f4fa}"),
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setLabel(t("Spotify-Suche", "Spotify search"))
          .setURL(`https://open.spotify.com/search/${encodeURIComponent(query)}`)
          .setEmoji("\u{1f3b5}"),
      ];

      const musicBrainzUrl = meta?.musicBrainzReleaseId
        ? `https://musicbrainz.org/release/${encodeURIComponent(meta.musicBrainzReleaseId)}`
        : (meta?.musicBrainzRecordingId
          ? `https://musicbrainz.org/recording/${encodeURIComponent(meta.musicBrainzRecordingId)}`
          : null);

      if (musicBrainzUrl) {
        buttons.push(
          new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel("MusicBrainz")
            .setURL(musicBrainzUrl)
            .setEmoji("\u{1f9e0}")
        );
      }

      rows.push(new ActionRowBuilder().addComponents(...buttons));
    }

    return rows;
  },

  buildNowPlayingSourceSummary(language, meta, hasTrack) {
    const t = botTranslator(language);
    const metadataSource = String(meta?.metadataSource || "").trim().toLowerCase();
    const metadataStatus = String(meta?.metadataStatus || (hasTrack ? "ok" : "empty")).trim().toLowerCase();
    const recognitionConfidence = Number.parseFloat(String(meta?.recognitionConfidence ?? ""));

    let sourceLabel = t("Unbekannt", "Unknown");
    let sourceDetail = sourceLabel;
    let sourceNote = null;

    if (metadataSource === "icy") {
      sourceLabel = t("Sender-Metadaten", "Station metadata");
      sourceDetail = sourceLabel;
    } else if (metadataSource === "recognition") {
      sourceLabel = t("Audio-Fingerprint", "Audio fingerprint");
      sourceDetail = [
        meta?.recognitionProvider || "AcoustID",
        Number.isFinite(recognitionConfidence) ? `${Math.round(recognitionConfidence * 100)}%` : "",
      ].filter(Boolean).join(" | ") || sourceLabel;
      sourceNote = t("Per Audio-Fingerprint erkannt.", "Matched via audio fingerprint.");
    } else if (metadataSource === "icy+recognition") {
      sourceLabel = t("Metadaten + Fingerprint", "Metadata + fingerprint");
      sourceDetail = [
        t("Sender-Metadaten ergänzt", "Station metadata enriched"),
        meta?.recognitionProvider || "AcoustID",
        Number.isFinite(recognitionConfidence) ? `${Math.round(recognitionConfidence * 100)}%` : "",
      ].filter(Boolean).join(" | ");
      sourceNote = t("Senderdaten wurden per Audio-Fingerprint ergänzt.", "Station data was enriched via audio fingerprint.");
    } else if (metadataSource === "stream") {
      sourceLabel = t("Stream-Info", "Stream info");
      sourceDetail = sourceLabel;
    } else if (metadataSource === "azuracast") {
      // OmniFM Radio (#591): the title comes from the station's own AzuraCast API.
      sourceLabel = t("Sender-API", "Station API");
      sourceDetail = sourceLabel;
    }

    let metadataHint = null;
    if (!hasTrack) {
      metadataHint = metadataStatus === "unsupported"
        ? t("Dieser Stream sendet aktuell keine lesbaren Songdaten.", "This stream is not sending readable track data right now.")
        : t("Dieser Sender liefert aktuell keine verwertbaren Songdaten.", "This station is not providing usable track data right now.");
    }

    return { metadataSource, sourceLabel, sourceDetail, sourceNote, metadataHint };
  },

  async resolveNowPlayingChannel(guildId, state) {
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) return null;

    const me = await this.resolveBotMember(guild);
    if (!me) return null;

    const settings = await this.loadGuildSettingsCached?.(guildId).catch(() => null);
    const uniqueCandidateIds = getNowPlayingCandidateIds(state, guild, {
      configuredChannelId: settings?.nowPlayingChannelId || null,
    });

    for (const candidateId of uniqueCandidateIds) {
      // eslint-disable-next-line no-await-in-loop -- the first channel that still exists wins
      const channel = await this.fetchGuildChannelById(guild, candidateId);
      if (this.canSendNowPlayingToChannel(channel, me)) {
        return channel;
      }
    }

    if (!guild.channels?.cache?.size) {
      await guild.channels.fetch().catch(() => null);
    }

    const fallbackChannels = [...guild.channels.cache.values()].filter((channel) => {
      if (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) {
        return false;
      }
      return this.canSendNowPlayingToChannel(channel, me);
    });

    fallbackChannels.sort((a, b) => this.scoreNowPlayingFallbackChannel(b) - this.scoreNowPlayingFallbackChannel(a));
    return fallbackChannels[0] || null;
  },

  /** #426: the server's season from its cached settings (like the panel look below). */
  getGuildSeason(guildId) {
    let settings;
    try {
      settings = this.getCachedGuildSettings?.(guildId) || null;
    } catch {
      settings = null;
    }
    return serverSeason(guildId, settings);
  },

  /** #428: today's Advent door for the panel's button, or null. */
  getAdventDoor(guildId) {
    let settings;
    try {
      settings = this.getCachedGuildSettings?.(guildId) || null;
    } catch {
      settings = null;
    }
    return adventDoorFor({ guildId, settings: settings || {}, owner: ownerSettings()?.seasons });
  },

  /** #426: at midnight once per server and year, into the panel's channel (season-greeting.js). */
  sendNewYearGreeting(guildId, channel, season) {
    return sendNewYearGreeting(this, { guildId, channel, season });
  },

  /** The server's panel look from the dashboard (#281); the standard look without Premium. */
  getPanelDesign(guildId) {
    let stored;
    try {
      stored = this.getCachedGuildSettings?.(guildId)?.panelDesign || null;
    } catch {
      stored = null;
    }
    return effectivePanelDesign(stored, getTierConfig(guildId).tier);
  },

  recordSongHistory(guildId, state, station, meta) {
    if (!SONG_HISTORY_ENABLED) return;
    if (!meta) return;

    const displayTitle = clipText(meta.displayTitle || meta.streamTitle || "", 220);
    if (!displayTitle) return;

    try {
      appendSongHistory(guildId, {
        botId: this.config.id,
        stationKey: state.currentStationKey || null,
        stationName: station?.name || state.currentStationName || null,
        displayTitle,
        streamTitle: clipText(meta.streamTitle || "", 220) || null,
        artist: clipText(meta.artist || "", 120) || null,
        title: clipText(meta.title || "", 120) || null,
        artworkUrl: clipText(meta.artworkUrl || "", 600) || null,
        timestampMs: Date.now(),
      }, {
        maxPerGuild: SONG_HISTORY_MAX_PER_GUILD,
        dedupeWindowMs: SONG_HISTORY_DEDUPE_WINDOW_MS,
      });
    } catch (err) {
      this.logNowPlayingIssue(guildId, state, `SongHistory: ${clipText(err?.message || String(err), 180)}`);
    }
  },

  async upsertNowPlayingMessage(guildId, state, payload, channelOverride = null) {
    const channel = channelOverride || await this.resolveNowPlayingChannel(guildId, state);
    if (!channel) return false;

    if (state.nowPlayingChannelId && state.nowPlayingChannelId !== channel.id) {
      state.nowPlayingMessageId = null;
    }
    state.nowPlayingChannelId = channel.id;

    const isPanel = Boolean(Number(payload?.flags || 0) & MessageFlags.IsComponentsV2);
    const messagePayload = isPanel
      ? {
        components: Array.isArray(payload?.components) ? payload.components : [],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] },
      }
      : { embeds: [], allowedMentions: { parse: [] }, components: [] };
    if (!isPanel && Array.isArray(payload?.embeds)) {
      messagePayload.embeds = payload.embeds;
    }
    if (!isPanel && Array.isArray(payload?.components)) {
      messagePayload.components = payload.components;
    }

    if (state.nowPlayingMessageId && channel.messages?.fetch) {
      let existing = await channel.messages.fetch(state.nowPlayingMessageId).catch(() => null);
      // An embed message cannot become a Components V2 panel (or back): the
      // old one goes and a new one is sent, so no duplicate stays (#266).
      if (existing && isComponentsV2Message(existing) !== isPanel) {
        await existing.delete?.().catch(() => null);
        state.nowPlayingMessageId = null;
        existing = null;
      }
      if (existing?.edit) {
        try {
          await existing.edit(messagePayload);
          return true;
        } catch (err) {
          this.logNowPlayingIssue(
            guildId,
            state,
            `Edit fehlgeschlagen in #${channel.name || channel.id}: ${clipText(err?.message || String(err), 160)}`
          );
          state.nowPlayingMessageId = null;
        }
      }
    }

    try {
      const sent = await channel.send(messagePayload);
      if (sent?.id) {
        state.nowPlayingMessageId = sent.id;
      }
      return true;
    } catch (err) {
      this.logNowPlayingIssue(
        guildId,
        state,
        `Senden fehlgeschlagen in #${channel.name || channel.id}: ${clipText(err?.message || String(err), 160)}`
      );
      return false;
    }
  },

  async updateNowPlayingEmbed(guildId, state, { force = false } = {}) {
    if (!NOW_PLAYING_ENABLED) return;
    if (!state.currentStationKey) return;
    if (!isRuntimePlaybackActive(this, guildId, state)) return;
    const channel = await this.resolveNowPlayingChannel(guildId, state);
    if (!channel) {
      this.logNowPlayingIssue(guildId, state, "Kein geeigneter Kanal für die Live-Einbettung gefunden.");
      return;
    }

    const stationKey = state.currentStationKey;
    const resolvedStation = this.getResolvedCurrentStation(guildId, state);
    const station = resolvedStation?.station || null;
    if (!station?.url) return;

    try {
      // OmniFM Radio: title from AzuraCast, ICY when it does not answer (#591).
      const snapshot = await fetchStationSnapshot(stationKey, station.url, { includeCover: NOW_PLAYING_COVER_ENABLED });
      if (state.currentStationKey !== stationKey) return;

      const previousMeta = state.currentMeta || {};
      // #548: during an ad break the spot is no song; the panel keeps the station.
      const { artist, title, streamTitle, displayTitle } = nowPlayingTrackFields(this, station, snapshot);
      const hasFreshTrack = Boolean(displayTitle || artist || title);
      const keepPreviousTrack = !hasFreshTrack && this.isFreshNowPlayingTrack(previousMeta);
      const sameTrackAsPrevious = Boolean(
        displayTitle
        && String(previousMeta.displayTitle || "").trim()
        && displayTitle.toLowerCase() === String(previousMeta.displayTitle || "").trim().toLowerCase()
      );

      const nextMeta = {
        name: this.normalizeNowPlayingValue(snapshot.name, station, snapshot, 120) || previousMeta?.name || station.name || stationKey,
        description: this.normalizeNowPlayingValue(snapshot.description, station, snapshot, 240) || previousMeta?.description || null,
        streamTitle: streamTitle || (keepPreviousTrack ? previousMeta.streamTitle || null : null),
        artist: artist || (keepPreviousTrack ? previousMeta.artist || null : null),
        title: title || (keepPreviousTrack ? previousMeta.title || null : null),
        displayTitle: displayTitle || (keepPreviousTrack ? previousMeta.displayTitle || null : null),
        artworkUrl: snapshot.artworkUrl || ((keepPreviousTrack || sameTrackAsPrevious) ? previousMeta.artworkUrl || null : null),
        album: this.normalizeNowPlayingValue(snapshot.album, station, snapshot, 120) || (keepPreviousTrack ? previousMeta.album || null : null),
        metadataSource: snapshot.metadataSource || previousMeta.metadataSource || null,
        metadataStatus: hasFreshTrack
          ? (snapshot.metadataStatus || "ok")
          : (keepPreviousTrack ? previousMeta.metadataStatus || "ok" : (snapshot.metadataStatus || "empty")),
        recognitionProvider: snapshot.recognitionProvider || (keepPreviousTrack ? previousMeta.recognitionProvider || null : null),
        recognitionConfidence: Number.isFinite(Number(snapshot.recognitionConfidence))
          ? Number(snapshot.recognitionConfidence)
          : (keepPreviousTrack && Number.isFinite(Number(previousMeta.recognitionConfidence))
            ? Number(previousMeta.recognitionConfidence)
            : null),
        musicBrainzRecordingId: snapshot.musicBrainzRecordingId || (keepPreviousTrack ? previousMeta.musicBrainzRecordingId || null : null),
        musicBrainzReleaseId: snapshot.musicBrainzReleaseId || (keepPreviousTrack ? previousMeta.musicBrainzReleaseId || null : null),
        updatedAt: new Date().toISOString(),
        trackDetectedAtMs: hasFreshTrack
          ? Date.now()
          : (keepPreviousTrack ? Number.parseInt(String(previousMeta.trackDetectedAtMs || 0), 10) || 0 : 0),
      };
      state.currentMeta = nextMeta;
      this.recordSongHistory(guildId, state, station, nextMeta);
      // #277: a template with {title}, {artist} or {listeners} follows the song.
      this.syncVoiceChannelStatus?.(guildId, state.currentStationName || station.name || stationKey).catch(() => null);
      // #278: every new song counts once for the weekly recap's top songs.
      const newSong = Boolean(hasFreshTrack && displayTitle && !sameTrackAsPrevious);
      if (newSong) {
        recordSongPlay(guildId, { artist, title, displayTitle }).catch(() => null);
      }

      // The favourites come from the settings; a changed list re-renders the panel (#276).
      await this.loadGuildSettingsCached?.(guildId).catch(() => null);
      // #429: from Palm Sunday to Easter Monday about every eighth new song brings an egg.
      if (newSong) {
        this.rollEasterEgg?.(guildId, state, displayTitle);
      } else if (state.easterEgg && (!nextMeta.displayTitle || !this.getEggHunt?.(guildId))) {
        state.easterEgg = null;
      }
      const favoritesKey = (this.getVisibleFavoriteStations?.(guildId) || []).map((favorite) => favorite.key).join(",");
      const designKey = panelDesignSignature(this.getPanelDesign(guildId));
      // #426: a new candle, midnight on New Year's Eve: the season redraws the panel too.
      const season = this.getGuildSeason(guildId);
      // #595: the LIVE badge comes and goes with the show.
      const radioLive = this.radioLiveForPanel(guildId, stationKey);
      const signature = `${buildNowPlayingSignature(stationKey, nextMeta, state, channel.id)}|fav:${favoritesKey}|design:${designKey}|season:${seasonSignature(season)}|advent:${this.getAdventDoor(guildId) || ""}|egg:${eggSignature(state.easterEgg)}|live:${radioLive ? `${radioLive.startedAt}:${radioLive.streamerName}` : ""}`;

      if (!force && signature === state.nowPlayingSignature) {
        return;
      }

      const listenerCount = this.getCurrentListenerCount(guildId, state);
      const voiceChannelId = getRuntimeConnectedChannelId(this, guildId, state, {
        includeObserved: true,
        includeLastKnown: true,
      }) || null;
      const playerStatus = state.player?.state?.status;
      const payload = this.buildNowPlayingMessagePayload(guildId, station, nextMeta, {
        stationKey,
        phase: derivePlaybackPhase(state),
        paused: playerStatus === "paused" || playerStatus === "autopaused",
        channelId: voiceChannelId,
        listenerCount,
        volume: state.volume,
        workerName: this.config.name,
        serverMuted: state.serverMuted === true,
        failover: state.failoverActive === true
          ? { active: true, desiredName: state.desiredStationName || state.desiredStationKey || "" }
          : null,
      });
      const sent = await this.upsertNowPlayingMessage(guildId, state, payload, channel);
      if (sent) {
        state.nowPlayingSignature = signature;
        // #426: at midnight, once per server and year, into the panel's channel only.
        this.sendNewYearGreeting?.(guildId, channel, season).catch(() => null);
      }
    } catch (err) {
      this.logNowPlayingIssue(guildId, state, clipText(err?.message || String(err), 200));
    }
  },

  startNowPlayingLoop(guildId, state) {
    this.clearNowPlayingTimer(state);
    state.nowPlayingSignature = null;
    if (!NOW_PLAYING_ENABLED || !state.currentStationKey) return;

    const taskId = `guild-${guildId}-nowplaying`;
    const update = async () => {
      try {
        await this.updateNowPlayingEmbed(guildId, state);
      } catch (err) {
        this.logNowPlayingIssue(guildId, state, clipText(err?.message || String(err), 200));
      }
    };

    // Enqueue first update immediately
    this.nowPlayingQueue.enqueue(taskId, update);

    // Schedule recurring updates with jitter to spread load
    const scheduleNextUpdate = () => {
      if (!state.currentStationKey) return; // Stop if station changed

      const jitterMs = applyJitter(NOW_PLAYING_POLL_MS, 0.2); // ±20% jitter
      state.nowPlayingRefreshTimer = setTimeout(() => {
        this.nowPlayingQueue.enqueue(taskId, update);
        scheduleNextUpdate(); // Reschedule next
      }, jitterMs);
    };

    scheduleNextUpdate();
  },

};

export { nowPlayingMethods };

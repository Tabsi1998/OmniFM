# Bot-Verzeichnisse und Stimm-Belohnung

OmniFM soll in Bot-Verzeichnissen stehen, damit mehr Server dazukommen (#639). Für den Discord-Shop braucht der Bot rund 75 Server. Die Einträge legt Fabian selbst an; hier stehen Vorlagen und die Einrichtung.

## Stimm-Belohnung (#639)

Eine neue Stimme auf top.gg oder discordbotlist.com bringt der Person Pro-Tage als Guthaben. Eingelöst wird auf einem Server: Der Server bekommt eine Pro-Lizenz `vote-<Server>`, die sich mit jeder Einlösung verlängert.

| Einstellung | Standard | Bedeutung |
| --- | --- | --- |
| `OMNIFM_VOTE_REWARD_DAYS` | `0` (aus) | Pro-Tage je neuer Stimme. top.gg zählt Wochenend-Stimmen doppelt, dann gibt es die doppelten Tage. |
| `OMNIFM_VOTE_REWARD_MAX_DAYS` | `30` | Höchstes Guthaben, und so weit darf eine Stimm-Lizenz höchstens in die Zukunft reichen. |

Regeln (`src/vote-rewards-store.js`, `src/premium/vote-rewards.js`):

- **Einmal je Stimme:** Webhook und Abgleich sehen dieselbe Stimme oft beide, ein alter top.gg-Webhook liefert keine Stimm-ID mit. Darum gibt es je Verzeichnis und Person höchstens eine Gutschrift in 11 Stunden (beide Verzeichnisse erlauben eine Stimme alle 12 Stunden). Die Sperre ist ein MongoDB-Dokument, zwei Prozesse schreiben also nie doppelt.
- **Keine Nachzahlung:** Stimmen, die älter als 24 Stunden sind (zum Beispiel aus dem ersten Abgleich), bringen nichts.
- **Bezahlt geht vor:** Läuft auf dem Server eine gekaufte Lizenz oder ein Discord-Abo, wird nichts eingelöst und das Guthaben bleibt. Beginnt ein Discord-Abo, während die Stimm-Lizenz läuft, merkt es sich diese und hängt sie nach dem Ende wieder an.
- **Obergrenze:** Tage über der Grenze bleiben im Guthaben.
- **Nur mit MongoDB**, in Split und Monolith gleich.
- **/mydata:** Guthaben und letzte belohnte Stimme stehen in der Datei und werden mit „Alles löschen“ entfernt. Schon eingelöste Tage bleiben beim Server.

Eingelöst wird ab Teil 2 mit `/vote` (siehe unten). Bis dahin sammelt sich nur das Guthaben, wenn die Belohnung schon an ist.

**Zum Abwägen:** Mit 1 Tag je Stimme bekommt jemand, der auf beiden Verzeichnissen alle 12 Stunden abstimmt, bis zu 4 Pro-Tage am Tag, Pro also dauerhaft. So machen es viele Bots („Vote für Premium“), und es treibt das Ranking. Wer das nicht will, nimmt nur ein Verzeichnis oder hält die Obergrenze klein (zum Beispiel 7 Tage).

## Einrichtung (Fabian)

Werte gehören in die `.env` auf dem Server, nie ins Repo.

1. **top.gg:** Bot anmelden, Prüfung abwarten. Unter *Webhooks* die Adresse `https://<Domain>/api/topgg/webhook` eintragen und ein eigenes Geheimnis setzen. In der `.env`: `TOPGG_ENABLED=1`, `TOPGG_BOT_ID`, `TOPGG_TOKEN`, `TOPGG_WEBHOOK_SECRET`. Mit „Test“ prüfen: Im Owner-Bereich unter `/api/topgg/status` steht danach das Test-Ereignis.
2. **discordbotlist.com:** Bot anmelden. Webhook-Adresse `https://<Domain>/api/discordbotlist/vote`, Geheimnis setzen. In der `.env`: `DISCORDBOTLIST_ENABLED=1`, `DISCORDBOTLIST_BOT_ID`, `DISCORDBOTLIST_SLUG`, `DISCORDBOTLIST_TOKEN`, `DISCORDBOTLIST_WEBHOOK_SECRET`.
3. **discord.bots.gg:** nur Eintrag und Server-Zahl (`BOTSGG_*`). Stimmen gibt es dort nicht, also auch keine Belohnung.
4. **Belohnung einschalten**, wenn `/vote` da ist: `OMNIFM_VOTE_REWARD_DAYS=1`, `OMNIFM_VOTE_REWARD_MAX_DAYS` nach Wunsch. `/api/vote-events/status` zeigt unter `rewardReadiness` die eingestellten Werte.

Server-Zahl und Befehle schickt OmniFM selbst an die Verzeichnisse, sobald sie eingeschaltet sind.

## Texte

Die Verzeichnisse sind englischsprachig; top.gg zeigt die Beschreibung so, wie sie ist. Deutsch steht darunter, falls ein Verzeichnis eine zweite Sprache zulässt.

### Kurzbeschreibung (unter 200 Zeichen)

> 24/7 radio for your voice channel: 120 hand-picked stations, song titles live, a station poll for your server and a dashboard. Plays on, even when a stream fails.

> 24/7-Radio für deinen Sprachkanal: 120 ausgewählte Sender, Songtitel live, Sender-Umfragen und ein Dashboard. Fällt ein Stream aus, spielt OmniFM weiter.

### Lange Beschreibung (Markdown)

```markdown
# OmniFM – 24/7 radio for Discord

Put a radio station in your voice channel and let it run. OmniFM plays around the clock,
reconnects on its own and switches to a backup station when a stream fails.

## What you get
- **120 hand-picked stations** – pop, rock, lo-fi, electronic, jazz, news and more. `/play` finds them as you type.
- **Now playing, live** – title, artist and cover in the panel. Save a song with one click (`/saved`).
- **Station polls** – `/poll` lets your server vote which station plays next.
- **Events** – start a station at a set time, once or every week.
- **Dashboard** – stations, roles and statistics for your server, in the browser.
- **Nine languages** – English, German, French, Spanish, Italian, Polish, Turkish, Portuguese and Dutch.
- **Your data, your call** – `/mydata` shows everything OmniFM keeps about you and deletes it.

## Free and Pro
Free: 2 radio bots per server, 64 kbit/s.
Pro: 8 bots, 128 kbit/s, faster reconnect, unlimited events.
Ultimate: 16 bots, 320 kbit/s and your own stations.

**Vote for OmniFM and get Pro days for your server.**

## Get started
1. Invite OmniFM.
2. `/setup` – pick a voice channel and a station.
3. Done. `/help` shows everything else.
```

Vor dem Eintragen prüfen: Senderzahl (`stations.json`, heute 120), Plan-Werte (`src/config/plan-features.js`) und dass die Zeile zur Stimm-Belohnung erst stehen bleibt, wenn sie an ist.

### Tags

`music`, `radio`, `24/7`, `lofi`, `voice`, `multilingual`, `dashboard`, `fun`

### Links

- Website: die öffentliche Adresse (`OMNIFM_BASE_URL`)
- Support-Server: die Einladung zum OmniFM-Support-Server
- Datenschutz: `/privacy` auf der Website (top.gg verlangt sie)

## Bilder

Vorhanden in `frontend/public/brand/`:

| Zweck | Datei | Größe |
| --- | --- | --- |
| Avatar / Icon | `omnifm-discord-avatar.png` | 1024 × 1024 |
| Banner (top.gg, discordbotlist) | `omnifm-banner.png` | 2400 × 960 |
| Banner hell | `omnifm-banner-light.png` | 2400 × 960 |

Fehlen noch, als Screenshots aus Discord (nur mit einem Test-Server, keine echten Namen oder Profilbilder):

1. Das Jetzt-läuft-Panel mit Titel und Cover.
2. `/play` mit der Autovervollständigung.
3. Eine laufende Sender-Umfrage (`/poll`).
4. Das Dashboard (Senderliste oder Statistik).
5. `/vote` mit Guthaben (nach Teil 2).

Format: PNG, 16:9 (zum Beispiel 1600 × 900).

## Teil 2 (Vorschlag)

- `/vote`: Links zu top.gg und discordbotlist.com, das eigene Guthaben und ein Knopf „Auf diesem Server einlösen“ (nur mit Recht „Server verwalten“). Baut auf `redeemVoteReward` auf.
- Freiwillige Erinnerung per DM, wenn die nächste Stimme möglich ist.
- Zeile zum Guthaben in `/mydata`.

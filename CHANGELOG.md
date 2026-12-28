# Changelog

Alle Versionen von OmniFM. Neue Versionen stehen oben. Die Versionsnummer
folgt [SemVer](https://semver.org/lang/de/): Die erste Zahl steigt bei
Änderungen, die bestehende Einrichtungen brechen können, die zweite bei neuen
Funktionen, die dritte bei reinen Fehlerbehebungen. Wie ein Release entsteht,
steht in `scripts/release.mjs`.

## Unveröffentlicht

### Neu

- **Pause, Weiter und Stopp in der Discord Activity:** Wer im Sprachkanal ist,
  pausiert, setzt fort oder stoppt in der OmniFM-Activity den Bot, der dort
  spielt. Es gelten dieselben `/perm`-Regeln wie für `/pause`, `/resume` und
  `/stop`; die Activity zeigt, wenn ein Bot pausiert ist. (Teil 3 von #308)
- **Echte Discord-Clips vorbereitet:** Die Seite „Erste Schritte“ und das
  How-To auf der Startseite können zu jedem Schritt einen echten Clip aus
  Discord zeigen, der `/setup`-Clip steht beim Schritt „Radio starten“:
  stumm, als Schleife, mit Standbild, geladen erst beim Hinscrollen, mit
  einem Knopf zum Anhalten, nur im Blick abgespielt und mit Untertiteln als
  Text in allen neun Sprachen.
  `scripts/prepare-discord-clips.mjs` schneidet die Aufnahmen zu, entfernt
  den Ton und hält jede Datei unter 1,5 MB; das Drehbuch steht in
  `docs/discord-clips.md`. Bis die Clips da sind, bleiben die gezeichneten
  Demos. (#433)
- **Lautstärke in der Discord Activity:** Wer im Sprachkanal ist, stellt in
  der OmniFM-Activity die Lautstärke des Bots, der dort spielt, mit einem
  Regler. Es gilt dieselbe `/perm`-Regel wie für `/setvolume`; ein Bot in
  einem anderen Kanal bleibt unberührt. (#631, Teil 2 von #308)
- **Wöchentlicher Nutzungsbericht für den Owner:** `GET /api/owner/usage-report`
  fasst die letzte abgeschlossene Kalenderwoche zusammen: Server neu, entfernt
  und aktiv, Hörstunden und Sitzungen gegen die Vorwoche, die fünf
  beliebtesten Sender des Katalogs, die Premium-Nutzung je Plan und die
  Probemonate getrennt davon (laufend, gestartet, ausgelaufen ohne Abo).
  `?format=text` liefert denselben Bericht als fertigen Text. Nur Summen,
  keine Server- oder Nutzernamen; es wird nichts Neues gespeichert. (#638)

### Verbessert

- **Willkommensnachricht nach dem Einladen:** Sie nennt jetzt die wichtigsten
  Befehle (`/play`, `/stop`, `/setup`, `/help`) und kommt nur einmal je
  Server. Wird OmniFM innerhalb der 30 Tage wieder eingeladen, bleibt sie
  aus. Abschalten für alle Server weiter mit `ONBOARDING_MESSAGE_ENABLED=0`.
  (#637)
- **Sender-Vorschläge mit Zeitgrenze:** `/sender-vorschlagen` nimmt je
  Person höchstens 5 Versuche in 24 Stunden an, auch fehlgeschlagene, und
  sagt, ab wann der nächste geht. Wer schon 3 Vorschläge in der Prüfung hat,
  bekommt das vor dem Stream-Test gesagt. Eine abgewiesene Einreichung
  startet keinen Stream-Test mehr. (#636)

### Behoben

- **DNS-Zeitgrenze für ausgehende Abrufe:** Eine hängende Namensauflösung
  hält Wiedergabe, Failback, Now-Playing und den Stream-Test nicht mehr
  fest. Nach `DNS_LOOKUP_TIMEOUT_MS` (Standard 7 s, 500 ms bis 30 s) gibt
  der Abruf auf; eine abgelaufene Auflösung wird nicht wiederholt, den
  nächsten Versuch übernimmt die Reconnect-Logik. Ein Abbruch durch den
  Aufrufer beendet auch die Auflösung sofort. (#573)

## 3.21.0 – 2026-11-18

Eigene Sender lassen sich jetzt bearbeiten und vor dem Speichern testen.
Dazu kommen ein barrierefreies Code-Fenster, ein Fix für die Ablaufdaten
von Lizenzen, echte Bot-Zahlen in `/api/health` und eine Website, die in
Suchmaschinen in allen neun Sprachen richtig erscheint.

### Neu

- **Stream testen:** Beim Anlegen und Bearbeiten eines eigenen Senders zeigt
  „Stream testen“ vor dem Speichern, ob er spielt, mit Format und Bitrate.
  Spielt er nicht, steht da der Grund, etwa „kein Audio“, „Zugriff
  verweigert (403)“, „Zeitüberschreitung“ oder „Playlist statt Stream“.
  Der Test geht über `safeFetch` und prüft jede Weiterleitung neu. Er
  sperrt Dienst-Ports wie SSH, MongoDB und Redis sowie die eigenen Adressen
  und erlaubt höchstens 6 Tests pro Minute (`CUSTOM_STATION_TEST_*`).
  Läuft der Server hinter NAT, gehört die eigene öffentliche IP in
  `CUSTOM_STATION_TEST_BLOCKED_HOSTS`. (#577)
- **Eigene Sender bearbeiten:** Name und URL lassen sich ändern, ohne den
  Sender zu löschen. Logo, Favoriten, Ordner, Tags und Events bleiben
  erhalten. (#576)

### Verbessert

- **Sicherheit bei Abrufen:** IPv4-kompatible IPv6-Adressen (`::/96`) gelten
  überall als privat. Die Audio-Prüfung bewertet einen Stream nur noch alle
  512 Bytes, ein bösartiger Sender kann den Bot damit nicht mehr auslasten.
  (#577)

### Behoben

- **Code- und Probemonat-Fenster** auf der Preisseite: Es ist jetzt ein echter
  Dialog und lässt sich mit Tastatur und Screenreader bedienen. Es bleibt
  offen, solange eine Anfrage läuft, und zoomt auf dem iPhone nicht mehr
  hinein. (#574)
- **Ablaufdatum von Lizenzen:** Wer in der Owner-Konsole nur die Notiz oder
  die E-Mail einer Lizenz geändert hat, hat dabei unbemerkt ihr Ende auf
  00:00 UTC dieses Tages gesetzt. Die Lizenz lief dadurch bis zu einem Tag
  zu früh ab. (#575)
- **`/api/health` am öffentlichen Eingang** meldet die echten Bot-Zahlen statt
  0. Ein externer Wächter schlägt deshalb keinen Fehlalarm mehr. (#569)
- **Suchmaschinen:** Dashboard, `/admin` und `/owner` stehen auf `noindex`.
  Die Sitemap führt jede Seite in allen neun Sprachen mit eigener Adresse.
  (#571)
- **Testalarm in der Owner-Konsole** läuft jetzt über denselben geschützten
  Weg wie echte Alarme. (#568)

### Intern

- Tests für die Lizenzverwaltung der Owner-Konsole, 22 Abläufe. (#575)
- Die Stream-Vertragstests laufen gegen einen lokalen Test-Sender statt
  gegen das Internet. (#570)
- Paket-Updates, darunter `mongodb` 7.9, `nodemailer` 10.5, `vite` 8.3.8,
  `jsdom` 31, `fastapi` 0.162.5 und `pymongo` 4.20. Ein Website-Test ist an
  jsdom 31 angepasst. (#578, #579, #580, #581, #583)
- Für die picomatch-Lücke gibt es noch keinen Fix. Sie betrifft nur das
  Bauen und Testen der Website und steht vorerst in der Baseline des
  Prüflaufs. (#585)

## 3.20.0 – 2026-11-13

Die Sender laufen verlässlicher, und OmniFM sagt dem Betreiber Bescheid,
wenn einer ausfällt. Dazu die Ergebnisse des Audits vom November:
Plan-Plätze nach Reihenfolge, frisch geprüfte Dashboard-Rechte, eine
vollständige Löschung nach dem Entfernen, ein sicherer Restore und
geschlossene Sicherheitslücken in den Abhängigkeiten.

### Neu

- **Meldung bei Sender-Ausfall:** Fällt ein Katalog-Sender aus, kommt eine
  gebündelte Discord-Nachricht an den Betreiber-Webhook, mit der
  eingestellten Erwähnung, dem Grund („Zugriff verweigert“, „kein Audio“,
  „DNS-Name nicht gefunden“ …) und einem Link ins Sender-Cockpit. Gemeldet
  wird erst nach 3 Fehlprüfungen über mindestens 15 Minuten, „wieder
  spielbar“ nach 2 guten Prüfungen. Ein Schalter steht in der Owner-Konsole
  unter Einstellungen › Alarme, Schwellen und Sperrzeit lassen sich per
  `OPERATOR_STATION_ALERT_*` einstellen. (#550)
- **Dashboard hört zu statt zu fragen:** Die Übersicht und die Live-Ansicht
  bekommen Änderungen über eine offene Verbindung (SSE) statt alle 5 bzw.
  15 Sekunden neu zu fragen. Ein Tab im Hintergrund ruht. (#502)

### Verbessert

- **Echte Audio-Prüfung:** Ob ein Sender läuft, entscheidet jetzt eine kurze
  Abfrage, die die ersten Bytes als MP3, AAC, Ogg oder FLAC erkennt. Eine
  HTML-Seite oder „401 Zugriff verweigert“ zählt nicht mehr als „läuft“. Das
  Sender-Cockpit zeigt „Antwortet · kein Audio“ und „Antwortet · Zugriff
  verweigert“ getrennt von „spielbar“; die Browser-Probe hat mehr Zeit.
  Dieselbe Prüfung nutzen der Stream-Test und die Sendervorschläge. (#538)
- **Sender-Katalog:** Die 15 SomaFM-Sender, die jede Abfrage ohne Browser
  ablehnen, sind durch ähnliche Sender ersetzt, dazu Club House, Harder
  Reloaded und „Hardcore“. 30 Adressen laufen jetzt über https, Mallorca ohne
  Token im Link. Bestehende Installationen bekommen das per Einmal-Migration,
  aber nur dort, wo noch die alte Adresse steht. (#549, #561)
- **Startseite schneller:** Der erste Bildschirm kommt zuerst, Lighthouse auf
  dem Handy von 85–88 auf 93. (#501)

### Behoben

- **Werbung in den Charts:** Werbespots (etwa „lutz.at“ oder „mazda.at“ als
  Titel) zählen nicht mehr als Songs, weder in den Charts noch in Wochen-
  und Jahresrückblick, im Song-Verlauf, im Panel oder beim Teilen. (#548)
- **Plan-Plätze:** Der letzte Worker eines Plans (bei Free „OmniFM 2“) wurde
  abgewiesen, weil der Platz nach der BOT-Nummer statt nach der Reihenfolge
  zählte. (#520)
- **Upgrade-Knöpfe:** Sie führen auf die Premium-Seite statt ins Leere.
  (#521)
- **StreamABC-Sender** wie Life Radio Tirol und SUNSHINE LIVE spielen wieder;
  ihr Server beendet die Statuszeile anders, als Node es verlangt. (#536)
- **Hängende Streams** werden geschlossen, der Prüf-Timer räumt sich auf.
  (#539)
- **Dashboard-Rechte:** Wer auf einem Server „Server verwalten“ verliert oder
  den Server verlässt, kann spätestens nach 10 Minuten nichts mehr ändern,
  statt bis zu 24 Stunden. Der Bot prüft das bei Discord nach, auch auf
  Servern, auf denen nur Worker-Bots sind (`DASHBOARD_PERMISSION_RECHECK_SECONDS`).
  (#523)
- **Löschung nach dem Entfernen:** Nach 30 Tagen verlieren auch Meldungen und
  Sendervorschläge den Bezug zum Server, die Karte im Team-Kanal wird ohne
  Server neu aufgebaut. Neue Sendervorschläge speichern keine Server-ID mehr.
  Die Datenschutzerklärung sagt das in allen neun Sprachen. (#522)
- **Restore der Datenbank** bricht ab, solange OmniFM oder das Nacht-Backup
  läuft; Backup und Restore können nicht mehr gleichzeitig laufen. (#524)
- **Sicherheit:** Abhängigkeiten mit bekannten Lücken sind aktualisiert
  (`undici`, `compression`, `follow-redirects`, `fast-uri`). OmniFM braucht
  jetzt **Node.js 22.23.4 oder neuer**; `./update.sh` installiert es bei
  Bedarf selbst. (#543)

### Intern

- Lizenz: OmniFM ist proprietär, Rechteinhaber IT-Tabelander. (#540)
- Lokaler Prüflauf schneller: Unit-Tests parallel (rund 47 statt 148 s),
  `npm ci` nur bei geändertem Lockfile, `--changed`. (#553)
- Projekt-Skill `omnifm-discord` für Nachrichten, Texte, Sender und Checks.
  (#552)
- Projektwissen liegt im Vault, `CLAUDE.md` behält die Grundlagen. (#508)
- Gebündelte Paket-Updates, darunter `discord.js`, `@discordjs/opus` und
  `@snazzah/davey` 0.2 für die Sprach-Verschlüsselung. (#505, #506, #507,
  #517, #518, #519)

## 3.19.0 – 2026-10-03

Die Website lässt sich in jeder der neun Sprachen lesen, egal was der Browser
sagt. Dazu die Ergebnisse des Audits vom Oktober: keine leeren Senderlisten
mehr durch zu viele Anfragen, eine echte „Seite nicht gefunden“, ein
hochladbares Partner-Logo, und Website, Dashboard und Owner-Konsole sind mit
Screenreader und Tastatur bedienbar.

### Neu

- **Sprache selbst wählen:** In der Kopfzeile öffnet eine Weltkugel die neun
  Sprachen, im Handy-Menü und in der Fußzeile stehen sie als Links, im
  Dashboard als Auswahl „Sprache der Seite“. Die Seite wechselt sofort, und
  der Browser merkt sich die Wahl für den nächsten Besuch. Ein Link mit
  `?lang=` gewinnt weiter, damit ein geteilter Link in seiner Sprache
  aufgeht. Die Owner-Konsole bleibt Deutsch. (#497)
- **Partner-Logo hochladen:** In der Owner-Konsole unter Listings & Partner
  lädt „Logo hochladen“ ein Bild (PNG, JPEG, WebP, GIF, höchstens 2 MB) direkt
  auf den eigenen Server. Ein Logo von einer Adresse, die der Server nicht
  erreicht, fällt damit weg; lädt ein Logo nicht, zeigt die Website den
  Namen des Partners. (#486)

### Verbessert

- **Weniger Anfragen, keine leeren Listen:** Die Website fragt nur noch ab,
  was die Seite zeigt. Auf der Startseite sind es in der ersten Minute 16
  statt 59 Anfragen, danach 2 pro Minute, und nur solange der Tab sichtbar
  ist. Cover holt sie einmal pro Name. Vorher lief ein Besucher nach einer
  Minute in die Grenze von 60 Anfragen, und Senderliste und Preise blieben
  leer. Das Dashboard hat ein eigenes Budget von 300 Anfragen pro Minute.
  (#485)
- **Barrierefreiheit:** Jeder Knopf, jede Liste und jedes Feld hat einen
  Namen, die Schalter sagen, ob sie an sind, und graue Hinweistexte sind gut
  lesbar (mindestens 4,5 : 1). Auf dem Handy scrollt keine Seite mehr zur
  Seite. Ein Wächter im lokalen Check prüft jede Seite mit axe. (#488, #489,
  #490)
- **Owner-Cockpit „Besucher-Adressen“:** Steht vor OmniFM ein Proxy, dem die
  API nicht vertraut, teilen sich alle Besucher ein Limit. Das Cockpit zeigt
  das jetzt gelb an, mit den zwei Zeilen für `backend/.env`. (#484)

### Behoben

- **Unbekannte Adressen:** `omnifm.xyz/gibt-es-nicht` zeigte die Startseite
  und durfte in Suchmaschinen. Jetzt kommt eine Seite „Nicht gefunden“ mit
  HTTP 404, die Suchmaschinen nicht aufnehmen. (#487)
- **Texte:** Der Hinweis zum ausgeschalteten Song-Verlauf schickt
  Server-Admins nicht mehr zu einer Einstellung, die nur der Betreiber
  ändern kann. Die README beschreibt die neun Sprachen. (#491)

## 3.18.0 – 2026-10-02

Der Bot und die Kauf-E-Mails sprechen jetzt neun Sprachen, und Störungen,
Wartungen und Ausfälle der Statusseite erscheinen als Beiträge in Discord.

### Neu

- **Der Bot spricht neun Sprachen:** Deutsch, Englisch, Französisch,
  Spanisch, Italienisch, Polnisch, Türkisch, Portugiesisch und
  Niederländisch, dieselben neun wie die Website. Das gilt für jede Antwort:
  Befehle, das Panel mit seinen Knöpfen, Formulare, Events, den
  Jahresrückblick, die Wochenübersicht, die Easter Eggs und die Hinweise bei
  Problemen. Ohne eigene Einstellung richtet sich der Bot wie bisher nach der
  Sprache von Discord; `/language set` und die Sprach-Karte im Dashboard
  bieten alle neun an. Datum und Uhrzeit stehen im Format der Lesenden.
  (#477)
- **Status-Posts in Discord:** Störungen und Wartungen aus der
  Owner-Konsole und die Ausfälle, die die Statusseite misst (ab 2 Minuten),
  erscheinen als je ein Beitrag in einem Kanal des Support-Servers.
  Änderungen bearbeiten denselben Beitrag, das Ende meldet eine kurze
  Antwort darunter. In einem Ankündigungskanal veröffentlicht der Bot den
  Beitrag, damit Server, die dem Kanal folgen, ihn auch bekommen. Niemand
  wird angepingt. Einschalten in der Owner-Konsole unter Statusseite →
  „Status-Posts in Discord“ (Kanal-ID und Sprache). (#478)

### Verbessert

- **Kauf-E-Mails in neun Sprachen:** Die Lizenz-Mail (Gratis-Code,
  Probemonat, Verlängerung, Upgrade), die Erinnerung vor dem Ablauf und die
  Ablauf-Mail kommen in der Sprache, in der jemand auf der Website eingelöst
  hat, auch Monate später. Die Mails zeigen dieselben Plan-Vorteile wie
  Website und Bot, Beträge und Daten im gewohnten Format (`8,97 €`). Der
  Hinweis an den Betreiber bleibt in der Sprache der Installation. (#482)

### Behoben

- **Teilen-Karten:** Eine französische und eine englische Karte teilten sich
  ein Bild im Zwischenspeicher; jetzt hat jede Sprache ihr eigenes. (#477)
- **Meldungen mit `/report`:** Die Antwort kommt in der Sprache der
  meldenden Person, nicht mehr nur auf Deutsch oder Englisch. (#477)
- **Kauf-E-Mails:** „1 Tag“, „1 Monat“ und „1 Server“ stehen in der
  Einzahl. (#482)

## 3.17.0 – 2026-10-02

Eigene Jingles für Ultimate-Server, verknüpfte Rollen in Discord und ein
erster Blick auf die OmniFM-Activity im Sprachkanal.

### Neu

- **Eigener Jingle (Ultimate):** Im Dashboard unter Einstellungen → Jingle
  lädt ein Ultimate-Server eine kurze Senderkennung hoch (MP3, WAV,
  OGG/Opus, FLAC, M4A oder WebM, höchstens 10 Sekunden). OmniFM bringt sie
  auf eine einheitliche Lautstärke und spielt sie über der leiser gedrehten
  Musik, wenn jemand den Sender startet oder wechselt, und auf Wunsch zur
  vollen Stunde in der Zeitzone des Servers. Der Stream läuft dabei ohne
  Unterbrechung weiter. „Im Sprachkanal abspielen“ spielt ihn sofort zum
  Ausprobieren. Dafür muss ffmpeg PCM liefern (`TRANSCODE_MODE=pcm`, der
  Standard seit 3.16.0). (#309)
- **Verknüpfte Rollen in Discord:** Server können Rollen an zwei Werte von
  OmniFM knüpfen: Hörstunden und „Premium-Kunde“ (wer einen Server mit Pro
  oder Ultimate besitzt). Hörstunden zählt OmniFM nur, wenn die Person das
  in `/meine-daten` einschaltet; Ausschalten löscht sie. Im Support-Server
  bekommen Premium-Kunden automatisch ihre Rolle, sobald Server und Rolle in
  der Owner-Konsole eingetragen sind. Zum Einschalten braucht es zwei
  Adressen im Discord Developer Portal, die Anleitung steht in #302. (#302)
- **OmniFM-Activity, ein erster Prototyp:** Im Sprachkanal zeigt eine
  Activity, was dort läuft (Senderlogo, Sender, Song) und wer zuhört. Bis
  Discord sie freigibt, kann nur das OmniFM-Team sie starten; die
  Einrichtung steht in #308. (#308)

### Verbessert

- **Schnellerer erster Seitenaufbau:** Der Browser-Tab bekommt ein kleines
  Favicon statt des großen App-Symbols, und das Logo im Seitenfuß lädt erst,
  wenn es gebraucht wird. Lighthouse misst auf der Startseite 86 bis 88
  statt 75. (#472)
- **Rechtstexte:** Datenschutzerklärung und Nutzungsbedingungen beschreiben
  die Jingles und die verknüpften Rollen (Stand 2. Oktober 2026).

### Behoben

- **Bilder der Website:** Ein Bild-Abruf startet nie mehr selbst eine Suche
  bei iTunes, der Bild-Speicher bleibt unter 32 MB, und die Cover-Suche
  vergisst bei sehr vielen Begriffen nur die am längsten unbenutzten statt
  alle auf einmal. (#469)

## 3.16.0 – 2026-10-02

Die Bitrate des Plans kommt jetzt wirklich bei Discord an, und die Website
lädt nichts mehr von Google, Apple oder den Sendern: schneller und ohne
Datenweitergabe.

### Neu

- **Schriften vom eigenen Server:** Die Website lädt ihre Schriften nicht
  mehr bei Google Fonts. Bisher ging bei jedem Besuch die IP-Adresse an
  Google, und das fremde Stylesheet hielt den Seitenaufbau auf. Jetzt ist
  der erste Inhalt der Startseite auf dem Handy nach 2,1 statt 3,2 Sekunden
  da (Lighthouse 89 statt rund 81). Die Cookie-Leiste erscheint zusammen
  mit der Seite statt einen Moment später. (#467)
- **Cover und Logos vom eigenen Server:** Cover (bisher von Apple),
  Senderlogos (von den Sendern) und Partner-Logos lädt die Website jetzt
  über omnifm.xyz. Der Browser der Besucher verbindet sich dafür mit
  niemandem sonst. Der Server holt nur Bilder, die er selbst kennt, und hält
  sie einen Tag vor. (#469)
- **Jingle-Prototyp:** ein Messwerkzeug für eigene Senderkennungen. Ein
  Jingle über laufender Musik verursacht keine Aussetzer; die Messwerte
  stehen in #309. Am Bot ändert sich dadurch noch nichts. (#309)

### Behoben

- **Die Bitrate des Plans kommt bei Discord an:** Bisher sendeten alle
  Pläne mit rund 99 kbit/s, weil der Bot das Audio für die Lautstärke neu
  kodiert und dieser Encoder immer mit seinem Standardwert lief. Jetzt sind
  es 64 kbit/s (Free), 128 kbit/s (Pro) und bis 320 kbit/s (Ultimate), wie
  die Pläne es versprechen. ffmpeg liefert dafür standardmäßig PCM: Das
  Audio wird nur noch einmal kodiert, und ffmpeg braucht weniger als halb so
  viel CPU. Mit `TRANSCODE_MODE=opus` geht es zurück zum alten Weg, die
  richtige Bitrate bleibt auch dann. (#464)
- **Sicherheitsupdate:** brace-expansion 1.1.21 in beiden Teilen
  (drei neue Warnungen, zwei davon hoch). (#466)
- **Dashboard-Tour:** Sie lädt das Dashboard erst, wenn sie einen Moment im
  Bild bleibt. Die Preisseite lädt es dadurch nicht mehr nebenbei, und wer
  vorbeiscrollt, lädt nichts. (#467)

## 3.15.0 – 2026-09-29

Melden direkt aus Discord, zuerst privat beim Team, und die Ostereiersuche
für das nächste Frühjahr.

### Neu

- **Probleme, Ideen und Feedback aus Discord:** `/problem`, `/idee` und
  `/feedback`, „Problem melden“ im Panel und ein neuer Knopf „Melden“ im
  Dashboard. Jede Meldung geht zuerst in einen privaten Team-Kanal im
  OmniFM-Server, den @everyone nicht sieht. Öffentlich im Forum steht sie
  nur, wenn die Person das angekreuzt hat und das Team auf „Im Forum
  veröffentlichen“ klickt, und dann ohne Server und ohne Namen. Wer „Gib mir
  Bescheid“ ankreuzt, bekommt eine Direktnachricht, wenn die Meldung
  erledigt oder abgelehnt ist, auf Wunsch mit einer Antwort des Teams. Die
  Forum-Beiträge tragen den Status als Tag. In der Owner-Konsole stehen die
  Meldungen unter „Meldungen“, dort werden auch Team-Kanal und Foren
  eingestellt; ohne Team-Kanal bleibt alles wie bisher. (#436, #437)
- **Ostereiersuche:** Von Palmsonntag bis Ostermontag bringt etwa jeder
  achte Song ein Ei ins Panel, selten ein goldenes, das 5 zählt. Wer zuerst
  klickt, bekommt es, auch wenn viele gleichzeitig klicken. `/ostereier`
  zeigt die Bestenliste des Servers, nur für den, der fragt. Die Server
  schalten die Suche im Dashboard unter „Saison-Deko“ ab; die Owner-Konsole
  zeigt je Server die drei mit den meisten Eiern. (#429)
- **Datenschutz:** Die Datenschutzerklärung erklärt beides in allen neun
  Sprachen. `/meine-daten` zeigt Meldungen und Eier und löscht sie mit
  „Alles löschen“. Entschiedene Meldungen werden nach 180 Tagen gelöscht,
  offene nach einem Jahr, die Eier 30 Tage nach Ostermontag. (#436, #437,
  #429)

### Behoben

- **Sicherheitsupdate:** Die HTTP-Bibliothek von discord.js (undici) steht
  auf 6.29.0. Die alte Version ließ sich mit einem kaputten
  WebSocket-Paket zum Absturz bringen. (#459)

## 3.14.0 – 2026-09-29

Zeigen statt erklären: die ersten Schritte als Live-Demos, eine Anleitung
mit Hilfe bei Problemen und das Dashboard zum Ausprobieren ohne Anmeldung.

### Neu

- **Live-Demos der ersten Schritte in Discord** auf der Startseite: Commander
  einladen, Worker hinzufügen, mit `/play` starten und das Panel bedienen.
  Die Szenen sind in der Seite gezeichnet (keine Videos), laufen nur, wenn
  sie im Blick sind, lassen sich anhalten und zeigen mit „weniger Bewegung“
  alle Schritte als Standbild. Was der Bot darin sagt, ist seine echte
  Antwort, gebaut von seinem eigenen Code. (#431)
- **Seite „Erste Schritte“** unter omnifm.xyz/start: Schritt für Schritt vom
  Einladen bis zum Dashboard, jeder Schritt mit seiner Demo, dazu „Wenn
  etwas nicht klappt“ mit den häufigsten Stolpersteinen. In allen neun
  Sprachen; der Bot verlinkt sie in der Begrüßung, in `/help` und bei
  fehlenden Rechten in der Einrichtung. (#434)
- **Dashboard zum Ausprobieren** unter omnifm.xyz/dashboard?demo: drei
  Beispiel-Server, einer pro Plan, mit allem, was das echte Dashboard zeigt.
  Es geht nichts an den Server, und nichts wird gespeichert. Auf der
  Startseite läuft eine Tour hindurch, mit den Plänen, ab denen es jeden
  Teil gibt; im Menü heißt der Abschnitt „Demo“. (#432)
- **Clips für Discord und Social Media:** Ein Skript nimmt jede Demo und die
  Dashboard-Tour als Video auf. (#431, #432)

### Behoben

- **Echte Umlaute:** Viele deutsche Texte des Bots und des Dashboards
  schrieben „ae“, „oe“, „ue“ („Naechster Schritt“, „Bitte pruefe“). Ein
  Test verhindert das künftig. (#450, #454)
- **Dashboard:** Die Event-Karten nennen den Sender beim Namen statt beim
  internen Schlüssel; „Abo & Lizenz“ und der Ladebildschirm erscheinen in
  der Sprache des Besuchers. (#432, #454)
- **Startseite:** „Wie es funktioniert“ und der Menüpunkt „Ablauf“
  sprangen ins Leere; die Einladen-Knöpfe taten nichts, solange die
  Bot-Liste lud. (#434, #455)
- **Menü:** Zwischen 769 und 1023 Pixel Breite brachen längere Menüpunkte in
  zwei Zeilen um; dort kommt jetzt der Menü-Knopf. (#432)

## 3.13.0 – 2026-09-28

Eine aufgeräumte Startseite und eine überarbeitete Saison-Deko: runde
Spinnennetze, echtes Feuerwerk und wirklich versteckte Ostereier.

### Neu

- **Startseite gestrafft:** Die Pläne werden nur noch einmal erklärt, direkt
  auf den Plan-Karten („Für wen“). Die Zahlen des Netzwerks stehen nur noch
  einmal, live und klar beschriftet: Server, Sender, Bots und „hören gerade
  zu“. Die Texte sind in allen neun Sprachen in Alltagssprache statt mit
  Fachwörtern. „Premium-Status prüfen“ ist weg; die FAQ sagt, wo das
  Dashboard den Plan zeigt, mit Link. (#435)
- **Cookie-Hinweis als schlanker Balken** unten statt eines großen Fensters
  (am Handy 15 % statt 76 % des Bildschirms), mit denselben Wahlmöglichkeiten.
  Der Cookie-Knopf liegt jetzt über der Player-Leiste. (#435)
- **Player-Leiste am Handy:** Der Sendername bekommt zwei Zeilen, statt
  abgeschnitten zu werden. (#435)
- **Barrierefreiheit:** Die öffentlichen Seiten haben einen Hauptbereich für
  Bildschirmleser; Lighthouse-Barrierefreiheit der Startseite 92 → 96. (#435)

### Behoben

- **Saison-Deko überarbeitet:** Die Deko misst jetzt die echte Seite, statt
  an festen Stellen zu kleben – auf jedem Bildschirm, auch sehr breit.
  - **Halloween:** runde Spinnennetze in freien Flächen, mit Fäden an den
    Karten festgemacht, nie abgeschnitten und nie über Text; Kürbisse sitzen
    auf den Kanten der Karten; die Spinne seilt sich aus einem Netz ab.
    Anzahl, Größe, Stellen und Richtungen sind bei jedem Besuch anders.
  - **Silvester:** echtes Feuerwerk mit aufsteigenden Raketen, Kugeln,
    Ringen, Goldregen und Knistern – hinter dem Inhalt wie ein Nachthimmel,
    nicht mehr über dem ganzen Bildschirm.
  - **Ostern:** Die Eier lugen hinter Karten hervor oder stecken am Ende
    einer Textzeile; das Abzeichen zählt die gefundenen Eier.
  - **Advent und Weihnachten:** Die Lichterkette hängt an einem Draht.
  (#448)
- **Startseite am Handy:** Sie sprang alle paar Sekunden um eine Zeile, weil
  wechselnde Sendernamen unterschiedlich lang sind. (#448)
- **Owner-Menü:** Die Einstellungen sind intern aufgeteilt; sichtbar ändert
  sich nichts. (#435)

## 3.12.0 – 2026-09-28

Die Saison-Deko: Halloween, Advent, Weihnachten, Silvester und Ostern in
Discord, auf der Website und im Dashboard, dazu ein Adventskalender und
Saison-Sender.

### Neu

- **Saison-Deko nach Kalender:** OmniFM schmückt sich zu Ostern (Palmsonntag
  bis Ostermontag), zu Halloween (26. Oktober bis 1. November), im Advent
  (ab dem ersten Adventssonntag), zu Weihnachten (24. bis 30. Dezember) und zu
  Silvester (31. Dezember und 1. Januar). Jeder Server hat dafür eine eigene
  Zeitzone (Standard: Europe/Vienna). Im Dashboard lässt sich jede Saison und
  jeder Teil einzeln abschalten; für alle Pläne ist von Anfang an alles an.
  (#425)
- **In Discord:** Das Panel „Läuft gerade“ bekommt eine Saison-Zeile und die
  Farbe der Saison (eine eigene Farbe aus dem Panel-Designer gewinnt), im
  Advent den Kranz mit den Kerzen der Woche, zu Silvester einen Countdown, der
  in jedem Discord live mitzählt. Der Status im Sprachkanal bekommt das
  Saison-Emoji, der Bot-Status grüßt („🎃 Happy Halloween“). Um Mitternacht
  schickt OmniFM einmal pro Server einen Neujahrsgruß, nur in den Kanal des
  Panels und nur, wenn dort gerade gespielt wird. Neue bewegte Emojis: Kerze,
  Schneeflocke, Feuerwerk, Osterei, Kürbis und Spinne. (#426)
- **Auf der Website und im Dashboard:** leiser Schnee und eine Lichterkette im
  Advent und zu Weihnachten, der Adventskranz, Feuerwerk zu Silvester, fünf
  versteckte Ostereier zum Suchen, und zu Halloween Spinnennetze, leuchtende
  Kürbisse, Spinnen und Fledermäuse, bei jedem Besuch anders verteilt. Die
  Deko lädt nur in der Saison, bleibt bei „weniger Bewegung“ still und lässt
  sich mit einem Klick ausblenden. Die Rechtsseiten bleiben ohne Deko.
  (#427, #443)
- **Adventskalender:** Vom 1. bis 24. Dezember hat das Panel einen Knopf
  „🎁 Türchen 5“. Dahinter stecken, nur für die Person, die öffnet, ein
  Musik-Fakt, ein Spruch oder ein Rätsel (in neun Sprachen) und der Sender-Tipp
  des Tages zum direkten Abspielen. (#428)
- **Saison-Sender:** Sender im Katalog lassen sich Halloween, Weihnachten oder
  Ostern zuordnen. In der Saison stehen sie in einer eigenen Rubrik im
  Sender-Browser, in Discord und auf der Website, und `/play weihnachten`,
  `/play halloween` oder `/play ostern` spielt einen davon. (#430)
- **Owner-Menü „Saison-Deko“:** ein Hauptschalter pro Saison für alle Server
  und ein Testmodus, der einen Look (etwa „Halloween: Happy Halloween“) auf
  bis zu 25 Servern zeigt. Auf der Website zeigt `?season=…` jeden Look an
  jedem Tag, etwa `?season=halloween-greeting`. (#425)

### Behoben

- **Datenschutzerklärung und Nutzungsbedingungen:** Was im Owner-Menü steht,
  gewinnt jetzt immer gegen alte Einträge in der `.env` des Servers. Vorher
  gewann die `.env`, etwa beim Hosting-Standort („Österreuch |EU“). (#444)

### Nach dem Update

- **Owner-Menü → Firma & Recht:** Hosting-Anbieter und Hosting-Standort
  eintragen, falls noch leer. Wo ein Feld im Owner-Menü leer bleibt, gilt
  weiter der alte Eintrag aus der `.env`.
- **Owner-Menü → Sender:** Im November die Weihnachtssender von SomaFM
  anlegen und bei „Saison-Rubrik“ Weihnachten ankreuzen (Christmas Lounge,
  Xmas in Frisko, Jolly Ol' Soul; die Adressen stehen in #441).
- **Anschauen:** `https://omnifm.xyz/?season=halloween-greeting`, dazu
  `halloween-soon`, `advent-1` bis `advent-4`, `christmas-greeting`,
  `christmas-winter`, `newyear-countdown`, `newyear-greeting`, `easter-soon`
  und `easter-greeting`. In Discord über den Testmodus im Owner-Menü.

## 3.11.0 – 2026-09-28

Website und Dashboard in neun Sprachen, neue Rechtsseiten mit einer
Checkliste im Owner-Menü, und der Jahresrückblick als Karten in Discord.

### Neu

- **Website und Dashboard in neun Sprachen:** Deutsch, Englisch,
  Französisch, Spanisch, Italienisch, Polnisch, Türkisch, Portugiesisch
  (Brasilien) und Niederländisch. Die Sprache folgt dem Browser; `?lang=fr`
  im Link legt sie fest. Suchmaschinen finden jede Sprache. Bei den
  Rechtsseiten bleibt die deutsche Fassung verbindlich. (#306, #420)
- **Slash-Befehle in sieben weiteren Sprachen:** Discord zeigt Beschreibungen
  und Auswahlen in der App-Sprache der Person. Was man eintippt, bleibt
  gleich. (#306, #419)
- **Jahresrückblick als Karten:** `/jahresrueckblick` (`/year-review`) zeigt
  das Jahr des Servers in fünf Karten zum Durchblättern: Stunden, Sender,
  Songs, Uhrzeiten und Teilen. Vor Dezember ist es „euer Jahr bisher“. Ab Pro
  gibt es das Bild und den Beitrag im Kanal (Dezember und Januar). (#301, #418)
- **Neue Rechtsseiten:** Impressum, Datenschutzerklärung und
  Nutzungsbedingungen zeigen nur, was eingetragen ist, einspaltig mit
  Inhaltsverzeichnis und „Stand“, und drucken sauber. Hinweise, die nur für
  den Betreiber gedacht waren, stehen nicht mehr öffentlich. Die
  Datenschutzerklärung ist in Alltagssprache und nennt jetzt die Übermittlung
  in die USA (Discord; Google Analytics nur mit Einwilligung), die
  Einwilligung als Rechtsgrundlage, dass Angaben freiwillig sind und dass
  keine automatischen Entscheidungen fallen. (#422, #423, #439)
- **Owner-Menü „Firma & Recht“:** eine Checkliste mit Ampel für Impressum,
  Offenlegung, Datenschutz und Nutzungsbedingungen. Zu jedem Punkt steht ein
  Satz, warum er da ist; „Trifft nicht zu“ gibt es für das, was nur manchmal
  gilt, und „Vorschau“ öffnet die öffentliche Seite. Neue Felder für
  Gewerbe, Firmenbuch und Medieninhaber. Das Cockpit hat den Punkt
  „Rechtliches“. (#424, #440)

### Behoben

- **Startseite:** Der Filter „Alle“ bei den Sendern ist wieder lesbar, die
  Karten „Warum OmniFM“ haben deutsche Überschriften, die Logos im Brand Kit
  sind ganz zu sehen, und Dashboard und Owner-Menü zeigen das OmniFM-Logo.
  Der veraltete Block „Dashboard und Betrieb“ ist weg. (#421, #438)
- **Barrierefreiheit:** Der Menüknopf am Handy hat einen Namen für
  Bildschirmleser, und die Fußzeile ist besser lesbar. Die Rechtsseiten
  erreichen in der Lighthouse-Barrierefreiheit 100 Punkte. (#439)

### Nach dem Update

- **Owner-Menü → Firma & Recht:** „Medieninhaber mit Wohnort bzw. Sitz“ und
  „Nutzungsbedingungen gültig ab“ eintragen, dann bei allem, was nicht auf
  dich zutrifft (etwa UID-Nummer oder Firmenbuch), „Trifft nicht zu“ wählen.
  Bis dahin zeigt das Cockpit „Rechtliches“ gelb.
- Dort auch den Hosting-Anbieter eintragen und beim Hosting-Standort
  „Österreuch |EU“ zu „Österreich | EU“ korrigieren.
- Die Slash-Befehle werden beim nächsten Start neu angemeldet; das geschieht
  von selbst.

## 3.10.0 – 2026-09-28

Die Pläne neu aufgeteilt, damit jeder für sich lohnt:
- **Free** ist ein vollständiges Radio mit Ausfallschutz und Dashboard.
- **Pro** gestaltet und verwaltet den Server.
- **Ultimate** betreibt das eigene Radio.

### Neu

- **Ersatzsender auf jedem Plan:** Fällt ein Stream aus, spielt OmniFM von
  selbst einen anderen Sender. Zuerst kommt einer aus demselben Genre, dann
  einer aus einem verwandten, sonst ein anderer Sender des Plans. Sender, die
  gerade als ausgefallen bekannt sind, werden übersprungen. Sobald der eigene
  Sender wieder läuft, geht es zurück; im Panel steht solange „Zurück zu …“.
  Mit Ultimate legst du die Reihenfolge weiterhin selbst fest. (#413, #415)
- **Dashboard für jeden Plan:** Auch mit Free siehst du, welcher Bot wo was
  spielt, und kannst den Sender wechseln oder den Bot stoppen. Außerdem
  stellst du die Sprache des Bots ein (bisher nur mit `/language`) und
  verwaltest Voice Guard, Favoriten und ein Event. Was dein Plan nicht hat,
  zeigt ein Schloss mit dem, was der nächste Plan bringt. (#413, #416)
- **Free:** `/now`, `/history` mit den letzten 5 Songs und 1 geplantes Event.
- **Pro:** Ausfall-Meldungen in einen Discord-Kanal (bisher nur Ultimate),
  `/history` mit den letzten 20 Songs.
- **Ultimate:** 10 Lieblingssender statt 5, im Panel in zwei Knopfreihen.
- **Überall dieselben Angaben:** Die Preiskarten der Website, `/help`,
  `/premium`, die Upgrade-Hinweise und das Dashboard nennen dieselben
  Punkte, aus einer Datei. Die Angaben sind ehrlich: Es gibt keine
  „Ultimate-Sender“, und 320k heißt „so gut wie der Sender liefert“. (#415)

### Behoben

- **Dashboard-Übersicht (Pro, Ultimate):** Die Liste „Aktive Streams“ war
  seit dem Umstieg auf die Node-API am 24.09. immer leer, und die Uptime
  zeigte „—“. Jetzt stehen dort alle laufenden Streams, mit Wechseln und
  Stoppen. (#416)

### Entfernt

- Der „Lizenz-Workspace“ (Ultimate): Keine Seite hat ihn je aufgerufen. Ein
  Server kommt weiter mit `/license activate` zu einer Lizenz.
- Eine Befehlsdatei, die nie geladen wurde.

### Nach dem Update

- Nichts zu tun: Favoriten, Events und Einstellungen bleiben, wie sie sind.
- Hat ein Free-Server noch mehrere Events (etwa nach abgelaufenem Pro), läuft
  das älteste weiter. Die anderen werden zu ihrem nächsten Termin
  ausgeschaltet.

## 3.9.0 – 2026-09-28

Neu: Sender-Vorschläge aus der Community und eine Live-Ansicht im Dashboard.
Außerdem hebt OmniFM ab jetzt Monatswerte für den Jahresrückblick im Dezember
auf.

### Neu

- **Sender vorschlagen (`/sender-vorschlagen`):** Jeder kann einen Sender für
  den Katalog vorschlagen. Der Stream wird sofort getestet; ein toter Link wird
  gar nicht erst gespeichert. Was schon im Katalog steht oder schon
  vorgeschlagen wurde, erkennt OmniFM an der Stream-Adresse, auch wenn sie
  anders geschrieben ist. Pro Person sind höchstens 3 Vorschläge gleichzeitig
  offen. Der Commander prüft jeden offenen Stream stündlich.
  In der Owner-Konsole unter „Sender › Vorschläge“ siehst du die Warteschlange
  mit der Erreichbarkeit der letzten 24 Stunden. „Annehmen“ nimmt den Sender
  über dieselben Prüfungen wie das Sender-Formular in den Katalog, „Ablehnen“
  geht mit Begründung. Wer den Sender vorgeschlagen hat, bekommt die
  Entscheidung einmal per DM. Die Owner-Konsole zeigt nur den Namen, nie die
  Discord-ID; `/meine-daten` zeigt die eigenen Vorschläge und löscht einen
  daraus. (#303, #411)
- **Live-Ansicht im Dashboard (Pro und Ultimate):** zeigt für einen Server,
  was jeder Bot in den letzten 24 Stunden gespielt hat, mit Aussetzern und
  Wiederverbindungen. Ein hängender Bot lässt sich dort neu starten oder neu
  mit dem Sprachkanal verbinden. (#304, #409)
- **Monatswerte für den Jahresrückblick:** MongoDB löscht Hör-Sitzungen nach
  180 Tagen und gezählte Songs nach 21 Tagen; im Dezember fehlte sonst das
  halbe Jahr. Deshalb hebt OmniFM jetzt pro Server und Monat auf:
  - wie lange zugehört wurde,
  - die meistgehörten Sender und Genres,
  - die meistgespielten Songs,
  - zu welchen Uhrzeiten gehört wurde,
  - die längste Hör-Sitzung.

  Personen stehen darin nicht. Die Monatswerte werden 400 Tage nach
  Monatsende gelöscht, und gezählte Songs bleiben jetzt 45 statt 21 Tage. Die
  Rückblick-Karten in Discord kommen mit dem nächsten Teil. Die
  Datenschutzerklärung ist ergänzt. (#301, #412)

### Intern

- 6.500 Zeilen Frontend entfernt, die die Website nie geladen hat. (#410)

### Nach dem Update

- `/sender-vorschlagen` meldet sich beim Start bei Discord an; bis der Befehl
  überall in der Befehlsliste steht, kann es ein paar Minuten dauern.
- Drei Minuten nach dem Start zählt der Commander die Monate ab April nach
  (Logzeile „[Jahresrückblick] Monate nachgezählt: …“). Je früher das Update
  läuft, desto mehr vom April ist noch da.

## 3.8.0 – 2026-09-28

Neu: eine öffentliche Statusseite, die OmniFM-Charts und OmniFM als App.
Dazu zwei Fehler behoben, die still Daten betrafen.

### Neu

- **Statusseite (omnifm.xyz/status):** zeigt, ob OmniFM selbst läuft: jeder
  Bot mit seiner Verfügbarkeit über 90 Tage, aktuelle Störungen, geplante
  Wartungen und die Vorfälle der letzten 14 Tage. Servernamen und Hörerzahlen
  einzelner Server stehen dort nie. Gemessen wird jede Minute; ein Ausfall
  unter 2 Minuten (ein Neustart) ist keine Störung. Störungen mit Erklärung und
  geplante Wartungen trägst du in der Owner-Konsole unter „Bots & Discord ›
  Statusseite“ ein. `/status` im Bot hat einen Knopf zur Statusseite. (#299,
  #396)
- **OmniFM-Charts (omnifm.xyz/charts):** oben die meistgehörten Sender der
  letzten Woche (nach Hörstunden, also wie lange Menschen zugehört haben),
  darunter die meistgespielten Songs, gezählt über alle Server. Hinein kommt
  nur, was auf mindestens 3 Servern lief, bei den Sendern nur Sender aus dem
  OmniFM-Katalog mit mindestens einer Hörstunde; so lässt sich kein einzelner
  Server erkennen. Jeder Sender
  lässt sich auf der Seite direkt anhören. Auf Wunsch postet der Commander die
  Charts jeden Montag ab 10 Uhr in einen Kanal deiner Wahl: Owner-Konsole ›
  „Bots & Discord › OmniFM-Charts“. (#300, #401)
- **OmniFM als App:** auf dem Handy „Zum Startbildschirm hinzufügen“, am
  Rechner das Installieren-Symbol in der Adressleiste. Die App öffnet direkt
  das Dashboard. (#305, #406)

### Behoben

- **Sender-CLI (`npm run stations`):** Sie hat Änderungen nicht abgewartet (im
  Assistenten schlug jede zweite Änderung fehl) und nie mit MongoDB
  gesprochen: In Produktion landeten Änderungen in einer Datei, die weder der
  Bot noch die Owner-Konsole liest, obwohl „hinzugefuegt“ dastand. Jetzt
  speichert sie dort, wo Bot und Owner-Konsole lesen. (#298, #399)
- **Hör-Sitzungen wurden nie gelöscht:** Die Löschung nach 180 Tagen griff
  nicht, weil Start und Ende als Text gespeichert waren. Neue Sitzungen haben
  jetzt Datumswerte, ältere werden beim Start einmal umgewandelt. Die Summen
  der Statistik bleiben, sie liegen getrennt. (#407)

### Intern

- Frontend aufgeteilt: Die Startseite lädt nur, was sie zeigt; Dashboard,
  Owner-Konsole und Diagramme kommen erst auf ihren Seiten. Keine Datei im
  Frontend hat mehr als 800 Zeilen. (#296, #394, #395)
- ESLint: kein Befund mehr im ganzen Projekt, und ein neuer lässt sich nicht
  mehr in die Liste aufnehmen. (#297, #397, #400)
- Typprüfung erweitert um die Discord-Oberfläche, Premium, die Stores und die
  Sender-CLI. Dabei gefunden: Der Discord-Shop übergab einen Zeitpunkt, den die
  Ablaufprüfung ignorierte; live ohne Wirkung, jetzt richtig. (#298, #398,
  #399)
- Dependabot schlägt keine Node-Typen für eine neuere Node-Version mehr vor;
  der Bot läuft auf Node 22. (#403)

### Nach dem Update

- Beim ersten Start wandelt der Bot die alten Hör-Sitzungen um (Logzeile
  „Listening-Sessions: … umgewandelt“). Danach löscht MongoDB Sitzungen, die
  älter als 180 Tage sind.
- Die Statusseite füllt ihre Balken ab dem Update-Tag; ältere Tage zeigen
  „keine Messung“.

## 3.7.0 – 2026-09-27

Auf der Website wird nichts mehr verkauft: Stripe ist raus, Premium kommt
direkt in Discord. Bis Discord verkaufen darf, gibt es Premium über
Lizenzen und Gratis-Codes aus der Owner-Konsole und den Testmonat.

### Neu

- **Premium in Discord (vorbereitet):** In der Owner-Konsole unter
  „Server & Lizenzen › Premium in Discord“ gibt es einen Schalter und die
  SKU-IDs für Pro und Ultimate. Ist er an, wird ein Kauf in Discord sofort
  zur Lizenz des Servers; Verlängerung, Kündigung und Rückerstattung ändern
  sie mit, und eine Lizenz von vorher kommt nach dem Abo zurück, solange sie
  gilt. `/premium` zeigt dann Discords Kaufknöpfe, die Website verlinkt auf
  die Store-Seite. Eingeschaltet wird erst, wenn Discord die App freigibt
  (ab 75 Servern). (#320, #393)

### Geändert

- **Kein Kauf mehr über Stripe:** Auf der Website und im Server-Dashboard
  heißt der Knopf jetzt „Code einlösen“. Gratis-Codes und der Pro-Testmonat
  funktionieren wie bisher; ein Kaufversuch bekommt die Antwort, dass
  Premium bald direkt in Discord kommt. Stripe hat nur Einmalzahlungen
  abgewickelt, es verlängert sich also nichts automatisch, und laufende
  Lizenzen gelten bis zu ihrem Ende. (#321, #391)
- **Owner-Konsole:** Die Seite „Zahlungen“ ist weg (Stripe-Schlüssel und
  der PayPal-Platzhalter). Die Einstellungen für den Discord-Shop kommen mit
  #320. Die Rolle „Abrechnung“ darf weiter Pläne und Preise ändern. (#391)
- **Datenschutz und AGB:** sagen jetzt in einfachen Worten, dass auf der
  Website nichts verkauft wird und Discord künftig der Verkäufer ist, der
  Zahlung und Steuern abwickelt. (#391)

### Behoben

- **Zugänge in der Owner-Konsole:** Eingetragene Discord-Konten wurden
  gespeichert, die Seite zeigte nach dem Neuladen aber 0 an. Wer dann noch
  einmal speicherte, löschte sie wirklich. Die Seite zeigt sie jetzt an.
  Falls Konten verloren gegangen sind: einmal neu eintragen. (#390)

### Intern

- Keine Datei in `src/` hat mehr als 800 Zeilen; zwölf große Dateien sind
  nach Themen aufgeteilt, ein Test hält die Grenze fest. Dabei sind 34
  alte ESLint-Hinweise weggefallen. (#295, #389)
- Der lokale Check nutzt für die Website eigene Ports und stört sich nicht
  mehr mit den Checks anderer Projekte auf demselben Rechner. (#393)

### Nach dem Update

- Die Stripe-Schlüssel liegen noch in der Datenbank, werden aber nicht mehr
  gelesen. Bitte im Stripe-Dashboard widerrufen.

## 3.6.0 – 2026-09-27

Datenschutz zum Selbstbedienen: Jede Person sieht, was OmniFM über sie
speichert, bekommt es als Datei und kann es selbst löschen. Serverdaten
werden 30 Tage nach dem Entfernen des Bots gelöscht.

### Neu

- **`/meine-daten`** (englisch `/mydata`): zeigt privat, was OmniFM über dich
  gespeichert hat: Merkliste, Votes, Dashboard-Anmeldungen, Umfragen und
  Events, die du gestartet hast, und deine Änderungen im Dashboard.
  „Als Datei schicken“ schickt alles per Direktnachricht. „Alles löschen“
  löscht Merkliste, Votes und Anmeldungen sofort; bei Umfragen, Events und
  Dashboard-Änderungen bleibt der Eintrag für den Server, dein Name wird
  entfernt. Premium-Käufe sind ausgenommen, die müssen wir aus steuerlichen
  Gründen aufbewahren. Der Befehl ist immer erlaubt, auch ohne Rechte in
  `/perm`. (#285, #386)
- **Serverdaten nach dem Entfernen:** Wird OmniFM von einem Server entfernt,
  bekommt der Server-Owner eine Direktnachricht mit dem Datum. 30 Tage später
  löschen wir Einstellungen, eigene Sender, Events, Statistiken und den
  Song-Verlauf des Servers. Wird OmniFM vorher wieder eingeladen, bleibt
  alles. Premium-Lizenzen bleiben immer erhalten. Die Owner-Konsole zeigt
  unter „Server & Lizenzen › Übersicht“, welcher Server wann gelöscht wird.
  (#285, #387)

### Geändert

- Verlässt ein Bot einen Server, vergisst er ihn ganz, auch die Lautstärke.
  Wird er wieder eingeladen, startet er mit der Standard-Lautstärke. (#387)
- Die Datenschutzerklärung erklärt beides in einfachen Worten. (#386, #387)

### Intern

- Die Node-API ist in Module aufgeteilt; keine Datei in `src/api` hat mehr
  als 800 Zeilen, ein Test hält das fest. Dabei sind 16 alte
  ESLint-Hinweise weggefallen. (#293, #385)

## 3.5.0 – 2026-09-27

Alle Daten liegen in Produktion nur noch in MongoDB. Vorher schrieben viele
Teile zusätzlich eine JSON-Datei in `runtime-data/`, und Bot, Website und
Konsole konnten dadurch verschiedene Stände sehen.

### Geändert

- **Nur noch MongoDB in Produktion:** Gutscheine, Bot-Listen und Votes,
  Dashboard-Logins, Server-Sprachen, das Owner-Protokoll, der Bot-Zustand
  und der Song-Verlauf liegen jetzt in MongoDB. Premium, Hörstatistik,
  Störungen und Sender schreiben in Produktion keine Datei mehr. Ohne
  MongoDB startet Produktion nicht, mit einer klaren Meldung, statt still
  auf Dateien auszuweichen. Für Entwicklung und Tests bleiben die Dateien
  (`OMNIFM_ALLOW_FILE_STORES=1`). (#292; #379, #380, #381, #382)
- **Einmaliger Import:** Beim ersten Start nach dem Update werden die alten
  Dateien einmal nach MongoDB übernommen. Im Log steht je Bereich, wie viel
  übernommen wurde. Die Dateien bleiben liegen, nichts wird gelöscht. (#382)
- **Dashboard-Logins:** Die Anmelde-Tokens liegen nicht mehr im Klartext in
  der Datenbank, sondern nur als Prüfwert (Hash). Laufende Anmeldungen
  werden mit übernommen, niemand muss sich neu anmelden. (#381)
- **Sprache sofort überall:** Eine mit `/language` geänderte Sprache gilt
  nach spätestens 10 Sekunden auch für die anderen Bots, nicht erst nach
  einem Neustart. (#381)
- **`/history`** zeigt auch Songs von Servern, die ein anderer Bot abspielt.
  (#382)
- **Start ohne systemd:** `start.sh` startet API und Bot auch ohne systemd
  als Produktion, genau wie die systemd-Dienste. (#382)

### Intern

- Die Listen der bekannten Sicherheitslücken, Lizenz-Ausnahmen und
  ShellCheck-Hinweise sind leer. Jeder neue Fund schlägt sofort an. Drei
  Werkzeuge, die nur beim Entwickeln und Bauen laufen und nie ausgeliefert
  werden, stehen einzeln mit Begründung als Ausnahme drin. (#286, #383)
- Ein Test prüft mit Produktions-Einstellungen gegen eine echte MongoDB,
  dass kein Bereich mehr eine Datei schreibt. (#382)

## 3.4.1 – 2026-09-27

Zwei Fehler im Server-Dashboard behoben, die schon länger live waren.

### Behoben

- **Im Dashboard ließ sich nichts speichern:** Eigene Sender, Rollenrechte,
  Events und Abmelden scheiterten seit dem 24.09. mit „CSRF-Kopf fehlt“. Das
  Dashboard schickt ihn jetzt bei jeder Änderung mit. (#374, #376)
- **Dashboard-Einstellungen wieder da:** Panel-Designer, Bot-Aussehen,
  Wochenrückblick, Failover-Kette, Voice Guard, Exporte und Webhooks waren
  seit dem 25.08. nicht erreichbar. Sie stehen jetzt im Bereich
  „Einstellungen“ des Server-Dashboards. (#375, #377)
- Im deutschen Impressum fehlte die Überschrift, wenn Pflichtangaben fehlen.
  (#377)

### Intern

- Frontend-Tests im lokalen Check: Übersetzungen, Owner-Anmeldung, jeder
  Bereich des Server-Dashboards, ein Rundgang über die gebaute Website in
  Chromium und Lighthouse für die Startseite. So fallen solche Fehler vor
  dem Release auf. (#294, #377)

## 3.4.0 – 2026-09-27

Ein Backend statt zwei: Die Website, die Owner-Konsole, Premium und die
Webhooks beantwortet jetzt die Node-API, dieselbe Technik wie der Bot.
FastAPI bleibt zwei Wochen als Rückweg da. Dazu meldet sich der Owner mit
Discord an, mit Rollen für Helfer, und der Checkout bucht den Preis, der in
der Konsole steht.

### Neu

- **Owner-Anmeldung über Discord:** „Mit Discord anmelden“ auf der
  Login-Seite der Owner-Konsole. Unter Einstellungen › Zugänge stehen die
  Discord-Konten mit ihrer Rolle: Owner (alles), Support (alles sehen und
  prüfen, nichts ändern) und Abrechnung (Lizenzen, Zahlungen, Preise). Das
  Audit zeigt, wer etwas getan hat. Der Owner-Token bleibt für Skripte und
  lässt sich abschalten, sobald ein Discord-Konto Owner ist. (#372)
- **Sender in der Konsole ohne Neustart:** Neue oder geänderte Sender sind
  sofort im Bot, nicht erst nach einem Neustart. (#368)

### Geändert

- **Ein öffentlicher Eingang:** Port 8001 beantwortet die Node-API. Das
  Dashboard, der Discord-Login und das Cockpit laufen weiter im Bot; startet
  der Bot neu, laufen Website und Owner-Konsole weiter. Rückweg auf FastAPI:
  `OMNIFM_PUBLIC_BACKEND=fastapi` in `backend/.env`, dann `./update.sh`.
  (#365, #366, #367, #368, #369, #371)
- **Preise:** Der Checkout bucht den Monatspreis aus Einstellungen › Pläne &
  Preise. Vorher zeigte die Website den Konsolen-Preis, Stripe buchte aber
  den eingebauten. Solange dort die Standardpreise stehen, ändert sich für
  Kunden nichts. Stripe-Schlüssel und Webhook-Secret kommen jetzt aus der
  Konsole. (#370)
- **Impressum, Datenschutz, Nutzungsbedingungen** kommen aus Einstellungen ›
  Firma & Recht; Angaben aus `backend/.env` gelten weiter, wo die Konsole
  leer ist. Als Website steht dort nie mehr eine Heimnetz-Adresse. (#368)
- **Die alte Node-Adminseite ist weg** (Anmeldung per Cookie oder `?token=`
  in der Adresse, `.env`-Editor, Skripte starten). Die Owner-Konsole ist die
  einzige Stelle. (#369)

### Behoben

- **Erster Start auf einem neuen Server:** `start.sh` brach ab, weil die
  Prüfung von FastAPI ihre Einstellungen nicht fand, und MongoDB startete
  nicht, wo `systemctl` ohne laufendes systemd vorhanden ist (Container,
  WSL). (#371)
- **Doppelte Stripe-Webhooks:** Ein Test belegt jetzt, dass eine doppelt oder
  gleichzeitig zugestellte Zahlung genau eine Lizenz ergibt. (#370)

## 3.3.0 – 2026-09-25

Werkzeuge für Server-Teams und ein neuer Arbeitsplatz für den Betrieb:
Formulare, Umfragen, Share-Karten, eigenes Aussehen für Bot und Panel, und
eine Owner-Konsole, die selbst prüft, ob alles läuft. Dazu wichtige
Korrekturen am Discord-Login, an Stage-Events und an der Sprache.

### Neu

- **Umfrage:** `/umfrage` (`/poll`) lässt den Server abstimmen, welcher Sender als
  Nächstes läuft. (#338)
- **Formulare in Discord:** Eigenen Sender hinzufügen, Event planen und
  Problem melden gehen per Formular statt langer Befehle. Ein neuer Sender
  wird vor dem Speichern getestet; beim Sender geht jetzt auch ein Logo mit.
  (#341, #351)
- **Teilen:** „Teilen“ im Panel postet eine Karte mit Cover, Sender und
  Farbe. Links zu OmniFM zeigen in Discord eine Vorschau. (#342)
- **Eigenes Bot-Aussehen (Ultimate):** Avatar, Banner und Bio pro Worker,
  nur auf dem eigenen Server. (#343)
- **Panel-Designer (ab Pro):** Im Dashboard festlegen, welche Knöpfe das
  Panel zeigt, eine eigene Akzentfarbe und ob „Zuletzt“ erscheint. Die
  Vorschau daneben ist das echte Panel. (#352)
- **Owner-Cockpit:** Alle 5 Minuten prüft OmniFM selbst, ob Discord-Login,
  Website, Zahlungen, E-Mail, Song-Erkennung, Bots, Bot-Listen und Sender
  wirklich funktionieren – nicht nur, ob etwas eingetragen ist. Wird etwas
  rot, kommt ein Alarm in den Betreiber-Kanal. (#357)
- **Neues Owner-Menü:** Sechs Bereiche statt fünfzehn Reiter, jede
  Einstellung an genau einer Stelle, eine Suche über alle Einstellungen und
  ein Hinweis auf ungespeicherte Änderungen. (#363)

### Geändert

- **Sprache:** Die Sprache des Discord-Servers entscheidet: deutscher Server
  Deutsch, sonst Englisch. `/language` legt sie weiterhin fest. (#347)
- **Senderkatalog:** Sender heißen jetzt nach dem, was sie spielen (zum
  Beispiel „Dance Radio“ statt „Techno Radio“), und kein Stream läuft mehr
  doppelt. Sendet ein Stream plötzlich einen anderen Namen, zeigt das
  Cockpit es an. (#362)

### Behoben

- **Discord-Login:** In der Owner-Konsole ließ sich das Secret nicht mehr
  eintippen; der Login schickte zu `localhost`, und „Mit Discord anmelden“
  im Server-Dashboard zeigte nur Text. Die Weiterleitungsadresse bildet
  OmniFM jetzt selbst aus der öffentlichen Adresse. Share-Links und
  Dashboard-Knöpfe zeigen nicht mehr auf eine Heimnetz-Adresse.
  (#344, #350, #354)
- **Stage-Events:** Events lassen sich in Stage-Kanälen planen. OmniFM
  prüft, ob der Bot dort Stage-Moderator ist, eröffnet die Stage und
  beendet sie am Ende wieder. (#348, #359)
- Die Suche im Sender-Browser kam nicht an. (#339)

### Betrieb

- Der lokale Check ist die Prüfung vor jedem Merge; die GitHub-Workflows
  laufen nur noch auf Knopfdruck. Neu im Check: der Opus-Codec unter Linux
  wie auf dem Server und die Vertragstests gegen die Node-API. (#360, #361)

### Hinweis zum Update

- Für Events in Stage-Kanälen muss ein Bot im Stage-Kanal Stage-Moderator
  sein: Stage-Kanal bearbeiten → Berechtigungen → Stage-Moderatoren → Bot
  hinzufügen.

## 3.2.0 – 2026-09-25

Das neue Gesicht in Discord: Alle wichtigen Nachrichten des Bots sind neu
gestaltet, dazu Funktionen für Hörer und Server-Teams (Milestone M8).

### Neu

- **Neues Now-Playing-Panel:** Cover, Titel, Sender in seiner eigenen Farbe,
  Hörer, Lautstärke und die Knöpfe in einer Nachricht. Die OmniFM-Symbole
  sind eigene Emojis des Bots, mit animiertem Equalizer. `/now` zeigt
  dasselbe Panel. (#322, #323, #324)
- **Einrichtung in drei Schritten:** Nach dem Einladen kommt eine Begrüßung
  in den Systemkanal. Mit einem Knopf wählen Server-Verwalter Sprachkanal,
  Sender und Panel-Kanal, ganz ohne Befehl. Fehlt dem Bot ein Recht, steht
  genau da, welches. (#330)
- **Sender-Browser:** `/stations` zeigt alle Sender mit Genre-Auswahl, Suche
  und Abspielen-Knopf; gesperrte Sender zeigen, ab welchem Plan sie gehen.
  Jeder Sender hat jetzt Genre, Farbe und, wo vorhanden, ein Logo. (#326, #327)
- **Hilfe zum Durchklicken:** `/help` ist ein Panel mit Themen (Abspielen,
  Sender, Events, Einstellungen, Premium, Probleme lösen) und passenden
  Knöpfen. (#329)
- **Klare Hinweise:** Jede bekannte Fehlermeldung sagt in einem Satz, was los
  ist, und hat – wo möglich – einen Knopf, der es behebt. (#328)
- **Song merken:** „💾 Merken“ im Panel schickt den Song als Karte per
  Direktnachricht, mit Links zu Spotify, Apple Music, YouTube Music und
  Deezer. `/merkliste` zeigt die letzten 50 Songs; einzeln oder alle
  löschbar. (#331)
- **Sleep-Timer:** `/sleep` schaltet das Radio nach 15 Minuten bis 2 Stunden
  leise aus. Eine Minute vorher kommt ein Hinweis mit „+30 min“; der Timer
  übersteht einen Neustart. (#335)
- **Favoriten-Leiste:** Bis zu fünf Lieblingssender als Knöpfe im Panel
  (Free drei). Gepflegt mit ⭐ im Sender-Browser oder im Dashboard. (#336)
- **Sprachkanal-Status nach Wunsch:** Den Text oben im Sprachkanal legt jeder
  Server im Dashboard selbst fest, mit Platzhaltern für Sender, Titel,
  Interpret und Hörer und einer Vorschau. (#332)
- **Neuer Wochenrückblick:** Hörzeit, meiste Hörer gleichzeitig, Spitzenzeit
  und Top-Sender mit Logo, jeweils im Vergleich zur Vorwoche, dazu die Songs,
  die am öftesten liefen. Wahlweise fürs Team oder öffentlich. (#333)
- **Test-Instanz:** Neben dem Live-Betrieb lässt sich eine zweite Instanz zum
  Ausprobieren einrichten. (#319)

### Behoben

- Der Wochenrückblick zählte „die letzten 7 Tage mit Daten“ statt der
  letzten Woche und kam im geteilten Betrieb noch im alten Aussehen. (#333)
- Fünf Sender spielten gar nicht oder etwas anderes (einer war ein
  Polizeifunk); sie haben jetzt die richtigen Streams. (#326)
- Seltener Fehler beim Speichern der Senderliste unter Windows. (#334)

## 3.1.0 – 2026-09-25

Die große Stabilitätsrunde: Wiedergabe, Betrieb und Werkzeuge, umgesetzt in
den Milestones M1 bis M7.

### Neu

- **Zurück zum Wunschsender:** Nach einem Failover prüft der Bot den
  eigentlichen Sender regelmäßig und wechselt zurück, sobald er wieder stabil
  läuft. Früher blieb er für immer auf dem Ersatzsender. (#221)
- **Failover sichtbar:** Dashboard und Owner-Konsole zeigen Server auf
  Ersatzsendern, stummgeschaltete und pausierte Server. Hörer können mit einem
  Knopf zurückwechseln. Die Owner-Konsole zeigt den Failover-Verlauf. (#233, #240, #241)
- **Recovery-Werte einstellbar:** Alle Schwellen für Neustart, Failover und
  Rückkehr lassen sich in der Owner-Konsole ändern. (#241)
- **Wiedergabe-Phasen:** Der Bot benennt, wo die Wiedergabe gerade steht
  (verbindet, spielt, erholt sich, geparkt …), zeigt den Verlauf in `/diag`
  und meldet Übergänge, die nicht vorkommen dürften. (#255)
- **Dashboard aus einem Guss:** Dashboard und Login laufen über dieselben
  Module wie der Bot. Doppelte Logik zwischen zwei Servern entfällt. (#242)
- **Nächtliches Backup:** Jede Nacht werden Datenbank und Laufzeitdaten
  gesichert, alte Stände ausgedünnt (14 Tage, 8 Wochen, 6 Monate), auf Wunsch
  auf einen zweiten Rechner kopiert und alle vier Wochen testweise
  wiederhergestellt. (#314)
- **Betreiber-Alarme:** Ein Discord-Webhook meldet Worker ohne Lebenszeichen,
  erschöpfte Failover-Ketten, Wiedergabe im Kreis, Autoheal-Neustarts,
  wenig Speicherplatz, fehlgeschlagene Backups und das Ergebnis jedes
  Updates. Einstellbar in der Owner-Konsole, mit Testalarm. (#315, #317)
- **Versionen und Rückweg:** Diese Datei, Versionsnummern mit Tags, die
  Version in `/api/health` und in der Owner-Konsole und
  `./update.sh --rollback` zurück auf den Stand vor dem letzten Update. (#261)

### Verbessert

- **Website 15 MB → 2,4 MB:** Bilder in der Größe, in der sie angezeigt
  werden. Die Seite lädt auf dem Handy deutlich schneller. (#313)
- **Senderwechsel ohne Lücke** und nur noch ein Neustart pro Wechsel. (#221)
- **Weniger Last:** Server auf demselben Sender teilen sich eine
  Titel-Abfrage, Health-Daten werden seltener geschrieben, Befehle nur in
  Server geschrieben, deren Befehlsliste sich geändert hat. (#224, #235, #246)
- **Schnellere Worker-Befehle:** Neue Befehle erreichen die Worker sofort
  statt beim nächsten Abfragen. (#239)
- **Aufgeräumter Code:** Bot, Befehle und FastAPI in überschaubare Module
  zerlegt, keine Backend-Datei über 800 Zeilen. (#248, #249, #250, #252, #256)
- **Betrieb mit systemd:** Jeder Teil läuft als eigener Dienst mit
  Neustart bei Absturz und wartet beim Hochfahren auf MongoDB. (#225)

### Behoben

- Der Bot sprang dauerhaft auf „Groove Salad“ und kam nie zurück. (#221)
- Nicht erreichbare Sprachkanäle werden geparkt statt vergessen; Sender, die
  aus dem Tarif fallen, werden ersetzt. (#222)
- Failover nur noch bei echtem Tonausfall, nicht bei kurzen Aussetzern. (#224)
- Kaputte Umlaute (doppelt kodiertes UTF-8) repariert. (#231)
- Knöpfe am Now-Playing-Panel beachten die `/perm`-Rechte. (#234)
- Ein kurz unlesbarer Dashboard-Speicher wird nie mehr überschrieben. (#243)
- Laufzeitdateien liegen in `runtime-data/` und sind damit im Backup. (#244)
- Das Update-Backup bricht nicht mehr ab, wenn der Bot währenddessen
  schreibt. (#254)
- Die Website sendet Sicherheits-Header (CSP, HSTS …), `/favicon.ico` ist ein
  echtes Icon, fehlende Dateien liefern 404 statt der Startseite. (#311, #312)

### Intern

- Lokaler Prüflauf mit 29 Schritten: Unit-Tests gegen echte MongoDB,
  Vertragstests, ESLint und TypeScript, Semgrep-Sicherheitsanalyse, Live-Test
  von omnifm.xyz, Bildgrößen. (#182, #230, #236, #237, #238, #251, #310, #313)
- React 19, gebündelte Abhängigkeits-Updates, eine einzige
  Voice-Verschlüsselung. (#218, #220, #245, #247)

# Echte Discord-Clips (#433)

Discord lässt kein Programm ein Benutzerkonto steuern, deshalb nimmt Fabian
die Clips selbst auf. Danach braucht es nur noch das Skript und einen Eintrag.

## Drehbuch

**Vorbereitung**

- Testserver „OmniFM Demo“ mit dem Text-Kanal `#radio` und dem Sprachkanal
  `🔊 Radio`, ohne andere Leute.
- Discord auf Englisch, dunkles Design, Zoom 100 %, Status „Do Not Disturb“.
  Die Untertitel nennen die Discord-Knöpfe englisch („Continue“, „Authorize“),
  so wie sie in der Aufnahme stehen.
- Keine privaten Infos im Bild. Andere Server in der Serverleiste stören
  nicht, das Skript schneidet auf den Chat-Bereich zu.
- Aufnahme mit Win+Alt+R (Xbox Game Bar) oder OBS, 1920 × 1080, 30 Bilder
  pro Sekunde. Der Ton ist egal, er wird entfernt.
- Die Maus langsam bewegen, vor jedem Klick eine Sekunde stehen bleiben.

**Clips** (je 10–25 Sekunden, ohne Schnitt)

1. `commander.mp4`: Auf omnifm.xyz „Commander einladen“ → Server
   „OmniFM Demo“ wählen → „Continue“ → „Authorize“ → OmniFM DJ erscheint in
   der Mitgliederliste.
2. `worker.mp4`: In `#radio` `/invite`, Enter → „OmniFM 1“ einladen →
   „Authorize“ → OmniFM 1 erscheint.
3. `play.mp4`: Dem Sprachkanal beitreten → `/play`, dann `lofi` → einen
   Vorschlag wählen, Enter → das Panel erscheint; drei Sekunden stehen lassen.
4. `panel.mp4`: „Pause“, dann „Resume“, dann ein Favoriten-Knopf; einmal den
   Sender-Browser öffnen.
5. `setup.mp4` (freiwillig): `/setup` und durch die drei Schritte klicken.

Die Dateien in einen Ordner außerhalb des Repos legen, z. B.
`C:\Programmieren\OmniFM-Aufnahmen\`.

## Einbau

1. Aufbereiten (braucht ffmpeg):

   ```bash
   node scripts/prepare-discord-clips.mjs --in "C:\Programmieren\OmniFM-Aufnahmen" --crop 1400:788:440:120
   ```

   `--crop` ist `Breite:Höhe:x:y` des Chat-Bereichs in der Aufnahme. Das
   Skript schreibt `frontend/public/clips/<name>.mp4`, `.webm` und `.jpg`
   (Standbild), ohne Ton, ohne die Metadaten und Kapitel der Aufnahme
   (Titel, Kommentar, Datum, Gerät) und je unter 1,5 MB.
2. Jeden Clip und jedes Standbild ansehen: keine Namen, Nachrichten oder
   fremden Server im Bild.
3. Den Eintrag, den das Skript ausgibt, in `CLIPS` in
   `frontend/src/components/demo/clips.js` übernehmen und die `cues` (Sekunden,
   ab denen die nächste Untertitel-Zeile gilt) an den Clip anpassen.
4. Die Untertitel stehen in `frontend/src/i18n/guide/<sprache>.js` unter
   `clips`, eine Zeile je Cue, in allen neun Sprachen. Passt die Aufnahme
   nicht zu den Zeilen, die Zeilen in allen Sprachen anpassen.

Ab dann zeigt der Schritt auf `/start` und im How-To der Startseite den Clip
statt der gezeichneten Demo (`demo/StepPicture.js`). Der `/setup`-Clip hat
keine Demo; er erscheint unter „Radio starten“, sobald er eingetragen ist.
Der Clip lädt erst beim Hinscrollen, läuft stumm im Kreis, aber nur, solange
er im Blick ist, und lässt sich mit dem Knopf unten rechts anhalten. Bei
„weniger Bewegung“ bleibt er das Standbild, bis man ihn startet.
`ClipLoop.test.js` prüft Dateien, Größe und Untertitel.

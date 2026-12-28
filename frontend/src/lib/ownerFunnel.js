// The owner cockpit's funnel (#527): which stages it shows and how wide
// each bar is. Sums only; the numbers come from /api/owner/funnel.

export const FUNNEL_WINDOWS = Object.freeze([7, 30, 90]);

/** The stages top to bottom; `of` names the stage a share is taken from. */
export function funnelRows(stages) {
  const value = (key) => Math.max(0, Number(stages?.[key]) || 0);
  const rows = [
    { key: 'guildsJoined', label: 'Server dazugekommen', value: value('guildsJoined') },
    { key: 'firstStream24h', label: 'Erster Stream in 24 h', value: value('firstStream24h'), of: 'guildsJoined' },
    { key: 'trialsStarted', label: 'Probemonate gestartet', value: value('trialsStarted') },
    { key: 'paidStarted', label: 'Bezahlt (Discord-Abo)', value: value('paidStarted') },
    { key: 'trialsConverted', label: 'davon aus Probemonat', value: value('trialsConverted'), of: 'trialsStarted' },
  ];
  const widest = Math.max(1, ...rows.map((row) => row.value));
  return rows.map((row) => {
    const base = row.of ? value(row.of) : 0;
    return {
      ...row,
      width: Math.round((row.value / widest) * 100),
      share: row.of && base > 0 ? `${Math.round((row.value / base) * 100)} %` : '',
    };
  });
}

/** Servers removed and subscriptions ended, as one line. */
export function funnelLosses(stages) {
  const left = Math.max(0, Number(stages?.guildsLeft) || 0);
  const ended = Math.max(0, Number(stages?.subscriptionsEnded) || 0);
  return `${left} ${left === 1 ? 'Server hat' : 'Server haben'} OmniFM entfernt · ${ended} ${ended === 1 ? 'Abo ist' : 'Abos sind'} ausgelaufen`;
}

/** Bars for the active servers per week, oldest first. */
export function activeWeekBars(weeks) {
  const list = Array.isArray(weeks) ? weeks : [];
  const highest = Math.max(1, ...list.map((week) => Math.max(0, Number(week?.servers) || 0)));
  return list.map((week) => {
    const servers = Math.max(0, Number(week?.servers) || 0);
    return { servers, height: Math.max(4, Math.round((servers / highest) * 100)), title: `${shortDay(week?.from)}–${shortDay(week?.to)}: ${servers} aktive Server` };
  });
}

function shortDay(day) {
  const [, month, date] = String(day || '').split('-');
  return month && date ? `${date}.${month}.` : '?';
}

/** Since when counting runs; earlier days are zero only because nothing was counted yet. */
export function funnelSinceText(since) {
  return since ? `Gezählt seit ${shortDay(since)}${String(since).slice(0, 4)}` : 'Noch nichts gezählt.';
}

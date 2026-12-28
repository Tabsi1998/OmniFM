// OmniFM: owner cockpit: where do new servers drop off (#527)? Sums per day,
// 7, 30 or 90 days; no server and no person in the answer.
import { useCallback, useEffect, useState } from 'react';
import { TrendingDown } from 'lucide-react';
import { FUNNEL_WINDOWS, activeWeekBars, funnelLosses, funnelRows, funnelSinceText } from '../../lib/ownerFunnel.js';

export default function OwnerFunnel({ apiGet }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await apiGet(`/api/owner/funnel?days=${days}`));
      setError('');
    } catch (err) {
      setError(err.message === 'unauthorized' ? 'Bitte neu anmelden.' : err.message);
    }
  }, [apiGet, days]);

  useEffect(() => {
    load();
  }, [load]);

  const rows = funnelRows(data?.stages);
  const weeks = activeWeekBars(data?.activeWeeks);

  return (
    <div className="oa-card" style={{ marginTop: 18 }} data-testid="owner-funnel">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div className="oa-section-title" style={{ margin: 0 }}><TrendingDown size={15} /> Nutzerweg</div>
        <div role="group" aria-label="Zeitraum" style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
          {FUNNEL_WINDOWS.map((window) => (
            <button key={window} type="button" className="oa-btn ghost" aria-pressed={days === window} onClick={() => setDays(window)} data-testid={`owner-funnel-${window}`}
              style={{ height: 28, padding: '0 10px', fontSize: 12, borderColor: days === window ? '#38bdf8' : undefined }}>
              {window} Tage
            </button>
          ))}
        </div>
      </div>
      {error && <div style={{ color: '#fca5a5', fontSize: 13, marginTop: 10 }}>{error}</div>}
      {data && (
        <>
          <div style={{ marginTop: 12 }}>
            {rows.map((row) => (
              <div key={row.key} data-testid={`owner-funnel-row-${row.key}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(140px, 190px) 1fr auto', gap: 10, alignItems: 'center', fontSize: 12, color: '#cbd5e1', padding: '3px 0' }}>
                <span style={{ paddingLeft: row.of ? 12 : 0 }}>{row.label}</span>
                <span aria-hidden="true" style={{ background: '#1e293b', borderRadius: 3, height: 10 }}>
                  <span style={{ display: 'block', width: `${row.width}%`, height: '100%', borderRadius: 3, background: '#38bdf8' }} />
                </span>
                <span style={{ color: '#f8fafc', fontWeight: 700, minWidth: 70, textAlign: 'right' }}>
                  {row.value}{row.share ? <span style={{ color: '#8190a8', fontWeight: 400 }}> · {row.share}</span> : null}
                </span>
              </div>
            ))}
          </div>
          <div data-testid="owner-funnel-losses" style={{ color: '#8190a8', fontSize: 12, marginTop: 8 }}>{funnelLosses(data.stages)}</div>
          {weeks.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div style={{ color: '#cbd5e1', fontSize: 12, fontWeight: 700, marginBottom: 6 }}>Aktive Server je Woche</div>
              <div data-testid="owner-funnel-weeks" style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 60 }}>
                {weeks.map((week, index) => (
                  <span key={index} title={week.title} aria-label={week.title} style={{ flex: 1, height: `${week.height}%`, background: '#0ca30c', opacity: 0.8, borderRadius: 2, position: 'relative' }}>
                    <span style={{ position: 'absolute', top: -16, left: 0, right: 0, textAlign: 'center', fontSize: 10, color: '#cbd5e1' }}>{week.servers}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
          <div style={{ color: '#8190a8', fontSize: 11, marginTop: 10 }}>{funnelSinceText(data.since)} · nur Summen je Tag, keine Profile.</div>
        </>
      )}
    </div>
  );
}

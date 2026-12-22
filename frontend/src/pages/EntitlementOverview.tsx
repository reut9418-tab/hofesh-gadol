import { useEffect, useMemo, useState } from 'react';
import { T } from '../theme';
import { btn, card, input, Metric, pill } from '../ui';
import { getEntitlementOverview, EntitlementOverview as Data, OverviewRow } from '../api';
import type { Nav } from '../App';

/* מעקב כולל (רעות 22.12.2026): "שהתקבלו כספים במכתב זכאות בגין כל הדוחות שהעלנו" —
   לכל דוח בתוכנה: יש מכתב זכאות? מה אושר בו מול הדוח שלנו? והאם הכסף הועבר לרשות לפי מית"ר. */

const fmt = (n: number | null | undefined) => (n == null ? '—' : Math.round(n).toLocaleString('he-IL'));
const dateHe = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('he-IL') : '');
type Filter = 'all' | 'noLetter' | 'shortfall' | 'money' | 'ok';

function rowState(r: OverviewRow): { key: Filter; label: string; color: string } {
  if (!r.letter) return r.hasFinalFile ? { key: 'noLetter', label: 'אין מכתב זכאות', color: T.red } : { key: 'noLetter', label: 'אין דוח סופי', color: T.inkSoft };
  if (r.mitar && r.mitar.diff != null && r.mitar.diff < -500) return { key: 'money', label: 'כסף חסר במית"ר', color: T.red };
  if ((r.significant || 0) > 0) return { key: 'shortfall', label: 'פער מול המכתב', color: T.amber };
  if (!r.mitar) return { key: 'shortfall', label: 'מית"ר לא נמשך', color: T.amber };
  return { key: 'ok', label: 'תקין', color: T.green };
}

export default function EntitlementOverview({ go }: { go: (n: Nav) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async (fresh = false) => {
    setBusy(true); setErr(null);
    try { setData(await getEntitlementOverview(fresh)); }
    catch (e: any) { setErr(e?.response?.data?.error || e?.message || 'שגיאה'); }
    finally { setBusy(false); }
  };
  useEffect(() => { load(); }, []);

  const rows = useMemo(() => {
    const q = query.trim();
    return (data?.rows || []).filter((r) => {
      const st = rowState(r);
      if (filter !== 'all' && st.key !== filter) return false;
      if (q && !`${r.clientName} ${r.label} ${r.letter?.authority || ''}`.includes(q)) return false;
      return true;
    });
  }, [data, filter, query]);

  // קיבוץ לפי לקוח
  const groups = useMemo(() => {
    const m = new Map<number, { name: string; rows: OverviewRow[] }>();
    for (const r of rows) { const g = m.get(r.clientId) || { name: r.clientName, rows: [] }; g.rows.push(r); m.set(r.clientId, g); }
    return [...m.entries()];
  }, [rows]);

  const s = data?.summary;
  const chip = (key: Filter, label: string, n?: number, color?: string) => (
    <button key={key} onClick={() => setFilter(key)}
      style={{ ...btn(filter === key ? 'dark' : 'ghost'), fontSize: 12, padding: '4px 12px', ...(color && filter !== key ? { color } : {}) }}>
      {label}{n != null ? ` (${n})` : ''}
    </button>
  );

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10 }}>
        <Metric label="דוחות במערכת" value={s?.reports ?? '…'} />
        <Metric label="עם מכתב זכאות" value={s?.withLetter ?? '…'} color={T.green} />
        <Metric label="דוח סופי בלי מכתב" value={s?.finalNoLetter ?? '…'} color={T.red} />
        <Metric label="פער מול המכתב" value={s?.withShortfall ?? '…'} color={T.amber} />
        <Metric label="כסף חסר לפי מית&quot;ר" value={s?.moneyMissing ?? '…'} color={T.red} />
      </section>

      <section style={card}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span style={{ fontWeight: 700, fontSize: 15 }}>מעקב מכתבי זכאות — כל הדוחות</span>
          <span style={{ fontSize: 11.5, color: T.inkSoft, marginInlineEnd: 'auto' }}>{data ? `עודכן ${new Date(data.generatedAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
          <input placeholder="חיפוש לקוח / רשות / דוח" value={query} onChange={(e) => setQuery(e.target.value)} style={{ ...input, flex: '0 1 240px' }} />
          <button onClick={() => load(true)} disabled={busy} style={{ ...btn('ghost'), fontSize: 12 }}>{busy ? 'טוען…' : 'רענון'}</button>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
          {chip('all', 'הכול', s?.reports)}
          {chip('noLetter', 'בלי מכתב', s ? s.reports - s.withLetter : undefined, T.red)}
          {chip('shortfall', 'פער / לא נמשך', undefined, T.amber)}
          {chip('money', 'כסף חסר במית"ר', s?.moneyMissing, T.red)}
          {chip('ok', 'תקין', undefined, T.green)}
        </div>
        {err && <div style={{ color: T.red, fontSize: 12.5, marginTop: 8 }}>{err}</div>}
        {!data && !err && <div style={{ color: T.inkSoft, fontSize: 12.5, marginTop: 8 }}>טוען את כל הלקוחות… (כ-20 שניות בפעם הראשונה)</div>}
        {data && (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, marginTop: 12 }}>
            <thead>
              <tr style={{ color: T.inkSoft, textAlign: 'right' }}>
                {['דוח', 'דוח סופי', 'מכתב זכאות', 'אושר במכתב', 'הדוח שלנו', 'פער', 'הועבר לרשות (מית"ר)', 'מצב'].map((h) => (
                  <th key={h} style={{ padding: '6px 8px', fontWeight: 600, borderBottom: `1px solid ${T.line}` }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map(([clientId, g]) => (
                <GroupRows key={clientId} clientId={clientId} name={g.name} rows={g.rows} go={go} />
              ))}
              {!groups.length && <tr><td colSpan={8} style={{ padding: 14, color: T.inkSoft, textAlign: 'center' }}>אין דוחות בסינון הזה</td></tr>}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function GroupRows({ clientId, name, rows, go }: { clientId: number; name: string; rows: OverviewRow[]; go: (n: Nav) => void }) {
  return (
    <>
      <tr style={{ background: T.tealSoft }}>
        <td colSpan={8} style={{ padding: '5px 8px', fontWeight: 700 }}>
          <button onClick={() => go({ view: 'client', clientId })} style={{ border: 'none', background: 'transparent', color: T.ink, cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 700, padding: 0 }}>{name}</button>
        </td>
      </tr>
      {rows.map((r) => {
        const st = rowState(r);
        const m = r.mitar;
        return (
          <tr key={r.reportId} style={{ borderTop: `1px solid ${T.line}` }}>
            <td style={{ padding: '5px 8px' }}>
              <button onClick={() => go({ view: 'report', reportId: r.reportId, clientId })} style={{ border: 'none', background: 'transparent', color: T.teal, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5, padding: 0, textDecoration: 'underline' }}>{r.label}</button>
            </td>
            <td style={{ padding: '5px 8px', color: r.hasFinalFile ? T.green : T.red, whiteSpace: 'nowrap' }}>{r.hasFinalFile ? `✓ ${dateHe(r.finalFileAt)}` : 'חסר'}</td>
            <td style={{ padding: '5px 8px' }}>{r.letter ? `${dateHe(r.letter.date)}${r.letter.authority && r.letter.authority !== name ? ` · ${r.letter.authority}` : ''}` : <span style={{ color: T.red }}>—</span>}</td>
            <td style={{ padding: '5px 8px' }}>{r.letter ? `₪${fmt(r.ministry)}` : ''}</td>
            <td style={{ padding: '5px 8px' }}>{r.letter ? (r.missingOurs ? <span title={`${r.missingOurs} מוסדות בלי סכום בדוח שלנו`} style={{ color: T.amber }}>₪{fmt(r.ours)} *</span> : `₪${fmt(r.ours)}`) : ''}</td>
            <td style={{ padding: '5px 8px', color: r.diff == null ? T.inkSoft : r.diff >= -500 ? T.green : T.red }}>
              {r.letter && r.diff != null ? `${r.diff > 0 ? '+' : ''}${fmt(r.diff)}` : ''}{(r.significant || 0) > 0 ? <span style={{ ...pill(T.amber), marginInlineStart: 6, whiteSpace: 'nowrap' }}>{r.significant} פערים</span> : null}
            </td>
            <td style={{ padding: '5px 8px' }}>
              {m ? (
                <span title={m.months?.map((x) => `${x.payMonth}: ₪${fmt(x.due)}`).join(' · ') || ''} style={{ color: m.diff != null && m.diff < -500 ? T.red : T.green }}>
                  ₪{fmt(m.transferred)} / ₪{fmt(m.basis)}{m.diff != null && m.diff < -500 ? ` (חסר ₪${fmt(-m.diff)})` : ' ✓'}
                </span>
              ) : r.letter ? <span style={{ color: T.amber }}>לא נמשך</span> : ''}
            </td>
            <td style={{ padding: '5px 8px' }}><span style={{ ...pill(st.color), whiteSpace: 'nowrap' }}>{st.label}</span></td>
          </tr>
        );
      })}
    </>
  );
}

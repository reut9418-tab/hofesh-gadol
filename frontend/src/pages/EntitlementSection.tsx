import { Fragment, useEffect, useRef, useState } from 'react';
import { T } from '../theme';
import { btn, card } from '../ui';
import { getEntitlements, uploadEntitlementLetter, deleteEntitlementLetter, entitlementLetterPdfUrl, entitlementClientLetterUrl, getMitar, fetchMitarNow, entitlementClientLetterHtmlUrl, getLetterMailInfo, sendLetterMail, MailInfo, EntitlementsData, EntitlementLetter, EntitlementReport, EntitlementRow, MitarComparison } from '../api';

/* שלב 3 — מכתבי זכאות של משרד החינוך (רעות 14.12.2026):
   מעלים את מכתב הזכאות (PDF) ברמת הלקוח; המערכת מפרקת אותו למוסדות, משייכת
   לדוחות, ומשווה את "סה"כ לתשלום בתוספת גמישות" שאישר המשרד לאותה שורה
   בדוח הסופי שהועלה בשלב 2. אומדן המערכת לא משמש להשוואה. */
const fmt = (n: number | null | undefined, d = 0) =>
  n == null ? '—' : n.toLocaleString('he-IL', { minimumFractionDigits: d, maximumFractionDigits: d });
const dateHe = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('he-IL') : '—');
const BASKET_HE: Record<string, string> = {
  instruction: 'שכר צוות / מובילות', coordinator: 'שכר רכזים', deputy: 'שכר סגני רכזים', enrichment: 'העשרה', security: 'אבטחה',
  breakfast: 'ארוחת בוקר', scholarships: 'מלגות להורים', outdoor: 'פעילות חוץ', ai: 'AI', activity_total: 'סה"כ הוצאות לפעילות', management: 'ניהול ותפעול', overhead: 'תקורה 7%', total: 'סה"כ',
};
const BASKET_ORDER = ['instruction', 'coordinator', 'deputy', 'enrichment', 'security', 'breakfast', 'scholarships', 'outdoor', 'ai', 'activity_total', 'management', 'overhead', 'total'];

function DiffCell({ diff, pct, significant }: { diff: number | null; pct: number | null; significant: boolean }) {
  if (diff == null) return <span style={{ color: T.inkSoft }}>—</span>;
  const color = diff > -1 ? T.green : significant ? T.red : T.amber; // עודף (המשרד הכיר ביותר) אינו בעיה — רעות 20.12.2026
  return <span style={{ color, fontWeight: significant ? 700 : 500 }}>{diff > 0 ? '+' : ''}{fmt(diff)}{pct != null ? ` (${pct > 0 ? '+' : ''}${fmt(pct, 1)}%)` : ''}</span>;
}

function RowDetail({ r }: { r: EntitlementRow }) {
  const keys = BASKET_ORDER.filter((k) => r.baskets[k]);
  return (
    <div style={{ background: T.paper, borderRadius: 8, padding: '8px 12px', margin: '2px 0 8px', fontSize: 11.5 }}>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 6, color: T.inkSoft }}>
        <span>ילדים — דיווח הרשות: <b style={{ color: T.ink }}>{fmt(r.kids.reported)}</b></span>
        <span>ממוצע בקרה: <b style={{ color: r.kids.control != null && r.kids.reported != null && r.kids.control < r.kids.reported ? T.red : T.ink }}>{fmt(r.kids.control)}</b></span>
        <span>תוקצב (הנמוך): <b style={{ color: T.ink }}>{fmt(r.kids.eligible)}</b></span>
        {r.kids.ours != null && <span>אצלנו בדוח: <b style={{ color: T.ink }}>{fmt(r.kids.ours)}</b></span>}
        {r.staffingOk === 0 && <span style={{ color: T.red, fontWeight: 600 }}>איוש משרות לא תקין</span>}
        {r.stateShare != null && <span>שיעור השתתפות המדינה: <b style={{ color: T.ink }}>{fmt(r.stateShare, 2)}%</b></span>}
        {r.flexAddition != null && <span>תוספת גמישות: <b style={{ color: T.ink }}>₪{fmt(r.flexAddition)}</b></span>}
      </div>
      {keys.length > 0 && (
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead><tr style={{ color: T.inkSoft, textAlign: 'right' }}>
            <th style={{ padding: '3px 6px', fontWeight: 600 }}>סל</th>
            <th style={{ padding: '3px 6px', fontWeight: 600 }}>ביצוע שדווח</th>
            <th style={{ padding: '3px 6px', fontWeight: 600 }}>תקציב נורמטיבי</th>
            <th style={{ padding: '3px 6px', fontWeight: 600 }}>% ביצוע</th>
            <th style={{ padding: '3px 6px', fontWeight: 600 }}>הסכום המוכר</th>
            <th style={{ padding: '3px 6px', fontWeight: 600 }}>לא מוכר</th>
          </tr></thead>
          <tbody>
            {keys.map((k) => {
              const b = r.baskets[k];
              const cut = b.actual != null && b.recognized != null ? b.actual - b.recognized : null;
              const bold = k === 'total' || k === 'activity_total';
              return (
                <tr key={k} style={{ borderTop: `1px solid ${T.line}`, fontWeight: bold ? 700 : 400 }}>
                  <td style={{ padding: '3px 6px' }}>{BASKET_HE[k] || k}</td>
                  <td style={{ padding: '3px 6px' }}>{b.actual != null ? '₪' + fmt(b.actual) : '—'}</td>
                  <td style={{ padding: '3px 6px' }}>{b.normative != null ? '₪' + fmt(b.normative) : '—'}</td>
                  <td style={{ padding: '3px 6px', color: b.pct != null && b.pct > 100 ? T.amber : T.ink }}>{b.pct != null ? fmt(b.pct) + '%' : '—'}</td>
                  <td style={{ padding: '3px 6px' }}>{b.recognized != null ? '₪' + fmt(b.recognized) : '—'}</td>
                  <td style={{ padding: '3px 6px', color: cut && cut > 1 ? T.red : T.inkSoft }}>{cut != null && cut > 1 ? '₪' + fmt(cut) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div style={{ color: T.inkSoft, marginTop: 6 }}>
        סה"כ נטו במכתב: ביצוע ₪{fmt(r.netActual)} · תקציב ₪{fmt(r.netNormative)}
        {r.ministryAides > 0 || r.oursAides > 0 ? ` · תוספת סייעות: משרד ₪${fmt(r.ministryAides)} / אצלנו ₪${fmt(r.oursAides)}` : ''}
      </div>
    </div>
  );
}

function ReportCompare({ rep }: { rep: EntitlementReport }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (id: number) => setOpen((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const t = rep.totals;
  const sig = rep.rows.filter((r) => r.significant).length;
  return (
    <div style={{ border: `1px solid ${T.line}`, borderRadius: 8, padding: '10px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <span style={{ fontWeight: 700, fontSize: 13.5 }}>{rep.label}</span>
        <span style={{ fontSize: 11.5, color: T.inkSoft }}>{rep.rows.length} {rep.framework === 'gardens' ? 'שורת גנים במרוכז' : 'מוסדות במכתב'}</span>
        {!rep.hasFinalFile && (
          <span style={{ fontSize: 11.5, color: T.amber, background: T.amberBg, borderRadius: 6, padding: '2px 8px' }}
            title="הסכום שלנו נלקח מקובץ המשרד השמור (שחושב באקסל), לא מהעלאת 'דוח ביצוע סופי' בשלב 2">בלי דוח סופי בשלב 2</span>
        )}
        {sig > 0 && <span style={{ fontSize: 11.5, color: T.red, background: T.redBg, borderRadius: 6, padding: '2px 8px' }}>{sig} פערים משמעותיים</span>}
        <span style={{ marginInlineStart: 'auto', fontSize: 12.5 }}>
          משרד <b>₪{fmt(t.ministry)}</b> · אצלנו <b>₪{fmt(t.ours)}</b> · פער <DiffCell diff={t.diff} pct={t.ours ? Math.round((t.diff / t.ours) * 1000) / 10 : null} significant={Math.abs(t.diff) > 500} />
        </span>
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <thead>
          <tr style={{ textAlign: 'right', color: T.inkSoft, fontSize: 11 }}>
            <th style={{ padding: '5px 6px', fontWeight: 600 }}>סמל</th>
            <th style={{ padding: '5px 6px', fontWeight: 600 }}>מוסד</th>
            <th style={{ padding: '5px 6px', fontWeight: 600 }} title='"סה"כ לתשלום בתוספת גמישות 25%" במכתב המשרד'>אושר במכתב</th>
            <th style={{ padding: '5px 6px', fontWeight: 600 }} title="אותה שורה בדוח הסופי שהועלה בשלב 2">הדוח שלנו</th>
            <th style={{ padding: '5px 6px', fontWeight: 600 }}>פער (משרד − שלנו)</th>
            <th style={{ padding: '5px 6px', fontWeight: 600 }}>ילדים: דיווח / בקרה</th>
            <th style={{ padding: '5px 6px', fontWeight: 600, width: 60 }}></th>
          </tr>
        </thead>
        <tbody>
          {rep.rows.map((r) => (
            <Fragment key={r.itemId}>
              <tr style={{ borderTop: `1px solid ${T.line}`, background: r.significant ? T.redBg + '66' : undefined }}>
                <td style={{ padding: '5px 6px', direction: 'ltr', textAlign: 'right', color: T.inkSoft }}>{r.symbol || '—'}</td>
                <td style={{ padding: '5px 6px', fontWeight: 600 }}>{r.name || '—'}{r.statusType ? <span style={{ fontWeight: 400, color: T.inkSoft, fontSize: 11 }}> · {r.statusType}</span> : null}{r.why ? <div style={{ fontWeight: 400, color: T.red, fontSize: 11 }}>{r.why}</div> : null}{r.operators ? <div style={{ fontWeight: 400, color: T.inkSoft, fontSize: 11 }} title="המכתב מרכז את כל הגנים ברשות בסכום אחד; חלקכם חושב לפי הזכאות המחושבת בדוח שלכם מתוך כלל המפעילים">חלקכם מתוך שורת הגנים במכתב (₪{fmt(r.ministry)} לכל הרשות, {r.operators.length} מפעילים)</div> : null}</td>
                <td style={{ padding: '5px 6px' }}>₪{fmt(r.ownMinistry ?? r.ministry)}{r.ministryAides > 0 ? <span style={{ color: T.inkSoft, fontSize: 11 }}> +₪{fmt(r.ministryAides)} סייעות</span> : null}</td>
                <td style={{ padding: '5px 6px' }}>{(r.ownOurs ?? r.ours) != null ? '₪' + fmt(r.ownOurs ?? r.ours) : <span style={{ color: T.amber }} title="אין לשורה זו סכום לתשלום בדוח שלנו">אין נתון</span>}</td>
                <td style={{ padding: '5px 6px' }}><DiffCell diff={r.ownDiff ?? r.diff} pct={r.ownPct ?? r.pct} significant={r.significant} /></td>
                <td style={{ padding: '5px 6px', color: r.kids.control != null && r.kids.reported != null && r.kids.control < r.kids.reported ? T.red : T.inkSoft }}>
                  {fmt(r.kids.reported)} / {fmt(r.kids.control)}
                </td>
                <td style={{ padding: '5px 6px' }}>
                  <button onClick={() => toggle(r.itemId)} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 11.5, color: T.inkSoft, textDecoration: 'underline', fontFamily: 'inherit', padding: 0 }}>
                    {open.has(r.itemId) ? 'הסתרה' : 'פירוט'}
                  </button>
                </td>
              </tr>
              {open.has(r.itemId) && (
                <tr><td colSpan={7} style={{ padding: '0 6px' }}><RowDetail r={r} /></td></tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      {rep.notInLetter.length > 0 && (
        <div style={{ fontSize: 11.5, color: T.amber, marginTop: 8 }}>
          ⚠ {rep.notInLetter.length} מוסדות שיש לנו בדוח ואינם במכתב: {rep.notInLetter.map((i) => `${i.name || ''} (${i.symbol})`).join(', ')}
        </div>
      )}
      {t.missingOurs > 0 && (
        <div style={{ fontSize: 11.5, color: T.amber, marginTop: 6 }}>
          ⚠ ב-{t.missingOurs} מוסדות אין לנו סכום לתשלום בדוח — צריך להעלות את הדוח הסופי (שלב 2) כדי להשוות.
        </div>
      )}
    </div>
  );
}

/* מית"ר (רעות 20.12.2026): האם הכסף שבמכתב אכן הגיע — משיכת "ריכוז תשלומים" מהאתר הציבורי לפי סמל המוטב */
function MitarPanel({ L }: { L: EntitlementLetter }) {
  const [data, setData] = useState<MitarComparison | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [code, setCode] = useState(L.beneficiarySymbol || '');
  const [open, setOpen] = useState(false);
  useEffect(() => { getMitar(L.id).then(setData).catch(() => setData(null)); }, [L.id]);
  // כשהבקשה בתור (הסוכן במשרד מושך) — בודקים כל 5 שניות עד 4 דקות
  const pendingId = data?.queue?.pending?.id ?? null;
  useEffect(() => {
    if (!pendingId) return;
    let n = 0;
    const t = setInterval(async () => {
      try { const d = await getMitar(L.id); setData(d); if (!d.queue?.pending || ++n > 48) clearInterval(t); } catch { /* ננסה שוב */ }
    }, 5000);
    return () => clearInterval(t);
  }, [pendingId, L.id]);
  const pull = async () => {
    setBusy(true); setErr(null);
    try { setData(await fetchMitarNow(L.id, code || undefined)); }
    catch (e: any) { setErr(e?.response?.data?.error || e?.message || 'שגיאה'); }
    finally { setBusy(false); }
  };
  const q = data?.queue;
  const agentOnline = !!q?.agentSeenAt && Date.now() - new Date(q.agentSeenAt).getTime() < 2 * 60 * 1000;
  const waiting = !!q?.pending;
  const m = data?.mitar;
  const hist = !!data?.history;
  const exp = (hist ? data?.basis : data?.letter.expected) ?? 0;
  // סכום שמופיע במית"ר = הועבר לרשות (רעות 20.12.2026); אין משמעות לעמודת "שולם"
  const tol = Math.max(500, exp * 0.01);
  return (
    <div style={{ background: T.paper, borderRadius: 8, padding: '8px 12px', display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5 }}>
        <span style={{ fontWeight: 700 }}>🏦 מית"ר — האם הכסף הגיע?</span>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: T.inkSoft }}>סמל מוטב
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="מהמכתב" style={{ width: 90, fontSize: 12, padding: '2px 6px', border: `1px solid ${T.line}`, borderRadius: 6 }} />
        </label>
        <button disabled={busy || waiting || !code} onClick={pull} style={{ ...btn('primary'), fontSize: 12, padding: '4px 10px' }}>{busy ? 'מושך…' : waiting ? 'ממתין לסוכן…' : m ? 'משיכה מחדש' : 'משיכה ממית"ר'}</button>
        {m && <span style={{ fontSize: 11.5, color: T.inkSoft }}>{m.name} · מהדורה {m.edition || '?'} · נמשך {dateHe(m.fetchedAt)}</span>}
        {m && <button onClick={() => setOpen(!open)} style={{ border: 'none', background: 'transparent', color: T.teal, cursor: 'pointer', fontSize: 12 }}>{open ? 'הסתר פירוט' : 'פירוט לפי נושא'}</button>}
      </div>
      {err && <div style={{ fontSize: 12, color: T.red }}>{err}</div>}
      {waiting && <div style={{ fontSize: 12, color: T.amber }}>⏳ הבקשה נרשמה; הסוכן במחשב המשרד מושך ממית"ר ומעדכן כאן תוך דקה או שתיים{agentOnline ? '' : ' — הסוכן במחשב המשרד לא דיווח בדקות האחרונות (המחשב כבוי?). הבקשה תטופל כשיחזור.'}</div>}
      {!waiting && !err && q?.lastError && (!m || new Date(q.lastError.at) > new Date(m.fetchedAt)) && <div style={{ fontSize: 12, color: T.red }}>המשיכה האחרונה נכשלה: {q.lastError.error}</div>}
      {!m && !err && <div style={{ fontSize: 11.5, color: T.inkSoft }}>עוד לא נמשך. סכום שמופיע במית"ר בנושאי הקיץ = הועבר לרשות; המהדורה מתעדכנת בתחילת כל חודש.</div>}
      {m && data && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 8 }}>
          {[
            hist ? { l: 'סך הזכאות לפי המכתב (מקדמה + השלמה + תוספות)', v: exp } : { l: 'השלמה לפי המכתב (כולל תוספות, אחרי קיזוז מקדמות)', v: exp },
            hist ? { l: `הועבר לרשות מ-${data.fromMonth} לפי מית"ר (קיץ ${data.year})`, v: m.total.due, d: data.diffDue ?? 0, months: m.months } : { l: 'הועבר לרשות לפי מית"ר (נושאי קיץ)', v: m.total.due, d: data.diffDue ?? 0 },
          ].map((x, i) => (
            <div key={i} style={{ background: '#fff', borderRadius: 8, padding: '6px 10px', border: `1px solid ${T.line}` }}>
              <div style={{ fontSize: 11, color: T.inkSoft }}>{x.l}</div>
              <div style={{ fontSize: 14, fontWeight: 700 }}>₪{fmt(x.v)}</div>
              {x.d != null && <div style={{ fontSize: 11, color: x.d >= -tol ? T.green : T.red }}>{Math.abs(x.d) <= tol ? '✓ הועבר במלואו' : x.d > tol ? `✓ ₪${fmt(x.d)} יותר מהמכתב` : `חסר ₪${fmt(-x.d)} לעומת המכתב`}</div>}
              {(x as any).months?.length > 0 && <div style={{ fontSize: 10.5, color: T.inkSoft }}>{((x as any).months as { payMonth: string; due: number }[]).map((mo) => `${mo.payMonth}: ₪${fmt(mo.due)}`).join(' · ')}</div>}
            </div>
          ))}
        </div>
      )}
      {m && open && (
        <table style={{ borderCollapse: 'collapse', fontSize: 11.5, maxWidth: 820 }}>
          <thead><tr style={{ color: T.inkSoft, textAlign: 'right' }}>{['נושא', 'חודש תשלום', 'חודש תחולה', 'סכום', 'הערה'].map((h) => <th key={h} style={{ padding: '3px 8px', fontWeight: 600 }}>{h}</th>)}</tr></thead>
          <tbody>
            {m.topics.map((t) => (
              <Fragment key={t.code}>
                {t.lines.map((ln, i) => (
                  <tr key={i} style={{ borderTop: `1px solid ${T.line}` }}>
                    <td style={{ padding: '3px 8px' }}>{i === 0 ? `${t.code} ${t.topic}` : ''}</td><td style={{ padding: '3px 8px' }}>{ln.payMonth || m.edition}</td><td style={{ padding: '3px 8px' }}>{ln.month}</td>
                    <td style={{ padding: '3px 8px' }}>₪{fmt(ln.due)}</td><td style={{ padding: '3px 8px', color: T.inkSoft }}>{ln.note}</td>
                  </tr>
                ))}
                <tr style={{ borderTop: `1px solid ${T.line}`, fontWeight: 700, background: T.tealSoft }}><td style={{ padding: '3px 8px' }}>סה"כ {t.code}</td><td /><td /><td style={{ padding: '3px 8px' }}>₪{fmt(t.due)}</td><td /></tr>
              </Fragment>
            ))}
            <tr style={{ borderTop: `2px solid ${T.line}`, fontWeight: 700 }}><td style={{ padding: '3px 8px' }}>סה"כ נושאי קיץ</td><td /><td /><td style={{ padding: '3px 8px' }}>₪{fmt(m.total.due)}</td><td style={{ padding: '3px 8px', color: T.inkSoft, fontWeight: 400 }}>{m.otherCount} שורות אחרות במית"ר אינן נושאי קיץ</td></tr>
          </tbody>
        </table>
      )}
    </div>
  );
}

/* שליחת המכתב ללקוח במייל מהתוכנה (רעות 20.12.2026) — הודעה + Word מצורף; נרשם ביומן */
function MailPanel({ L, clientId, onClose }: { L: EntitlementLetter; clientId: number; onClose: () => void }) {
  const [info, setInfo] = useState<MailInfo | null>(null);
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState(`תוכנית החופש הגדול — מכתב הזכאות של משרד החינוך${L.authority ? ' — ' + L.authority : ''}`);
  const [message, setMessage] = useState('שלום רב,\n\nמצורף מכתב עם תוצאות ההשוואה בין דוח הביצוע שהגשנו לבין מכתב הזכאות של משרד החינוך.\n\nבברכה,\nגוטליב את ביטון, רו"ח');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => getLetterMailInfo(clientId, L.id).then((i) => { setInfo(i); if (!to && i.clientEmail) setTo(i.clientEmail); }).catch(() => setInfo(null));
  useEffect(() => { load(); }, [L.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async () => {
    if (!to.trim()) { setMsg('חסרה כתובת מייל של הלקוח'); return; }
    if (!window.confirm(`לשלוח את המכתב ללקוח אל ${to}?`)) return;
    setBusy(true); setMsg(null);
    try { const r = await sendLetterMail(clientId, L.id, { to, cc, subject, message }); setMsg(`✓ נשלח אל ${r.sentTo.join(', ')}`); load(); }
    catch (e: any) { setMsg(e?.response?.data?.error || e?.message || 'השליחה נכשלה'); }
    finally { setBusy(false); }
  };
  const inp = { fontSize: 12.5, padding: '4px 8px', border: `1px solid ${T.line}`, borderRadius: 6, width: '100%', boxSizing: 'border-box' as const, fontFamily: 'inherit' };
  return (
    <div style={{ background: T.paper, borderRadius: 8, padding: '10px 12px', display: 'grid', gap: 6, maxWidth: 720 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
        <span style={{ fontWeight: 700 }}>✉ שליחת המכתב ללקוח במייל</span>
        {info && !info.configured && <span style={{ color: T.amber }}>עוד לא הוגדרה תיבת דואר לשליחה בשרת — נדרש להגדיר SMTP ב-Render</span>}
        {info?.configured && <span style={{ color: T.inkSoft, fontSize: 11.5 }}>נשלח מ-{info.from}</span>}
        <button onClick={onClose} style={{ border: 'none', background: 'transparent', color: T.inkSoft, cursor: 'pointer', marginInlineStart: 'auto' }}>✕</button>
      </div>
      <label style={{ fontSize: 11.5, color: T.inkSoft }}>אל (אפשר כמה כתובות, מופרדות בפסיק)<input value={to} onChange={(e) => setTo(e.target.value)} placeholder="כתובת המייל של הלקוח" style={inp} dir="ltr" /></label>
      <label style={{ fontSize: 11.5, color: T.inkSoft }}>עותק<input value={cc} onChange={(e) => setCc(e.target.value)} style={inp} dir="ltr" /></label>
      <label style={{ fontSize: 11.5, color: T.inkSoft }}>נושא<input value={subject} onChange={(e) => setSubject(e.target.value)} style={inp} /></label>
      <label style={{ fontSize: 11.5, color: T.inkSoft }}>הודעה<textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={5} style={inp} /></label>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12 }}>
        <button disabled={busy || !to.trim()} onClick={send} style={{ ...btn('primary'), fontSize: 12, padding: '4px 12px' }}>{busy ? 'שולח…' : 'שליחה (עם המכתב ב-Word מצורף)'}</button>
        {msg && <span style={{ color: msg.startsWith('✓') ? T.green : T.red }}>{msg}</span>}
      </div>
      {info && info.log.length > 0 && (
        <div style={{ fontSize: 11.5, color: T.inkSoft }}>נשלח בעבר: {info.log.map((l) => `${dateHe(l.sent_at)} אל ${l.sent_to}`).join(' · ')}</div>
      )}
    </div>
  );
}

function LetterCard({ L, clientId, onDeleted }: { L: EntitlementLetter; clientId: number; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  // תשפ"ו: יש שורת 'סה"כ' במכתב (כולל מכינות ותוספות); תשפ"ה: מסכמים את המעמדים
  const tot = L.summaries.find((s) => s.status === 'סה"כ')?.amounts;
  const perStatus = L.summaries.filter((s) => s.status !== 'סה"כ' && !/· סה"כ$/.test(s.status));
  const advance = tot?.advance ?? perStatus.reduce((s, x) => s + (x.amounts?.advance || 0), 0);
  const completion = tot?.completion ?? perStatus.reduce((s, x) => s + (x.amounts?.completion || 0), 0);
  const final = tot?.final ?? perStatus.reduce((s, x) => s + (x.amounts?.final || 0), 0);
  const appealSoon = L.appealDeadline && (new Date(L.appealDeadline).getTime() - Date.now()) < 14 * 86400000;
  const [mail, setMail] = useState(false);
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: T.tealSoft, borderRadius: 8, padding: '10px 14px' }}>
        <span style={{ fontWeight: 700, fontSize: 14 }}>📨 מכתב זכאות — {L.authority || L.filename}</span>
        <span style={{ fontSize: 12, color: T.inkSoft }}>מיום {dateHe(L.letterDate)} · תקופה {dateHe(L.periodFrom)}–{dateHe(L.periodTo)}</span>
        {L.multiOperator
          ? <span style={{ fontSize: 13 }} title={`זכאות הרשות כולה במכתב: ₪${fmt(L.totalEntitlement)} — כולל מפעילים אחרים`}>חלקכם לפי המכתב: <b>₪{fmt(L.ownTotal)}</b></span>
          : <span style={{ fontSize: 13 }}>זכאות סופית לרשות: <b>₪{fmt(L.totalEntitlement)}</b></span>}
        {L.appealDeadline && (
          <span style={{ fontSize: 12, color: appealSoon ? T.red : T.inkSoft, fontWeight: appealSoon ? 700 : 400 }}>ערעור עד {dateHe(L.appealDeadline)}</span>
        )}
        <a href={entitlementClientLetterUrl(clientId, L.id)} title="מכתב ללקוח עם תוצאות ההשוואה — קובץ Word לעריכה" style={{ ...btn('primary'), fontSize: 12, padding: '4px 10px', marginInlineStart: 'auto', textDecoration: 'none' }}>📝 מכתב ללקוח (Word)</a>
        <a href={entitlementClientLetterHtmlUrl(clientId, L.id)} target="_blank" rel="noreferrer" title="המכתב ללקוח נפתח בחלון חדש עם חלון הדפסה — בוחרים 'שמירה כ-PDF'" style={{ ...btn('ghost'), fontSize: 12, padding: '4px 10px', textDecoration: 'none' }}>📄 מכתב ללקוח (PDF)</a>
        <button onClick={() => setMail(!mail)} title="שליחת המכתב ללקוח במייל מהתוכנה, עם קובץ ה-Word מצורף" style={{ ...btn('ghost'), fontSize: 12, padding: '4px 10px' }}>✉ שליחה ללקוח במייל</button>
        <a href={entitlementLetterPdfUrl(L.id)} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: T.teal }}>מכתב המשרד (PDF)</a>
        <button disabled={busy} title="מחיקת המכתב מהמערכת" onClick={async () => {
          if (!window.confirm(`למחוק את מכתב הזכאות "${L.filename}"?`)) return;
          setBusy(true);
          try { await deleteEntitlementLetter(L.id); onDeleted(); } finally { setBusy(false); }
        }} style={{ border: 'none', background: 'transparent', color: T.red, cursor: 'pointer', fontSize: 14, fontWeight: 700, padding: 0 }}>✕</button>
      </div>
      {L.summaries.length > 0 && !L.multiOperator && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8 }}>
          {[
            { l: 'זכאות סופית (לרשות)', v: final },
            { l: 'מקדמה ששולמה', v: advance },
            { l: 'השלמת מקדמה', v: completion },
            { l: 'יתרה אחרי המקדמה וההשלמה', v: final - advance - completion },
          ].map((m, i) => (
            <div key={i} style={{ background: T.paper, borderRadius: 8, padding: '8px 12px' }}>
              <div style={{ fontSize: 11, color: T.inkSoft }}>{m.l}</div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>₪{fmt(m.v)}</div>
            </div>
          ))}
        </div>
      )}
      {L.summaries.length > 0 && !L.multiOperator && (
        <table style={{ borderCollapse: 'collapse', fontSize: 11.5, maxWidth: 760 }}>
          <thead><tr style={{ color: T.inkSoft, textAlign: 'right' }}>
            <th style={{ padding: '3px 8px', fontWeight: 600 }}>מעמד</th><th style={{ padding: '3px 8px', fontWeight: 600 }}>זכאות מקורית</th><th style={{ padding: '3px 8px', fontWeight: 600 }}>מקדמה</th>
            <th style={{ padding: '3px 8px', fontWeight: 600 }}>לפי בקרה</th><th style={{ padding: '3px 8px', fontWeight: 600 }}>לפי דוח ביצוע</th><th style={{ padding: '3px 8px', fontWeight: 600 }}>סופית</th><th style={{ padding: '3px 8px', fontWeight: 600 }}>השלמה</th>
          </tr></thead>
          <tbody>{L.summaries.filter((s) => s.amounts).map((s) => (
            <tr key={s.status} style={{ borderTop: `1px solid ${T.line}`, fontWeight: /סה"כ/.test(s.status) ? 700 : 400, background: s.status === 'סה"כ' ? T.tealSoft : undefined }}>
              <td style={{ padding: '3px 8px', fontWeight: 600 }}>{s.status}</td>
              {['original', 'advance', 'byControl', 'byReport', 'final', 'completion'].map((k) => <td key={k} style={{ padding: '3px 8px' }} title={s.amounts?.[k] == null ? 'אין סכום בשורה זו במכתב — לפי בקרה ולפי דוח ביצוע הם שלבי ביניים ולא מסוכמים' : undefined}>{s.amounts?.[k] == null ? '—' : '₪' + fmt(s.amounts[k])}</td>)}
            </tr>
          ))}</tbody>
        </table>
      )}
      {(L.extras || []).some((e) => (e.final || 0) + (e.completion || 0) !== 0) && (
        <div style={{ fontSize: 11.5, color: T.inkSoft }}>תוספות לזכאות: {(L.extras || []).filter((e) => (e.final || 0) + (e.completion || 0) !== 0).map((e) => `${e.label}: ₪${fmt(e.completion ?? e.final)}`).join(' · ')}</div>
      )}
      {mail && <MailPanel L={L} clientId={clientId} onClose={() => setMail(false)} />}
      <MitarPanel L={L} />
      {L.warnings.length > 0 && <div style={{ fontSize: 11.5, color: T.amber }}>⚠ {L.warnings.join(' · ')}</div>}
      {L.reports.length === 0 && <div style={{ fontSize: 12.5, color: T.amber }}>לא נמצאו דוחות של הלקוח שמתאימים למוסדות במכתב (לפי מסגרת, תקופה וסמל).</div>}
      {L.reports.map((rep) => <ReportCompare key={rep.reportId} rep={rep} />)}
      {L.multiOperator && (L.unmatchedCount || 0) > 0 && (
        <div style={{ fontSize: 11.5, color: T.inkSoft, background: T.paper, borderRadius: 8, padding: '8px 12px' }}>
          עוד {L.unmatchedCount} שורות במכתב (מוסדות שאינם בדוחות שלכם — כנראה מפעילים אחרים ברשות) אינן מוצגות כאן. זכאות הרשות כולה במכתב: ₪{fmt(L.totalEntitlement)}.
        </div>
      )}
      {L.unmatched.length > 0 && (
        <div style={{ fontSize: 11.5, color: T.inkSoft, background: T.paper, borderRadius: 8, padding: '8px 12px' }}>
          {L.unmatched.length} מוסדות במכתב שאינם בדוחות שלנו (סה"כ ₪{fmt(L.unmatchedTotal)}) — כנראה מפעילים אחרים ברשות:{' '}
          {L.unmatched.slice(0, 12).map((u) => `${u.symbol || u.name}`).join(', ')}{L.unmatched.length > 12 ? ` ועוד ${L.unmatched.length - 12}` : ''}
        </div>
      )}
    </div>
  );
}

export default function EntitlementSection({ clientId }: { clientId: number }) {
  const [data, setData] = useState<EntitlementsData | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const load = () => getEntitlements(clientId).then(setData).catch(() => setData(null));
  useEffect(() => { load(); }, [clientId]);

  const onPick = async (files: FileList | null) => {
    if (!files || !files[0]) return;
    setBusy(true); setMsg('קורא את המכתב…');
    try {
      const r = await uploadEntitlementLetter(clientId, files[0]);
      setMsg(`✓ נקלט: ${r.items} מוסדות, ${r.assigned} שויכו לדוחות${r.authority ? ` · ${r.authority}` : ''}${r.warnings?.length ? ` · ⚠ ${r.warnings.join(' · ')}` : ''}`);
      await load();
    } catch (e: any) { setMsg(e?.response?.data?.error || 'העלאת המכתב נכשלה.'); }
    finally { setBusy(false); if (inputRef.current) inputRef.current.value = ''; }
  };

  return (
    <section style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
        <span style={{ fontWeight: 700, fontSize: 15 }}>שלב 3 — מכתבי זכאות</span>
        <span style={{ fontSize: 12, color: T.inkSoft }}>מכתב הזכאות של משרד החינוך מול הדוח הסופי שהועלה בשלב 2 — לכל מוסד.</span>
        <input ref={inputRef} type="file" accept=".pdf" style={{ display: 'none' }} onChange={(e) => onPick(e.target.files)} />
        <button onClick={() => inputRef.current?.click()} disabled={busy} style={{ ...btn('primary'), marginInlineStart: 'auto', opacity: busy ? 0.6 : 1 }}>
          ⬆ העלאת מכתב זכאות (PDF)
        </button>
      </div>
      {msg && <div style={{ fontSize: 12.5, color: msg.startsWith('✓') ? T.green : T.amber, marginBottom: 8 }}>{msg}</div>}
      {data && data.letters.length === 0 && (
        <div style={{ fontSize: 13, color: T.inkSoft }}>עוד לא הועלה מכתב זכאות ללקוח זה. כשהמכתב מהמשרד מגיע — מעלים אותו כאן, וההשוואה לדוחות נבנית לבד.</div>
      )}
      <div style={{ display: 'grid', gap: 16 }}>
        {data?.letters.map((L) => <LetterCard clientId={clientId} key={L.id} L={L} onDeleted={load} />)}
      </div>
      {data && data.letters.length > 0 && data.uncovered.length > 0 && (
        <div style={{ fontSize: 11.5, color: T.inkSoft, marginTop: 10 }}>
          דוחות בלי מכתב זכאות עדיין: {data.uncovered.map((u) => u.label).join(' · ')}
        </div>
      )}
    </section>
  );
}

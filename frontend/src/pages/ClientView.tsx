import { useEffect, useState } from 'react';
import { T, STATUS_HE, STATUS_COLOR, BUCKET_COLOR } from '../theme';
import { btn, card, input } from '../ui';
import {
  getClient, updateClient, ClientNode, Report, createAuthority, deleteAuthority,
  createReport, deleteReport, getCrossMoves, applyCrossMove, CrossPair,
  clientStage2DocUrl, clientStage2DetailDocUrl,
} from '../api';
import CostReportsPanel from './CostReports';
import ManagePanel from './ManagePanel';
import EntitlementSection from './EntitlementSection';
import type { Nav } from '../App';

const FRAMEWORKS = [
  { key: 'gardens', label: 'גנים' },
  { key: 'schools', label: 'בתי ספר' },
  { key: 'prep', label: 'מכינות קיץ' },
];
const PROGRAMS = [
  { key: 'base15', label: '15 יום' },
  { key: 'extension', label: 'הרחבה' },
];

function AddReport({ clientId, authorityId, onDone }: { clientId: number; authorityId: number | null; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [framework, setFramework] = useState('gardens');
  const [program, setProgram] = useState('base15');
  const [days, setDays] = useState(15);
  const isPrep = framework === 'prep';
  const pickProgram = (p: string) => { setProgram(p); setDays(p === 'extension' ? 6 : 15); };

  const add = async () => {
    await createReport({
      client_id: clientId,
      authority_id: authorityId,
      framework,
      program: isPrep ? 'base' : program,
      extension_days: days,
    });
    setOpen(false);
    onDone();
  };

  if (!open) return <button onClick={() => setOpen(true)} style={btn('ghost')}>+ הוספת דוח</button>;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', background: T.paper, borderRadius: 8, padding: '8px 10px' }}>
      <select value={framework} onChange={(e) => setFramework(e.target.value)} style={{ ...input, padding: '6px 8px', fontSize: 12.5 }}>
        {FRAMEWORKS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
      </select>
      {!isPrep && (
        <select value={program} onChange={(e) => pickProgram(e.target.value)} style={{ ...input, padding: '6px 8px', fontSize: 12.5 }}>
          {PROGRAMS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
      )}
      <label style={{ fontSize: 12, color: T.inkSoft, display: 'flex', alignItems: 'center', gap: 4 }}>
        ימי הפעלה:
        <input type="number" min={0} max={60} value={days} onChange={(e) => setDays(parseInt(e.target.value) || 0)}
          style={{ ...input, padding: '6px 8px', width: 64, fontSize: 12.5 }} />
      </label>
      <button onClick={add} style={btn('dark')}>הוספה</button>
      <button onClick={() => setOpen(false)} style={btn('ghost')}>ביטול</button>
    </div>
  );
}

function ReportRow({ r, onOpen, onDelete }: { r: Report; onOpen: () => void; onDelete: () => void }) {
  const h = r.health;
  const dot = h ? BUCKET_COLOR[h.bucket] : (STATUS_COLOR[r.status] || T.inkSoft);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 8, border: `1px solid ${T.line}`, background: T.paper }}>
      <span style={{ width: 9, height: 9, borderRadius: '50%', background: dot }} />
      <button onClick={onOpen} style={{ border: 'none', background: 'transparent', color: T.teal, fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'inherit', padding: 0 }}>
        {r.label}
      </button>
      <span style={{ fontSize: 11, color: T.inkSoft }}>
        {h ? `${h.bucketLabel} · ${h.completion}%` : (STATUS_HE[r.status] || r.status)}
        {` · ${r.extension_days || (r.program === 'extension' ? 6 : 15)} ימי הפעלה`}
      </span>
      {h && h.exceptions.errors > 0 && <span style={{ fontSize: 10.5, color: T.red, fontWeight: 700 }}>⚠ {h.exceptions.errors} חריגות</span>}
      <span style={{ marginInlineStart: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
        <button onClick={onOpen} style={btn('primary')}>פתיחה</button>
        <button title="מחיקת הדוח" onClick={onDelete}
          style={{ border: 'none', background: 'transparent', color: T.red, cursor: 'pointer', fontSize: 14, fontWeight: 700, padding: 0 }}>✕</button>
      </span>
    </div>
  );
}

/* המלצות ניוד עובדים בין פרויקטים: פרויקט חורג בשכר ↔ פרויקט עם יתרה,
   באותה רשות ובאותה מסגרת. הביצוע רק באישור מפורש. */
function CrossMovesPanel({ clientId, onApplied, go }: { clientId: number; onApplied: () => void; go: (n: Nav) => void }) {
  const [data, setData] = useState<{ pairs: CrossPair[] } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => getCrossMoves(clientId).then(setData).catch(() => setData(null));
  useEffect(() => { load(); }, [clientId]);
  const fmt = (n: number) => n.toLocaleString('he-IL');

  if (!data || data.pairs.length === 0) return null;
  return (
    <section style={{ ...card, border: `1px solid ${T.blue}`, background: T.blueBg }}>
      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>המלצות ניוד עובדים בין פרויקטים</div>
      <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 10 }}>
        פרויקט אחד חורג בשכר בעוד אחר באותה רשות בתת-ביצוע — העברת עובדים בין דוחות העלות מאזנת את שניהם. הביצוע רק באישור.
      </div>
      {msg && <div style={{ fontSize: 12, color: T.green, marginBottom: 8 }}>{msg}</div>}
      <div style={{ display: 'grid', gap: 12 }}>
        {data.pairs.map((p, pi) => (
          <div key={pi} style={{ background: '#fff', borderRadius: 8, padding: '10px 14px', border: `1px solid ${T.line}` }}>
            <div style={{ fontSize: 12.5, marginBottom: 8 }}>
              <b>{p.authority || ''}</b>: <button onClick={() => go({ view: 'report', reportId: p.from.reportId, clientId })}
                style={{ border: 'none', background: 'transparent', color: T.red, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5, padding: 0, textDecoration: 'underline' }}>
                {p.from.label}</button> חורג ב-₪{fmt(p.from.overflow)} · <button onClick={() => go({ view: 'report', reportId: p.to.reportId, clientId })}
                style={{ border: 'none', background: 'transparent', color: T.green, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5, padding: 0, textDecoration: 'underline' }}>
                {p.to.label}</button> עם יתרה של ₪{fmt(p.to.slack)}
            </div>
            <div style={{ display: 'grid', gap: 4 }}>
              {p.moves.map((m) => (
                <div key={m.rowId} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, flexWrap: 'wrap' }}>
                  <span>↔</span>
                  <span style={{ fontWeight: 600 }}>{m.name}</span>
                  <span style={{ color: T.inkSoft }}>₪{fmt(m.cost)}</span>
                  <span style={{ color: T.green, fontSize: 11.5 }}>מקטין את החריגה ב-₪{fmt(m.reduces)}</span>
                  <span style={{ marginInlineStart: 'auto', display: 'flex', gap: 6 }}>
                    <button style={{ ...btn('primary'), padding: '3px 10px', fontSize: 11.5 }}
                      onClick={async () => {
                        if (!window.confirm(`הלקוח אישר? ${m.name} יעבור מ"${m.fromLabel}" ל"${m.toLabel}". בדוח היעד צריך יהיה לשייך לו סמל גן.`)) return;
                        await applyCrossMove(clientId, m.rowId, m.toReportId, 'move');
                        await load(); onApplied();
                        setMsg(`${m.name} הועבר/ה ל"${m.toLabel}" — שני הדוחות עודכנו.`);
                      }}>
                      הלקוח אישר — ביצוע
                    </button>
                    <button style={{ ...btn('ghost'), padding: '3px 10px', fontSize: 11.5 }}
                      onClick={async () => { await applyCrossMove(clientId, m.rowId, m.toReportId, 'decline'); await load(); }}>
                      נדחה
                    </button>
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function ClientView({ clientId, go }: { clientId: number; go: (n: Nav) => void }) {
  const [client, setClient] = useState<ClientNode | null>(null);
  const [newAuthority, setNewAuthority] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  const load = () => getClient(clientId).then(setClient).catch(() => setClient(null));
  useEffect(() => { load(); setEditingName(false); }, [clientId]);

  if (!client) return <div style={{ color: T.inkSoft, padding: 20 }}>טוען…</div>;

  const addAuthority = async () => {
    const name = newAuthority.trim();
    if (!name) return;
    await createAuthority(clientId, name);
    setNewAuthority('');
    load();
  };
  const removeReport = async (r: Report) => {
    if (!window.confirm(`למחוק את הדוח "${r.label}"?`)) return;
    await deleteReport(r.id); load();
  };
  const removeAuthority = async (aId: number, name: string, count: number) => {
    if (!window.confirm(`למחוק את הרשות "${name}" על כל ${count} הדוחות שלה?`)) return;
    await deleteAuthority(aId); load();
  };

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <section style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {editingName ? (
            <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <input autoFocus value={nameDraft} onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Escape') setEditingName(false);
                  if (e.key === 'Enter' && nameDraft.trim()) {
                    await updateClient(clientId, { name: nameDraft.trim(), has_vat: client.has_vat, cluster_number: client.cluster_number, notes: client.notes || undefined });
                    setEditingName(false); load();
                  }
                }}
                style={{ ...input, fontWeight: 700, fontSize: 16, width: 240 }} />
              <button style={btn('primary')} onClick={async () => {
                if (!nameDraft.trim()) return;
                await updateClient(clientId, { name: nameDraft.trim(), has_vat: client.has_vat, cluster_number: client.cluster_number, notes: client.notes || undefined });
                setEditingName(false); load();
              }}>שמירה</button>
              <button style={btn('ghost')} onClick={() => setEditingName(false)}>ביטול</button>
            </span>
          ) : (
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
              <span style={{ fontWeight: 700, fontSize: 18 }}>{client.name}</span>
              <button title="עריכת שם הלקוח" onClick={() => { setNameDraft(client.name); setEditingName(true); }}
                style={{ border: 'none', background: 'transparent', color: T.inkSoft, cursor: 'pointer', fontSize: 14, padding: 0 }}>✏️</button>
            </span>
          )}
          {client.cluster_number != null && <span style={{ fontSize: 12, color: T.inkSoft }}>אשכול למ"ס: {client.cluster_number}</span>}
          <button onClick={() => window.open(clientStage2DocUrl(clientId), '_blank')}
            title="מכתב מרוכז ללקוח — הסכום הצפוי מכל רשות בגין כל פרויקט, וסה״כ"
            style={{ ...btn('primary'), marginInlineStart: 'auto' }}>✉ מכתב תשלום צפוי מרוכז</button>
          <button onClick={() => window.open(clientStage2DetailDocUrl(clientId), '_blank')}
            title="טבלת הבקרות הפנימית — תקציב, שכר מוכר, חריגות ופערים לכל פרויקט"
            style={btn('ghost')}>📋 פירוט פנימי</button>
          {/* הגדרת מע"מ פר-לקוח (§7) — משפיעה על התאמת הביצוע (עלות × 1.18) */}
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer',
            background: client.has_vat ? T.amberBg : T.paper, borderRadius: 6, padding: '4px 10px',
            color: client.has_vat ? T.amber : T.inkSoft, fontWeight: 600 }}>
            <input type="checkbox" checked={client.has_vat}
              onChange={async (e) => { await updateClient(clientId, { name: client.name, has_vat: e.target.checked, cluster_number: client.cluster_number, notes: client.notes || undefined }); load(); }} />
            לקוח חייב מע"מ (18%)
          </label>
          {/* פיצול כרטסת העשרה כללית (רעות 19.10, לביא): 75% מסל ההעשרה לכל בי"ס והיתרה היכן שתוכר; כבוי = יחסית לילדים */}
          <label title='כרטסת העשרה בלי שם בית ספר: מסומן — 75% מסל ההעשרה לכל בית ספר, והיתרה במקומות שבהם תוכר (השלמה ל-100% ויתרת הסל הגמיש). לא מסומן — פיצול יחסי לכמות הילדים'
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer',
            background: client.enrich_split === 'headroom' ? T.amberBg : T.paper, borderRadius: 6, padding: '4px 10px',
            color: client.enrich_split === 'headroom' ? T.amber : T.inkSoft, fontWeight: 600 }}>
            <input type="checkbox" checked={client.enrich_split === 'headroom'}
              onChange={async (e) => { await updateClient(clientId, { name: client.name, enrich_split: e.target.checked ? 'headroom' : 'children' }); load(); }} />
            העשרה כללית: 75% לכולם והיתרה למיצוי
          </label>
        </div>
      </section>

      {/* לשונית הניהול: שלב, צ'ק-ליסט, הערות והתראות הלקוח */}
      <ManagePanel client={client} onSaved={load} go={go} />

      {/* דוחות עלות שכר — ניתוב חוצה-פרויקטים (צעד 3) */}
      <CostReportsPanel clientId={clientId} onRouted={load} />

      {/* המלצות ניוד עובדים בין פרויקטים (15 יום ↔ הרחבה) */}
      <CrossMovesPanel clientId={clientId} onApplied={load} go={go} />

      {/* שלב 3 — מכתב הזכאות של המשרד מול הדוח הסופי שהועלה בשלב 2 (רעות 14.12.2026) */}
      <EntitlementSection clientId={clientId} />

      {/* דוחות ישנים שנפתחו ישירות תחת הלקוח (ללא רשות) — פתיחת דוחות חדשים נעשית תחת רשות בלבד */}
      {client.directReports.length > 0 && (
        <section style={card}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>דוחות ללא רשות</div>
          <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 12 }}>דוחות שנפתחו בעבר ישירות תחת הלקוח. דוחות חדשים פותחים בתוך רשות.</div>
          <div style={{ display: 'grid', gap: 6 }}>
            {client.directReports.map((r) => (
              <ReportRow key={r.id} r={r} onOpen={() => go({ view: 'report', reportId: r.id, clientId })} onDelete={() => removeReport(r)} />
            ))}
          </div>
        </section>
      )}

      {/* רשויות — הדוחות נפתחים כאן, בתוך הרשות */}
      <section style={card}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>רשויות ודוחות</div>
        <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 12 }}>מוסיפים רשות, ובתוכה פותחים את הדוחות (הפרויקטים) שלה.</div>
        <div style={{ display: 'grid', gap: 12 }}>
          {client.authorities.length === 0 && <div style={{ fontSize: 13, color: T.inkSoft }}>עוד אין רשויות — מוסיפים רשות למטה, ובתוכה פותחים דוחות.</div>}
          {client.authorities.map((a) => (
            <div key={a.id} style={{ border: `1px solid ${T.line}`, borderRadius: 8, padding: '12px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <span style={{ fontWeight: 700, fontSize: 14 }}>🏛 {a.name}</span>
                <span style={{ fontSize: 11.5, color: T.inkSoft }}>{a.reports.length} דוחות</span>
                <button title="מחיקת הרשות" onClick={() => removeAuthority(a.id, a.name, a.reports.length)}
                  style={{ marginInlineStart: 'auto', border: 'none', background: 'transparent', color: T.red, cursor: 'pointer', fontSize: 14, fontWeight: 700, padding: 0 }}>✕</button>
              </div>
              <div style={{ display: 'grid', gap: 6, marginBottom: 10 }}>
                {a.reports.map((r) => (
                  <ReportRow key={r.id} r={r} onOpen={() => go({ view: 'report', reportId: r.id, clientId })} onDelete={() => removeReport(r)} />
                ))}
              </div>
              <AddReport clientId={clientId} authorityId={a.id} onDone={load} />
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          <input placeholder="שם הרשות החדשה" value={newAuthority} onChange={(e) => setNewAuthority(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addAuthority()} style={{ ...input, flex: '1 1 220px' }} />
          <button onClick={addAuthority} style={btn('dark')}>הוספת רשות</button>
        </div>
      </section>
    </div>
  );
}

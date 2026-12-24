/* שלב 3 — מכתבי זכאות של משרד החינוך (רעות 14.12.2026):
   העלאת מכתב הזכאות (PDF) ברמת הלקוח, פירוקו לפריטים לפי מוסד (ולגנים במרוכז),
   שיוך אוטומטי לדוחות הלקוח (מסגרת + תקופה + סמל), והשוואה בין "סה"כ לתשלום
   בתוספת גמישות" שאישר המשרד לבין אותה שורה בדוח הסופי שהועלה בשלב 2
   (institutions.payment_total). אומדן המערכת אינו משמש להשוואה. */
const express = require('express');
const router = express.Router();
const multer = require('multer');
const { getDB } = require('../db');
const { buildClientLetterDocx, buildClientLetterHtml } = require('../lib/entitlementDocx');
const { costDataForReport } = require('../lib/reportCosts');
const { aideTypeForPayer } = require('../lib/fillMinistry');
const { parseEntitlementLetter, BASKET_HEB } = require('../lib/entitlementLetter');
const { fetchMitar, summarizeSummer } = require('../lib/mitar');
const mailer = require('../lib/mailer');

/* הסבר קצר ללקוח למה המשרד אישר פחות: בקרת שטח (ילדים), הוצאות מעל הנורמטיבי שלא הוכרו, איוש, או הערת המשרד */
function explainShortfall(it, baskets, ours, ministry, kidsOurs) {
  if (it.note) return it.note; // המשרד נימק בעצמו (למשל מכינה מתחת למינימום משתתפים)
  const parts = [];
  // בגנים המכתב לא מפרט 'דווח/בקרה' — משווים את הילדים שהוכרו לילדים בדוח שלנו (קרית ביאליק 24.12.2026: 1,581 מתוך 1,593)
  const rep = Number(it.kids_reported) || Number(kidsOurs) || 0, ctl = Number(it.kids_control), elg = Number(it.kids_eligible);
  let kidsGap = 0;
  let kd = null; try { kd = it.kids_detail ? JSON.parse(it.kids_detail) : null; } catch { kd = null; }
  const n = (v) => Math.round(Number(v) || 0);
  if (kd && kd.reported && kd.eligible) {
    // פירוט לפי חינוך רגיל / מיוחד — כמו במכתב ("ילדים זכאים לאחר הפחתה ובקרה")
    const kids = [];
    const dr = n(kd.reported.regular) - n(kd.eligible.regular), ds = n(kd.reported.special) - n(kd.eligible.special);
    if (dr > 0) kids.push(`הוכרו ${n(kd.eligible.regular)} מתוך ${n(kd.reported.regular)} ילדי חינוך רגיל${kd.control && n(kd.control.regular) < n(kd.reported.regular) ? ` (בבקרה נספרו ${n(kd.control.regular)})` : ''}`);
    if (ds > 0) kids.push(n(kd.eligible.special) === 0 ? `${n(kd.reported.special)} ילדי חינוך מיוחד שדווחו לא הוכרו כלל${kd.control && !n(kd.control.special) ? ' (בבקרה לא נספרו ילדי חינוך מיוחד)' : ''}` : `הוכרו ${n(kd.eligible.special)} מתוך ${n(kd.reported.special)} ילדי חינוך מיוחד`);
    if (kids.length) { parts.push(`בקרת שטח: ${kids.join('; ')}`); kidsGap = Math.max(0, dr) + Math.max(0, ds); }
  } else if (rep > 0 && elg > 0 && elg < rep - 0.5) { parts.push(`בקרת המשרד: הוכרו ${Math.round(elg)} ילדים מתוך ${Math.round(rep)} שדווחו (${Math.round(rep - elg)} פחות)${ctl > 0 && ctl < rep - 0.5 ? `; נספרו ${Math.round(ctl)} בבקרה` : ''}`); kidsGap = rep - elg; }
  else if (rep > 0 && ctl > 0 && ctl < rep - 0.5) parts.push(`בקרת שטח: נספרו ${Math.round(ctl)} ילדים מתוך ${Math.round(rep)} שדווחו`);
  const over = Object.entries(baskets || {})
    .filter(([k, v]) => k !== 'total' && k !== 'activity_total' && v && v.actual != null && v.recognized != null && v.actual > v.recognized + 50)
    .map(([k, v]) => ({ k, amt: Math.round(v.actual - v.recognized) })).sort((a, b) => b.amt - a.amt);
  const overSum = over.reduce((t, o) => t + o.amt, 0);
  // הוצאות מעל הנורמטיבי לא הוכרו גם בדוח שלנו — מציינים אותן רק כשהפער גדול ממה שהפחתת הילדים מסבירה (עד ~₪1,000 לילד)
  const gap = ours != null && ministry != null ? ours - ministry : null;
  const kidsExplain = kidsGap > 0 && gap != null && gap <= kidsGap * 1000;
  if (overSum > 0 && !kidsExplain && (ours == null || overSum > 0.01 * ours)) parts.push(`הוצאות מעל התקציב הנורמטיבי שלא הוכרו (₪${overSum.toLocaleString('he-IL')}): ${over.slice(0, 3).map((o) => `${BASKET_HEB[o.k] || o.k} ₪${o.amt.toLocaleString('he-IL')}`).join(', ')}`);
  const nn = it.net_normative != null ? Number(it.net_normative) : null, na = it.net_actual != null ? Number(it.net_actual) : null;
  // גבעת זאב הרחבה 24.12.2026: המשרד איפס את התקופה ("תקופת הפעילות נמוכה מהתקופה הנדרשת") — התקציב הנורמטיבי כמעט 0
  if (nn != null && ours > 0 && nn < 0.1 * ours) return `המשרד לא הכיר בתקופה לתקצוב (תקציב נורמטיבי ₪${Math.round(nn).toLocaleString('he-IL')} בלבד) — במכתב: "תקופת הפעילות נמוכה מהתקופה הנדרשת" או 0 ילדים לתקצוב; יש לבדוק את ימי הפעילות ולשקול ערעור`;
  // גבעת זאב בסיס: הביצוע בפועל נמוך מהתקציב הנורמטיבי והמשרד משלם לפי הנמוך; הדוח שלנו צפה את הנורמטיבי
  if (na != null && nn != null && na < nn - 50 && ours != null && ours > na * 1.01 && !kidsGap) parts.unshift(`הביצוע בפועל (נטו ₪${Math.round(na).toLocaleString('he-IL')}) נמוך מהתקציב הנורמטיבי (₪${Math.round(nn).toLocaleString('he-IL')}) והמשרד משלם לפי הנמוך`);
  if (it.staffing_ok != null && !Number(it.staffing_ok)) parts.push('איוש משרות לא תקין לפי בקרת המשרד');
  if (!parts.length && ours != null && ministry != null && ministry < ours) parts.push('המשרד חישב סכום נמוך מהצפי ללא פירוט נוסף במכתב');
  return parts.join('; ');
}
const { isPdfBuffer } = require('../lib/ledgerPdf');
const { reportLabel } = require('../lib/domain');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024 } });
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
/* פער "משמעותי" (רעות, ברירת מחדל): מעל 1% או מעל ₪500 */
const SIGNIFICANT_PCT = 1, SIGNIFICANT_ABS = 500;

/* התקופה במכתב → תוכנית: עד 21 יום מתחילת יולי = 15 יום; אחרת הרחבה */
function programOfPeriod(from, to) {
  if (!from || !to) return 'base15';
  const d = (new Date(to) - new Date(from)) / 86400000 + 1;
  const startDay = new Date(from).getDate();
  return d <= 22 && startDay <= 5 ? 'base15' : 'extension';
}

/* שיוך פריטי המכתב לדוחות הלקוח: לפי מסגרת, תוכנית, ובבתי"ס — הדוח שבו הסמל
   מופיע במוסדות. בגנים — דוח הגנים של אותה תוכנית (אם כמה רשויות: לפי שם הרשות) */
async function assignItems(db, clientId, letter, items) {
  const program = programOfPeriod(letter.periodFrom, letter.periodTo);
  const reports = await db.prepare(`SELECT r.*, a.name auth_name FROM reports r LEFT JOIN authorities a ON a.id = r.authority_id WHERE r.client_id = ? ORDER BY r.id`).all(clientId);
  // תשפ"ו: לכל מוסד במכתב יש תקופה משלו (בסיס/הרחבה/מכינה); תשפ"ה: תקופה אחת למכתב
  const candidates = (fw, prog = program) => reports.filter((r) => r.framework === fw && (r.program === prog || ((prog === 'base15' || prog === 'prep') && r.program === 'base')));
  const symbolsByReport = new Map();
  for (const r of reports.filter((x) => x.framework === 'schools' || x.framework === 'prep')) {
    const syms = (await db.prepare('SELECT symbol FROM institutions WHERE report_id = ?').all(r.id)).map((i) => String(i.symbol));
    symbolsByReport.set(r.id, new Set(syms));
  }
  const authMatch = (r) => letter.authority && r.auth_name && (r.auth_name.includes(letter.authority) || letter.authority.includes(r.auth_name));
  for (const it of items) {
    it.reportId = null;
    const prog = it.program || program;
    if ((it.framework === 'schools' || it.framework === 'prep') && it.symbol) {
      const hits = candidates(it.framework, prog).filter((r) => symbolsByReport.get(r.id)?.has(String(it.symbol)));
      const pick = hits.find(authMatch) || hits[0];
      if (pick) it.reportId = pick.id;
    } else if (it.framework === 'gardens') {
      const g = candidates('gardens', prog);
      const pick = g.find(authMatch) || (g.length === 1 ? g[0] : null) || g[0] || null;
      if (pick) it.reportId = pick.id;
    }
  }
  return { program };
}

/* ---------- העלאת מכתב ---------- */
router.post('/clients/:clientId/entitlement-letters', upload.single('file'), ah(async (req, res) => {
  const db = getDB();
  const clientId = parseInt(req.params.clientId);
  const client = await db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
  if (!client) return res.status(404).json({ error: 'לקוח לא נמצא' });
  if (!req.file) return res.status(400).json({ error: 'לא צורף קובץ' });
  if (!isPdfBuffer(req.file.buffer)) return res.status(422).json({ error: 'מכתב הזכאות צריך להיות קובץ PDF של משרד החינוך.' });
  const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  let parsed;
  try { parsed = await parseEntitlementLetter(req.file.buffer); }
  catch (e) { return res.status(422).json({ error: 'לא הצלחתי לקרוא את מכתב הזכאות: ' + e.message }); }
  if (!parsed.items.length) {
    return res.status(422).json({ error: 'לא זוהו מוסדות במכתב. ' + (parsed.warnings.join(' · ') || 'ייתכן שזה PDF סרוק (צילום) בלי טקסט, או מבנה מכתב שונה — שלחי לי אותו ואתאים את הקורא.') });
  }
  const authority = parsed.authority
    ? await db.prepare('SELECT id FROM authorities WHERE client_id = ? AND (name LIKE ? OR ? LIKE \'%\' || name || \'%\') LIMIT 1').get(clientId, `%${parsed.authority}%`, parsed.authority)
    : null;
  const { program } = await assignItems(db, clientId, parsed, parsed.items);
  const letterId = (await db.prepare(
    `INSERT INTO entitlement_letters (client_id, authority_id, filename, letter_date, authority_name, beneficiary_symbol, period_from, period_to,
       total_entitlement, appeal_deadline, submitted_at, summaries, warnings, extras) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(clientId, authority ? authority.id : null, originalName, parsed.letterDate, parsed.authority, parsed.beneficiarySymbol, parsed.periodFrom, parsed.periodTo,
    parsed.totalEntitlement, parsed.appealDeadline, parsed.submittedAt, JSON.stringify(parsed.summaries), JSON.stringify(parsed.warnings), JSON.stringify(parsed.extras || []))).lastInsertRowid;
  await db.prepare('INSERT INTO entitlement_letter_blobs (letter_id, data) VALUES (?, ?)').run(letterId, req.file.buffer);
  for (let i = 0; i < parsed.items.length; i += 25) {
    const chunk = parsed.items.slice(i, i + 25);
    const ph = chunk.map(() => `(${Array(21).fill('?').join(',')})`).join(',');
    await db.prepare(
      `INSERT INTO entitlement_items (letter_id, report_id, framework, status_type, symbol, name, days, staffing_ok, kids_reported, kids_control, kids_eligible,
         net_actual, net_normative, flex_addition, state_share, payment_total, payment_aides, baskets, program, note, kids_detail) VALUES ${ph}`
    ).run(...chunk.flatMap((it) => [letterId, it.reportId, it.framework, it.status, it.symbol, it.name, it.days ?? null, it.staffingOk == null ? null : (it.staffingOk ? 1 : 0),
      it.kidsReported ? (it.kidsReported.regular || 0) + (it.kidsReported.special || 0) : null,
      it.kidsControl ? (it.kidsControl.regular || 0) + (it.kidsControl.special || 0) : null,
      it.kidsEligible ? (it.kidsEligible.regular || 0) + (it.kidsEligible.special || 0) : null,
      it.netActual ?? null, it.netNormative ?? null, it.flexAddition ?? null, it.stateShare ?? null, it.paymentTotal ?? null, it.paymentAides ?? 0, JSON.stringify(it.baskets || {}), it.program || null, it.note || null,
      JSON.stringify({ reported: it.kidsReported || null, control: it.kidsControl || null, eligible: it.kidsEligible || null })]));
  }
  const assigned = parsed.items.filter((i) => i.reportId).length;
  res.status(201).json({ ok: true, letterId, items: parsed.items.length, assigned, program, authority: parsed.authority, totalEntitlement: parsed.totalEntitlement, warnings: parsed.warnings });
}));

/* ---------- ההשוואה ללקוח ---------- */
/* חישוב ההשוואה ללקוח — משמש גם את המסך וגם את המכתב ללקוח (Word) */
async function buildEntitlements(db, client, onlyLetterId, withCosts = false) {
  const clientId = client.id;
  const letters = (await db.prepare('SELECT * FROM entitlement_letters WHERE client_id = ? ORDER BY id DESC').all(clientId)).filter((L) => !onlyLetterId || L.id === onlyLetterId);
  const reports = await db.prepare(`SELECT r.*, a.name auth_name FROM reports r LEFT JOIN authorities a ON a.id = r.authority_id WHERE r.client_id = ? ORDER BY r.id`).all(clientId);
  const out = [];
  for (const L of letters) {
    const items = await db.prepare('SELECT * FROM entitlement_items WHERE letter_id = ? ORDER BY framework, symbol').all(L.id);
    const byReport = new Map();
    const unmatched = [];
    for (const it of items) {
      if (!it.report_id) { unmatched.push(it); continue; }
      if (!byReport.has(it.report_id)) byReport.set(it.report_id, []);
      byReport.get(it.report_id).push(it);
    }
    // גנים: המכתב מרכז את כל הגנים ברשות — כשיש לנו כמה מפעילים באותה רשות (למשל מתנ"ס + בית מורשת במעלה אדומים)
    // משווים את סכום המכתב מול סכום כל דוחות הגנים שלנו באותה רשות ותקופה
    const allGardens = L.authority_name ? await db.prepare(`SELECT r.id, r.client_id, r.program, c.name client_name, a.name auth_name,
        (SELECT SUM(i.payment_total) FROM institutions i WHERE i.report_id = r.id) pay,
        (SELECT SUM(i.children_count) FROM institutions i WHERE i.report_id = r.id) kids
      FROM reports r JOIN clients c ON c.id = r.client_id LEFT JOIN authorities a ON a.id = r.authority_id WHERE r.framework = 'gardens'`).all() : [];
    const sameAuth = (name) => name && L.authority_name && (name.includes(L.authority_name) || L.authority_name.includes(name));
    const reportsOut = [];
    for (const [rid, list] of byReport) {
      const report = reports.find((r) => r.id === rid);
      if (!report) continue;
      const insts = await db.prepare('SELECT symbol, name, children_count, payment_total, payment_aides FROM institutions WHERE report_id = ?').all(rid);
      // סייעות רשות (עובדים שהרשות משלמת) לפי מוסד — כמו במכתב שלב 2; הרשות מעבירה את כספי המשרד בניכוי זה
      const authAides = new Map(); let authAidesTotal = 0;
      if (withCosts) {
        try {
          const costRows = (await costDataForReport(db, report)).rows;
          for (const cr of costRows) {
            if (!(cr.payer && aideTypeForPayer(cr.payer, report.auth_name) === 'סייעת ממשיכה')) continue;
            const k = String(cr.instSymbol || ''); authAides.set(k, (authAides.get(k) || 0) + (cr.cost || 0)); authAidesTotal += cr.cost || 0;
          }
        } catch { /* בלי דוח עלות — אין סייעות רשות */ }
      }
      const instBySym = new Map(insts.map((i) => [String(i.symbol), i]));
      const rows = [];
      for (const it of list) {
        // גנים במרוכז: מוסד יחיד בדוח; בתי"ס: לפי סמל
        const inst = it.framework === 'gardens' ? (insts.length === 1 ? insts[0] : null) : instBySym.get(String(it.symbol));
        let ours = inst && inst.payment_total != null ? Number(inst.payment_total) : null;
        const oursAides = inst && inst.payment_aides != null ? Number(inst.payment_aides) : 0;
        let operators = null;
        if (it.framework === 'gardens' && ours != null) {
          const others = allGardens.filter((g) => g.id !== rid && g.program === report.program && (sameAuth(g.auth_name) || sameAuth(g.client_name)) && g.pay != null);
          if (others.length) {
            const myKids = Number(allGardens.find((g) => g.id === rid)?.kids) || 0;
            operators = [{ client: client.name, ours: r2(ours), kids: myKids }, ...others.map((g) => ({ client: g.client_name, ours: r2(Number(g.pay)), kids: Number(g.kids) || 0 }))];
            ours = r2(ours + others.reduce((t, g) => t + Number(g.pay), 0));
            // חלוקת סכום המכתב בין המפעילים (רעות 20.12): התקבל הכל — כל מפעיל מקבל את מה שציפה;
            // הוכר פחות (בקרות שטח) — ההפחתה יחסית לכל מפעיל לפי משקלו בצפי
            const mTot = it.payment_total != null ? Number(it.payment_total) : null;
            if (mTot != null && ours > 0) {
              // מעלה אדומים 20.12 (רעות): המשרד הכיר ב-1,307 ילדים — בדיוק דוח המתנ"ס (1,306) — כלומר הרשות הגישה
              // רק דוח אחד ולא איחדה את דוחות המפעילים. מזהים לפי מספר הילדים הזכאים במכתב מול הילדים של כל מפעיל:
              // כשהוא תואם מפעיל אחד (±2%) וקטן בהרבה מסך כולם — אותו מפעיל מקבל את סכום המכתב, האחרים 0 עם הסבר
              const elig = Number(it.kids_eligible) || 0, kidsAll = operators.reduce((t, o) => t + o.kids, 0);
              const near = (a, b) => b > 0 && Math.abs(a - b) <= Math.max(3, 0.02 * b);
              const only = elig > 0 && kidsAll > 0 && !near(elig, kidsAll) && operators.filter((o) => near(elig, o.kids));
              if (only && only.length === 1) {
                const inc = only[0];
                for (const o of operators) {
                  if (o === inc) { o.ministry = r2(mTot); o.why = ''; }
                  else { o.ministry = 0; o.why = `הדוח של ${o.client} (${o.kids} ילדים) לא נכלל במכתב: המשרד הכיר ב-${elig} ילדים — כמו בדוח של ${inc.client} בלבד (${inc.kids}). נראה שהרשות לא איחדה את דוחות המפעילים; יש לפנות לרשות ולהגיש ערעור`; }
                }
                operators.onlyOne = inc.client;
              } else {
                const full = mTot >= ours - 1;
                for (const o of operators) o.ministry = r2(full ? o.ours : mTot * (o.ours / ours));
              }
            }
          }
        }
        const ministry = it.payment_total != null ? Number(it.payment_total) : null;
        const diff = ours != null && ministry != null ? r2(ministry - ours) : null;
        const pct = diff != null && ours ? r2((diff / ours) * 100) : null;
        let baskets = {}; try { baskets = JSON.parse(it.baskets || '{}'); } catch { /* ריק */ }
        // כמה מפעילים ברשות (אלעד, רעות 22.12.2026): כל מפעיל רואה רק את חלקו — חלוקת סכום המכתב לפי הזכאות המחושבת בדוח של כל מפעיל
        const me = operators ? operators.find((o) => o.client === client.name) : null;
        const ownOurs = operators ? (me ? me.ours : null) : ours;
        const ownMinistry = operators ? (me && me.ministry != null ? me.ministry : null) : ministry;
        const ownDiff = ownOurs != null && ownMinistry != null ? r2(ownMinistry - ownOurs) : diff;
        const ownPct = ownDiff != null && ownOurs ? r2((ownDiff / ownOurs) * 100) : pct;
        rows.push({
          itemId: it.id, symbol: it.symbol, name: (inst && inst.name) || it.name || '', statusType: it.status_type, note: it.note || null,
          ministry, ministryAides: Number(it.payment_aides) || 0, ours, oursAides, diff, pct,
          ownMinistry, ownOurs, ownDiff, ownPct,
          significant: ownDiff != null && (ownDiff < -SIGNIFICANT_ABS || (ownPct != null && ownPct < -SIGNIFICANT_PCT)), // רק חוסר; עודף אינו בעיה (רעות 20.12.2026)
          kids: { reported: it.kids_reported, control: it.kids_control, eligible: it.kids_eligible, ours: inst ? inst.children_count : null },
          netActual: it.net_actual, netNormative: it.net_normative, flexAddition: it.flex_addition, stateShare: it.state_share, staffingOk: it.staffing_ok,
          baskets, inSystem: !!inst, operators,
          why: operators && operators.onlyOne ? (operators.find((o) => o.client === client.name)?.why || `המשרד הכיר רק בדוח של ${operators.onlyOne} (${it.kids_eligible} ילדים); דוחות המפעילים האחרים ברשות לא נכללו`) : diff != null && diff < -SIGNIFICANT_ABS ? explainShortfall(it, baskets, ours, ministry, inst ? inst.children_count : null) : (it.note || ''),
          security: baskets.security?.recognized ?? null, overhead: baskets.management?.recognized ?? null,
          authorityAides: r2(it.framework === 'gardens' ? authAidesTotal : (authAides.get(String(it.symbol)) || 0)),
        });
      }
      const sum = (f) => r2(rows.reduce((s, r) => s + (f(r) || 0), 0));
      const inLetterSyms = new Set(list.map((it) => String(it.symbol)));
      const notInLetter = report.framework === 'gardens' ? [] : insts.filter((i) => !inLetterSyms.has(String(i.symbol))).map((i) => ({ symbol: i.symbol, name: i.name, ours: i.payment_total != null ? Number(i.payment_total) : null }));
      reportsOut.push({
        reportId: rid, label: `${report.auth_name && report.auth_name !== client.name ? report.auth_name + ' — ' : ''}${reportLabel(report.framework, report.program)}`,
        framework: report.framework, program: report.program, hasFinalFile: !!report.final_file_at, finalFileAt: report.final_file_at,
        rows: rows.sort((a, b) => Math.abs(b.diff || 0) - Math.abs(a.diff || 0)),
        totals: { ministry: sum((r) => r.ownMinistry ?? r.ministry), ours: sum((r) => r.ownOurs ?? r.ours), diff: sum((r) => r.ownDiff ?? r.diff), ministryAides: sum((r) => r.ministryAides), oursAides: sum((r) => r.oursAides),
          compared: rows.filter((r) => r.diff != null).length, missingOurs: rows.filter((r) => r.ours == null).length },
        notInLetter,
      });
    }
    // כמה מפעילים ברשות: אותו מכתב (אותה רשות) הועלה גם אצל לקוחות אחרים, או שורת גנים משותפת — כל מפעיל רואה רק את החלק שלו
    const otherClients = L.authority_name ? Number((await db.prepare('SELECT COUNT(DISTINCT client_id) n FROM entitlement_letters WHERE authority_name = ? AND client_id <> ?').get(L.authority_name, clientId) || {}).n) : 0;
    // גם כשבמכתב יש מוסדות שאינם בדוחות של הלקוח (מפעילים אחרים ברשות שלא קיבלו מאיתנו שירות — רעות 24.12.2026): מציגים רק את חלקו
    const multiOperator = otherClients > 0 || reportsOut.some((r) => r.rows.some((x) => x.operators)) || unmatched.length > 0;
    const ownTotal = r2(reportsOut.reduce((t, r) => t + (r.totals.ministry || 0), 0));
    let summaries = [], warnings = [], extras = [];
    try { summaries = JSON.parse(L.summaries || '[]'); } catch { /* ריק */ }
    try { extras = JSON.parse(L.extras || '[]'); } catch { /* ריק */ }
    try { warnings = JSON.parse(L.warnings || '[]'); } catch { /* ריק */ }
    out.push({
      id: L.id, filename: L.filename, letterDate: L.letter_date, authority: L.authority_name, beneficiarySymbol: L.beneficiary_symbol,
      periodFrom: L.period_from, periodTo: L.period_to, totalEntitlement: L.total_entitlement, appealDeadline: L.appeal_deadline, submittedAt: L.submitted_at,
      createdAt: L.created_at, note: L.note, summaries, warnings, extras,
      reports: reportsOut, multiOperator, ownTotal, unmatchedCount: unmatched.length,
      unmatched: (multiOperator ? [] : unmatched).map((it) => ({ symbol: it.symbol, name: it.name, framework: it.framework, statusType: it.status_type, ministry: it.payment_total })),
      unmatchedTotal: r2(unmatched.reduce((s, it) => s + (Number(it.payment_total) || 0), 0)),
    });
  }
  // דוחות הלקוח שאין להם פריטים באף מכתב — כדי שיהיה ברור מה עוד חסר
  const covered = new Set(out.flatMap((l) => l.reports.map((r) => r.reportId)));
  const uncovered = reports.filter((r) => !covered.has(r.id)).map((r) => ({ reportId: r.id, label: `${r.auth_name && r.auth_name !== client.name ? r.auth_name + ' — ' : ''}${reportLabel(r.framework, r.program)}`, hasFinalFile: !!r.final_file_at, finalFileAt: r.final_file_at }));
  return { client, letters: out, uncovered, thresholds: { pct: SIGNIFICANT_PCT, abs: SIGNIFICANT_ABS } };
}

router.get('/clients/:clientId/entitlements', ah(async (req, res) => {
  const db = getDB();
  const client = await db.prepare('SELECT * FROM clients WHERE id = ?').get(parseInt(req.params.clientId));
  if (!client) return res.status(404).json({ error: 'לקוח לא נמצא' });
  const { letters, uncovered, thresholds } = await buildEntitlements(db, client);
  res.json({ letters, uncovered, thresholds });
}));

/* ---------- מעקב כולל: כל הדוחות מול מכתבי הזכאות ומית"ר (רעות 22.12.2026) ----------
   "שהתקבלו כספים במכתב זכאות בגין כל הדוחות שהעלנו": לכל דוח — יש מכתב? מה אושר בו מול שלנו? והאם הכסף הועבר לפי מית"ר. */
let overviewCache = { at: 0, data: null };
router.get('/entitlements/overview', ah(async (req, res) => {
  if (req.query.fresh !== '1' && overviewCache.data && Date.now() - overviewCache.at < 60 * 1000) return res.json(overviewCache.data);
  const db = getDB();
  const clients = await db.prepare('SELECT * FROM clients ORDER BY name').all();
  const rows = [];
  for (const client of clients) {
    const { letters, uncovered } = await buildEntitlements(db, client);
    const mitarByLetter = new Map();
    for (const L of letters) {
      const raw = await db.prepare('SELECT * FROM entitlement_letters WHERE id = ?').get(L.id);
      const cmp = mitarComparison(raw, await latestSnapshot(db, L.id));
      mitarByLetter.set(L.id, cmp.mitar ? { history: !!cmp.history, transferred: cmp.mitar.total.due, basis: cmp.basis, diff: cmp.diffDue, fetchedAt: cmp.mitar.fetchedAt, months: cmp.mitar.months || [] } : null);
      for (const r of L.reports) {
        rows.push({
          clientId: client.id, clientName: client.name, reportId: r.reportId, label: r.label, framework: r.framework, program: r.program,
          hasFinalFile: r.hasFinalFile, finalFileAt: r.finalFileAt,
          letter: { id: L.id, date: L.letterDate, authority: L.authority, totalEntitlement: L.totalEntitlement, appealDeadline: L.appealDeadline },
          ministry: r.totals.ministry, ours: r.totals.ours, diff: r.totals.diff, compared: r.totals.compared, missingOurs: r.totals.missingOurs,
          significant: r.rows.filter((x) => x.significant).length, notInLetter: r.notInLetter.length,
          mitar: mitarByLetter.get(L.id),
        });
      }
    }
    for (const u of uncovered) {
      rows.push({ clientId: client.id, clientName: client.name, reportId: u.reportId, label: u.label, hasFinalFile: u.hasFinalFile, finalFileAt: u.finalFileAt || null, letter: null, ministry: null, ours: null, diff: null, mitar: null });
    }
  }
  const data = {
    generatedAt: new Date().toISOString(),
    rows,
    summary: {
      reports: rows.length, withFinal: rows.filter((r) => r.hasFinalFile).length,
      withLetter: rows.filter((r) => r.letter).length, finalNoLetter: rows.filter((r) => r.hasFinalFile && !r.letter).length,
      withShortfall: rows.filter((r) => r.significant > 0).length,
      moneyMissing: rows.filter((r) => r.mitar && r.mitar.diff != null && r.mitar.diff < -SIGNIFICANT_ABS).length,
      noMitar: rows.filter((r) => r.letter && !r.mitar).length,
    },
  };
  overviewCache = { at: Date.now(), data };
  res.json(data);
}));

/* ---------- מכתב ללקוח ב-Word (ניתן לעריכה) ---------- */
router.get('/clients/:clientId/entitlement-letters/:id/client-letter.docx', ah(async (req, res) => {
  const db = getDB();
  const client = await db.prepare('SELECT * FROM clients WHERE id = ?').get(parseInt(req.params.clientId));
  if (!client) return res.status(404).json({ error: 'לקוח לא נמצא' });
  const data = await buildEntitlements(db, client, parseInt(req.params.id), true);
  if (!data.letters.length) return res.status(404).json({ error: 'מכתב לא נמצא' });
  data.letters[0].mitar = mitarComparison(data.letters[0], await latestSnapshot(db, data.letters[0].id));
  const buf = await buildClientLetterDocx(data.client, data.letters[0], data.uncovered);
  const name = `מכתב זכאות — ${client.name} — ${data.letters[0].authority || ''}.docx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename="entitlement_${req.params.id}.docx"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.send(buf);
}));

/* ---------- אותו מכתב כדף HTML — "הורדת PDF": נפתח ומציע הדפסה/שמירה כ-PDF (רעות 20.12.2026) ---------- */
async function letterBundle(db, clientId, letterId) {
  const client = await db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
  if (!client) return { error: 'לקוח לא נמצא' };
  const data = await buildEntitlements(db, client, letterId, true);
  if (!data.letters.length) return { error: 'מכתב לא נמצא' };
  data.letters[0].mitar = mitarComparison(data.letters[0], await latestSnapshot(db, letterId));
  return { client, data, letter: data.letters[0] };
}
router.get('/clients/:clientId/entitlement-letters/:id/client-letter.html', ah(async (req, res) => {
  const b = await letterBundle(getDB(), parseInt(req.params.clientId), parseInt(req.params.id));
  if (b.error) return res.status(404).send(b.error);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(buildClientLetterHtml(b.data.client, b.letter, b.data.uncovered, { print: req.query.print !== '0' }));
}));

/* ---------- שליחה ללקוח במייל: הודעה + המכתב ב-Word מצורף ---------- */
router.get('/clients/:clientId/entitlement-letters/:id/mail', ah(async (req, res) => {
  const db = getDB();
  const client = await db.prepare('SELECT id, name, email FROM clients WHERE id = ?').get(parseInt(req.params.clientId));
  if (!client) return res.status(404).json({ error: 'לקוח לא נמצא' });
  const log = await db.prepare('SELECT id, sent_to, cc, subject, sent_at FROM entitlement_mail_log WHERE letter_id = ? ORDER BY id DESC').all(parseInt(req.params.id));
  res.json({ ...mailer.status(), clientEmail: client.email || '', log });
}));
router.post('/clients/:clientId/entitlement-letters/:id/mail', express.json(), ah(async (req, res) => {
  const db = getDB();
  const { to, cc, subject, message } = req.body || {};
  const toV = mailer.validateAddrs(to), ccV = mailer.validateAddrs(cc);
  if (!toV.list.length) return res.status(400).json({ error: 'חסרה כתובת מייל של הלקוח' });
  if (toV.bad.length || ccV.bad.length) return res.status(400).json({ error: 'כתובת מייל לא תקינה: ' + [...toV.bad, ...ccV.bad].join(', ') });
  if (!mailer.isConfigured()) return res.status(503).json({ error: 'לא הוגדרה תיבת דואר לשליחה בשרת (SMTP). יש להגדיר SMTP_HOST, SMTP_USER, SMTP_PASS ב-Render.' });
  const b = await letterBundle(db, parseInt(req.params.clientId), parseInt(req.params.id));
  if (b.error) return res.status(404).json({ error: b.error });
  const docx = await buildClientLetterDocx(b.data.client, b.letter, b.data.uncovered);
  const fname = `מכתב זכאות — ${b.client.name}${b.letter.authority ? ' — ' + b.letter.authority : ''}.docx`;
  const subj = String(subject || '').trim() || `תוכנית החופש הגדול — מכתב הזכאות של משרד החינוך${b.letter.authority ? ' — ' + b.letter.authority : ''}`;
  const text = String(message || '').trim() || 'שלום רב,\n\nמצורף מכתב עם תוצאות ההשוואה בין דוח הביצוע שהגשנו לבין מכתב הזכאות של משרד החינוך.\n\nבברכה,\nגוטליב את ביטון, רו"ח';
  const html = '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">' + text.split('\n').map((l) => l ? escapeHtml(l) : '<br>').join('<br>') + '</div>';
  let result;
  try { result = await mailer.send({ to, cc, subject: subj, text, html, attachments: [{ filename: fname, content: docx, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }] }); }
  catch (e) { return res.status(502).json({ error: 'השליחה נכשלה: ' + e.message }); }
  const sentAt = new Date().toISOString();
  await db.prepare('INSERT INTO entitlement_mail_log (letter_id, client_id, sent_to, cc, subject, message_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(b.letter.id, b.client.id, toV.list.join(', '), ccV.list.join(', '), subj, result.messageId || null, sentAt);
  if ((b.client.email || '') !== toV.list.join(', ')) await db.prepare('UPDATE clients SET email = ? WHERE id = ?').run(toV.list.join(', '), b.client.id);
  res.json({ ok: true, sentTo: toV.list, sentAt, rejected: result.rejected });
}));
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* ---------- הקובץ המקורי ---------- */
router.get('/entitlement-letters/:id/pdf', ah(async (req, res) => {
  const db = getDB();
  const id = parseInt(req.params.id);
  const L = await db.prepare('SELECT filename FROM entitlement_letters WHERE id = ?').get(id);
  const b = await db.prepare('SELECT data FROM entitlement_letter_blobs WHERE letter_id = ?').get(id);
  if (!L || !b) return res.status(404).json({ error: 'מכתב לא נמצא' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="letter_${id}.pdf"; filename*=UTF-8''${encodeURIComponent(L.filename || 'letter.pdf')}`);
  res.send(Buffer.isBuffer(b.data) ? b.data : Buffer.from(b.data));
}));

/* ---------- מחיקת מכתב ---------- */
/* מית"ר מול המכתב: מה המשרד רושם כמגיע/שולם בנושאי הקיץ למוטב, מול הזכאות הסופית, המקדמות וההשלמה במכתב */
function mitarComparison(L, snap) {
  const parse = (v) => { if (Array.isArray(v)) return v; try { return JSON.parse(v || '[]'); } catch { return []; } };
  const summaries = parse(L.summaries), extras = parse(L.extras);
  const tot = summaries.find((s) => s.status === 'סה"כ')?.amounts;
  const per = summaries.filter((s) => s.status !== 'סה"כ' && !/· סה"כ$/.test(s.status));
  const sum = (k) => tot?.[k] ?? per.reduce((t, s) => t + (s.amounts?.[k] || 0), 0);
  const extrasCompletion = extras.reduce((t, e) => t + (Number(e.completion) || 0), 0);
  const extrasTotal = extras.reduce((t, e) => t + Math.max(Number(e.final) || 0, Number(e.completion) || 0), 0);
  const year = summerYear(L);
  // שורת 'סה"כ' במכתב כבר כוללת את התוספות (רכז רשותי וכו') — אלקנה 22.12.2026: 303,303 + 20,000 = 323,302; מוסיפים תוספות רק כשאין שורת סה"כ ומסכמים לפי סטטוס
  const hasTot = !!tot;
  const letter = { final: sum('final') + (hasTot ? 0 : extrasTotal), advance: sum('advance'), completion: sum('completion') + (hasTot ? 0 : extrasCompletion), extrasCompletion, extrasTotal, expected: sum('completion') + (hasTot ? 0 : extrasCompletion), expectedTotal: sum('final') + (hasTot ? 0 : extrasTotal) };
  if (!snap) return { letter, mitar: null, year, fromMonth: `06/${year}` };
  const rows = (() => { try { return JSON.parse(snap.rows || '[]'); } catch { return []; } })();
  const history = rows.some((r) => r.payMonth); // היסטוריה חודשית (מיוני) או רק המהדורה הנוכחית (משיכות ישנות)
  const summer = summarizeSummer(rows, { year });
  // רעות 22.12.2026: לבדוק מיוני אם התקבלו כספים בגין הקיץ — מול סך הזכאות (מקדמה + השלמה + תוספות); במשיכה ישנה של מהדורה אחת — מול ההשלמה בלבד
  const basis = history ? letter.expectedTotal : letter.expected;
  return {
    letter, year, fromMonth: `06/${year}`, history, basis,
    mitar: { id: snap.id, beneficiary: snap.beneficiary, name: snap.name, edition: snap.edition, fetchedAt: snap.fetched_at, ...summer, otherCount: rows.length - summer.topics.reduce((t, x) => t + x.lines.length, 0) },
    // "מגיע" במית"ר מול ההשלמה במכתב; "שולם" = מה שבאמת הועבר
    diffDue: Math.round((summer.total.due - basis) * 100) / 100,
    diffPaid: Math.round((summer.total.paid - basis) * 100) / 100,
  };
}
const summerYear = (L) => { const y = parseInt(String(L.period_from || L.letter_date || '').slice(0, 4)); return y > 2000 ? y : new Date().getFullYear(); };
async function latestSnapshot(db, letterId) {
  return db.prepare('SELECT * FROM mitar_snapshots WHERE letter_id = ? ORDER BY id DESC LIMIT 1').get(letterId);
}
/* ---------- מית"ר: משיכה ישירה או דרך סוכן במשרד ----------
   אתר המשרד מחזיר 503 לשרת שלנו (חו"ל) — 21.12.2026. כשהמשיכה הישירה נחסמת, הבקשה נרשמת בתור
   (mitar_requests) וסוכן שרץ במחשב המשרד (backend/scripts/mitar-agent.js) מושך ומחזיר את התוצאה. */
let directBlockedUntil = 0;              // אחרי חסימה — 6 שעות בלי ניסיונות ישירים
let agentSeenAt = null;                  // מתי הסוכן שאל לאחרונה (לזיהוי "הסוכן כבוי")
const BLOCKED_RE = /HTTP (403|429|5\d\d)|דף לא צפוי|aborted|ECONN|ETIMEDOUT|fetch failed/i;
const agentAuth = (req, res, next) => {
  const want = process.env.MITAR_AGENT_TOKEN;
  if (want && req.get('x-agent-token') !== want) return res.status(401).json({ error: 'סוכן לא מורשה' });
  next();
};
async function saveSnapshot(db, L, beneficiary, data) {
  if (!L.beneficiary_symbol || L.beneficiary_symbol !== beneficiary) await db.prepare('UPDATE entitlement_letters SET beneficiary_symbol = ? WHERE id = ?').run(beneficiary, L.id);
  await db.prepare('INSERT INTO mitar_snapshots (letter_id, beneficiary, name, edition, rows, fetched_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(L.id, beneficiary, data.name || null, data.edition || null, JSON.stringify(data.rows || []), data.fetchedAt || new Date().toISOString());
  L.beneficiary_symbol = beneficiary;
}
async function queueState(db, letterId) {
  const pending = await db.prepare("SELECT id, requested_at FROM mitar_requests WHERE letter_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(letterId);
  const last = await db.prepare("SELECT status, error, done_at FROM mitar_requests WHERE letter_id = ? AND status <> 'pending' ORDER BY id DESC LIMIT 1").get(letterId);
  return {
    pending: pending ? { id: pending.id, requestedAt: pending.requested_at } : null,
    lastError: last && last.status === 'error' ? { error: last.error, at: last.done_at } : null,
    agentSeenAt,
  };
}
async function enqueue(db, L, beneficiary) {
  const existing = await db.prepare("SELECT id FROM mitar_requests WHERE letter_id = ? AND status = 'pending' LIMIT 1").get(L.id);
  if (existing) return existing.id;
  if (!L.beneficiary_symbol || L.beneficiary_symbol !== beneficiary) await db.prepare('UPDATE entitlement_letters SET beneficiary_symbol = ? WHERE id = ?').run(beneficiary, L.id);
  return (await db.prepare("INSERT INTO mitar_requests (letter_id, beneficiary, status, requested_at) VALUES (?, ?, 'pending', ?)").run(L.id, beneficiary, new Date().toISOString())).lastInsertRowid;
}
router.get('/entitlement-letters/:id/mitar', ah(async (req, res) => {
  const db = getDB();
  const L = await db.prepare('SELECT * FROM entitlement_letters WHERE id = ?').get(parseInt(req.params.id));
  if (!L) return res.status(404).json({ error: 'מכתב לא נמצא' });
  res.json({ ...mitarComparison(L, await latestSnapshot(db, L.id)), queue: await queueState(db, L.id) });
}));
router.post('/entitlement-letters/:id/mitar', express.json(), ah(async (req, res) => {
  const db = getDB();
  const L = await db.prepare('SELECT * FROM entitlement_letters WHERE id = ?').get(parseInt(req.params.id));
  if (!L) return res.status(404).json({ error: 'מכתב לא נמצא' });
  const beneficiary = String((req.body && req.body.beneficiary) || L.beneficiary_symbol || '').replace(/\D/g, '');
  if (!beneficiary) return res.status(400).json({ error: 'אין סמל מוטב — במכתב לא זוהה סמל מוטב, יש להקליד אותו' });
  const direct = process.env.MITAR_DIRECT !== '0' && Date.now() > directBlockedUntil;
  if (direct) {
    try {
      const data = await fetchMitar(beneficiary, { fromMonth: `06/${summerYear(L)}` });
      await saveSnapshot(db, L, beneficiary, data);
      return res.json({ ...mitarComparison(L, await latestSnapshot(db, L.id)), queue: await queueState(db, L.id) });
    } catch (e) {
      if (!BLOCKED_RE.test(e.message)) return res.status(502).json({ error: 'משיכה ממית"ר נכשלה: ' + e.message });
      directBlockedUntil = Date.now() + 6 * 3600 * 1000;
      console.warn('[mitar] direct fetch blocked, switching to agent queue:', e.message);
    }
  }
  const requestId = await enqueue(db, L, beneficiary);
  res.status(202).json({ queued: true, requestId, ...mitarComparison(L, await latestSnapshot(db, L.id)), queue: await queueState(db, L.id) });
}));
/* הסוכן במשרד: מה ממתין (ועם ?all=1 — כל המכתבים עם סמל מוטב, לרענון יומי) */
router.get('/mitar/agent/pending', agentAuth, ah(async (req, res) => {
  const db = getDB();
  agentSeenAt = new Date().toISOString();
  const pending = await db.prepare("SELECT r.id, r.letter_id, r.beneficiary, r.requested_at, l.period_from, l.letter_date FROM mitar_requests r LEFT JOIN entitlement_letters l ON l.id = r.letter_id WHERE r.status = 'pending' ORDER BY r.id").all();
  const out = { pending: pending.map((r) => ({ requestId: r.id, letterId: r.letter_id, beneficiary: r.beneficiary, requestedAt: r.requested_at, fromMonth: `06/${summerYear(r)}` })) };
  if (req.query.all === '1') {
    const letters = await db.prepare("SELECT id, beneficiary_symbol, authority_name, period_from, letter_date FROM entitlement_letters WHERE beneficiary_symbol IS NOT NULL AND beneficiary_symbol <> '' ORDER BY id").all();
    out.letters = letters.map((l) => ({ letterId: l.id, beneficiary: l.beneficiary_symbol, authority: l.authority_name, fromMonth: `06/${summerYear(l)}` }));
  }
  res.json(out);
}));
router.post('/mitar/agent/result', agentAuth, express.json({ limit: '5mb' }), ah(async (req, res) => {
  const db = getDB();
  agentSeenAt = new Date().toISOString();
  const { requestId, letterId, beneficiary, data, error } = req.body || {};
  const L = await db.prepare('SELECT * FROM entitlement_letters WHERE id = ?').get(parseInt(letterId));
  if (!L) return res.status(404).json({ error: 'מכתב לא נמצא' });
  const code = String(beneficiary || L.beneficiary_symbol || '').replace(/\D/g, '');
  const now = new Date().toISOString();
  if (data && Array.isArray(data.rows)) {
    await saveSnapshot(db, L, code, data);
    if (requestId) await db.prepare("UPDATE mitar_requests SET status = 'done', done_at = ? WHERE id = ?").run(now, requestId);
    else await db.prepare("UPDATE mitar_requests SET status = 'done', done_at = ? WHERE letter_id = ? AND status = 'pending'").run(now, L.id);
    return res.json({ ok: true, snapshot: true });
  }
  const msg = String(error || 'הסוכן לא החזיר נתונים').slice(0, 500);
  if (requestId) await db.prepare("UPDATE mitar_requests SET status = 'error', done_at = ?, error = ? WHERE id = ?").run(now, msg, requestId);
  res.json({ ok: true, snapshot: false });
}));

router.delete('/entitlement-letters/:id', ah(async (req, res) => {
  const db = getDB();
  const id = parseInt(req.params.id);
  if (!(await db.prepare('SELECT id FROM entitlement_letters WHERE id = ?').get(id))) return res.status(404).json({ error: 'מכתב לא נמצא' });
  await db.prepare('DELETE FROM entitlement_items WHERE letter_id = ?').run(id);
  await db.prepare('DELETE FROM entitlement_letter_blobs WHERE letter_id = ?').run(id);
  await db.prepare('DELETE FROM mitar_snapshots WHERE letter_id = ?').run(id);
  await db.prepare('DELETE FROM mitar_requests WHERE letter_id = ?').run(id);
  await db.prepare('DELETE FROM entitlement_letters WHERE id = ?').run(id);
  res.json({ ok: true });
}));

module.exports = router;

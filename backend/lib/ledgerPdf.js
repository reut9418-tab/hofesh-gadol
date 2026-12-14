/* קליטת כרטסת הנהלת חשבונות מקובץ PDF (בקשת רעות 23.9) — אותו מבנה חשבשבת
   כמו האקסל: כותרת כרטיס [שם | מפתח חשבון | קוד מיון], תנועות, ואז
   "סה"כ מפתח חשבון" ושורות "חובה <סכום>" / "זכות <סכום>".
   הטקסט מחולץ עם pdfjs ומקובץ לשורות לפי קואורדינטת Y (סבילות ±2),
   והתאים ממוינים מימין לשמאל (RTL). הסכומים נלקחים משורות הסיכום של
   כל כרטיס — לא מסכימת התנועות (בעמודת "חובה / זכות" המשולבת של ה-PDF
   אי אפשר להבחין בין חובה לזכות ברמת התנועה). */

const norm = (s) => String(s ?? '').replace(/["'״׳]/g, '').replace(/\s+/g, ' ').trim();

/* סכום כספי מתוך תא: "69,857.10" / "-150,311.50" / "1,000" */
const money = (s) => {
  const m = String(s ?? '').replace(/\s/g, '').match(/^-?[\d,]+(?:\.\d{1,2})?$/);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

/* עמודי ה-PDF → מערך שורות, כל שורה מערך תאים מימין לשמאל */
async function pdfLines(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, disableFontFace: true }).promise;
  const lines = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const rows = [];
      for (const it of tc.items) {
        if (!it.str || !it.str.trim()) continue;
        const y = it.transform[5], x = it.transform[4];
        let row = rows.find((r) => Math.abs(r.y - y) <= 2);
        if (!row) { row = { y, items: [] }; rows.push(row); }
        row.items.push({ x, s: it.str.trim() });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) {
        const items = r.items.sort((a, b) => b.x - a.x);
        const line = items.map((i) => i.s);
        line.items = items; // מיקומי X — למיפוי עמודות האסמכתא/פרטים לפי הכותרת
        lines.push(line);
      }
    }
  } finally { await doc.destroy(); }
  return lines;
}

/* מפענח PDF של כרטסת → { cards: [{key, name, debit, credit, net, txCount}] }
   בפריסת ה-PDF שורת "חובה <סה"כ>" מופיעה לפני שורת "סה"כ מפתח חשבון"
   ו"זכות" אחריה — לכן הסכומים נלכדים בכל שלב, והכרטיס נסגר ב"הפרש"/כותרת
   כרטיס חדש/סוף הקובץ. כרטיס שנמשך לעמוד הבא (הכותרת חוזרת) — ממוזג. */
/* עמודות התנועה לפי שורת הכותרות של ה-PDF ("אסמ'", "אסמ'2", "פרטים"): לכל
   כותרת נשמר מיקום ה-X שלה, ותא בשורת תנועה משויך לכותרת הקרובה אליו */
function headerColumns(items) {
  // כל הכותרות נשמרות (גם "תנועה"/"מנה"/"ח-ן נגדי"), כדי שתא ישויך לכותרת
  // הקרובה ביותר ולא ייתפס בטעות כאסמכתא של העמודה השכנה
  const cols = [];
  for (const it of items) {
    const n = norm(it.s);
    if (!n) continue;
    // פריוריטי (ביתר עילית 18.10): "חובה" ו"זכות" בעמודות נפרדות + "יתרה מצטברת"
    const kind = /^אסמ/.test(n) ? 'ref' : n === 'פרטים' ? 'details'
      : (n.includes('חובה') && n.includes('זכות')) ? 'amount'
      : n === 'חובה' ? 'debit' : n === 'זכות' ? 'credit' : /^יתרה/.test(n) ? 'balance' : 'other';
    cols.push({ kind, x: it.x });
  }
  return cols.some((c) => c.kind === 'ref' || c.kind === 'details') ? cols : [];
}
const nearestCol = (cols, x) => cols.reduce((best, c) => (!best || Math.abs(c.x - x) < Math.abs(best.x - x) ? c : best), null);
const { symbolCandidates } = require('./ledger');

/* opts.year — שנת הדוח: כרטסת שהופקה לכל השנים (מצפה רמון 21.10: 2023–2026 עם
   "יתרת סגירה" שנתית) — כרטיס שתנועותיו חוצות שנים נסכם מחדש רק מתנועות
   השנה הזו (בלי שורות יתרת פתיחה/סגירה); כרטיס של שנה אחת נשאר כפי שסוכם בקובץ */
const DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/;
const txYear = (cells) => {
  for (const c of cells) { const m = DATE_RE.exec(norm(c)); if (m) { const y = Number(m[3]); return y < 100 ? 2000 + y : y; } }
  return null;
};
const BALANCE_RE = /יתרת (סגירה|פתיחה)/;

async function parseLedgerPdf(buf, opts = {}) {
  const lines = await pdfLines(buf);
  const cards = [];
  let cur = null;
  let cols = []; // עמודות אסמכתא/פרטים מהכותרת האחרונה שנראתה
  const pushCur = () => {
    if (cur && cur.txCount > 0) { cur.net = cur.debit - cur.credit; cards.push(cur); }
    cur = null;
  };
  for (const cells of lines) {
    if (!cells.length) continue;
    const c0 = norm(cells[0]), c1 = norm(cells[1] ?? '');
    // פריוריטי (ביתר עילית 18.10): "חשבון: | 688-100 | , תאור: | הוצ ק.קיץ ביס | 113134"
    // ו"סה"כ לחשבון: | 688-100 | חובה | זכות | יתרה"
    if (/^חשבון:?$/.test(c0) && c1) {
      if (cur && cur.key === c1) continue;
      pushCur();
      const descIdx = cells.findIndex((c, i) => i > 1 && /תאור/.test(norm(c)));
      const name = norm(cells.slice(descIdx >= 0 ? descIdx + 1 : 2).join(' ').replace(/^[,\s]+/, '')) || c1;
      cur = { key: c1, name, debit: 0, credit: 0, net: 0, txCount: 0, tx: [], priority: true };
      continue;
    }
    // כותרות העמוד של פריוריטי (פרטי ההפקה, "נכון לתקופה") — לא תנועות
    if (/^(מתאריך|נכון לתקופה|הופק באמצעות|כרטסת)$/.test(c0) || c0.startsWith('מתאריך')) continue;
    if (/^סהכ לחשבון/.test(c0)) {
      if (cur) {
        const nums = cells.slice(1).map((c) => money(norm(c))).filter((v) => v !== null);
        if (nums.length >= 2) { cur.debit = nums[0]; cur.credit = nums[1]; }
        pushCur();
      }
      continue;
    }
    // תחילת כרטיס: [שם עברי | מפתח חשבון מספרי | (קוד מיון)]
    if (/[א-ת]/.test(c0) && /^\d{3,12}$/.test(c1) && !c0.includes('סהכ') && !c0.includes('יתרת פתיחה')) {
      // המשך אותו כרטיס אחרי מעבר עמוד — הכותרת חוזרת, לא כרטיס חדש
      if (cur && cur.key === c1) continue;
      pushCur();
      cur = { key: c1, name: c0, debit: 0, credit: 0, net: 0, txCount: 0, tx: [] };
      continue;
    }
    if (c0.includes('כותרת') || cells.some((c) => /^אסמ/.test(norm(c)))) {
      const hc = headerColumns(cells.items || []);
      if (hc.length) { cols = hc; continue; } // שורת כותרות — לא תנועה ("1"/"2" של אסמכתא נספרו כסכום)
    }
    if (!cur) continue;
    // בפריוריטי כל תנועה מתחילה בתאריך — שאר השורות (כותרות עמוד) אינן תנועות
    if (cur.priority && !/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(c0)) continue;
    // שורות הסיכום של הכרטיס: "חובה <סכום>" / "זכות <סכום>"
    const amt = money(norm(cells[1] ?? '')) ?? money(norm(cells[2] ?? ''));
    if (c0 === 'חובה') { if (amt != null) cur.debit = amt; continue; }
    if (c0 === 'זכות') { if (amt != null) cur.credit = amt; continue; }
    if (c0.includes('הפרש')) { pushCur(); continue; }
    if (c0.includes('סהכ מפתח חשבון') || c0.includes('יתרת פתיחה') || c0.includes('כותרת')) continue;
    // שורת תנועה: מכילה סכום כספי. הסכום הראשון (מימין) הוא חובה/זכות — חיובי
    // = חובה, שלילי = זכות; היתרה המצטברת אחריו אינה נספרת
    const amounts = cells.map((c) => money(norm(c))).filter((v) => v !== null);
    if (amounts.length) {
      cur.txCount++;
      // הסכום: התא שבעמודת "חובה / זכות" לפי הכותרת; בלי כותרת — הסכום
      // הראשון שנראה כסכום כספי (עם אגורות/פסיקים, לא מספר תנועה)
      let amt = null, debitCol = null, creditCol = null;
      const refs = new Set(), det = [];
      for (const it of (cells.items || [])) {
        const near = cols.length ? nearestCol(cols, it.x) : null;
        const m = money(norm(it.s));
        if (near && near.kind === 'amount') { if (m !== null && amt === null) amt = m; continue; }
        if (near && near.kind === 'debit') { if (m !== null && debitCol === null) debitCol = m; continue; }
        if (near && near.kind === 'credit') { if (m !== null && creditCol === null) creditCol = m; continue; }
        if (near && near.kind === 'balance') continue;
        if (!near || near.kind === 'other') continue;
        if (near.kind === 'details') det.push(it.s);
        symbolCandidates(it.s).forEach((r) => refs.add(r));
      }
      const year = txYear(cells);
      const balance = BALANCE_RE.test(det.join(' ')) || cells.some((c) => BALANCE_RE.test(norm(c)));
      if (debitCol !== null || creditCol !== null) {
        cur.tx.push({ refs: [...refs], details: det.join(' '), debit: debitCol || 0, credit: creditCol || 0, year, balance });
        continue;
      }
      if (amt === null) amt = cells.map((c) => norm(c)).filter((c) => /[,.]\d/.test(c)).map((c) => money(c)).find((v) => v !== null) ?? amounts[0];
      cur.tx.push({ refs: [...refs], details: det.join(' '), debit: amt > 0 ? amt : 0, credit: amt < 0 ? -amt : 0, year, balance });
    }
  }
  pushCur();
  // מיזוג כרטיסים כפולים (כרטיס שנפרס על כמה עמודים ונסגר בתווך)
  const byKey = new Map();
  for (const c of cards) {
    const prev = byKey.get(c.key);
    if (!prev) { byKey.set(c.key, { ...c }); continue; }
    prev.txCount += c.txCount;
    prev.tx = [...(prev.tx || []), ...(c.tx || [])];
    if (c.debit || c.credit) { prev.debit = c.debit; prev.credit = c.credit; }
    prev.net = prev.debit - prev.credit;
  }
  const out = [...byKey.values()];
  let yearFiltered = 0;
  for (const c of out) {
    const dated = (c.tx || []).filter((t) => t.year && !t.balance);
    const years = new Set(dated.map((t) => t.year));
    if (!opts.year || years.size <= 1 || !years.has(opts.year)) continue;
    const mine = dated.filter((t) => t.year === opts.year);
    c.debit = Math.round(mine.reduce((s, t) => s + (t.debit || 0), 0) * 100) / 100;
    c.credit = Math.round(mine.reduce((s, t) => s + (t.credit || 0), 0) * 100) / 100;
    c.net = Math.round((c.debit - c.credit) * 100) / 100;
    c.tx = mine;
    c.txCount = mine.length;
    c.yearFiltered = true;
    yearFiltered++;
  }
  return { cards: out, yearFiltered };
}

const isPdfBuffer = (buf) => Buffer.isBuffer(buf) && buf.slice(0, 5).toString('latin1') === '%PDF-';

module.exports = { parseLedgerPdf, isPdfBuffer, pdfLines };

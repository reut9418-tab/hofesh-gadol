/* קורא מכתב הזכאות של משרד החינוך (PDF) — שלב 3 (רעות 14.12.2026).
   מבנה המכתב (לפי דוגמת ביתר עילית, תשפ"ה):
   - עמ' 1: תאריך, רשות + סמל מוטב, מועד הגשת הדוח, סכום הזכאות הסופי,
     תקופת הדיווח, מספר תלמידים, מועד אחרון לערעור.
   - עמ' 2: טבלת סיכום לכל מעמד (רשמי/מוכש"ר): זכאות מקורית, מקדמה (40%),
     זכאות לפי בקרה, לפי דוח ביצוע, זכאות סופית, השלמת מקדמה.
   - נספחים: בלוק לכל בית ספר (אותו מבנה כמו "תקצוב לפי מוסד" בקובץ המשרד)
     ובלוק גנים במרוכז — ובסופם "סה"כ לתשלום בתוספת גמישות 25%" + סייעות.
   הטקסט מחולץ עם pdfjs לשורות (לפי Y), תאים מימין לשמאל. המספרים מגיעים
   כתא נפרד מה-₪ ("81,934 | ₪"), ו"-" = 0. הפורמט עשוי להשתנות בשנה הבאה —
   כל זיהוי כאן הוא לפי מילות מפתח ולא לפי מיקום קבוע. */

const { pdfLines } = require('./ledgerPdf');

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const joinLine = (cells) => cells.map(norm).join(' ').replace(/\s*\|\s*/g, ' ').replace(/סה\s*["']?\s*כ/g, 'סהכ').replace(/\s+/g, ' ');
/* "81,934" / "₪ 4,293,427.59" / "-" → מספר; טקסט אחר → null */
const money = (s) => {
  const t = norm(s).replace(/[₪\s]/g, '');
  if (t === '-' || t === '') return t === '-' ? 0 : null;
  if (!/^-?[\d,]+(\.\d+)?$/.test(t)) return null;
  const n = Number(t.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const isPct = (s) => /^-?\d+(\.\d+)?%$/.test(norm(s));
const isSymbol = (s) => /^\d{5,7}$/.test(norm(s));
/* "01/02/2026" → ISO */
const isoDate = (s) => { const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(s || '')); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };

/* שורות הטבלה "התאמת תקציב נורמטיבי לביצוע כספי" — מפתח סל לפי תווית */
const BASKET_LABELS = [
  ['שכר צוות חינוכי', 'instruction'], ['שכר מובילות וסייעות', 'instruction'],
  ['שכר רכזים בבתי הספר', 'coordinator'], ['שכר רכזות', 'coordinator'],
  ['שכר סגני רכזים', 'deputy'],
  ['העשרה', 'enrichment'], ['אבטחה', 'security'], ['ארוחת בוקר', 'breakfast'],
  ['מלגות להורים', 'scholarships'],
  ['סהכ הוצאות לפעילות', 'activity_total'], ['סה"כ הוצאות לפעילות', 'activity_total'],
  ['ניהול ותפעול', 'management'], ['תקורה', 'overhead'],
  ['השתתפות הורים', 'parents'],
];
const basketOfLine = (line) => {
  const t = line.replace(/["']/g, '').replace(/סה\s*כ/g, 'סהכ');
  // סה"כ נטו / סה"כ לתשלום מטופלים בנפרד; "סה"כ" לבדו = סך הכול
  for (const [lbl, key] of BASKET_LABELS) if (t.includes(lbl.replace(/["']/g, ''))) return key;
  return null;
};

/* המספרים בשורת סל: [ביצוע, נורמטיבי, אחוז, מוכר, אי-ניצול] לפי סדר הופעה —
   אחוז מזוהה לפי %, השאר מספרים/"-" לפי הסדר. תאים טקסטואליים (שם בי"ס שזלג
   לשורה) מדולגים */
function basketNumbers(cells) {
  const nums = [];
  let pct = null;
  for (const c of cells) {
    if (isPct(c)) { pct = Number(norm(c).replace('%', '')); continue; }
    const v = money(c);
    if (v !== null && !/₪/.test(c)) nums.push(v);
  }
  // סדר: ביצוע, נורמטיבי, (אחוז), מוכר, אי-ניצול — כשחסר אחוז, המוכר הוא השלישי
  return { actual: nums[0] ?? null, normative: nums[1] ?? null, pct, recognized: nums[2] ?? null, unused: nums[3] ?? null };
}

async function parseEntitlementLetter(buf) {
  const lines = await pdfLines(buf);
  const text = lines.map(joinLine);
  const out = { letterDate: null, authority: null, beneficiarySymbol: null, submittedAt: null, periodFrom: null, periodTo: null,
    totalEntitlement: null, appealDeadline: null, kidsSchools: null, kidsGardens: null, summaries: [], items: [], warnings: [] };

  // ---------- עמ' 1 ----------
  for (const t of text) {
    if (!out.authority && /סמל מוטב/.test(t)) {
      const m = /^(.*?)\s*סמל מוטב\s*(\d+)/.exec(t.replace(/\s+/g, ' '));
      if (m) { out.authority = m[1].replace(/^(בגין\s+)?(עיריית|מועצה מקומית|מועצה אזורית|המועצה המקומית|המועצה האזורית)\s*/, '').trim() || null; out.beneficiarySymbol = m[2]; }
    }
    if (!out.submittedAt && /העביר(?:ה)? דיווח/.test(t)) out.submittedAt = isoDate(t);
    if (!out.totalEntitlement && /סכום הזכאות התקציבית/.test(t)) { const m = /הינו סך של\s*([\d,]+)/.exec(t); if (m) out.totalEntitlement = money(m[1]); }
    if (!out.periodFrom && /לתקופה שבין התאריכים/.test(t)) { const d = t.match(/\d{1,2}\/\d{1,2}\/\d{4}/g) || []; if (d[0]) out.periodFrom = isoDate(d[0]); if (d[1]) out.periodTo = isoDate(d[1]); }
    if (!out.appealDeadline && /ערעור/.test(t) && /עד לתאריך/.test(t)) out.appealDeadline = isoDate(t);
    if (!out.kidsSchools && /בבתי הספר/.test(t) && /התלמידים שבגינם/.test(t)) { const m = /:\s*([\d,]+)/.exec(t); if (m) out.kidsSchools = money(m[1]); }
    if (!out.kidsGardens && /בגני הילדים/.test(t) && /התלמידים שבגינם/.test(t)) { const m = /:\s*([\d,]+)/.exec(t); if (m) out.kidsGardens = money(m[1]); }
    if (!out.letterDate) { const m = /(\d{1,2})\s+(ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר)\s+(\d{4})/.exec(t); if (m) { const months = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']; out.letterDate = `${m[3]}-${String(months.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`; } }
  }

  // ---------- עמ' 2: סיכום לפי מעמד ----------
  // "בחינוך הרשמי :" / "בחינוך המוכש"ר :" ואחריהם שורות "כמות תלמידים | 6 מספרים" ו"עלות | 6 סכומים"
  let curStatus = null;
  for (let i = 0; i < lines.length; i++) {
    const t = text[i];
    if (/^בחינוך הרשמי/.test(t)) curStatus = 'רשמי';
    else if (/^בחינוך המוכש/.test(t)) curStatus = 'מוכשר';
    else if (/^~/.test(t) || /נספח/.test(t)) curStatus = null; // התחילו הנספחים
    if (!curStatus) continue;
    const nums = lines[i].map(money).filter((v) => v !== null);
    if (/^כמות תלמידים/.test(t) && nums.length >= 5) {
      const s = { status: curStatus, kids: { original: nums[0], advance: nums[1], byControl: nums[2], byReport: nums[3], final: nums[4], completion: nums[5] ?? null } };
      out.summaries.push(s);
    } else if (/^עלות/.test(t) && nums.length >= 5) {
      const s = out.summaries.find((x) => x.status === curStatus && !x.amounts);
      const amounts = { original: nums[0], advance: nums[1], byControl: nums[2], byReport: nums[3], final: nums[4], completion: nums[5] ?? null };
      if (s) s.amounts = amounts; else out.summaries.push({ status: curStatus, amounts });
    }
  }

  // ---------- נספחים: בלוקים לפי מוסד / גנים במרוכז ----------
  let status = null, framework = null, cur = null, inMain = false;
  const push = () => { if (cur && (cur.symbol || cur.framework === 'gardens')) out.items.push(cur); cur = null; inMain = false; };
  for (let i = 0; i < lines.length; i++) {
    const cells = lines[i];
    const t = text[i];
    // כותרת נספח: "~ נספח - פירוט זכאות בי"ס רשמי ~" / "פירוט זכאות גנים מוכשר"
    if (/נספח/.test(t) && /פירוט זכאות/.test(t)) {
      push();
      framework = /גנים/.test(t) ? 'gardens' : 'schools';
      status = /מוכש/.test(t) ? 'מוכשר' : /רשמי/.test(t) ? 'רשמי' : null;
      if (framework === 'gardens') cur = { framework, status, symbol: null, name: 'כל הגנים', baskets: {} };
      continue;
    }
    if (/^מעמד/.test(t)) status = /מוכש/.test(t) ? 'מוכשר' : /רשמי/.test(t) ? 'רשמי' : status;
    if (framework === 'schools' && /^סמל המוסד/.test(t)) {
      push();
      const sym = cells.map(norm).find(isSymbol);
      cur = { framework, status, symbol: sym || null, name: null, baskets: {} };
      continue;
    }
    if (!cur) continue;
    if (/לתשלום עבור הרשות/.test(t)) continue; // סיכום הרשות לנספח — לא של מוסד
    // טבלת "בדיקת ניצול תקציב סל גמיש" (תמהיל) אינה טבלת הסלים — מדלגים עליה עד כותרת הטבלה הראשית
    if (/בדיקת ניצול תקציב סל גמיש|שימוש אפשרי בסל/.test(t)) inMain = false;
    if (/התאמת תקציב נורמטיבי|הסכום המירבי|הפער בין/.test(t)) inMain = true; // מכאן טבלת הסלים הראשית
    // ימי פעילות
    if (/^ימי פעילות/.test(t)) { const n = cells.map(norm).map(Number).find((v) => Number.isFinite(v) && v > 0 && v <= 60); if (n) cur.days = n; }
    if (/^גודל בית הספר/.test(t)) cur.size = /גדול/.test(t) ? 'large' : 'small';
    // ילדים: "ממוצע בקרה | 73.00 | 16.00", "דיווח הרשות | 73 | 16", "תקצוב ( הנמוך ) | 73 | 16"
    const kidsOf = (label) => { const idx = cells.findIndex((c) => norm(c).includes(label)); if (idx < 0) return null; const nums = cells.slice(idx + 1).map(money).filter((v) => v !== null); return nums.length ? { regular: nums[0], special: nums[1] ?? 0 } : null; };
    if (t.includes('ממוצע בקרה')) { const k = kidsOf('ממוצע בקרה'); if (k) cur.kidsControl = k; }
    if (t.includes('דיווח הרשות') && !/שיעור בקרה/.test(t)) { const k = kidsOf('דיווח הרשות'); if (k) cur.kidsReported = k; }
    if (/תקצוב \( הנמוך \)|תקצוב\(הנמוך\)|הנמוך \)/.test(t)) { const idx = cells.findIndex((c) => /הנמוך/.test(c) || /\)$/.test(norm(c))); const nums = cells.slice(idx + 1).map(money).filter((v) => v !== null); if (nums.length) cur.kidsEligible = { regular: nums[0], special: nums[1] ?? 0 }; }
    if (/איוש משרות/.test(t)) cur.staffingOk = !/לא תקין/.test(t);
    // גנים: מספר מוסדות / סה"כ תלמידים
    if (cur.framework === 'gardens') {
      if (/מספר מוסדות שפעלו/.test(t)) { const n = cells.map(money).find((v) => v !== null && v > 0); if (n) cur.gardensCount = n; }
      if (/^סה"?כ תלמידים/.test(t.replace(/\s/g, ' '))) { const n = cells.map(money).find((v) => v !== null && v > 0); if (n) cur.kidsEligible = { regular: n, special: 0 }; }
    }
    // שם בית הספר — שורה שמתחילה ב"בית הספר" (לעיתים נשבר לשורות)
    if (cur.framework === 'schools' && /^בית הספר\s+\S/.test(t) && !cur.name) cur.name = t.replace(/^בית הספר\s*/, '').replace(/\s*\|.*$/, '').trim();
    // שורות הסלים
    const tClean = t.replace(/["']/g, '');
    if (/סהכ נטו/.test(tClean)) { const nums = cells.map(money).filter((v) => v !== null); if (nums.length) { cur.netActual = nums[0]; cur.netNormative = nums[1] ?? null; } continue; }
    if (/תוספת גמישות/.test(t) && !/לתשלום/.test(t)) { const n = cells.map(money).find((v) => v !== null); if (n !== undefined) cur.flexAddition = n; continue; }
    if (/שיעור השתתפות המדינה|שיעור השתתפות מדינה/.test(t)) { const p = cells.map(norm).find(isPct); if (p) cur.stateShare = Number(p.replace('%', '')); continue; }
    if (/לתשלום בתוספת גמישות/.test(t)) { const nums = cells.map(money).filter((v) => v !== null && v !== 25); cur.paymentTotal = nums.length ? nums[nums.length - 1] : null; continue; }
    if (/תוספת סייעות/.test(t)) { const n = cells.map(money).find((v) => v !== null); cur.paymentAides = n ?? 0; if (cur.framework === 'gardens') push(); continue; }
    if (!inMain) continue;
    // שורה שהמשכה נשבר לשורה הבאה (ללא תווית, רק מספרים) — ממוזגת
    const nextCells = lines[i + 1] || [];
    const nextIsNumbersOnly = nextCells.length > 0 && nextCells.every((c) => money(c) !== null || /^₪$/.test(norm(c)) || isPct(c));
    const rowCells = nextIsNumbersOnly ? [...cells, ...nextCells] : cells;
    if (/^סהכ \d|^סהכ ₪|^סהכ$/.test(tClean) || (/^סהכ\b/.test(tClean) && !/הוצאות|נטו|לתשלום|סל גמיש|הכנסות|תלמידים/.test(tClean))) { cur.baskets.total = basketNumbers(rowCells.slice(1)); if (nextIsNumbersOnly) i++; continue; }
    const key = basketOfLine(tClean);
    if (key && rowCells.length >= 3) {
      const idx = rowCells.findIndex((c) => basketOfLine(norm(c).replace(/["']/g, '').replace(/סה\s*כ/g, 'סהכ')) === key);
      const b = basketNumbers(rowCells.slice(idx + 1));
      if (nextIsNumbersOnly) i++;
      if (b.actual !== null || b.normative !== null) {
        if (key === 'parents') { cur.parents = { actual: b.actual, normative: b.normative }; }
        else if (!cur.baskets[key]) cur.baskets[key] = b;
      }
    }
  }
  push();

  // אזהרות
  if (!out.totalEntitlement) out.warnings.push('לא נמצא סכום הזכאות הסופי בעמוד הראשון');
  if (!out.items.length) out.warnings.push('לא נמצאו בלוקים של מוסדות בנספחים');
  for (const it of out.items) if (it.paymentTotal == null) out.warnings.push(`מוסד ${it.symbol || it.name}: לא נמצאה שורת "סה"כ לתשלום בתוספת גמישות"`);
  return out;
}

module.exports = { parseEntitlementLetter, money };

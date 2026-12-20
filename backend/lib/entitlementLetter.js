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
  ['פעילות חוץ', 'outdoor'], ['AI', 'ai'],
  ['סהכ הוצאות לפעילות', 'activity_total'], ['סה"כ הוצאות לפעילות', 'activity_total'],
  ['ניהול ותפעול', 'management'], ['תקורה', 'overhead'],
  ['השתתפות הורים', 'parents'],
];
/* תקופת התוכנית → קוד הפרויקט במערכת */
const programOfLabel = (t) => /מכינ/.test(t) ? 'prep' : /הרחבה/.test(t) ? 'extension' : /בסיס/.test(t) ? 'base15' : null;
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
  const out = { letterDate: null, authority: null, beneficiarySymbol: null, submittedAt: null, periodFrom: null, periodTo: null, periods: {},
    totalEntitlement: null, appealDeadline: null, kidsSchools: null, kidsGardens: null, summaries: [], extras: [], items: [], warnings: [] };

  // ---------- עמ' 1 ----------
  // מתשפ"ו המכתב אחד לכל הרשות: תקופת בסיס + הרחבה + מכינת קיץ, והתאריכים נשברים בין שורות — מחפשים על עמ' 1 כמחרוזת אחת
  const firstPageEnd = Math.max(10, text.findIndex((t) => /בחינוך הרשמי|^נספח/.test(t)));
  const page1 = text.slice(0, firstPageEnd < 0 ? 60 : firstPageEnd).join(' ').replace(/\s+/g, ' ');
  for (const [label, key] of [['תקופת בסיס', 'base15'], ['תקופת הרחבה', 'extension'], ['מכינת קיץ', 'prep']]) {
    const re = new RegExp(label + '[^;]*?(\\d{1,2}\\/\\d{1,2}\\/\\d{4})[^;\\d]*?(\\d{1,2}\\/\\d{1,2}\\/\\d{4})');
    const m = re.exec(page1);
    if (m) out.periods[key] = { from: isoDate(m[1]), to: isoDate(m[2]) };
  }
  if (out.periods.base15) { out.periodFrom = out.periods.base15.from; out.periodTo = out.periods.base15.to; }
  for (let i = 0; i < text.length; i++) {
    const t = text[i];
    if (!out.authority && /סמל מוטב/.test(t)) {
      // "... בגין עיריית מעלה אדומים סמל מוטב" ואז הסמל בשורה הבאה (תשפ"ו) או באותה שורה (תשפ"ה)
      const m = /^(.*?)\s*סמל מוטב\s*(\d+)?/.exec(t.replace(/\s+/g, ' '));
      if (m) {
        let name = m[1]; const b = name.lastIndexOf('בגין '); if (b >= 0) name = name.slice(b + 5);
        out.authority = name.replace(/^(עיריית|מועצה מקומית|מועצה אזורית|המועצה המקומית|המועצה האזורית)\s*/, '').trim() || null;
        out.beneficiarySymbol = m[2] || ((text[i + 1] || '').match(/^\s*(\d{6,9})\s*$/) || [])[1] || null;
      }
    }
    if (!out.submittedAt && /העביר(?:ה)? דיווח/.test(t)) out.submittedAt = isoDate(t);
    if (!out.totalEntitlement && /סכום הזכאות התקציבית/.test(t)) { const m = /הינו סך של\s*([\d,]+)/.exec(t); if (m) out.totalEntitlement = money(m[1]); }
    if (!out.periodFrom && /לתקופה שבין התאריכים/.test(t)) { const d = t.match(/\d{1,2}\/\d{1,2}\/\d{4}/g) || []; if (d[0]) out.periodFrom = isoDate(d[0]); if (d[1]) out.periodTo = isoDate(d[1]); if (d[0] && !out.periods.base15) out.periods.base15 = { from: isoDate(d[0]), to: isoDate(d[1]) }; }
    if (!out.appealDeadline && /ערעור/.test(t) && /עד לתאריך/.test(t)) out.appealDeadline = isoDate(t);
    if (!out.kidsSchools && /בבתי הספר/.test(t) && /התלמידים שבגינם/.test(t)) { const m = /:\s*([\d,]+)/.exec(t); if (m) out.kidsSchools = money(m[1]); }
    if (!out.kidsGardens && /בגני הילדים/.test(t) && /התלמידים שבגינם/.test(t)) { const m = /:\s*([\d,]+)/.exec(t); if (m) out.kidsGardens = money(m[1]); }
    if (!out.letterDate) { const m = /(\d{1,2})\s+(ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר)\s+(\d{4})/.exec(t); if (m) { const months = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']; out.letterDate = `${m[3]}-${String(months.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`; } }
  }

  // ---------- עמ' 2: סיכום לפי מעמד ----------
  // "בחינוך הרשמי :" / "בחינוך המוכש"ר :" ואחריהם שורות "כמות תלמידים | 6 מספרים" ו"עלות | 6 סכומים"
  // תשפ"ו: לכל מעמד שורות לפי תקופה ("תקופת בסיס | כמות תלמידים | …", "( 01/07-21/07 ) עלות | …", "סהכ עלות | …"),
  // "במכינת הקיץ", "תוספות לזכאות" (רכז רשותי) ו"סהכ זכאות ומקדמות" (4 מספרים: מקורית, מקדמה, סופית, השלמה)
  let curStatus = null, curPeriod = null, inTotals = false, inExtras = false;
  for (let i = 0; i < lines.length; i++) {
    const t = text[i];
    const tc = t.replace(/["']/g, '').replace(/סה\s*כ/g, 'סהכ');
    if (/^בחינוך הרשמי/.test(t)) { curStatus = 'רשמי'; inTotals = inExtras = false; }
    else if (/^בחינוך המוכש/.test(t)) { curStatus = 'מוכשר'; inTotals = inExtras = false; }
    else if (/^במכינת הקיץ/.test(t)) { curStatus = 'מכינה'; inTotals = inExtras = false; }
    else if (/^תוספות לזכאות/.test(t)) { inExtras = true; inTotals = false; }
    else if (/^סהכ זכאות ומקדמות/.test(tc)) { inTotals = true; inExtras = false; curStatus = null; }
    else if (/^~/.test(t) || /^נספח/.test(t)) { curStatus = null; inTotals = inExtras = false; } // התחילו הנספחים
    if (inExtras && /רכז רשותי|סייעות רפואיות/.test(t)) {
      const nums = lines[i].map(money).filter((v) => v !== null);
      const label = (lines[i] || []).map(norm).filter((c) => money(c) === null && c !== '₪').join(' ').replace(/\s*-\s*$/, '').replace(/\s+-\s+/g, ' — ').trim();
      if (nums.length) out.extras.push({ label, final: nums[0], completion: nums[1] ?? null });
      continue;
    }
    if (inTotals && /^סהכ/.test(tc)) {
      const nums = lines[i].map(money).filter((v) => v !== null);
      if (nums.length >= 3) { out.summaries.push({ status: 'סה"כ', amounts: { original: nums[0], advance: nums[1], byControl: null, byReport: null, final: nums[2], completion: nums[3] ?? null } }); inTotals = false; }
      continue;
    }
    if (!curStatus) continue;
    const nums = lines[i].map(money).filter((v) => v !== null);
    const periodHere = /תקופת בסיס/.test(t) ? 'בסיס' : /תקופת הרחבה/.test(t) ? 'הרחבה' : /^סהכ עלות/.test(tc) ? 'סה"כ' : null;
    if (periodHere) curPeriod = periodHere;
    const label = curPeriod && curStatus !== 'מכינה' ? `${curStatus} · ${curPeriod}` : curStatus;
    if (/כמות תלמידים/.test(t) && nums.length >= 5) {
      out.summaries.push({ status: label, kids: { original: nums[0], advance: nums[1], byControl: nums[2], byReport: nums[3], final: nums[4], completion: nums[5] ?? null } });
    } else if (/עלות/.test(t) && nums.length >= 5) {
      const s = out.summaries.find((x) => x.status === label && !x.amounts);
      const amounts = { original: nums[0], advance: nums[1], byControl: nums[2], byReport: nums[3], final: nums[4], completion: nums[5] ?? null };
      if (s) s.amounts = amounts; else out.summaries.push({ status: label, amounts });
    }
  }

  // ---------- נספחים: בלוקים לפי מוסד / גנים במרוכז ----------
  let status = null, framework = null, program = null, cur = null, inMain = false;
  const push = () => { if (cur && (cur.symbol || cur.framework === 'gardens')) out.items.push(cur); cur = null; inMain = false; };
  for (let i = 0; i < lines.length; i++) {
    const cells = lines[i] || [];
    const t = text[i];
    // כותרת נספח: תשפ"ה "~ נספח - פירוט זכאות בי"ס רשמי ~"; תשפ"ו "נספח א 1 - בי''ס רשמי" / "גנים רשמי ומוכש"ר" / "מכינות קיץ"
    if (/^~?\s*נספח/.test(t) && (/פירוט זכאות|בי|גנים|מכינ/.test(t))) {
      // אותו נספח נמשך בעמוד הבא עם אותה כותרת — לא פותחים בלוק גנים חדש
      const fw = /גנים/.test(t) ? 'gardens' : /מכינ/.test(t) ? 'prep' : 'schools';
      const sameGardens = fw === 'gardens' && cur && cur.framework === 'gardens' && cur.paymentTotal == null;
      if (!sameGardens) {
        push();
        framework = fw;
        status = /מוכש/.test(t) && /רשמי/.test(t) ? 'רשמי ומוכש"ר' : /מוכש/.test(t) ? 'מוכשר' : /רשמי/.test(t) ? 'רשמי' : null;
        if (framework === 'gardens') cur = { framework, status, program, symbol: null, name: 'כל הגנים', baskets: {} };
      }
      continue;
    }
    if (/^מעמד/.test(t)) status = /מוכש/.test(t) && /רשמי/.test(t) ? 'רשמי ומוכש"ר' : /מוכש/.test(t) ? 'מוכשר' : /רשמי/.test(t) ? 'רשמי' : status;
    if (/^תקופת התוכנית/.test(t)) { program = programOfLabel(t) || program; if (cur && cur.framework === 'gardens') cur.program = program; if (cur && cur.framework === 'gardens') cur.status = status || cur.status; continue; }
    if (framework !== 'gardens' && /^סמל המוסד/.test(t)) {
      push();
      const sym = cells.map(norm).find(isSymbol);
      cur = { framework, status, program, symbol: sym || null, name: null, baskets: {} };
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
      if (/^סה"?כ תלמידים/.test(t.replace(/\s/g, ' '))) { const n = cells.map(money).find((v) => v !== null && v > 0) ?? (lines[i + 1] || []).map(money).find((v) => v !== null && v > 0); if (n) cur.kidsEligible = { regular: n, special: 0 }; }
    }
    // שם בית הספר — שורה שמתחילה ב"בית הספר" (לעיתים נשבר לשורות; בתשפ"ו השם מופיע בצד הטבלה ונשבר — השם האמין הוא מהמערכת לפי סמל)
    if (cur.framework !== 'gardens' && /^בית הספר\s+\S/.test(t) && !cur.name) cur.name = norm(cells[0]).replace(/^בית הספר\s*/, '').replace(/\s*[-₪].*$/, '').trim() || null;
    // שורות הסלים
    const tClean = t.replace(/["']/g, '');
    if (/סהכ נטו/.test(tClean)) { const nums = cells.map(money).filter((v) => v !== null); if (nums.length) { cur.netActual = nums[0]; cur.netNormative = nums[1] ?? null; } continue; }
    if (/תוספת גמישות/.test(t) && !/לתשלום/.test(t)) { const n = cells.map(money).find((v) => v !== null); if (n !== undefined) cur.flexAddition = n; continue; }
    if (/שיעור השתתפות המדינה|שיעור השתתפות מדינה/.test(t)) { const p = cells.map(norm).find(isPct); if (p) cur.stateShare = Number(p.replace('%', '')); continue; }
    if (/לתשלום בתוספת גמישות/.test(t)) {
      const nums = cells.filter((c) => /\d/.test(String(c))).map(money).filter((v) => v !== null && v !== 25); // פסיק לבדו אינו מספר
      if (nums.length) cur.paymentTotal = nums[nums.length - 1];
      else if (/לא קיימת זכאות|נמוך מהמינימום/.test(t)) { cur.paymentTotal = 0; cur.note = cells.map(norm).slice(cells.findIndex((c) => /במעבר בין הסלים/.test(String(c))) + 1).join(' ').replace(/\s+([,'])\s*/g, '$1 ').replace(/'\s/g, "' ").trim(); }
      else cur.paymentTotal = null;
      continue;
    }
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

const BASKET_HEB = { instruction: 'שכר צוות חינוכי', coordinator: 'רכז', deputy: 'סגן', enrichment: 'העשרה', security: 'אבטחה', breakfast: 'ארוחת בוקר', scholarships: 'מלגות', outdoor: 'פעילות חוץ', ai: 'AI', management: 'ניהול ותפעול', overhead: 'תקורה', parents: 'השתתפות הורים' };
module.exports = { parseEntitlementLetter, money, BASKET_HEB };

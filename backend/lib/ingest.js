/* מנוע קליטת דוחות עלות שכר — הועבר מאב-הטיפוס (מנוע_קליטת_דוחות_עלות v12)
   לשירות ה-Backend עם התמדה (README §8, §14 צעד 3).
   כולל: זיהוי אוטומטי של מבנה, תיקון קידוד עברית, ריבוי לשוניות,
   נרמול, צבירת רכיבי שכר, ובקרות. */

const XLSX = require('xlsx');
const { GROSS_CAP } = require('./domain');

/* ---------- מילוני זיהוי עמודות (לב המתאם האוניברסלי) ---------- */
const FIELD_DEFS = [
  // סייעות רפואיות/אישיות (תל מונד 20.10): ת.ז התלמיד נכתבת ללשונית (7) — חייב לבוא לפני 'id' ("תז ילד" מכיל "תז")
  { key: 'studentId', label: 'ת.ז תלמיד (סייעת רפואית/אישית)', syn: ['ת.ז תלמיד', 'תז תלמיד', 'ת.ז. תלמיד', 'זהות תלמיד', 'ת.ז ילד', 'תז ילד', 'ת.ז. ילד', 'זהות ילד', 'ת.ז הילד', 'תז הילד'] },
  { key: 'id', label: 'תעודת זהות', syn: ['מספר זהות', 'תעודת זהות', 'ת.ז', 'ת"ז', 'ת.ז.', "מס' זהות", 'תז', 'ת.ז. עובד', 'זהות'] },
  { key: 'lastName', label: 'שם משפחה', syn: ['שם משפחה', 'משפחה'] },
  { key: 'firstName', label: 'שם פרטי', syn: ['שם פרטי', 'פרטי'] },
  { key: 'fullName', label: 'שם מלא', syn: ['שם עובד', 'שם העובד', 'שם מלא'] },
  { key: 'dept', label: 'מחלקה / סעיף', syn: ['תאור סעיף', 'תיאור סעיף', 'מחלקה', 'סעיף', 'שלוחה', 'כרטיס', 'שם מחלקה', 'פרויקט', 'תמחיר'] },
  { key: 'instSymbol', label: 'סמל מוסד (בדוח השכר)', syn: ['סמל מוסד', 'סמל מקום פעילות', 'סמל גן', 'סמל בית ספר', 'סמל מוסד לימוד', 'קוד מוסד', 'סמל'] },
  { key: 'component', label: 'שם רכיב שכר', syn: ['שם רכיב שכר', 'רכיב שכר', 'שם רכיב', 'תאור רכיב', 'תיאור רכיב', 'סוג רכיב', 'קוד רכיב', 'רכיב תשלום', 'רכיב'] },
  { key: 'roleText', label: 'תפקיד (בדוח השכר)', syn: ['תפקיד'] },
  { key: 'instName', label: 'שם גן/מוסד (בדוח השכר)', syn: ['שם מוסד', 'שם הגן', 'שם גן', 'שם בית ספר', 'שם בית הספר', 'שם ביס', 'שם מקום פעילות'] },
  // ברוטו ליום × ימי העסקה (קובץ סייעות רפואיות של הרשות): לפני 'gross' כדי ש"שכר ברוטו ליום" לא ייתפס כסה"כ ברוטו
  { key: 'dailyGross', label: 'שכר ברוטו ליום', syn: ['שכר ברוטו ליום', 'ברוטו ליום', 'תעריף ליום', 'תעריף יומי', 'שכר יומי'] },
  { key: 'days', label: 'ימי העסקה', syn: ['ימי העסקה', "מס' ימי העסקה", 'מספר ימי העסקה', 'מספר ימים', 'כמות ימים', 'ימים בפרויקט', 'ימי עבודה'] },
  { key: 'gross', label: 'סה"כ ברוטו', syn: ['סה"כ ברוטו', 'סהכ ברוטו', 'סה"כ סכום', 'סהכ סכום', 'ברוטו', 'שכר ברוטו', 'ריכוז תשלומים', 'ריכוז  תשלומים'] },
  // קובץ דו-מחזורי (נבון): "מחזור א" = 15 הימים, "מחזור ב" = ההרחבה — עמודות
  // התקופה קודמות לסה"כ, והקליטה מפצלת כל עובד לשתי תקופות (רעות 12.10)
  { key: 'cost', label: 'עלות מעביד', syn: ['עלות מחזור א', 'עלות עובד', 'עלות מעביד', 'סה"כ עלות', 'סהכ עלות', 'עלות שכר', 'עלות כוללת', 'עלות'] },
  { key: 'hours', label: 'שעות עבודה', syn: ['שעות מחזור א', 'שעות עבודה', 'סך שעות', 'כמות שעות', 'שעות', 'סה"כ שעות', 'ש.עבודה'] },
  // קובץ תקופה-כפולה (עיריית יבנה): שורה אחת לעובד לכל הקיץ + עמודות פר
  // תקופה ("עבור 15 יום"/"עבור 6 ימים") — הקליטה מפצלת כל שורה לשתי תקופות
  { key: 'extPortion', label: 'עלות ימי ההרחבה (עבור X ימים)', syn: ['עבור 6 ימים', 'עלות מחזור ב'] },
  { key: 'extHours', label: 'שעות ימי ההרחבה', syn: ['הרחבה שעות', 'שעות הרחבה', 'שעות מחזור ב'] },
  // עמודת שיוך ידני לדוח שרעות מוסיפה לקובץ (גבעת זאב 25.10: "גנים 15 יום" /
  // "בתי ספר הרחבה"): מצטרפת למחלקה כתגית ("09-גנים [גנים 15 יום]") — וכך כל
  // תת-קבוצה מנותבת לדוח שלה, וההצעה האוטומטית נגזרת מהטקסט (מסגרת + תקופה)
  { key: 'reportHint', label: 'שיוך לדוח (גנים/בתי ספר, 15 יום/הרחבה)', syn: ['שיוך לדוח', 'דוח יעד', 'שיוך דוח'] },
];

const norm = (s) => String(s ?? '').replace(/["'״׳]/g, '').replace(/\s+/g, ' ').trim();

/* חתימות של תוכנות שכר מוכרות */
const SOFTWARE_SIGNATURES = [
  { name: 'דוח 66 — מל"ם / חשבשבת שכר', must: ['מספר זהות', 'עלות עובד', 'שעות עבודה', 'תאור סעיף'] },
  { name: 'דוח רכיבי שכר (לשונית לכל עיר)', must: ['מספר עובד', 'סה"כ סכום', 'ברוטו לשעה', 'תפקיד'] },
  { name: 'שקלולית', must: ['עלות מעביד', 'שם עובד'] },
  { name: 'עוקץ / מיכפל', must: ['עלות כוללת', "מס' זהות"] },
  { name: 'דוח עלות עבודה — טבלה לכל מחלקה', must: ['עובד', 'ברוטו', 'בל מעביד', 'סה"כ עלות'] },
];

const EMPLOYER_FACTOR = 1.38; // מקדם עלות מעביד (ברוטו → עלות)
const HOURS_CAP = 90;         // תקרת שעות ברירת-מחדל (מדויק יותר לפי תפקיד בשלב הבקרה בדוח)

/* ---------- בקרת ת.ז ---------- */
function isValidIsraeliId(raw) {
  const s = String(raw ?? '').replace(/\D/g, '');
  if (s.length < 5 || s.length > 9) return false;
  const p = s.padStart(9, '0');
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let d = Number(p[i]) * (i % 2 === 0 ? 1 : 2);
    if (d > 9) d -= 9;
    sum += d;
  }
  return sum % 10 === 0;
}

/* ---------- זיהוי מבנה הקובץ ---------- */
/* כותרת שמכריזה שאינה מדווחת לתכנית ("צהרונים - שעות (לא מדווח)" בקובץ אביב/
   לביא) — לעולם לא מזוהה אוטומטית כעמודת שכר; שיוך ידני מפורש עדיין אפשרי */
const unreportedHeader = (cellN) => /לא מדווח|צהרון/.test(cellN);
function detectStructure(rows, learned = {}) {
  let best = { rowIdx: -1, mapping: {}, score: 0 };
  const scanLimit = Math.min(rows.length, 12);
  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r] || [];
    const mapping = {};
    const learnedFields = new Set();
    let score = 0;
    // כותרת שמופיעה בכמה עמודות ("עובד | עובד" = ת.ז ושם, גבעת זאב 25.10) —
    // שיוך שנלמד לפי הטקסט שלה דו-משמעי ולא מוחל (שיוך לפי מיקום "#N" כן);
    // הזיהוי לפי הנתונים (ספרת ביקורת / טקסט עברי) משלים את העמודות האלה
    const headerCount = new Map();
    row.forEach((cell) => { const n = norm(cell); if (n) headerCount.set(n, (headerCount.get(n) || 0) + 1); });
    const ambiguous = (cellN) => (headerCount.get(cellN) || 0) > 1;
    // מעבר 1: השיוך הידני של המשתמשת — תמיד מנצח, בלי תלות בסדר העמודות
    // (קודם לכן עמודה מוקדמת שזוהתה אוטומטית "תפסה" את השדה, והבחירה
    // הידנית בעמודה מאוחרת יותר נדחתה — "עלות מס שכר" גברה על "סכום כולל עלות")
    row.forEach((cell, c) => {
      const cellN = norm(cell);
      if (!cellN || ambiguous(cellN)) return;
      const learnedKey = learned[cellN];
      if (learnedKey && learnedKey !== 'none' && FIELD_DEFS.some((f) => f.key === learnedKey) && mapping[learnedKey] === undefined) {
        mapping[learnedKey] = c; learnedFields.add(learnedKey); score += 2;
      }
    });
    // מעבר 2: זיהוי אוטומטי רק לשדות שנותרו, ורק על עמודות בלי הוראה ידנית
    row.forEach((cell, c) => {
      const cellN = norm(cell);
      if (!cellN) return;
      const learnedKey = learned[cellN];
      if (learnedKey === 'none') return; // המשתמשת סימנה: לא להשתמש בעמודה הזו
      if (learnedKey && !ambiguous(cellN) && FIELD_DEFS.some((f) => f.key === learnedKey)) return; // כבר טופל במעבר 1
      if (unreportedHeader(cellN)) return; // "צהרונים - שעות (לא מדווח)" — לא עמודת שכר של התכנית
      if (Object.values(mapping).includes(c)) return;
      for (const f of FIELD_DEFS) {
        if (mapping[f.key] !== undefined) continue;
        if (f.syn.some((s) => cellN === norm(s) || cellN.includes(norm(s)))) { mapping[f.key] = c; score++; break; }
      }
    });
    // מעבר 3 (כלל רעות 22.9): כותרת שהיא שם קנוני מדויק של שדה שנשאר ריק
    // גוברת על היסטוריה שמפנה אותה לשדה אחר — מיפוי 'סמל מוסד'→מחלקה שנלמד
    // בטעות בקובץ אחד לא ישאיר את סמל המוסד ריק בכל הקבצים הבאים (אלעד-
    // מכינות). 'none' מפורש נשאר מכובד, והיסטוריה על שדות מכוסים לא נגרעת
    // (ביתר: 'משפחה'→שם פרטי; מזכרת בתיה: 'שם מחלקה'→שם גן — נשארים).
    row.forEach((cell, c) => {
      const cellN = norm(cell);
      if (!cellN) return;
      const learnedKey = learned[cellN];
      if (!learnedKey || learnedKey === 'none') return;
      const canonical = FIELD_DEFS.find((f) => f.syn.some((s) => norm(s) === cellN));
      if (!canonical || canonical.key === learnedKey) return;
      if (mapping[canonical.key] !== undefined) return; // השדה הקנוני מכוסה — ההיסטוריה נשארת
      if (mapping[learnedKey] === c) { delete mapping[learnedKey]; learnedFields.delete(learnedKey); }
      mapping[canonical.key] = c;
      score++;
    });
    // השלמה חוזרת לשדה שההיסטוריה פינתה (מחלקה וכד') — מהעמודות שנותרו
    row.forEach((cell, c) => {
      const cellN = norm(cell);
      if (!cellN) return;
      const lk = learned[cellN];
      if (lk === 'none' || (lk && FIELD_DEFS.some((f) => f.key === lk))) return;
      if (unreportedHeader(cellN)) return;
      if (Object.values(mapping).includes(c)) return;
      for (const f of FIELD_DEFS) {
        if (mapping[f.key] !== undefined) continue;
        if (f.syn.some((s) => cellN === norm(s) || cellN.includes(norm(s)))) { mapping[f.key] = c; break; }
      }
    });
    // מעבר 4 (לביא/אביב 14.10): "ללא שימוש" שנלמד בקובץ במבנה אחר ("שעות" סומן
    // כך בקובץ לביא שיש בו "שעות 15 יום") השאיר את קובץ הקבלן בלי שעות — ו-169
    // עובדות הוצגו בלי נתוני שכר. כששדה חיוני (ת"ז/שעות/ברוטו/עלות) נשאר ריק
    // וכותרת שסומנה "ללא שימוש" היא שמו המדויק — היא חוזרת לשימוש בקובץ הזה
    for (const key of ['id', 'hours', 'gross', 'cost']) {
      if (mapping[key] !== undefined) continue;
      const f = FIELD_DEFS.find((x) => x.key === key);
      const c = row.findIndex((cell) => learned[norm(cell)] === 'none' && f.syn.some((s) => norm(s) === norm(cell)));
      if (c >= 0 && !Object.values(mapping).includes(c)) { mapping[key] = c; score++; }
    }
    if (score > best.score) best = { rowIdx: r, mapping, score, learnedFields };
  }
  if (best.rowIdx < 0) {
    const firstData = rows.findIndex((r) => (r || []).filter((c) => norm(c) !== '').length >= 2);
    if (firstData >= 0) best = { rowIdx: firstData, mapping: {}, score: 0 };
  }
  // עקיפות ידניות לפי אינדקס עמודה (מפתח "#N") — לעמודות ללא כותרת
  for (const [k, v] of Object.entries(learned)) {
    if (!k.startsWith('#')) continue;
    const idx = parseInt(k.slice(1));
    if (Number.isFinite(idx) && v !== 'none' && FIELD_DEFS.some((f) => f.key === v)) best.mapping[v] = idx;
  }
  // 'none' שנלמד בקובץ אחד לא משאיר שדה חיוני ריק בקובץ אחר (לביא 8.10):
  // בקובץ הרכזים "סה"כ שעות (תמורת חופשה)" סומן "ללא שימוש" כי שם השעות
  // ב"שעות 15 יום"/"שעות הרחבה"; בקובץ המאוחד של אותו לקוח זו עמודת השעות
  // היחידה — וכל 2,064 העובדים נקלטו בלי שעות. כשאין לשדה (שעות/עלות/
  // ברוטו) שום עמודה, עמודה שסומנה 'none' ושמה תואם את השדה חוזרת לשימוש
  if (best.rowIdx >= 0) {
    const row = rows[best.rowIdx] || [];
    for (const key of ['id', 'hours', 'cost', 'gross']) { // גם ת.ז — בלי ת.ז הקובץ נדחה כולו
      if (best.mapping[key] !== undefined) continue;
      const f = FIELD_DEFS.find((x) => x.key === key);
      row.forEach((cell, c) => {
        if (best.mapping[key] !== undefined || Object.values(best.mapping).includes(c)) return;
        const cellN = norm(cell);
        if (learned[cellN] !== 'none') return;
        if (f.syn.some((s) => cellN === norm(s) || cellN.includes(norm(s)))) best.mapping[key] = c;
      });
    }
  }
  // עידון מחלקה: כשיש כמה עמודות מתאימות (קוד + שם), ניתוב עובד לפי טקסט,
  // לכן בוחרים את העמודה עם הערכים הטקסטואליים ביותר (שם מחלקה ולא קוד).
  // מחלקה שנבחרה ידנית — לא נוגעים
  if (best.rowIdx >= 0 && !(best.learnedFields && best.learnedFields.has('dept'))) {
    const headerRow = (rows[best.rowIdx] || []).map(norm);
    const deptField = FIELD_DEFS.find((f) => f.key === 'dept');
    const candidates = [];
    headerRow.forEach((h, c) => {
      if (h && deptField.syn.some((s) => h === norm(s) || h.includes(norm(s)))) candidates.push(c);
    });
    if (candidates.length > 1) {
      const sample = rows.slice(best.rowIdx + 1, best.rowIdx + 201);
      const stat = (c) => {
        let text = 0, total = 0;
        const distinct = new Set();
        for (const row of sample) {
          const v = (row || [])[c];
          if (v === null || v === undefined || v === '') continue;
          total++;
          const sv = String(v).trim();
          if (!/^[\d.,\-]+$/.test(sv) && /[א-ת]/.test(sv)) { text++; distinct.add(sv); } // ערך עברי לא-מספרי
        }
        return { textScore: total ? text / total : 0, distinct: distinct.size };
      };
      // מבין העמודות הטקסטואליות — המפורטת ביותר (הכי הרבה ערכים שונים):
      // "מחלקה" גסה ("צהרונים") מול "תאור סעיף" מפורט — הציר המפורט הוא ציר הניתוב.
      // בשוויון — לפי סדר העדיפות של שמות העמודות ("מחלקה" לפני "שלוחה"):
      // בקובץ יבנה כל לשונית היא מחלקה אחת, והשוויון בחר בטעות את עמודת השלוחה
      const synRank = (c) => {
        const h = headerRow[c] || '';
        const idx = deptField.syn.findIndex((s) => h === norm(s) || h.includes(norm(s)));
        return idx < 0 ? deptField.syn.length : idx;
      };
      const scored = candidates.map((c) => ({ c, ...stat(c) })).filter((s) => s.textScore > 0.5);
      scored.sort((a, b) => b.distinct - a.distinct || synRank(a.c) - synRank(b.c) || a.c - b.c);
      if (scored.length) best.mapping.dept = scored[0].c;
    }
  }
  if (best.rowIdx >= 0) {
    const headerRowN = (rows[best.rowIdx] || []).map(norm);
    // פורמט "המשכיל" וכדומה: אין עמודת ת.ז, אבל "מספר עובד" מכיל בפועל ת.ז
    if (best.mapping.id === undefined) {
      const c = headerRowN.findIndex((h) => h === 'מספר עובד');
      if (c >= 0) best.mapping.id = c;
    }
    // עמודת סמל בשם "מוסד" בלבד (התאמה מדויקת — לא "שם מוסד")
    if (best.mapping.instSymbol === undefined) {
      const c = headerRowN.findIndex((h) => h === 'מוסד');
      if (c >= 0) best.mapping.instSymbol = c;
    }
    // עמודת חלק-ההרחבה בכל מספר ימים ("עבור 5/6/7 ימים")
    if (best.mapping.extPortion === undefined) {
      const c = headerRowN.findIndex((h) => /^עבור\s*\d+\s*ימים/.test(h));
      if (c >= 0 && learned[headerRowN[c]] !== 'none') best.mapping.extPortion = c;
    }
    // סכומים: עדיפות לעמודות "סה"כ" על פני תעריפי "לשעה" ("סכום 100"/"ברוטו לשעה")
    for (const key of ['gross', 'cost', 'hours']) {
      // שדה שנבחר ידנית — העידון לא נוגע בו (הבחירה של המשתמשת גוברת)
      if (best.learnedFields && best.learnedFields.has(key)) continue;
      const f = FIELD_DEFS.find((x) => x.key === key);
      const cands = [];
      headerRowN.forEach((h, c) => {
        if (!h) return;
        if (learned[h] === 'none') return; // עמודה שסומנה ידנית "ללא שימוש"
        if (f.syn.some((s) => h === norm(s) || h.includes(norm(s)))) cands.push(c);
      });
      if (cands.length > 1) {
        const score = (c) => {
          const h = headerRowN[c];
          let s = 0;
          if (/סהכ/.test(h)) s += 2;
          if (/לשעה|שעתי/.test(h)) s -= 3; // תעריף, לא סכום
          return s;
        };
        const bestCol = cands.map((c) => ({ c, s: score(c) })).sort((a, b) => b.s - a.s || a.c - b.c)[0];
        best.mapping[key] = bestCol.c;
      }
    }
  }
  let software = 'מבנה לא מוכר — זוהה לפי מילון עמודות';
  if (best.rowIdx >= 0) {
    const headerCells = (rows[best.rowIdx] || []).map(norm);
    for (const sig of SOFTWARE_SIGNATURES) {
      if (sig.must.every((m) => headerCells.some((h) => h.includes(norm(m))))) { software = sig.name; break; }
    }
  }
  return { ...best, software };
}

/* ---------- נרמול שורות ----------
   defaultDept: כשאין עמודת מחלקה, שם הלשונית משמש כמחלקה (פורמט לשונית-לכל-עיר) */
function normalizeRows(rows, headerIdx, mapping, defaultDept) {
  const out = [];
  const num = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(String(v).replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const get = (k) => (mapping[k] !== undefined ? row[mapping[k]] : null);
    const id = get('id');
    const cost = num(get('cost'));
    const gross = num(get('gross'));
    if (id === null && cost === null && gross === null) continue;
    const idStr = String(id ?? '').replace(/\D/g, '');
    if (!idStr) continue;
    // שורת סיכום של הקובץ (לביא הרחבה 12.10: "סה"כ | 909 עובדים | 2,553,805") —
    // "909" נקלט כת.ז עם סך השעות והעלות של כולם, והוכפל בדוח הביצוע. שורה
    // שתא הת.ז שלה מכיל טקסט ("909 עובדים"), או שמתחילה ב"סה"כ"/"סיכום",
    // או שהת.ז קצרה מ-5 ספרות בלי שם — אינה עובד/ת
    const idRaw = String(id ?? '').trim();
    const firstCell = norm(row[0]);
    const nameRaw = mapping.fullName !== undefined
      ? norm(get('fullName'))
      : [norm(get('firstName')), norm(get('lastName'))].filter(Boolean).join(' ');
    if (/[א-ת]/.test(idRaw) || /^(סהכ|סיכום|סה"כ|total)/i.test(firstCell) || (idStr.length < 5 && !nameRaw)) continue;
    let hours = num(get('hours'));
    // ברוטו ליום × ימי העסקה (סייעות רפואיות, תל מונד 20.10): הברוטו לתקופה = יומי × ימים;
    // בלי עמודת שעות — 6 שעות ליום (כלל רעות לסייעות)
    const dailyGross = num(get('dailyGross'));
    const days = num(get('days'));
    let grossV = gross;
    if (dailyGross != null && days != null && grossV == null) grossV = dailyGross * days;
    if (hours == null && days != null && days > 0) hours = days * 6;
    const name = mapping.fullName !== undefined
      ? norm(get('fullName'))
      : [norm(get('firstName')), norm(get('lastName'))].filter(Boolean).join(' ');
    out.push({
      id: idStr, name,
      firstName: norm(get('firstName')) || null,
      lastName: norm(get('lastName')) || null,
      component: norm(get('component')) || null,
      roleText: norm(get('roleText')) || null, // תפקיד כפי שמופיע בדוח השכר (אם קיים)
      instName: norm(get('instName')) || null, // שם הגן/בי"ס בשורה — לשיוך סמל מול ההרשמה
      instSymbol: String(get('instSymbol') ?? '').replace(/\D/g, '') || null,
      dept: norm(get('dept')) || norm(defaultDept) || 'ללא מחלקה',
      gross: grossV, cost, hours,
      studentId: String(get('studentId') ?? '').replace(/\D/g, '') || null, // ת.ז תלמיד — ללשונית הסייעות הרפואיות
      days: days != null && days > 0 ? days : null, // ימי העסקה — "מס' ימי העסקה" בלשונית (7)
      extCost: num(get('extPortion')), // עלות ימי ההרחבה (לפיצול תקופות)
      extHours: num(get('extHours')),  // שעות ימי ההרחבה (כשיש עמודה מפורשת)
      reportHint: norm(get('reportHint')) || null, // "שיוך לדוח" שנכתב בקובץ — תגית למחלקה
    });
  }
  return out;
}

/* ---------- צבירת רכיבי שכר: קיבוץ שורות של אותו עובד באותה מחלקה ---------- */
function aggregateComponents(recs) {
  const m = new Map();
  recs.forEach((r) => {
    // עובד המשולם ע"י שני משלמים (מתנ"ס + רשות) נשאר בשורות נפרדות;
    // וכך גם עובד/ת שמופיע/ה בכמה מוסדות (סמל מוסד שונה) — שורה לכל מוסד,
    // כמו בדוח הביצוע (חבל יבנה הרחבה: סייעת מחליפה ב-5 גנים, רעות 12.10)
    // עובד/ת בלי ת.ז (חשבונית ידנית) — המפתח לפי השם, אחרת כל חסרי הת.ז באותה מחלקה היו מתאחדים לשורה אחת
    const who = r.id || `#${r.name || r.firstName || ''}`;
    const key = `${who}||${r.dept}||${r.payer || ''}||${r.instSymbol || ''}||${Number(r.vat) ? 1 : 0}`;
    const cur = m.get(key);
    if (!cur) {
      m.set(key, { ...r, components: 1, componentNames: r.component ? [r.component] : [], _roleHours: r.roleText ? { [r.roleText]: (Number(r.hours) || 0) + (Number(r.extHours) || 0) } : {} });
    } else {
      // תפקיד בדוח השכר: כשאותו/ה עובד/ת מופיע/ה באותו מוסד בשני תפקידים
      // (קינן נטע: מובילה 5.5 ש' + סייעת 27.5 ש') — התפקיד של רוב השעות
      if (r.roleText) {
        cur._roleHours[r.roleText] = (cur._roleHours[r.roleText] || 0) + (Number(r.hours) || 0) + (Number(r.extHours) || 0);
        const top = Object.entries(cur._roleHours).sort((a, b) => b[1] - a[1])[0];
        if (top && top[0] !== cur.roleText) cur.roleText = top[0];
      }
      cur.components += 1;
      cur.gross = cur.gross === null && r.gross === null ? null : (cur.gross ?? 0) + (r.gross ?? 0);
      cur.cost = cur.cost === null && r.cost === null ? null : (cur.cost ?? 0) + (r.cost ?? 0);
      cur.hours = cur.hours === null && r.hours === null ? null : (cur.hours ?? 0) + (r.hours ?? 0);
      cur.extCost = cur.extCost == null && r.extCost == null ? null : (cur.extCost ?? 0) + (r.extCost ?? 0);
      cur.extHours = cur.extHours == null && r.extHours == null ? null : (cur.extHours ?? 0) + (r.extHours ?? 0);
      if (r.grossBumpTotal) cur.grossBumpTotal = (cur.grossBumpTotal || 0) + r.grossBumpTotal;
      if (!cur.name && r.name) cur.name = r.name;
      if (r.component && !cur.componentNames.includes(r.component)) cur.componentNames.push(r.component);
      if (!cur.instSymbol && r.instSymbol) cur.instSymbol = r.instSymbol;
      // סייעת עם כמה ילדים באותו מוסד — ת.ז התלמידים מצטרפות, הימים מצטברים
      if (r.studentId && !(cur.studentId || '').split(',').includes(r.studentId)) cur.studentId = cur.studentId ? `${cur.studentId},${r.studentId}` : r.studentId;
      if (r.days != null) cur.days = (cur.days || 0) + r.days;
    }
  });
  return [...m.values()].map((r) => ({
    ...r,
    hourlyCost: r.cost !== null && r.hours ? r.cost / r.hours : null,
    hourlyGross: r.gross !== null && r.hours ? r.gross / r.hours : null,
    ...(r.grossBumpTotal ? { gross_bump: r.hours ? r.grossBumpTotal / r.hours : 0 } : {}),
  }));
}

/* ---------- בקרות על הנתונים המנורמלים ----------
   grossCap: תקרת ברוטו שעתי לפי סוג התוכנית (120 בי"ס/גנים, 150 מכינות).
   vatFactor: 1.18 ללקוח חייב מע"מ — העלות המוכרת = עלות מעביד + מע"מ.
   כלל ה-40%: העלות השעתית המוכרת לא תחרוג מ-140% מהברוטו השעתי. */
const COST_MARKUP_LIMIT = 1.4;
/* התאמת ברוטו אוטומטית (רעות 8.10): כשהעלות השעתית (כולל מע"מ) חורגת מ-140%
   מהברוטו השעתי, הברוטו הנכתב לדוח הביצוע מוגדל בדיוק כדי לעמוד בבקרה —
   עד 20 ₪ לשעה (קודם: עד 5 ₪, ובאישור ידני). מעבר לזה — נשאר לבדיקה */
const GROSS_BUMP_LIMIT = 10; // רעות 20.10: עד 10 ₪ לשעה (היה 20)

/* הברוטו האפקטיבי של שורה: הברוטו מהקובץ + התאמת ברוטו שאושרה (gross_bump,
   ₪ לשעה עד 5) — ההתאמה מעלה את תקרת ה-140% כך שבקרות המשרד עוברות */
function effectiveGross(row) {
  const bump = Number(row.gross_bump) || 0;
  if (!(row.gross > 0)) return row.gross;
  return row.gross + (bump > 0 && row.hours > 0 ? bump * row.hours : 0);
}

/* העלות המוכרת של שורת עלות: עלות מעביד × מע"מ (ללקוח חייב), מוגבלת לתקרת
   ההכרה של המשרד — ברוטו אפקטיבי × 140% (זהה להגבלה השעתית: השעות מצטמצמות).
   משמש בכל השוואת "ביצוע מוכר" מול תקציב: מכתב, בקרת שכר, המלצות, ייצוא. */
/* מקדם המע"מ של שורה — דגל הקובץ, תלת-מצבי:
     1  = "כולל מע"מ" (קבלן שמגיש חשבונית — לביא/אביב 13.10) → 1.18 גם כשהלקוח לא חייב
    -1  = "ללא מע"מ" (קובץ עלות של הרשות/המועצה אצל לקוח חייב — נבון חולון 14.10:
          סייעות העירייה נרשמו כולל מע"מ כי מקדם הלקוח גבר) → 1 תמיד
     0  = ברירת המחדל של הלקוח (חייב → 1.18, אחרת 1) */
function rowVatFactor(row, clientVatFactor = 1) {
  const v = row ? Number(row.vat) || 0 : 0;
  if (v > 0) return 1.18;
  if (v < 0) return 1;
  return clientVatFactor;
}

function recognizedRowCost(row, vatFactor = 1) {
  if (row.cost == null) return 0;
  vatFactor = rowVatFactor(row, vatFactor);
  const g = effectiveGross(row);
  // כמו בדוח הביצוע: העלות השעתית (אחרי תקרת 140%) נכתבת מעוגלת ל-2
  // ספרות, ועלות התקופה בקובץ היא המעוגל × שעות — משחזרים כדי להתאים לאגורה
  if (row.hours > 0) {
    const rawHourly = (row.cost / row.hours) * vatFactor;
    const hourly = g > 0 ? Math.min(rawHourly, (g / row.hours) * COST_MARKUP_LIMIT) : rawHourly;
    return (Math.round(hourly * 100) / 100) * row.hours;
  }
  const full = row.cost * vatFactor;
  return g > 0 ? Math.min(full, g * COST_MARKUP_LIMIT) : full;
}
function runChecks(recs, { grossCap = GROSS_CAP.schools_gardens, hoursCap = HOURS_CAP, vatFactor: clientVatFactor = 1, framework = null } = {}) {
  // בבתי הספר מי שמעל 90 שעות הוא סגן (עד 93) או רכז (מעל 93) —
  // תקרת השעות לא חלה עליהם ואין מה להציף; בדיוק 90 = מורה רגילה
  const isCoordinator = (r) => {
    if (/רכז|סגן/.test(String(r.staffType || ''))) return true;
    if (framework && framework !== 'gardens' && r.hours != null) return r.hours > 90;
    return false;
  };
  const costCap = grossCap * EMPLOYER_FACTOR;
  const seen = new Map();
  const hoursById = new Map();
  recs.forEach((r) => {
    seen.set(r.id, (seen.get(r.id) || 0) + 1);
    hoursById.set(r.id, (hoursById.get(r.id) || 0) + (r.hours || 0));
  });
  return recs.map((r) => {
    const flags = [];
    const vatFactor = rowVatFactor(r, clientVatFactor);
    const hourlyCost = r.hourlyCost ?? (r.cost !== null && r.hours ? r.cost / r.hours : null);
    const hourlyGross = r.hourlyGross ?? (r.gross !== null && r.hours ? r.gross / r.hours : null);
    if (!isValidIsraeliId(r.id)) flags.push({ level: 'err', text: 'ת.ז לא תקינה' });
    if (seen.get(r.id) > 1) flags.push({ level: 'warn', text: 'מדווח ביותר ממחלקה אחת — לוודא פיצול שעות' });
    if (!r.name) flags.push({ level: 'warn', text: 'חסר שם עובד' });
    if (r.cost !== null && r.cost < 0) flags.push({ level: 'err', text: 'עלות שלילית — מיון שכר?' });
    if (r.cost !== null && r.gross !== null && r.gross > 0 && r.cost < r.gross)
      flags.push({ level: 'warn', text: 'עלות מעביד נמוכה מהברוטו — לבדוק' });
    if (r.cost !== null && (r.hours === null || r.hours === 0)) flags.push({ level: 'warn', text: 'חסרות שעות — אין עלות שעתית' });
    if (!isCoordinator(r) && (hoursById.get(r.id) || 0) > hoursCap) flags.push({ level: 'warn', text: `סה"כ שעות מעל ${hoursCap} — לבדוק` });
    if (hourlyGross !== null && hourlyGross > grossCap) flags.push({ level: 'err', text: `ברוטו שעתי מעל ${grossCap} ₪` });
    // בדיקת תקרת העלות רצה על מה שמדווח בפועל — אחרי כלל הנמוך-מבין (עלות
    // חריגה בקובץ השכר שנבלמת בתקרת ברוטו+40% אינה חריגה בדיווח; היא עדיין
    // מוצגת כמידע בבדיקת ה-140% שלמטה ובדוח ההתאמה)
    // תקרת ה-140% מחושבת על הברוטו האפקטיבי (כולל התאמת ברוטו שאושרה), כמו בייצוא
    const bump = Number(r.gross_bump) || 0;
    const capGross = hourlyGross !== null && hourlyGross > 0 ? hourlyGross + bump : hourlyGross;
    const effectiveHourlyCost = hourlyCost !== null && hourlyGross > 0
      ? Math.min(hourlyCost, (capGross * COST_MARKUP_LIMIT) / vatFactor)
      : hourlyCost;
    if (effectiveHourlyCost !== null && effectiveHourlyCost > costCap)
      flags.push({ level: 'err', text: `עלות מעביד שעתית מעל ${costCap.toFixed(1)} ₪` });
    // כלל ה-40%: בדיווח נרשם הנמוך מבין עלות×מע"מ לבין ברוטו×1.40 — לכן זו
    // אינה שגיאה אלא מידע: העלות של העובד הוגבלה לתקרה (מוסבר בדוח ההתאמה)
    const recognizedHourlyCost = hourlyCost !== null ? hourlyCost * vatFactor : null;
    if (recognizedHourlyCost !== null && hourlyGross !== null && hourlyGross > 0 &&
        recognizedHourlyCost > capGross * COST_MARKUP_LIMIT * 1.001) {
      flags.push({
        level: 'warn',
        text: `עלות שעתית ${Math.round((recognizedHourlyCost / hourlyGross) * 100)}% מהברוטו — דווחה לפי תקרת ברוטו+40% (הנמוך מבין)`,
      });
    }
    return { ...r, hourlyCost, hourlyGross, recognizedHourlyCost, flags };
  });
}

/* ---------- קריאת קובץ: כל הלשוניות + תיקון קידוד עברית (Windows-1255) ---------- */
function hasMojibake(rows) {
  const limit = Math.min(rows.length, 15);
  let suspicious = false, hebrew = false;
  for (let r = 0; r < limit; r++) {
    for (const c of rows[r] || []) {
      if (typeof c !== 'string') continue;
      if (c.includes('�')) return true;
      if (/[א-ת]/.test(c)) hebrew = true;
      if (/[À-ÿ]{2,}/.test(c)) suspicious = true;
    }
  }
  return suspicious && !hebrew;
}

/* קבצים "מתוחים": עיצוב/נוסחאות שנגררו עד סוף הגיליון גורמים ל-!ref להצהיר
   על מיליון+ שורות בעוד הנתונים מסתיימים אחרי כמה מאות (קרה בקובץ יבנה) —
   sheet_to_json מייצר אז מיליוני שורות ריקות והקליטה נחנקת. מכווצים את
   הטווח המוצהר לתא האמיתי האחרון לפני העיבוד. */
function clampSheetRef(ws) {
  if (!ws['!ref']) return ws;
  const range = XLSX.utils.decode_range(ws['!ref']);
  if (range.e.r < 10000) return ws; // טווח סביר — אין מה לכווץ
  // תא בודד רחוק מהנתונים (סכום שנכתב בשורה האחרונה של הגיליון — לביא
  // 6.10: S1048358) אינו חלק מהטבלה: הטווח נעצר בפער הריק הגדול הראשון,
  // אחרת sheet_to_json עדיין מייצר מיליון שורות (103 שניות — מעבר למגבלת
  // הזמן של Cloudflare, וההעלאה נכשלת)
  const cells = Object.keys(ws).filter((k) => k[0] !== '!').map((k) => XLSX.utils.decode_cell(k));
  const rowsWithData = [...new Set(cells.map((x) => x.r))].sort((a, b) => a - b);
  let maxRow = 0;
  for (const r of rowsWithData) {
    if (r - maxRow > 2000) break;
    maxRow = r;
  }
  let maxCol = 0;
  for (const { r, c } of cells) if (r <= maxRow && c > maxCol) maxCol = c;
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: range.s.r, c: range.s.c }, e: { r: maxRow, c: Math.max(maxCol, range.e.c > 200 ? maxCol : range.e.c) } });
  return ws;
}

/* מחזיר [{ sheetName, rows }] — כל לשונית בעלת נתונים בנפרד */
function readWorkbookSheets(buf) {
  const extract = (wb) =>
    wb.SheetNames.map((n) => ({
      sheetName: n,
      rows: XLSX.utils.sheet_to_json(clampSheetRef(wb.Sheets[n]), { header: 1, defval: null }),
    })).filter((s) => s.rows.some((r) => r && r.some((c) => c !== null && c !== '')));

  // תקרת שורות: קובץ שעוצב עד סוף הגיליון (מרחבים 19.10 — 62 עובדים, טווח עד שורה
  // 1,048,576, 98MB XML) נקרא 40 שניות ונופל בענן; דוח עלות אמיתי לא מתקרב לזה
  const READ_OPTS = { sheetRows: 50000 };
  let sheets = extract(XLSX.read(buf, { type: 'buffer', ...READ_OPTS }));
  if (sheets.some((s) => hasMojibake(s.rows))) {
    try {
      const text = new TextDecoder('windows-1255').decode(buf);
      const retry = extract(XLSX.read(text, { type: 'string', ...READ_OPTS }));
      if (retry.length && !retry.some((s) => hasMojibake(s.rows))) sheets = retry;
    } catch { /* נשארים עם הקריאה הראשונה */ }
  }
  return sheets;
}

function isPayrollSheet(det) {
  return det.rowIdx >= 0 && (det.mapping.id !== undefined || det.mapping.cost !== undefined || det.mapping.gross !== undefined);
}

/* מפענח קובץ שלם → שורות מנורמלות מאוחדות מכל הלשוניות בעלות נתוני שכר.
   מחזיר { software, sheetsUsed, records } */
/* השלמת עמודות שאין להן כותרת — לפי הנתונים עצמם. מקרה נפוץ: כותרת
   "עובד" ממוזגת מעל ת"ז/פרטי/משפחה, כך שעמודת הת"ז נשארת בלי כותרת
   (פורמט ביתר). הת"ז מזוהה לפי בדיקת ספרת הביקורת על מדגם ערכים. */
function inferMissingColumns(rows, det) {
  const { rowIdx, mapping } = det;
  if (rowIdx < 0) return det;
  const sample = rows.slice(rowIdx + 1, rowIdx + 60);
  if (!sample.length) return det;
  const colCount = Math.max(0, ...sample.map((r) => (r || []).length));
  const taken = () => new Set(Object.values(mapping));
  if (mapping.id === undefined) {
    let best = -1, bestHit = 0;
    for (let c = 0; c < colCount; c++) {
      if (taken().has(c)) continue;
      const vals = sample.map((r) => (r || [])[c]).filter((v) => v != null && String(v).trim() !== '');
      if (vals.length < 5) continue;
      const hit = vals.filter((v) => isValidIsraeliId(v)).length / vals.length;
      if (hit > 0.6 && hit > bestHit) { best = c; bestHit = hit; }
    }
    if (best >= 0) {
      mapping.id = best;
      // שמות: עמודות טקסט עברי צמודות מימין לת"ז שטרם מופו
      const isTextCol = (c) => {
        if (c >= colCount || taken().has(c)) return false;
        const vals = sample.map((r) => (r || [])[c]).filter((v) => v != null && String(v).trim() !== '');
        return vals.length >= 5 && vals.filter((v) => /[א-ת]/.test(String(v))).length / vals.length > 0.8;
      };
      if (mapping.fullName === undefined && mapping.firstName === undefined && isTextCol(best + 1)) {
        if (isTextCol(best + 2)) { mapping.firstName = best + 1; mapping.lastName = best + 2; }
        else mapping.fullName = best + 1;
      }
    }
  }
  return det;
}

/* קבוצות לפי מוסד עם שורת סיכום (גדרה 21.10): העובדים מסודרים בבלוקים, ובסוף
   כל בלוק שורה [קוד מחלקה | שם בית הספר | סמל | | סה"כ עלות] — בלי שעות, והעלות
   שלה = סכום עלויות העובדים שמעליה. שורה כזו אינה עובד/ת: היא נמחקת, וכל
   השורות מעליה (עד הסיכום/הכותרת הקודמים) מקבלות את הסמל ושם המוסד שלה
   בעמודות וירטואליות. מופעל רק כשאין עמודת סמל מוסד ממופה. */
function applyBlockSubtotals(rows, headerIdx, mapping) {
  if (mapping.cost === undefined || mapping.id === undefined) return { rows, mapping };
  // גם כשיש עמודת סמל (הקובץ "עם סמל מוסד" שהתוכנה מייצרת — גדרה 21.10): שורות
  // הסיכום עדיין נמחקות; הסמל מהסיכום משלים רק שורות שהעמודה ריקה בהן
  const hasSymCol = mapping.instSymbol !== undefined;
  const costOf = (r) => { const v = Number(String((r || [])[mapping.cost] ?? '').replace(/,/g, '')); return Number.isFinite(v) ? v : null; };
  const hoursOf = (r) => { const v = (r || [])[mapping.hours]; return v == null || v === '' ? null : Number(v); };
  const isHeaderRow = (r) => (r || []).some((c) => typeof c === 'string' && /ת\.?ז|תעודת זהות|מספר זהות/.test(c));
  const symbolIn = (r, colSums) => {
    // הסמל: מספר של 5-7 ספרות בעמודה שאינה עמודת הת"ז (שם משפחה/פרטי/מחלקה).
    // מספר שהוא סכום העמודה בבלוק (נטו/ביטוח לאומי/מס — לוד 25.10: 322255 היה
    // סך הנטו של 88 עובדות ונקרא כסמל גן) הוא סיכום ולא סמל
    for (let c = 0; c < (r || []).length; c++) {
      if (c === mapping.id || c === mapping.cost || c === mapping.gross || c === mapping.hours || c === mapping.instSymbol) continue;
      const s = String(r[c] ?? '').trim();
      if (!/^\d{5,7}$/.test(s)) continue;
      const sum = colSums && colSums[c];
      if (sum && Math.abs(Number(s) - sum) <= Math.max(2, sum * 0.01)) continue;
      return { col: c, symbol: s };
    }
    return null;
  };
  const nameIn = (r, symCol) => {
    const parts = [];
    for (let c = 0; c < (r || []).length; c++) {
      if (c === symCol || c === mapping.id || c === mapping.cost || c === mapping.gross || c === mapping.hours) continue;
      const s = String(r[c] ?? '').trim();
      if (s && /[א-ת]/.test(s)) parts.push(s);
    }
    return parts.join(' ');
  };
  const subtotals = [];
  let blockStart = headerIdx + 1, blockSum = 0, blockRows = [], colSums = {};
  const numOf = (v) => { if (v == null || v === '') return null; const n = Number(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    if (!r.some((c) => c != null && c !== '')) continue;
    if (isHeaderRow(r)) { blockStart = i + 1; blockSum = 0; blockRows = []; colSums = {}; continue; }
    const cost = costOf(r), hrs = hoursOf(r), sym = symbolIn(r, colSums);
    const idDigits = String(r[mapping.id] ?? '').replace(/\D/g, '');
    const looksSubtotal = sym && cost != null && cost > 0 && (hrs == null || hrs === 0) && (idDigits.length < 7 || !idDigits);
    if (looksSubtotal && blockRows.length && Math.abs(cost - blockSum) <= Math.max(2, cost * 0.01)) {
      subtotals.push({ row: i, from: blockStart, rows: blockRows.slice(), symbol: sym.symbol, name: nameIn(r, sym.col) });
      blockStart = i + 1; blockSum = 0; blockRows = []; colSums = {};
      continue;
    }
    if (cost != null) blockSum += cost;
    r.forEach((v, c) => { const n = numOf(v); if (n != null) colSums[c] = (colSums[c] || 0) + n; });
    blockRows.push(i);
  }
  if (!subtotals.length) return { rows, mapping };
  const width = Math.max(...rows.map((r) => (r || []).length));
  const symCol = hasSymCol ? mapping.instSymbol : width;
  const nameCol = mapping.instName !== undefined ? mapping.instName : width + 1;
  const out = rows.map((r) => (r ? r.slice() : []));
  for (const s of subtotals) {
    for (const i of s.rows) {
      if (out[i][symCol] == null || out[i][symCol] === '') out[i][symCol] = s.symbol;
      if (out[i][nameCol] == null || out[i][nameCol] === '') out[i][nameCol] = s.name || null;
    }
    out[s.row] = []; // שורת הסיכום אינה עובד/ת
  }
  return { rows: out, mapping: { ...mapping, instSymbol: symCol, instName: nameCol }, subtotals: subtotals.length };
}

/* קובץ "טבלה לכל מחלקה" (גבעת זאב 25.10): אין עמודת מחלקה — הגיליון בנוי מבלוקים:
   שורת-כותרת של הבלוק עם תא יחיד ("דו"ח עלות עבודה 7/26-7/26 - 09-גנים קיטנה החופש
   הגדול"), שורת כותרות העמודות (חוזרת בכל בלוק), שורות העובדים ושורת סה"כ. שם הבלוק
   הוא המחלקה של כל השורות שמתחתיו — בעמודה וירטואלית. הקידומת המשותפת לכל
   הכותרות ("דו"ח עלות עבודה 7/26-7/26 - ") נחתכת. מופעל רק כשאין עמודת מחלקה ממופה
   ושורת הכותרות חוזרת לפחות פעמיים */
function applySectionTitles(rows, headerIdx, mapping) {
  if (mapping.dept !== undefined || headerIdx < 0) return { rows, mapping };
  const sigOf = (r) => (r || []).map(norm).filter(Boolean).join('|');
  const sig = sigOf(rows[headerIdx]);
  if (!sig) return { rows, mapping };
  const headerRows = [];
  rows.forEach((r, i) => { if (i >= headerIdx && sigOf(r) === sig) headerRows.push(i); });
  if (headerRows.length < 2) return { rows, mapping };
  // כותרת הבלוק: השורה הלא-ריקה הקרובה מעל שורת הכותרות (עד 4 שורות), ובה תא טקסט יחיד
  const titleFor = (h) => {
    for (let i = h - 1; i >= Math.max(0, h - 4); i--) {
      const cells = (rows[i] || []).filter((c) => c != null && String(c).trim() !== '');
      if (!cells.length) continue;
      return cells.length === 1 && /[א-ת]/.test(String(cells[0])) ? norm(cells[0]) : null;
    }
    return null;
  };
  const titles = headerRows.map(titleFor);
  const found = titles.filter(Boolean);
  if (found.length < 2) return { rows, mapping };
  // קידומת משותפת — נחתכת עד המפריד האחרון שבתוכה (" - " / ": ")
  let prefix = found[0];
  for (const t of found) while (prefix && !t.startsWith(prefix)) prefix = prefix.slice(0, -1);
  const sep = Math.max(prefix.lastIndexOf(' - '), prefix.lastIndexOf(' – '), prefix.lastIndexOf(': '));
  prefix = sep >= 0 ? prefix.slice(0, sep + 3).replace(/\s+$/, ' ') : '';
  const clean = (t) => (t && prefix && t.startsWith(prefix) && t.length > prefix.length ? t.slice(prefix.length).trim() : t);
  const width = Math.max(...rows.map((r) => (r || []).length));
  const deptCol = width;
  const out = rows.map((r) => (r ? r.slice() : []));
  headerRows.forEach((h, k) => {
    const title = clean(titles[k]);
    if (!title) return;
    const end = k + 1 < headerRows.length ? headerRows[k + 1] : rows.length;
    // שורות סה"כ וכותרת-הבלוק-הבא מסומנות גם הן — הנרמול מדלג עליהן (אין ת.ז)
    for (let i = h + 1; i < end; i++) {
      if (!out[i].some((c) => c != null && c !== '')) continue;
      out[i][deptCol] = title;
    }
  });
  return { rows: out, mapping: { ...mapping, dept: deptCol }, sections: found.length };
}

function parseCostFile(buf, learned = {}) {
  const sheets = readWorkbookSheets(buf);
  let detected = sheets.map((s) => ({ ...s, det: inferMissingColumns(s.rows, detectStructure(s.rows, learned)) }));
  let chosen = detected.filter((s) => isPayrollSheet(s.det));
  // רשת ביטחון (קריית מוצקין 13.10): כותרות שסומנו "ללא שימוש" בקובץ קודם
  // (תעודת זהות / ברוטו / עלות / שעות) חסמו קובץ חדש במבנה רגיל — "לא זוהו
  // שורות שכר". כשאף לשונית לא זוהתה, מנסים שוב בלי סימוני ה"ללא שימוש"
  if (!chosen.length && Object.values(learned).some((v) => v === 'none')) {
    const relaxed = Object.fromEntries(Object.entries(learned).filter(([, v]) => v !== 'none'));
    detected = sheets.map((s) => ({ ...s, det: inferMissingColumns(s.rows, detectStructure(s.rows, relaxed)) }));
    chosen = detected.filter((s) => isPayrollSheet(s.det));
  }
  // כשיש בקובץ גם לשוניות מלאות (ת"ז + שעות) וגם לשונית-מקור חלקית שמשכפלת
  // את אותם עובדים בלי שעות (כמו "דוח תמחיר מפוצל" של יבנה) — הלשוניות
  // המלאות הן שהוכנו לחופש הגדול; קליטת שתיהן תכפיל את העלויות
  const complete = chosen.filter((s) => s.det.mapping.id !== undefined && s.det.mapping.hours !== undefined);
  if (complete.length && complete.length < chosen.length) chosen = complete;
  if (chosen.length === 0 && detected.length) {
    chosen = [detected.reduce((a, b) => (b.rows.length > a.rows.length ? b : a))];
  }
  const records = [];
  const sheetsUsed = [];
  let software = null;
  chosen.forEach((s) => {
    if (s.det.rowIdx < 0) return;
    sheetsUsed.push(s.sheetName);
    if (!software && s.det.software && !s.det.software.startsWith('מבנה לא מוכר')) software = s.det.software;
    // בלוקים לפי מוסד עם שורת סיכום (גדרה) — הסמל ושם המוסד מהסיכום לכל עובדי הבלוק
    // טבלה לכל מחלקה (גבעת זאב) — שם הבלוק הוא המחלקה כשאין עמודת מחלקה
    const sec = applySectionTitles(s.rows, s.det.rowIdx, s.det.mapping);
    const blk = applyBlockSubtotals(sec.rows, s.det.rowIdx, sec.mapping);
    const recs = normalizeRows(blk.rows, s.det.rowIdx, blk.mapping, s.sheetName);
    // "שיוך לדוח" שנכתב בקובץ מצטרף למחלקה כתגית — ניתוב נפרד לכל תת-קבוצה
    // (רכז/ת שחלקם בבתי ספר וחלקם בגנים הרחבה), ושורה בלי שיוך נשארת על שם הבלוק
    recs.forEach((r) => { if (r.reportHint) r.dept = `${r.dept} [${r.reportHint}]`; });
    // כשעמודת העלות שמופתה היא כבר פר-תקופה ("עבור 15 יום") — היא אינה
    // כוללת את ההרחבה ואין לחסר ממנה (כלל רעות 16.9: "רק העמודות של
    // 15 יום והרחבה"); כשהיא סה"כ כללי — ההרחבה מחוסרת ממנה כמו קודם
    const costHeader = s.det.mapping.cost !== undefined ? norm((s.rows[s.det.rowIdx] || [])[s.det.mapping.cost]) : '';
    const periodCost = /עבור|15 יום|15 ימים|מחזור א/.test(costHeader);
    // עמודת השעות שמופתה היא של תקופת הבסיס בלבד ("שעות 1-21.7 (רגיל)") —
    // אז הסה"כ = בסיס + הרחבה; אחרת ("שעות עבודה") היא סה"כ שכולל את ההרחבה
    const hoursHeader = s.det.mapping.hours !== undefined ? norm((s.rows[s.det.rowIdx] || [])[s.det.mapping.hours]) : '';
    const periodHours = /רגיל|1-21|15 יום|15 ימים|מחזור א/.test(hoursHeader);
    recs.forEach((r) => { r._periodCost = periodCost; r._periodHours = periodHours; r._sheet = String(s.sheetName || '').trim(); });
    records.push(...recs);
  });
  // לשוניות לתקופות (קדימה 13.10: "גנים 15 יום" / "גנים הרחבה"): אותה מחלקה
  // מופיעה בשתי לשוניות — שם הלשונית מצורף למחלקה ("103 - קדימה [גנים הרחבה]")
  // כדי שכל תקופה תנותב לדוח שלה; בלי זה שתי התקופות מתאחדות לשורה אחת
  if (sheetsUsed.length > 1) {
    const deptSheets = new Map();
    for (const r of records) { const k = norm(r.dept); if (!deptSheets.has(k)) deptSheets.set(k, new Set()); deptSheets.get(k).add(r._sheet); }
    if ([...deptSheets.values()].some((x) => x.size > 1)) {
      for (const r of records) r.dept = `${r.dept ? `${r.dept} ` : ''}[${r._sheet}]`;
    }
  }
  const aggregated = aggregateComponents(records);
  // פיצול תקופות (כלל רעות 16.9): שורה עם עמודת "עבור X ימים" מתפצלת לשתי
  // תקופות. ההרחבה = סכום העמודה + "הרחבה שעות" כשמופתה; 15 הימים = עמודת
  // העלות (פר-תקופה) או היתרה מהסה"כ (קובץ עם עלות כוללת). הברוטו מתחלק
  // יחסית לעלות. חלק ההרחבה מקבל מחלקה "<מחלקה> — הרחבה" לניתוב נפרד.
  const split = [];
  const part = (x, f) => (x == null ? null : Math.round(x * f * 100) / 100);
  for (const r of aggregated) {
    const ext = Number(r.extCost) || 0;
    // פיצול לפי שעות בלבד (אפרת, כלל רעות 5.10): עלות אחת לעובד + עמודת
    // "שעות הרחבה" בלי עמודת עלות להרחבה — העלות והברוטו מתחלקים לפי יחס
    // השעות (אותה עלות לשעה בשתי התקופות)
    if (!(ext > 0) && Number(r.extHours) > 0) {
      const extH = Number(r.extHours);
      const baseH = r._periodHours ? (Number(r.hours) || 0) : Math.max(0, (Number(r.hours) || 0) - extH);
      const totalH = baseH + extH;
      const shareH = totalH > 0 ? extH / totalH : 1;
      if (baseH > 0) split.push({ ...r, cost: part(r.cost, 1 - shareH), gross: part(r.gross, 1 - shareH), hours: part(baseH, 1) });
      split.push({ ...r, dept: `${r.dept} — הרחבה`, cost: part(r.cost, shareH), gross: part(r.gross, shareH), hours: part(extH, 1) });
      continue;
    }
    if (!(ext > 0)) { split.push(r); continue; }
    const baseCost = r._periodCost ? (r.cost || 0) : Math.max(0, (r.cost || 0) - ext);
    const total = baseCost + ext;
    const shareExt = total > 0 ? ext / total : 1;
    let baseHours, extHours;
    if (r._periodCost) {
      baseHours = r.hours; // עמודת השעות ממופה לשעות 15 הימים
      extHours = r.extHours != null ? r.extHours
        : (baseCost > 0 && r.hours > 0 ? part(ext / (baseCost / r.hours), 1) : null);
    } else {
      baseHours = part(r.hours, 1 - shareExt);
      extHours = r.extHours != null ? r.extHours : part(r.hours, shareExt);
    }
    if (baseCost > 0 || (baseHours || 0) > 0) {
      split.push({ ...r, cost: part(baseCost, 1), gross: part(r.gross, 1 - shareExt), hours: baseHours });
    }
    split.push({ ...r, dept: `${r.dept} — הרחבה`, cost: part(ext, 1), gross: part(r.gross, shareExt), hours: extHours });
  }
  return { software: software || 'מבנה לא מוכר', sheetsUsed, records: split };
}

module.exports = {
  FIELD_DEFS, SOFTWARE_SIGNATURES, norm, isValidIsraeliId,
  detectStructure, inferMissingColumns, normalizeRows, aggregateComponents, runChecks,
  readWorkbookSheets, parseCostFile, EMPLOYER_FACTOR, HOURS_CAP, COST_MARKUP_LIMIT, GROSS_BUMP_LIMIT, recognizedRowCost, effectiveGross, rowVatFactor,
};

/* מכתב ללקוח על מכתב הזכאות של משרד החינוך — קובץ Word (docx) שניתן לעריכה.
   נבנה ישירות כ-OOXML עם jszip (בלי ספרייה נוספת); כל הפסקאות והטבלאות מימין לשמאל. */
const JSZip = require('jszip');
const path = require('path');
const fs = require('fs');

/* לוגו המשרד (גוטליב את ביטון, כתום-אפור) — מוטמע בראש המכתב */
const LOGO_PATH = path.join(__dirname, '..', 'assets', 'gebm-logo.png');
const LOGO_PX = { w: 548, h: 620 };
const LOGO_CM = 2.4; // גובה הלוגו בס"מ
function logoDrawing() {
  const cy = Math.round(LOGO_CM * 360000), cx = Math.round(cy * LOGO_PX.w / LOGO_PX.h);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="לוגו"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (n) => (n == null || Number.isNaN(Number(n)) ? '—' : Math.round(Number(n)).toLocaleString('he-IL'));
const nis = (n) => (n == null ? '—' : `₪${fmt(n)}`);
const heDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric' });
};
const FONT = 'Arial';

/* ריצת טקסט: { text, bold, color, size(half-points), italic } */
function run(r) {
  const t = typeof r === 'string' ? { text: r } : r;
  const props = [`<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>`];
  if (t.bold) props.push('<w:b/><w:bCs/>');
  if (t.italic) props.push('<w:i/><w:iCs/>');
  if (t.color) props.push(`<w:color w:val="${t.color}"/>`);
  props.push(`<w:sz w:val="${t.size || 22}"/><w:szCs w:val="${t.size || 22}"/>`);
  props.push('<w:rtl/>');
  return `<w:r><w:rPr>${props.join('')}</w:rPr><w:t xml:space="preserve">${esc(t.text)}</w:t></w:r>`;
}

/* פסקה: runs = מחרוזת / ריצה / מערך ריצות. opts: align (right|center|left|both), after (twips), before, shade (צבע רקע), bullet */
function para(runs, opts = {}) {
  const list = Array.isArray(runs) ? runs : [runs];
  // סדר האלמנטים ב-pPr מחייב לפי הסכמה (numPr, pBdr, shd, bidi, spacing, jc) — אחרת Word מתעלם מ-bidi והמכתב יוצא משמאל לימין
  const pp = [];
  if (opts.bullet) pp.push('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>');
  if (opts.border) pp.push('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="E07B1A"/></w:pBdr>');
  if (opts.shade) pp.push(`<w:shd w:val="clear" w:color="auto" w:fill="${opts.shade}"/>`);
  pp.push('<w:bidi/>');
  pp.push(`<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 120}" w:line="276" w:lineRule="auto"/>`);
  // בפסקה bidi Word הופך את המשמעות: jc=left = צמוד לימין (ההתחלה), jc=right = צמוד לשמאל — נבדק מול Word עצמו
  const jc = { right: 'left', left: 'right', center: 'center', both: 'both' }[opts.align || 'right'] || 'left';
  pp.push(`<w:jc w:val="${jc}"/>`);
  return `<w:p><w:pPr>${pp.join('')}</w:pPr>${list.map(run).join('')}</w:p>`;
}

/* טבלה: rows = [{ cells: [{ text|runs, bold, shade, align, span }], header, total }], widths (twips, מימין לשמאל) */
function table(rows, widths) {
  const total = widths.reduce((a, b) => a + b, 0);
  const grid = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
  const border = (c) => `<w:${c} w:val="single" w:sz="4" w:space="0" w:color="C9C3BF"/>`;
  const tbl = `<w:tblPr><w:bidiVisual/><w:tblW w:w="${total}" w:type="dxa"/><w:jc w:val="right"/>
    <w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/>
    <w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>`;
  const trs = rows.map((r) => {
    let i = 0;
    const tcs = r.cells.map((c) => {
      const span = c.span || 1;
      const w = widths.slice(i, i + span).reduce((a, b) => a + b, 0); i += span;
      const shade = c.shade || (r.header ? 'EDEAE8' : r.total ? 'F5F3F1' : null);
      const tcPr = `<w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}<w:vAlign w:val="center"/></w:tcPr>`;
      const runs = c.runs || [{ text: c.text ?? '', bold: c.bold || r.header || r.total, color: c.color, size: c.size || (r.header ? 15 : 16) }];
      return `<w:tc>${tcPr}${para(runs, { align: c.align || 'right', after: 0 })}</w:tc>`;
    });
    return `<w:tr>${r.header ? '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>'}${tcs.join('')}</w:tr>`;
  });
  return `<w:tbl>${tbl}<w:tblGrid>${grid}</w:tblGrid>${trs.join('')}</w:tbl>`;
}

const pctText = (pct) => (pct == null ? '' : `${pct > 0 ? '+' : ''}${Math.round(pct * 10) / 10}%`);

/* נייר מכתבים ב-Word: שורה אחת — לוגו מימין, שם המשרד ותאריך משמאל (טבלה בלי גבולות), ומתחת קו כתום */
function docxLetterhead(today) {
  const parts = [];
  const hasLogo = fs.existsSync(LOGO_PATH);
  const noBorders = '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((c) => `<w:${c} w:val="nil"/>`).join('') + '</w:tblBorders>';
  const cell = (w, inner) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${inner}</w:tc>`;
  const PAGE_W = 10106; // רוחב השורה בעמוד לאורך עם שוליים של 900
  const rightCell = hasLogo
    ? cell(2600, `<w:p><w:pPr><w:bidi/><w:spacing w:before="0" w:after="0"/><w:jc w:val="left"/></w:pPr>${logoDrawing()}</w:p>`)
    : cell(2600, para([{ text: 'גוטליב את ביטון, רו"ח', bold: true, size: 24, color: '4A4440' }], { after: 0 }));
  const leftCell = cell(PAGE_W - 2600, para([
    { text: hasLogo ? 'גוטליב את ביטון, רו"ח' : '', bold: true, size: 20, color: '4A4440' },
    { text: hasLogo ? '   ·   ' : '', size: 20, color: '667085' },
    { text: today, size: 20, color: '667085' },
  ], { align: 'left', after: 0 }));
  parts.push(`<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w="${PAGE_W}" w:type="dxa"/><w:jc w:val="right"/>${noBorders}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="2600"/><w:gridCol w:w="${PAGE_W - 2600}"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>${rightCell}${leftCell}</w:tr></w:tbl>`);
  parts.push(para([{ text: '', size: 8 }], { border: true, after: 240 }));
  return parts.join('');
}
const DOCX = { para, table, letterhead: docxLetterhead };

/* ---------- גוף המכתב ----------
   במבנה שרעות הכינה בשנה שעברה (אפרת תשפ"ה): טבלה לכל פרויקט — צפוי, לפי מכתב, אבטחה, סייעות רשות,
   סייעות רפואיות, תקורה, הפרש, תשלום למפעיל — בלי הפירוט המלא של המכתב. */
function buildBody(client, L, uncovered, R = DOCX) {
  const today = new Date().toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric' });
  const who = L.authority && client.name && !client.name.includes(L.authority) ? `${client.name} — ${L.authority}` : client.name;
  const n0 = (v) => Number(v) || 0;
  const parts = [];
  parts.push(R.letterhead(today));
  parts.push(R.para([{ text: 'לכבוד: ', bold: true }, { text: who || '' }], { after: 60 }));
  parts.push(R.para([{ text: 'הנדון: ', bold: true }, { text: `תוכנית החופש הגדול — מכתב הזכאות של משרד החינוך${L.authority ? ` — ${L.authority}` : ''}`, bold: true }], { after: 200 }));
  parts.push(R.para('שלום רב,'));
  parts.push(R.para(`${L.letterDate ? `בתאריך ${heDate(L.letterDate)} ` : ''}התקבל מכתב הזכאות של משרד החינוך${L.authority ? ` לרשות ${L.authority}` : ''}${L.submittedAt ? `, בעקבות דוחות הביצוע שהוגשו בתאריך ${heDate(L.submittedAt)}` : ''}. להלן הסכומים שאושרו למוסדות שבהפעלתכם מול התקצוב שצפינו, והסכום לתשלום למפעיל:`));

  const H = ['מעמד', 'שם מסגרת', 'סמל', 'תקצוב שצפוי להתקבל', 'התקבל לפי מכתב זכאות', 'אבטחה', 'סייעות רשות', 'סייעות רפואיות', 'תקורה', 'הפרש בין צפי למכתב', 'תשלום למפעיל', 'הסבר לפער'];
  const W = [600, 1150, 720, 900, 900, 640, 820, 640, 820, 880, 900, 1130]; // 10,100 twips — רוחב העמוד לאורך בשוליים של 900
  // בטבלה — הסבר קצר (בלי פירוט הסלים); הפירוט המלא ברשימת ההערות
  // ההסבר בטבלה (אין יותר רשימת הערות בסוף): מלא אך קצר — בלי סוגריים של הבקרה, פירוט הסלים נשאר
  const shortWhy = (w) => String(w || '')
    .replace(/ \(בבקרה[^)]*\)/g, '')
    .replace(/^הדוח של (.+?) \((\d+) ילדים\) לא נכלל במכתב: המשרד הכיר ב-(\d+) ילדים — כמו בדוח של (.+?) בלבד \((\d+)\)\..*$/s, 'הדוח שלכם ($2 ילדים) לא נכלל במכתב — המשרד הכיר רק בדוח של $4 ($3 ילדים); יש לפנות לרשות ולהגיש ערעור')
    .replace(/בקרת שטח: לתקצוב (\d+) ילדים מתוך (\d+) שדווחו/g, 'בקרת שטח: $1 מתוך $2 ילדים')
    .replace(/הוצאות מעל התקציב הנורמטיבי שלא הוכרו \(₪([\d,]+)\): /g, 'הוצאות מעל הנורמטיבי שלא הוכרו ₪$1: ');
  const grand = { ours: 0, ministry: 0, security: 0, authAides: 0, medAides: 0, overhead: 0, diff: 0, pay: 0 };
  const findings = [];
  for (const rep of L.reports || []) {
    parts.push(R.para({ text: rep.label, bold: true, size: 22, color: 'D9731A' }, { before: 160, after: 60 }));
    const rows = [{ header: true, cells: H.map((t, i) => ({ text: t, align: i < 3 ? 'right' : 'left' })) }];
    const t = { ours: 0, ministry: 0, security: 0, authAides: 0, medAides: 0, overhead: 0, diff: 0, pay: 0 };
    for (const r of rep.rows || []) {
      // תשלום למפעיל = לפי המכתב פחות הוצאות הרשות (אבטחה, סייעות רשות) — כמו בקובץ של רעות
      // גנים עם כמה מפעילים: המכתב מרכז את כל גני הרשות — חלק הלקוח לפי משקלו בצפי (אומדן, מסומן *)
      // גנים עם כמה מפעילים: התקבל הכל — כל מפעיל מקבל את הצפי שלו; הוכר פחות — הפחתה יחסית (מחושב בראוט)
      const me = r.operators ? r.operators.find((o) => o.client === client.name) : null;
      const own = r.operators ? (me?.ours ?? null) : r.ours;
      const ministryOwn = r.ministry == null ? null : r.operators ? (me?.ministry ?? null) : n0(r.ministry);
      const whyOwn = me && me.why != null ? me.why : r.why;
      // גנים עם כמה מפעילים: גם הוצאות הרשות והתקורה במכתב הן לכל הרשות — חלק הלקוח לפי משקלו בסכום המכתב
      const share = r.operators && n0(r.ministry) > 0 && ministryOwn != null ? ministryOwn / n0(r.ministry) : 1;
      const sec = n0(r.security) * share, aAides = n0(r.authorityAides) * share, mAides = n0(r.ministryAides) * share, ovh = n0(r.overhead) * share;
      const pay = ministryOwn == null ? null : ministryOwn - sec - aAides;
      const diff = own != null && ministryOwn != null ? n0(own) - ministryOwn : null; // צפי פחות מכתב (שלילי = קיבלנו יותר)
      t.ours += n0(own); t.ministry += n0(ministryOwn); t.security += sec; t.authAides += aAides; t.medAides += mAides; t.overhead += ovh; t.diff += n0(diff); t.pay += n0(pay);
      const color = diff == null || Math.abs(diff) < 1 ? undefined : diff > 0 ? 'B42318' : '1F7A4D';
      rows.push({ cells: [
        { text: r.statusType || '' },
        { runs: [{ text: r.name || '—', size: 16 }, ] },
        { text: r.symbol || '' },
        { text: nis(own), align: 'left' }, { text: nis(ministryOwn), align: 'left' },
        { text: sec ? nis(sec) : '', align: 'left' }, { text: aAides ? nis(aAides) : '', align: 'left' },
        { text: mAides ? nis(mAides) : '', align: 'left' }, { text: ovh ? nis(ovh) : '', align: 'left' },
        { text: diff == null ? '—' : Math.abs(diff) < 1 ? '-' : nis(diff), align: 'left', color, bold: !!r.significant },
        { text: pay == null ? '—' : nis(pay), align: 'left', bold: true },
        { runs: [{ text: diff != null && diff > 1 ? shortWhy(whyOwn) : '', size: 14, color: '475467' }] },
      ] });
      if ((r.significant || (me && me.why)) && diff > 0) findings.push({ rep, r: { ...r, ours: own, ministry: ministryOwn, why: whyOwn }, diff });
    }
    for (const n of rep.notInLetter || []) rows.push({ cells: [{ text: '' }, { text: n.name || '—' }, { text: n.symbol || '' }, { text: nis(n.ours), align: 'left' }, { text: 'לא במכתב', align: 'left', color: 'B42318' }, { text: '' }, { text: '' }, { text: '' }, { text: '' }, { text: '' }, { text: '' }, { text: '' }] });
    rows.push({ total: true, cells: [{ text: 'סה"כ', span: 3 }, { text: nis(t.ours), align: 'left' }, { text: nis(t.ministry), align: 'left' }, { text: t.security ? nis(t.security) : '', align: 'left' }, { text: t.authAides ? nis(t.authAides) : '', align: 'left' }, { text: t.medAides ? nis(t.medAides) : '', align: 'left' }, { text: t.overhead ? nis(t.overhead) : '', align: 'left' }, { text: Math.abs(t.diff) < 2 ? '-' : nis(t.diff), align: 'left', color: t.diff > 0 ? 'B42318' : t.diff < -1 ? '1F7A4D' : undefined }, { text: nis(t.pay), align: 'left' }, { text: '' }] });
    parts.push(R.table(rows, W));
    for (const k of Object.keys(grand)) grand[k] += t[k];
  }
  if ((L.reports || []).length > 1) {
    parts.push(R.para({ text: 'סה"כ לכל הפרויקטים', bold: true, size: 22, color: 'D9731A' }, { before: 160, after: 60 }));
    parts.push(R.table([
      { header: true, cells: [{ text: 'תקצוב שצפוי להתקבל', align: 'left' }, { text: 'התקבל לפי מכתב זכאות', align: 'left' }, { text: 'הוצאות הרשות (אבטחה + סייעות)', align: 'left' }, { text: 'הפרש בין צפי למכתב', align: 'left' }, { text: 'תשלום למפעיל', align: 'left' }] },
      { total: true, cells: [{ text: nis(grand.ours), align: 'left' }, { text: nis(grand.ministry), align: 'left' }, { text: nis(grand.security + grand.authAides), align: 'left' }, { text: Math.abs(grand.diff) < 2 ? '-' : nis(grand.diff), align: 'left', color: grand.diff > 0 ? 'B42318' : grand.diff < -1 ? '1F7A4D' : undefined }, { text: nis(grand.pay), align: 'left' }] },
    ], [1900, 1900, 2000, 1800, 1760]));
  }
  parts.push(R.para({ text: '"תקצוב שצפוי להתקבל" — לפי דוח הביצוע שהגשנו; "התקבל לפי מכתב זכאות" — הסכום שאישר המשרד; "אבטחה" ו"סייעות רשות" — הוצאות שהרשות משלמת ישירות ומנכה מההעברה; "תקורה" — תקורת הניהול והתפעול הכלולה בסכום; "תשלום למפעיל" — הסכום שהרשות אמורה להעביר למפעיל (לפי המכתב בניכוי הוצאות הרשות).', size: 17, color: '667085' }, { before: 100, after: 160 }));
  if (uncovered && uncovered.length) parts.push(R.para({ text: `פרויקטים שאינם מופיעים במכתב: ${uncovered.map((u) => u.label).join('; ')}.`, size: 18, color: '667085' }));

  // הערות קצרות — רק פערים מהותיים לחובת הלקוח
  // ההסברים כבר בעמודת "הסבר לפער" בטבלה (רעות 20.12) — בסוף רק מועד הערעור
  // מית"ר (רעות 20.12.2026): האם הכסף שבמכתב אכן הועבר — לפי המשיכה האחרונה מאתר התשלומים של המשרד
  const m = L.mitar && L.mitar.mitar;
  if (m) {
    const hist = !!L.mitar.history;
    const exp = n0(hist ? L.mitar.basis : (L.mitar.letter && L.mitar.letter.expected));
    const tol = Math.max(500, exp * 0.01);
    // סכום שמופיע במית"ר = הועבר לרשות (רעות 20.12.2026)
    const due = m.total.due;
    const status = due <= 0 ? 'ההעברה לרשות טרם מופיעה במית"ר; נבדוק שוב במהדורה הבאה.'
      : Math.abs(due - exp) <= tol ? 'הסכום שבמכתב הועבר לרשות במלואו.'
      : due > exp ? `הסכום שהועבר גבוה מהמכתב ב-${nis(due - exp)}.`
      : `הסכום שהועבר נמוך מהמכתב ב-${nis(exp - due)}; יש לברר מול הרשות והמשרד.`;
    parts.push(R.para([
      { text: 'בדיקה מול מית"ר (מערכת התשלומים של משרד החינוך)', bold: true },
      hist
        ? { text: `: מ-${L.mitar.fromMonth} ועד מהדורה ${m.edition || ''} הועברו לרשות ${m.name || ''} ${nis(due)} בגין קיץ ${L.mitar.year}${(m.months || []).length ? ` (${m.months.map((x) => `${x.payMonth}: ${nis(x.due)}`).join(', ')})` : ''}, לעומת ${nis(exp)} סך הזכאות לפי המכתב כולל מקדמה ותוספות. ${status}` }
        : { text: `, מהדורה ${m.edition || ''}: בנושאי החופש הגדול הועברו לרשות ${m.name || ''} ${nis(due)}, לעומת ${nis(exp)} השלמה לפי המכתב. ${status}` },
    ], { before: 120 }));
  }
  if (findings.length) parts.push(R.para(`${L.appealDeadline ? `ניתן להגיש ערעור למשרד החינוך עד ${heDate(L.appealDeadline)}. ` : ''}נשמח לסייע בבחינת ערעור ובאיסוף האסמכתאות.`, { before: 120 }));
  parts.push(R.para('עם קבלת ההעברה מהרשות נבצע התאמה בין הסכום שהתקבל לבין הסכום לתשלום למפעיל שלעיל.', { before: 120 }));
  parts.push(R.para('לשאלות והבהרות אנו עומדים לרשותכם.'));
  parts.push(R.para([{ text: 'בברכה,' }], { before: 240, after: 0 }));
  parts.push(R.para([{ text: 'גוטליב את ביטון, רו"ח', bold: true }]));
  return parts.join('');
}

/* ---------- אריזת ה-docx ---------- */
const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
</Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>
</Relationships>`;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="he-IL" w:bidi="he-IL"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:bidi/><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:bidi/></w:pPr><w:rPr><w:rtl/><w:lang w:val="he-IL" w:bidi="he-IL"/></w:rPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;
const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="right"/><w:pPr><w:bidi/><w:ind w:left="0" w:right="360" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/></w:rPr></w:lvl>
</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
</w:numbering>`;
const SETTINGS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="720"/><w:themeFontLang w:val="he-IL" w:bidi="he-IL"/></w:settings>`;

async function buildClientLetterDocx(client, letter, uncovered) {
  const body = buildBody(client, letter, uncovered);
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
<w:body>${body}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="900" w:bottom="1134" w:left="900" w:header="708" w:footer="708" w:gutter="0"/><w:bidi/><w:rtlGutter/></w:sectPr>
</w:body></w:document>`;
  const zip = new JSZip();
  zip.file('[Content_Types].xml', CONTENT_TYPES);
  zip.file('_rels/.rels', RELS);
  zip.file('word/_rels/document.xml.rels', DOC_RELS);
  zip.file('word/document.xml', document);
  zip.file('word/styles.xml', STYLES);
  zip.file('word/numbering.xml', NUMBERING);
  zip.file('word/settings.xml', SETTINGS);
  if (fs.existsSync(LOGO_PATH)) zip.file('word/media/logo.png', fs.readFileSync(LOGO_PATH));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/* ---------- אותו מכתב כ-HTML (הורדת PDF דרך הדפסה מהדפדפן; גוף המייל) ---------- */
const PALETTE_BORDER = '#C9C3BF';
const hstyle = (o) => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}:${v}`).join(';');
function hrun(r) {
  const t = typeof r === 'string' ? { text: r } : r;
  if (!t.text) return '';
  return `<span style="${hstyle({ 'font-weight': t.bold ? 700 : null, 'font-style': t.italic ? 'italic' : null, color: t.color ? '#' + t.color : null, 'font-size': ((t.size || 22) / 2) + 'pt' })}">${esc(t.text)}</span>`;
}
function hpara(runs, opts = {}) {
  const list = (Array.isArray(runs) ? runs : [runs]).map(hrun).join('');
  const st = hstyle({ 'text-align': opts.align || 'right', 'margin-top': ((opts.before ?? 0) / 20) + 'pt', 'margin-bottom': ((opts.after ?? 120) / 20) + 'pt', 'border-bottom': opts.border ? '2px solid #E07B1A' : null, background: opts.shade ? '#' + opts.shade : null, 'padding-right': opts.bullet ? '14pt' : null });
  return `<p style="${st}">${opts.bullet ? '• ' : ''}${list || '&nbsp;'}</p>`;
}
function htable(rows, widths) {
  const total = widths.reduce((a, b) => a + b, 0);
  const cols = widths.map((w) => `<col style="width:${(w / total * 100).toFixed(2)}%">`).join('');
  const trs = rows.map((r) => {
    const tds = r.cells.map((c) => {
      const shade = c.shade || (r.header ? 'EDEAE8' : r.total ? 'F5F3F1' : null);
      const runs = c.runs || [{ text: c.text ?? '', bold: c.bold || r.header || r.total, color: c.color, size: c.size || (r.header ? 15 : 16) }];
      const st = hstyle({ border: '1px solid ' + PALETTE_BORDER, padding: '2pt 4pt', 'vertical-align': 'middle', 'text-align': c.align || 'right', background: shade ? '#' + shade : null, 'word-wrap': 'break-word' });
      return `<td${c.span > 1 ? ` colspan="${c.span}"` : ''} style="${st}">${runs.map(hrun).join('') || '&nbsp;'}</td>`;
    });
    return `<tr style="page-break-inside:avoid">${tds.join('')}</tr>`;
  });
  return `<table dir="rtl" style="border-collapse:collapse;width:100%;table-layout:fixed;margin-bottom:6pt"><colgroup>${cols}</colgroup>${trs.join('')}</table>`;
}
function hletterhead(today) {
  const logo = fs.existsSync(LOGO_PATH) ? `<img src="data:image/png;base64,${fs.readFileSync(LOGO_PATH).toString('base64')}" alt="גוטליב את ביטון" style="height:${LOGO_CM}cm">` : '';
  return `<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #E07B1A;padding-bottom:6pt;margin-bottom:12pt"><div>${logo}</div><div style="font-size:10pt;color:#667085"><span style="font-weight:700;color:#4A4440">גוטליב את ביטון, רו"ח</span>   ·   ${esc(today)}</div></div>`;
}
const HTML = { para: hpara, table: htable, letterhead: hletterhead };

/* opts.print — הדפסה אוטומטית בפתיחה (הדפדפן מציע "שמירה כ-PDF") */
function buildClientLetterHtml(client, letter, uncovered, opts = {}) {
  const body = buildBody(client, letter, uncovered, HTML);
  const title = `מכתב זכאות — ${client.name || ''}${letter.authority ? ' — ' + letter.authority : ''}`;
  return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>@page{size:A4;margin:14mm 12mm} html,body{background:#fff} body{font-family:Arial,Helvetica,sans-serif;font-size:11pt;color:#1F2937;margin:0 auto;padding:12mm;max-width:190mm;direction:rtl} p{line-height:1.38} @media print{body{padding:0;max-width:none}}</style></head>
<body>${body}${opts.print ? '<script>window.addEventListener("load",function(){setTimeout(function(){window.print()},400)})</script>' : ''}</body></html>`;
}

module.exports = { buildClientLetterDocx, buildClientLetterHtml };

/* מכתב ללקוח על מכתב הזכאות של משרד החינוך — קובץ Word (docx) שניתן לעריכה.
   נבנה ישירות כ-OOXML עם jszip (בלי ספרייה נוספת); כל הפסקאות והטבלאות מימין לשמאל. */
const JSZip = require('jszip');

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
  const pp = ['<w:bidi/>'];
  if (opts.bullet) pp.push('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>');
  pp.push(`<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 120}" w:line="276" w:lineRule="auto"/>`);
  if (opts.shade) pp.push(`<w:shd w:val="clear" w:color="auto" w:fill="${opts.shade}"/>`);
  if (opts.border) pp.push('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="1F6F78"/></w:pBdr>');
  pp.push(`<w:jc w:val="${opts.align || 'right'}"/>`);
  return `<w:p><w:pPr>${pp.join('')}</w:pPr>${list.map(run).join('')}</w:p>`;
}

/* טבלה: rows = [{ cells: [{ text|runs, bold, shade, align, span }], header, total }], widths (twips, מימין לשמאל) */
function table(rows, widths) {
  const total = widths.reduce((a, b) => a + b, 0);
  const grid = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
  const border = (c) => `<w:${c} w:val="single" w:sz="4" w:space="0" w:color="BFC7CC"/>`;
  const tbl = `<w:tblPr><w:bidiVisual/><w:tblW w:w="${total}" w:type="dxa"/><w:jc w:val="right"/>
    <w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders>
    <w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>`;
  const trs = rows.map((r) => {
    let i = 0;
    const tcs = r.cells.map((c) => {
      const span = c.span || 1;
      const w = widths.slice(i, i + span).reduce((a, b) => a + b, 0); i += span;
      const shade = c.shade || (r.header ? 'E3F1F2' : r.total ? 'F3F6F7' : null);
      const tcPr = `<w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}<w:vAlign w:val="center"/></w:tcPr>`;
      const runs = c.runs || [{ text: c.text ?? '', bold: c.bold || r.header || r.total, color: c.color, size: c.size || 20 }];
      return `<w:tc>${tcPr}${para(runs, { align: c.align || 'right', after: 0 })}</w:tc>`;
    });
    return `<w:tr>${r.header ? '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>'}${tcs.join('')}</w:tr>`;
  });
  return `<w:tbl>${tbl}<w:tblGrid>${grid}</w:tblGrid>${trs.join('')}</w:tbl>`;
}

const pctText = (pct) => (pct == null ? '' : `${pct > 0 ? '+' : ''}${Math.round(pct * 10) / 10}%`);

/* ---------- גוף המכתב ---------- */
function buildBody(client, L, uncovered) {
  const today = new Date().toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric' });
  const who = L.authority && client.name && !client.name.includes(L.authority) ? `${client.name} — ${L.authority}` : client.name;
  const tot = (L.summaries || []).find((s) => s.status === 'סה"כ')?.amounts;
  const perStatus = (L.summaries || []).filter((s) => s.status !== 'סה"כ' && !/· סה"כ$/.test(s.status));
  const sum = (k) => perStatus.reduce((s, x) => s + (x.amounts?.[k] || 0), 0);
  const final = tot?.final ?? L.totalEntitlement ?? sum('final');
  const advance = tot?.advance ?? sum('advance');
  const completion = tot?.completion ?? sum('completion');
  const extras = (L.extras || []).filter((e) => (e.final || 0) + (e.completion || 0) !== 0);

  const parts = [];
  // כותרת משרד
  parts.push(para([{ text: 'גוטליב את ביטון, רו"ח', bold: true, size: 24, color: '1F6F78' }, { text: `   ·   ${today}`, size: 20, color: '667085' }], { border: true, after: 240 }));
  parts.push(para([{ text: 'לכבוד: ', bold: true }, { text: who || '' }], { after: 60 }));
  parts.push(para([{ text: 'הנדון: ', bold: true }, { text: `תוכנית החופש הגדול — בדיקת מכתב הזכאות של משרד החינוך${L.authority ? ` — ${L.authority}` : ''}`, bold: true }], { after: 200 }));
  parts.push(para('שלום רב,'));
  parts.push(para(`${L.letterDate ? `בתאריך ${heDate(L.letterDate)} ` : ''}התקבל מכתב הזכאות של משרד החינוך${L.authority ? ` לרשות ${L.authority}` : ''}${L.beneficiarySymbol ? ` (סמל מוטב ${L.beneficiarySymbol})` : ''}${L.submittedAt ? `, בעקבות דוחות הביצוע שהוגשו בתאריך ${heDate(L.submittedAt)}` : ''}. בדקנו את הסכומים שאושרו במכתב לכל מוסד מול דוחות הביצוע שהגשנו, ולהלן תמצית הממצאים.`));

  // ריכוז הזכאות לרשות
  parts.push(para({ text: 'ריכוז הזכאות לרשות (לפי המכתב)', bold: true, size: 24, color: '1F6F78' }, { before: 160, after: 80 }));
  const sumRows = [
    { header: true, cells: [{ text: 'סעיף' }, { text: 'סכום', align: 'left' }] },
    { cells: [{ text: 'זכאות סופית לרשות' }, { text: nis(final), align: 'left', bold: true }] },
    { cells: [{ text: 'מקדמה ששולמה לרשות' }, { text: nis(advance), align: 'left' }] },
    { cells: [{ text: 'יתרה לתשלום לרשות (השלמת מקדמה)' }, { text: nis(completion), align: 'left', bold: true }] },
  ];
  for (const e of extras) sumRows.push({ cells: [{ text: `תוספת: ${e.label}` }, { text: nis(e.completion ?? e.final), align: 'left' }] });
  if (L.appealDeadline) sumRows.push({ cells: [{ text: 'מועד אחרון להגשת ערעור' }, { text: heDate(L.appealDeadline), align: 'left', bold: true, color: 'B42318' }] });
  parts.push(table(sumRows, [5200, 3000]));
  parts.push(para({ text: 'הסכומים לרשות כוללים את כל המפעילים ברשות; החלק של הלקוח נגזר מההשוואה המוסדית שלהלן.', size: 18, color: '667085' }, { before: 80, after: 200 }));

  // השוואה לכל פרויקט
  parts.push(para({ text: 'השוואה: אושר במשרד מול דוח הביצוע שהגשנו', bold: true, size: 24, color: '1F6F78' }, { before: 120, after: 80 }));
  const findings = [];
  for (const rep of L.reports || []) {
    parts.push(para({ text: rep.label, bold: true, size: 22 }, { before: 120, after: 60 }));
    const rows = [{ header: true, cells: [{ text: 'מוסד' }, { text: 'סמל' }, { text: 'דוח הביצוע שלנו', align: 'left' }, { text: 'אושר במשרד', align: 'left' }, { text: 'פער', align: 'left' }, { text: '%', align: 'left' }] }];
    for (const r of rep.rows || []) {
      const neg = r.diff != null && r.diff < 0;
      const color = r.diff == null ? undefined : neg ? 'B42318' : r.diff > 0 ? '1F7A4D' : undefined;
      rows.push({ cells: [
        { runs: [{ text: r.name || '—', size: 20 }, ...(r.note ? [{ text: ` — ${r.note}`, size: 18, color: 'B42318' }] : []), ...(r.operators ? [{ text: ` (כל המפעילים ברשות: ${r.operators.map((o) => `${o.client} ${nis(o.ours)}`).join(' + ')})`, size: 18, color: '667085' }] : [])] },
        { text: r.symbol || '' }, { text: nis(r.ours), align: 'left' }, { text: nis(r.ministry), align: 'left' },
        { text: r.diff == null ? '—' : nis(r.diff), align: 'left', color, bold: !!r.significant }, { text: pctText(r.pct), align: 'left', color },
      ] });
      if (r.significant || (r.ministry === 0 && r.ours > 0)) findings.push({ rep, r });
    }
    for (const n of rep.notInLetter || []) rows.push({ cells: [{ text: n.name || '—' }, { text: n.symbol || '' }, { text: nis(n.ours), align: 'left' }, { text: 'לא במכתב', align: 'left', color: 'B42318' }, { text: '—', align: 'left' }, { text: '', align: 'left' }] });
    const t = rep.totals || {};
    const tneg = t.diff != null && t.diff < 0;
    rows.push({ total: true, cells: [{ text: 'סה"כ', span: 2 }, { text: nis(t.ours), align: 'left' }, { text: nis(t.ministry), align: 'left' }, { text: t.diff == null ? '—' : nis(t.diff), align: 'left', color: tneg ? 'B42318' : t.diff > 0 ? '1F7A4D' : undefined }, { text: t.ours ? pctText((t.diff / t.ours) * 100) : '', align: 'left' }] });
    parts.push(table(rows, [3200, 900, 1450, 1450, 1300, 1000]));
  }
  if (L.unmatched && L.unmatched.length) {
    parts.push(para({ text: `במכתב מופיעים ${L.unmatched.length} מוסדות נוספים שאינם בדוחות של ${client.name} (מפעילים אחרים ברשות), בסך ${nis(L.unmatchedTotal)}.`, size: 18, color: '667085' }, { before: 100 }));
  }
  if (uncovered && uncovered.length) {
    parts.push(para({ text: `פרויקטים של ${client.name} שאינם מופיעים במכתב: ${uncovered.map((u) => u.label).join('; ')}.`, size: 18, color: '667085' }));
  }

  // ממצאים עיקריים
  parts.push(para({ text: 'ממצאים עיקריים', bold: true, size: 24, color: '1F6F78' }, { before: 200, after: 80 }));
  if (!findings.length) parts.push(para('הסכומים שאושרו במכתב תואמים את דוחות הביצוע שהגשנו; לא נמצאו פערים מהותיים.'));
  const byRep = new Map();
  for (const f of findings) { if (!byRep.has(f.rep.label)) byRep.set(f.rep.label, []); byRep.get(f.rep.label).push(f.r); }
  for (const [label, rs] of byRep) {
    const neg = rs.filter((r) => r.diff < 0), pos = rs.filter((r) => r.diff > 0);
    if (neg.length) {
      const lost = neg.reduce((s, r) => s + Math.abs(r.diff), 0);
      const zero = neg.filter((r) => r.ministry === 0);
      parts.push(para([{ text: `${label}: `, bold: true }, { text: `המשרד אישר פחות מהמדווח בסך ${nis(lost)} ב${neg.length === 1 ? 'מוסד אחד' : `־${neg.length} מוסדות`}${zero.length ? ` (מתוכם ${zero.length === 1 ? 'מוסד אחד' : `${zero.length} מוסדות`} ללא זכאות כלל — ${zero.map((r) => `${r.name}${r.note ? ` — ${r.note}` : ''}`).join('; ')})` : ''}. ${neg.length === 1 ? `${neg[0].name}: דווח ${nis(neg[0].ours)}, אושר ${nis(neg[0].ministry)} (פחות ${Math.abs(Math.round(neg[0].pct * 10) / 10)}%).` : `הפער הגדול: ${neg.sort((a, b) => a.diff - b.diff)[0].name} — פחות ${nis(Math.abs(neg[0].diff))} (${Math.abs(Math.round(neg[0].pct * 10) / 10)}%).`}` }], { bullet: true }));
    }
    if (pos.length) {
      const gained = pos.reduce((s, r) => s + r.diff, 0);
      parts.push(para([{ text: `${label}: `, bold: true }, { text: `המשרד אישר יותר מהמדווח בסך ${nis(gained)} ב${pos.length === 1 ? 'מוסד אחד' : `־${pos.length} מוסדות`}.` }], { bullet: true }));
    }
  }

  // המשך טיפול
  parts.push(para({ text: 'המשך טיפול', bold: true, size: 24, color: '1F6F78' }, { before: 200, after: 80 }));
  const negTotal = findings.filter((f) => f.r.diff < 0).reduce((s, f) => s + Math.abs(f.r.diff), 0);
  if (negTotal > 0) {
    parts.push(para(`סך הפערים לחובת הלקוח: ${nis(negTotal)}. ${L.appealDeadline ? `ניתן להגיש ערעור למשרד החינוך עד ${heDate(L.appealDeadline)}. ` : ''}אנו ממליצים לבחון הגשת ערעור על הפריטים שלעיל, ונשמח לסייע בהכנתו ובאיסוף האסמכתאות הנדרשות.`, { bullet: true }));
  }
  parts.push(para('עם קבלת ההעברה מהרשות נבצע התאמה בין הסכום שהתקבל לבין הזכאות שאושרה במכתב.', { bullet: true }));
  parts.push(para('לשאלות והבהרות אנו עומדים לרשותכם.', { before: 120 }));
  parts.push(para([{ text: 'בברכה,' }], { before: 240, after: 0 }));
  parts.push(para([{ text: 'גוטליב את ביטון, רו"ח', bold: true }]));
  return parts.join('');
}

/* ---------- אריזת ה-docx ---------- */
const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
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
</Relationships>`;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="he-IL" w:bidi="he-IL"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:bidi/><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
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
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<w:body>${body}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/><w:bidi/></w:sectPr>
</w:body></w:document>`;
  const zip = new JSZip();
  zip.file('[Content_Types].xml', CONTENT_TYPES);
  zip.file('_rels/.rels', RELS);
  zip.file('word/_rels/document.xml.rels', DOC_RELS);
  zip.file('word/document.xml', document);
  zip.file('word/styles.xml', STYLES);
  zip.file('word/numbering.xml', NUMBERING);
  zip.file('word/settings.xml', SETTINGS);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { buildClientLetterDocx };

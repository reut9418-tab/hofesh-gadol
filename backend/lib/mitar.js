'use strict';
/*
 * מית"ר — אתר התשלומים הציבורי של משרד החינוך (apps.education.gov.il/mtrnet).
 * משיכת "ריכוז תשלומים" למוטב לפי סמל מוטב (הסמל שמופיע במכתב הזכאות).
 * האתר הוא ASP.NET WebForms: בוחרים מוטב בטופס (session), ואז דף ריכוז התשלומים.
 * רעות 20.12.2026: לבדוק מול מכתב הזכאות אם הכסף אכן הגיע.
 */
const BASE = 'https://apps.education.gov.il/MtrNet/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) hofesh-gadol-reports/1.0';

// נושאי הקיץ במית"ר (קודי נושא) — ברירת מחדל; כל נושא שבשמו "קיץ"/"חופש" נכלל גם כן
const SUMMER_CODES = new Set(['598', '599', '600', '671', '681']);

function cookieJar() {
  const jar = new Map();
  return {
    absorb(res) {
      const set = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
      for (const c of set) { const [kv] = c.split(';'); const i = kv.indexOf('='); if (i > 0) jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); }
    },
    header() { return [...jar].map(([k, v]) => `${k}=${v}`).join('; '); },
  };
}

const attr = (html, id) => { const m = html.match(new RegExp(`id="${id}"[^>]*value="([^"]*)"`)); return m ? m[1] : ''; };
const decode = (s) => String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/<[^>]+>/g, '').trim();
const num = (s) => { const t = decode(s).replace(/,/g, ''); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null; };

async function fetchMitar(beneficiary, { fetchImpl = fetch, timeoutMs = 30000, fromMonth = null } = {}) {
  const code = String(beneficiary || '').replace(/\D/g, '');
  if (!code) throw new Error('חסר סמל מוטב');
  const jar = cookieJar();
  const go = async (url, opts = {}) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { ...opts, redirect: 'manual', signal: ctl.signal, headers: { 'User-Agent': UA, Cookie: jar.header(), ...(opts.headers || {}) } });
      jar.absorb(res);
      return res;
    } finally { clearTimeout(t); }
  };
  const form = (fields) => new URLSearchParams(fields).toString();
  const post = async (url, fields, referer) => go(url, { method: 'POST', body: form(fields), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: referer || url } });
  const follow = async (res, referer) => { // 302 אחרי postback
    let r = res, n = 0;
    while ((r.status === 301 || r.status === 302 || r.status === 303) && n++ < 4) r = await go(new URL(r.headers.get('location'), BASE).href, { headers: { Referer: referer } });
    return r;
  };

  // 1) דף הבית — עוגיית session + viewstate
  const home = BASE + 'home.aspx';
  let res = await follow(await go(home));
  let html = await res.text();
  const hidden = (h) => ({ __EVENTTARGET: '', __EVENTARGUMENT: '', __LASTFOCUS: '', __VIEWSTATE: attr(h, '__VIEWSTATE'), __VIEWSTATEGENERATOR: attr(h, '__VIEWSTATEGENERATOR'), __PREVIOUSPAGE: attr(h, '__PREVIOUSPAGE'), __EVENTVALIDATION: attr(h, '__EVENTVALIDATION'), 'ctl00$cpe1_ClientState': 'true' });
  // 2) חיפוש מוטב לפי סמל
  res = await follow(await post(home, { ...hidden(html), 'ctl00$Main$rbtnMtv': '1', 'ctl00$Main$rblInp': '1', 'ctl00$Main$inpSml': code, 'ctl00$Main$inpShem': '', 'ctl00$Main$btnOK': 'חפש' }, home), home);
  html = await res.text();
  const row = html.match(new RegExp(`RowClick\\(event,&#39;([^&]+)&#39;\\)"[^>]*>\\s*<td[^>]*>\\s*${code}\\s*</td>\\s*<td[^>]*>([^<]*)</td>`));
  if (!row) {
    // אבחון: מה אתר המשרד החזיר לשרת (ייתכן שהוא חוסם כתובות מחו"ל או מחזיר דף אחר)
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '';
    const hint = res.status !== 200 ? `HTTP ${res.status}` : html.includes('gvMtvList') ? 'טבלת מוטבים ריקה' : `דף לא צפוי (${html.length} תווים${title ? ', כותרת: ' + title.trim() : ''})`;
    console.warn('[mitar] no row for', code, hint, html.slice(0, 300).replace(/\s+/g, ' '));
    throw new Error(`סמל מוטב ${code} לא נמצא במית"ר — ${hint}`);
  }
  const name = decode(row[2]);
  // 3) בחירת השורה (postback) — קובע את המוטב ב-session
  res = await follow(await post(home, { ...hidden(html), __EVENTTARGET: row[1], 'ctl00$Main$rbtnMtv': '1', 'ctl00$Main$rblInp': '1', 'ctl00$Main$inpSml': code, 'ctl00$Main$inpShem': '' }, home), home);
  await res.text();
  // 4) ריכוז תשלומים — המהדורה הנוכחית (דף) או היסטוריה חודשית (קבצי ZIP, רעות 22.12.2026: "מיוני 26")
  if (fromMonth) {
    const dl = BASE + 'horadatkv.aspx?slct=zip';
    res = await follow(await go(dl, { headers: { Referer: home } }), home);
    html = await res.text();
    const months = listZipMonths(html).filter((m) => cmpMonth(m, fromMonth) >= 0);
    if (!months.length) throw new Error('לא נמצאו קבצים חודשיים להורדה במית"ר מ-' + fromMonth);
    const rows = []; const fetched = [];
    for (const m of months) {
      const [mm, yy] = m.split('/');
      const r = await follow(await go(BASE + `Horada.aspx?date=${parseInt(mm)}_${yy}`, { headers: { Referer: dl } }), dl);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf[0] !== 0x50 || buf[1] !== 0x4b) { fetched.push({ month: m, rows: 0, error: 'לא התקבל ZIP' }); continue; }
      const got = await parseZipCheshbonit(buf, m);
      rows.push(...got); fetched.push({ month: m, rows: got.length });
    }
    return { beneficiary: code, name, edition: months[months.length - 1], fromMonth, months: fetched, rows, total: null, fetchedAt: new Date().toISOString() };
  }
  res = await follow(await go(BASE + 'cheshbonit.aspx', { headers: { Referer: home } }), home);
  html = await res.text();
  const parsed = parseCheshbonit(html);
  if (!parsed.rows.length && !/ריכוז תשלומים/.test(html)) throw new Error('דף ריכוז התשלומים לא נטען (האתר אולי שינה מבנה)');
  return { beneficiary: code, name, ...parsed, fetchedAt: new Date().toISOString() };
}

/* חודשי תשלום זמינים להורדה בדף "הורדות" (Horada.aspx?date=M_YYYY) — מוחזרים כ-MM/YYYY מהישן לחדש */
function listZipMonths(html) {
  const out = new Set();
  for (const m of html.matchAll(/Horada\.aspx\?date=(\d{1,2})_(\d{4})/g)) out.add(m[1].padStart(2, '0') + '/' + m[2]);
  return [...out].sort(cmpMonth);
}
const cmpMonth = (a, b) => { const [am, ay] = a.split('/').map(Number); const [bm, by] = b.split('/').map(Number); return (ay - by) || (am - bm); };

/* קובץ ZIP חודשי: *CHESHBONIT.csv (UTF-8 עם BOM): חודש חישוב,חודש תחולה,חשבות,סמל מוטב,שם מוטב,קוד נושא,תאור נושא,סך הכל מגיע,שולם,הפרש לתשלום,יתרת חוב,יתרת ביצוע החודש,הערות */
async function parseZipCheshbonit(buf, payMonth) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(buf);
  const name = Object.keys(zip.files).find((f) => /CHESHBONIT\.csv$/i.test(f));
  if (!name) return [];
  const text = (await zip.files[name].async('string')).replace(/^\uFEFF/, '');
  const rows = [];
  for (const line of text.split(/\r?\n/).slice(1)) {
    if (!line.trim()) continue;
    const c = line.split(',');
    if (c.length < 12 || !/^\d{3}$/.test(c[5])) continue;
    const note = c.slice(12).join(',').trim();
    const n = (v) => { const t = String(v || '').trim(); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : 0; };
    rows.push({ payMonth, code: c[5], topic: c[6].trim(), month: c[1].trim(), due: n(c[7]), paid: n(c[8]), diff: n(c[9]), debt: n(c[10]), monthBalance: n(c[11]), note });
  }
  return rows;
}

/* פענוח טבלת "ריכוז תשלומים": קוד נושא | תאור | חודש תחולה | סך הכל מגיע | שולם | הפרש | יתרת חוב | יתרת ביצוע החודש | הערות */
function parseCheshbonit(html) {
  const edM = html.match(/ריכוז תשלומים ל[^<]*?-\s*חודש\s*(\d{2}\/\d{4})/);
  const edition = edM ? edM[1] : null;
  const rows = [];
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/g) || []) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => decode(m[1]));
    if (cells.length < 8 || !/^\d{3}$/.test(cells[0])) continue;
    rows.push({ code: cells[0], topic: cells[1], month: cells[2], due: num(cells[3]) ?? 0, paid: num(cells[4]) ?? 0, diff: num(cells[5]) ?? 0, debt: num(cells[6]) ?? 0, monthBalance: num(cells[7]) ?? 0, note: cells[8] || '' });
  }
  const totM = html.match(/סה"כ למוטב[\s\S]*?<\/tr>/);
  let total = null;
  if (totM) { const c = [...totM[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => num(m[1])).filter((v) => v !== null); if (c.length >= 2) total = { due: c[0], paid: c[1] }; }
  return { edition, rows, total };
}

const isSummer = (r) => SUMMER_CODES.has(String(r.code)) || /קיץ|חופש הגדול/.test(r.topic || '');

/* סיכום נושאי הקיץ: לפי נושא ובסה"כ — מגיע / שולם / נותר */
function summarizeSummer(rows, { year = null } = {}) {
  // year: שנת הקיץ — רק שורות שחודש התחולה שלהן באותה שנה (ב-07/2026 שולמה גם השלמת קיץ 2025 עם תחולה 05/2025)
  const inYear = (r) => !year || String(r.month || '').slice(-4) === String(year);
  rows = rows.filter((r) => isSummer(r) && inYear(r));
  const byTopic = new Map();
  for (const r of rows) {
    const k = r.code; const t = byTopic.get(k) || { code: k, topic: r.topic, due: 0, paid: 0, diff: 0, lines: [] };
    t.due += r.due; t.paid += r.paid; t.diff += r.diff; t.lines.push(r); byTopic.set(k, t);
  }
  // פירוט לפי חודש תשלום (היסטוריה חודשית): מתי הועבר כמה
  const byMonth = new Map();
  for (const r of rows) { if (!r.payMonth) continue; byMonth.set(r.payMonth, (byMonth.get(r.payMonth) || 0) + r.due); }
  const months = [...byMonth.entries()].sort((a, b) => cmpMonth(a[0], b[0])).map(([payMonth, due]) => ({ payMonth, due: Math.round(due * 100) / 100 }));
  const topics = [...byTopic.values()].sort((a, b) => a.code.localeCompare(b.code));
  const tot = topics.reduce((s, t) => ({ due: s.due + t.due, paid: s.paid + t.paid, diff: s.diff + t.diff }), { due: 0, paid: 0, diff: 0 });
  const r2 = (v) => Math.round(v * 100) / 100;
  for (const t of topics) { t.due = r2(t.due); t.paid = r2(t.paid); t.diff = r2(t.diff); }
  return { topics, months, total: { due: r2(tot.due), paid: r2(tot.paid), diff: r2(tot.diff) } };
}

module.exports = { fetchMitar, parseCheshbonit, summarizeSummer, isSummer, SUMMER_CODES, listZipMonths, parseZipCheshbonit, cmpMonth };

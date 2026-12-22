#!/usr/bin/env node
/* סוכן מית"ר — רץ במחשב המשרד (כתובת ישראלית), כי אתר משרד החינוך חוסם את השרת בחו"ל (503, 21.12.2026).
 *
 * מה הוא עושה, בלולאה:
 *   1. כל 15 שניות שואל את השרת מה ממתין (GET /mitar/agent/pending), מושך מאתר מית"ר ומחזיר (POST /mitar/agent/result).
 *   2. פעם ביום (REFRESH_HOUR, ברירת מחדל 07:00) מרענן את כל המכתבים שיש להם סמל מוטב.
 *
 * הרצה: node backend/scripts/mitar-agent.js        (או דרך המשימה המתוזמנת "Hofesh Mitar Agent" שנרשמת ב-mitar-agent-install.cmd)
 * משתני סביבה אופציונליים: MITAR_SERVER (ברירת מחדל האתר החי), MITAR_AGENT_TOKEN (אם הוגדר גם בשרת), MITAR_POLL_SEC, MITAR_REFRESH_HOUR
 * יומן: %USERPROFILE%\.hofesh-mitar\log.txt
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { fetchMitar } = require('../lib/mitar');

const SERVER = (process.env.MITAR_SERVER || 'https://summer-vacation.gebmgroup.com/api').replace(/\/+$/, '');
const TOKEN = process.env.MITAR_AGENT_TOKEN || '';
const POLL_MS = Math.max(5, parseInt(process.env.MITAR_POLL_SEC || '15', 10)) * 1000;
const REFRESH_HOUR = parseInt(process.env.MITAR_REFRESH_HOUR || '7', 10);
const STATE_DIR = path.join(os.homedir(), '.hofesh-mitar');
const LOG = path.join(STATE_DIR, 'log.txt');
const LAST_REFRESH = path.join(STATE_DIR, 'last-refresh.txt');
fs.mkdirSync(STATE_DIR, { recursive: true });

function log(...a) {
  const line = `${new Date().toISOString().replace('T', ' ').slice(0, 19)} ${a.join(' ')}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG, line + '\n');
    if (fs.statSync(LOG).size > 2 * 1024 * 1024) fs.renameSync(LOG, LOG + '.old'); // גלגול יומן
  } catch { /* יומן לא חובה */ }
}
const headers = () => ({ 'Content-Type': 'application/json', ...(TOKEN ? { 'x-agent-token': TOKEN } : {}) });
async function api(method, p, body) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await fetch(SERVER + p, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined, signal: ctl.signal });
    const txt = await r.text();
    let j = null; try { j = JSON.parse(txt); } catch { /* לא JSON */ }
    if (!r.ok) throw new Error(`${method} ${p} → HTTP ${r.status}${j && j.error ? ' ' + j.error : txt.trim().startsWith('<') ? '' : ' ' + txt.slice(0, 120).replace(/\s+/g, ' ')}`);
    return j;
  } finally { clearTimeout(t); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pullAndPost({ requestId, letterId, beneficiary, label, fromMonth }) {
  const tag = `${label || ''} מכתב ${letterId} מוטב ${beneficiary}${requestId ? ` (בקשה ${requestId})` : ''}`;
  try {
    const data = await fetchMitar(beneficiary, { fromMonth: fromMonth || null }); // מיוני של שנת הקיץ: קבצים חודשיים (רעות 22.12.2026)
    await api('POST', '/mitar/agent/result', { requestId, letterId, beneficiary, data: { name: data.name, edition: data.edition, rows: data.rows, fetchedAt: data.fetchedAt } });
    log(`✓ ${tag}: ${data.rows.length} שורות, ${data.months ? data.months.length + ' חודשים מ-' + fromMonth : 'מהדורה ' + (data.edition || '?')}`);
  } catch (e) {
    log(`✗ ${tag}: ${e.message}`);
    try { await api('POST', '/mitar/agent/result', { requestId, letterId, beneficiary, error: e.message }); } catch (e2) { log(`  (לא הצלחתי לדווח על השגיאה: ${e2.message})`); }
  }
}

async function handlePending() {
  const { pending } = await api('GET', '/mitar/agent/pending');
  for (const req of pending || []) { await pullAndPost(req); await sleep(1500); }
  return (pending || []).length;
}

async function dailyRefreshIfDue() {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  let last = ''; try { last = fs.readFileSync(LAST_REFRESH, 'utf8').trim(); } catch { /* ריצה ראשונה */ }
  if (last === today || now.getHours() < REFRESH_HOUR) return;
  const { letters } = await api('GET', '/mitar/agent/pending?all=1');
  log(`רענון יומי: ${(letters || []).length} מכתבים`);
  for (const l of letters || []) { await pullAndPost({ letterId: l.letterId, beneficiary: l.beneficiary, fromMonth: l.fromMonth, label: `[רענון ${l.authority || ''}]` }); await sleep(2500); }
  fs.writeFileSync(LAST_REFRESH, today);
}

async function main() {
  log(`סוכן מית"ר עלה. שרת: ${SERVER}, בדיקה כל ${POLL_MS / 1000} שניות, רענון יומי בשעה ${REFRESH_HOUR}:00`);
  let failures = 0;
  for (;;) {
    try {
      await handlePending();
      await dailyRefreshIfDue();
      if (failures) log('החיבור לשרת חזר'); failures = 0;
    } catch (e) {
      failures++;
      if (failures === 1 || failures % 20 === 0) log(`שגיאת תקשורת (${failures}): ${e.message}`);
    }
    await sleep(failures ? Math.min(POLL_MS * failures, 120000) : POLL_MS);
  }
}
main();

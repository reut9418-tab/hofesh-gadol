'use strict';
/* שליחת מייל מהתוכנה (רעות 20.12.2026: מכתב הזכאות ללקוח).
   ההגדרות במשתני סביבה ב-Render: SMTP_HOST, SMTP_PORT (587), SMTP_USER, SMTP_PASS, MAIL_FROM (ברירת מחדל SMTP_USER), MAIL_BCC (עותק למשרד, רשות). */
const nodemailer = require('nodemailer');

function config() {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM, MAIL_BCC, MAIL_FROM_NAME } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) return null;
  const port = Number(SMTP_PORT) || 587;
  return { host: SMTP_HOST, port, secure: port === 465, user: SMTP_USER, pass: SMTP_PASS, from: MAIL_FROM || SMTP_USER, fromName: MAIL_FROM_NAME || 'גוטליב את ביטון, רו"ח', bcc: MAIL_BCC || '' };
}
const isConfigured = () => !!config();
const status = () => { const c = config(); return c ? { configured: true, from: c.from } : { configured: false, from: null }; };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const splitAddrs = (s) => String(s || '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
function validateAddrs(s) { const list = splitAddrs(s); const bad = list.filter((a) => !EMAIL_RE.test(a)); return { list, bad }; }

async function send({ to, cc, subject, text, html, attachments }) {
  const c = config();
  if (!c) throw new Error('לא הוגדרה תיבת דואר לשליחה (SMTP_HOST / SMTP_USER / SMTP_PASS בשרת)');
  const transport = nodemailer.createTransport({ host: c.host, port: c.port, secure: c.secure, auth: { user: c.user, pass: c.pass } });
  const info = await transport.sendMail({ from: { name: c.fromName, address: c.from }, to: splitAddrs(to), cc: splitAddrs(cc), bcc: splitAddrs(c.bcc), subject, text, html, attachments });
  return { messageId: info.messageId, accepted: info.accepted || [], rejected: info.rejected || [] };
}

module.exports = { isConfigured, status, send, validateAddrs };

/* Optional email via the Resend HTTP API (no npm package needed).
   Set RESEND_API_KEY and MAIL_FROM (e.g. "clearcollab <hello@yourdomain.com>") to turn it on.
   Without them the site still works; members see notifications inside the site instead. */
const key = process.env.RESEND_API_KEY || '';
const from = process.env.MAIL_FROM || '';
const enabled = !!(key && from);
async function send({ to, subject, text }) {
  if (!enabled) throw new Error('Email is not configured');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, text }),
    signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error('Email provider returned ' + r.status);
}
module.exports = { enabled, send };

/* Payment gateway client: Razorpay (Orders + Route), no npm package needed.

   What Razorpay actually offers, and what this file relies on:
   - A customer pays the PLATFORM through Razorpay Checkout (a real card/UPI/netbanking payment).
   - Route lets the order carry a "transfer" to a creator's linked account. We create that transfer
     with on_hold=true, so Razorpay does NOT settle it to the creator. Releasing means setting
     on_hold=false. Refunds use reverse_all so a held transfer is reversed.
   This is a delayed-settlement / marketplace arrangement run by Razorpay, a licensed payment aggregator.
   It is NOT a legal escrow account, and the site must never describe it as one.

   No keys, no payments: when RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are missing, mode is "off" and
   every payment route refuses. Nothing is ever simulated. */
const crypto = require('node:crypto');

const keyId = process.env.RAZORPAY_KEY_ID || '';
const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
const mode = keyId && keySecret ? 'razorpay' : 'off';
/* RAZORPAY_API_BASE exists only so the automated tests can point at a local fake gateway. */
const base = (process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com').replace(/\/$/, '');
if (process.env.RAZORPAY_API_BASE) console.warn('[payments] WARNING: RAZORPAY_API_BASE is set, so payments go to ' + base + ' and not to Razorpay.');

class GatewayError extends Error { constructor(msg, status, code) { super(msg); this.status = status; this.code = code; } }

async function call(method, p, body, extra) {
  if (mode !== 'razorpay') throw new GatewayError('Payments are not switched on', 503);
  let r;
  try {
    r = await fetch(base + p, {
      method,
      headers: { Authorization: 'Basic ' + Buffer.from(keyId + ':' + keySecret).toString('base64'), 'Content-Type': 'application/json', ...(extra || {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000)
    });
  } catch (e) { throw new GatewayError('Could not reach the payment provider', 502); }
  let j = {}; try { j = await r.json(); } catch (e) { /* ignore */ }
  if (!r.ok) throw new GatewayError((j.error && j.error.description) || 'Payment provider error', r.status, j.error && j.error.code);
  return j;
}

const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
function safeEq(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

module.exports = {
  mode, keyId, GatewayError,
  webhookConfigured: !!webhookSecret,
  /* amounts are always integers in paise */
  createOrder: ({ amountPaise, receipt, accountId, transferPaise, notes }) => call('POST', '/v1/orders', {
    amount: amountPaise, currency: 'INR', receipt, notes,
    transfers: [{ account: accountId, amount: transferPaise, currency: 'INR', on_hold: true, notes }]
  }),
  /* Route linked account, composite API (account + product + settlement account in one call). */
  createLinkedAccount: (body, idemKey) => call('POST', '/v2/accounts', body, { 'Idempotency-Key': idemKey }),
  fetchLinkedAccount: (id) => call('GET', '/v2/accounts/' + encodeURIComponent(id)),
  fetchPayment: (id) => call('GET', '/v1/payments/' + encodeURIComponent(id)),
  capture: (id, amountPaise) => call('POST', `/v1/payments/${encodeURIComponent(id)}/capture`, { amount: amountPaise, currency: 'INR' }),
  paymentTransfers: (id) => call('GET', `/v1/payments/${encodeURIComponent(id)}/transfers`),
  setHold: (transferId, hold) => call('PATCH', '/v1/transfers/' + encodeURIComponent(transferId), { on_hold: !!hold }),
  refund: (paymentId, amountPaise, notes) => call('POST', `/v1/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, speed: 'normal', reverse_all: 1, notes }),
  /* Checkout success callback: signature = HMAC_SHA256(order_id + "|" + payment_id, key_secret) */
  verifyCheckout: (orderId, paymentId, sig) => mode === 'razorpay' && safeEq(hmac(keySecret, orderId + '|' + paymentId), sig),
  /* Webhook: signature = HMAC_SHA256(raw body, webhook secret) in X-Razorpay-Signature */
  verifyWebhook: (rawBody, sig) => !!webhookSecret && safeEq(hmac(webhookSecret, rawBody), sig)
};

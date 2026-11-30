'use strict';
/* Collaboration deals with held payments and milestone part-payments.

   Money flow (Razorpay Route, see payments.js):
     brand pays the platform through Razorpay Checkout, one milestone at a time
       -> Razorpay holds the creator's share of THAT milestone as a transfer with on_hold=true
       -> creator does that part of the work and uploads proof
       -> brand clicks "Approve & Release" -> we set on_hold=false on that milestone's transfer
       -> the next milestone becomes payable, and so on until the last one is released.
   The database never decides that money moved. A milestone becomes "Payment Secured" only after we
   fetch the payment from Razorpay and check order, amount, currency, capture and the held transfer.
   A milestone becomes "Payment Released" only after Razorpay accepts the release.
   This is a delayed-settlement arrangement run by a licensed payment aggregator, not a legal escrow. */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const payments = require('./payments');
const mail = require('./mail');

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const MIN_INR = num(process.env.MIN_DEAL_INR, 2000);
const MAX_INR = num(process.env.MAX_DEAL_INR, 500000);
const CREATOR_FEE = num(process.env.CREATOR_FEE_PCT, 8);
const BRAND_FEE = num(process.env.BRAND_FEE_PCT, 5);
const MAX_REVISIONS = num(process.env.MAX_REVISIONS, 2);
const REVIEW_DAYS = num(process.env.REVIEW_DAYS, 7);
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const MAX_PARTS = 4;
const UPLOAD_DIR = (process.env.DATA_DIR || path.join(__dirname, 'data')) + '/uploads';
const UPLOAD_MAX = 60 * 1024 * 1024;   /* 60 MB: enough for a phone video */
const IMAGE_MAX = 6 * 1024 * 1024;

const LABEL = {
  offered: ['Offer sent', 'Offer received'], pending_payment: 'Pending Payment', payment_secured: 'Payment Secured', in_progress: 'Work in Progress',
  proof_submitted: ['Awaiting Approval', 'Proof Submitted'], releasing: 'Releasing payment', released: 'Payment Released', disputed: 'Disputed',
  refunding: 'Refund in progress', refunded: 'Refunded', declined: 'Declined', cancelled: 'Cancelled'
};
const MS_LABEL = { pending: 'Not started', payable: 'Waiting for the brand to pay', funded: 'Payment secured', proof: 'Proof submitted', released: 'Released', refunded: 'Refunded', cancelled: 'Cancelled' };
const HELD = ['payment_secured', 'in_progress', 'proof_submitted', 'releasing', 'disputed', 'refunding'];
const OFFER_DAYS = num(process.env.OFFER_DAYS, 14);
const OPEN = ['offered', 'pending_payment', ...HELD];

function register(ctx) {
  const { db, route, HttpError, bad, str, oneOf, log, now, limited, securityHeaders, dealHooks, DATA_DIR } = ctx;

  db.exec(`
CREATE TABLE IF NOT EXISTS deals(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id INTEGER NOT NULL REFERENCES users(id), creator_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL, brief TEXT NOT NULL, deliverables TEXT NOT NULL, due_date TEXT NOT NULL,
  price_paise INTEGER NOT NULL, brand_fee_paise INTEGER NOT NULL, creator_fee_paise INTEGER NOT NULL, total_paise INTEGER NOT NULL, net_paise INTEGER NOT NULL,
  status TEXT NOT NULL, revisions_used INTEGER NOT NULL DEFAULT 0,
  order_id TEXT, payment_id TEXT, transfer_id TEXT, payout_account TEXT,
  dispute_by INTEGER, dispute_reason TEXT, dispute_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, funded_at TEXT, proof_at TEXT, released_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_deals_order ON deals(order_id) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_deals_payment ON deals(payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_deals_brand ON deals(brand_id);
CREATE INDEX IF NOT EXISTS ix_deals_creator ON deals(creator_id);
CREATE TABLE IF NOT EXISTS deal_milestones(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, title TEXT NOT NULL, pct INTEGER NOT NULL,
  price_paise INTEGER NOT NULL, brand_fee_paise INTEGER NOT NULL, creator_fee_paise INTEGER NOT NULL, total_paise INTEGER NOT NULL, net_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  order_id TEXT, payment_id TEXT, transfer_id TEXT, payout_account TEXT,
  funded_at TEXT, proof_at TEXT, released_at TEXT,
  UNIQUE(deal_id, seq)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ms_order ON deal_milestones(order_id) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_ms_payment ON deal_milestones(payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_ms_deal ON deal_milestones(deal_id);
CREATE TABLE IF NOT EXISTS deal_events(id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER NOT NULL REFERENCES deals(id), at TEXT NOT NULL, actor_id INTEGER, by TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS deal_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER NOT NULL REFERENCES deals(id), at TEXT NOT NULL, kind TEXT NOT NULL, brand_paise INTEGER, creator_paise INTEGER, ref TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ledger_ref ON deal_ledger(deal_id, kind, ref) WHERE ref IS NOT NULL;
CREATE TABLE IF NOT EXISTS deal_proofs(id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER NOT NULL REFERENCES deals(id), at TEXT NOT NULL, round INTEGER NOT NULL, kind TEXT NOT NULL, url TEXT, note TEXT, file_name TEXT, mime TEXT, size INTEGER, data BLOB);
CREATE TABLE IF NOT EXISTS deal_messages(id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER NOT NULL REFERENCES deals(id), at TEXT NOT NULL, sender_id INTEGER NOT NULL, text TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_msg_deal ON deal_messages(deal_id);
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER NOT NULL REFERENCES deals(id), reporter_id INTEGER NOT NULL, target_id INTEGER NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', at TEXT NOT NULL, closed_note TEXT);
CREATE TABLE IF NOT EXISTS webhook_events(id TEXT PRIMARY KEY, type TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, deal_id INTEGER, at TEXT NOT NULL, text TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(user_id, read);
CREATE TABLE IF NOT EXISTS proof_uploads(id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER NOT NULL REFERENCES deals(id), creator_id INTEGER NOT NULL, at TEXT NOT NULL, name TEXT, mime TEXT NOT NULL, size INTEGER NOT NULL, stored_name TEXT NOT NULL, attached INTEGER NOT NULL DEFAULT 0);
`);
  const addCol = (t, c, d) => { try { db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`); } catch (e) { /* already there */ } };
  addCol('deal_proofs', 'milestone_id', 'INTEGER');
  addCol('deal_proofs', 'stored_name', 'TEXT');
  addCol('deals', 'milestones_used', 'INTEGER NOT NULL DEFAULT 0');
  try { fs.mkdirSync(UPLOAD_DIR, { recursive: true }); } catch (e) { console.error('[uploads]', e.message); }

  const inList = (l) => l.map((s) => `'${s}'`).join(',');
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const getDeal = (id) => one('SELECT * FROM deals WHERE id=?', id);
  const getUser = (id) => one('SELECT * FROM users WHERE id=?', id);

  const payReady = (u) => !!u && !!u.payout_ref && (u.payout_state || 'ready') === 'ready';
  dealHooks.active = (uid) => !!one(`SELECT 1 FROM deals WHERE (brand_id=? OR creator_id=?) AND status IN (${inList(HELD)})`, uid, uid);
  dealHooks.any = (uid) => !!one('SELECT 1 FROM deals WHERE brand_id=? OR creator_id=?', uid, uid);

  /* ---------- helpers ---------- */
  const event = (id, actor, by, text) => run('INSERT INTO deal_events(deal_id,at,actor_id,by,text) VALUES(?,?,?,?,?)', id, now(), actor ?? null, by, text);
  const ledger = (id, kind, brand, creator, ref) => run('INSERT OR IGNORE INTO deal_ledger(deal_id,at,kind,brand_paise,creator_paise,ref) VALUES(?,?,?,?,?,?)', id, now(), kind, brand ?? null, creator ?? null, ref ?? null);
  /* Atomic compare-and-set on status: only one caller can win a transition. */
  function move(id, from, to, set = {}) {
    const keys = Object.keys(set);
    const r = run(`UPDATE deals SET status=?, updated_at=?${keys.map((k) => `, ${k}=?`).join('')} WHERE id=? AND status IN (${from.map(() => '?').join(',')})`, to, now(), ...keys.map((k) => set[k]), id, ...from);
    return r.changes === 1;
  }
  function moveMs(id, from, to, set = {}) {
    const keys = Object.keys(set);
    const r = run(`UPDATE deal_milestones SET status=?${keys.map((k) => `, ${k}=?`).join('')} WHERE id=? AND status IN (${from.map(() => '?').join(',')})`, to, ...keys.map((k) => set[k]), id, ...from);
    return r.changes === 1;
  }
  function notify(userId, dealId, text) {
    run('INSERT INTO notifications(user_id,deal_id,at,text) VALUES(?,?,?,?)', userId, dealId, now(), text);
    const u = getUser(userId);
    if (u && mail.enabled && PUBLIC_URL && u.status === 'approved' && !String(u.email).endsWith('.invalid')) {
      mail.send({ to: u.email, subject: 'clearcollab: ' + text, text: `${text}\n\nOpen your collaboration: ${PUBLIC_URL}/#deal-${dealId}\n\nclearcollab` }).catch((e) => console.error('[mail]', e.message));
    }
  }
  const ip = (n) => Math.round(n);
  const quote = (inr) => {
    const price = inr * 100, bf = ip(price * BRAND_FEE / 100), cf = ip(price * CREATOR_FEE / 100);
    return { price, bf, cf, total: price + bf, net: price - cf };
  };
  const overdue = (d) => d.due_date < now().slice(0, 10);
  const reviewElapsed = (d) => !!d.proof_at && Date.parse(d.proof_at) + REVIEW_DAYS * 86400e3 < Date.now();
  const inr = (p) => '₹' + Math.round(p / 100).toLocaleString('en-IN');

  /* ---------- milestones ---------- */
  const msRows = (dealId) => all('SELECT * FROM deal_milestones WHERE deal_id=? ORDER BY seq', dealId);
  /* Deals created before milestones existed get one 100% milestone that mirrors the deal. */
  function ensureMs(d) {
    let rows = msRows(d.id);
    if (rows.length) return rows;
    let st = 'pending';
    if (d.status === 'released') st = 'released';
    else if (d.status === 'refunded') st = 'refunded';
    else if (d.status === 'proof_submitted') st = 'proof';
    else if (d.payment_id) st = 'funded';
    else if (d.status === 'pending_payment') st = 'payable';
    run(`INSERT INTO deal_milestones(deal_id,seq,title,pct,price_paise,brand_fee_paise,creator_fee_paise,total_paise,net_paise,status,order_id,payment_id,transfer_id,payout_account,funded_at,proof_at,released_at)
         VALUES(?,1,?,100,?,?,?,?,?,?,?,?,?,?,?,?,?)`, d.id, 'Full payment', d.price_paise, d.brand_fee_paise, d.creator_fee_paise, d.total_paise, d.net_paise, st, d.order_id, d.payment_id, d.transfer_id, d.payout_account, d.funded_at, d.proof_at, d.released_at);
    return msRows(d.id);
  }
  const currentMs = (rows) => rows.find((m) => !['released', 'refunded', 'cancelled'].includes(m.status)) || rows[rows.length - 1];
  function syncDealFromMs(d) {
    const rows = msRows(d.id); if (!rows.length) return d;
    const cur = currentMs(rows), anyFunded = rows.find((m) => m.funded_at);
    const set = {
      order_id: cur ? cur.order_id : d.order_id, payment_id: cur ? cur.payment_id : d.payment_id,
      transfer_id: cur ? cur.transfer_id : d.transfer_id, payout_account: cur ? cur.payout_account : d.payout_account
    };
    if (anyFunded) set.funded_at = anyFunded.funded_at;
    if (cur && cur.proof_at) set.proof_at = cur.proof_at;
    const keys = Object.keys(set).filter((k) => set[k] != null);
    if (keys.length) run(`UPDATE deals SET ${keys.map((k) => k + '=?').join(', ')} WHERE id=?`, ...keys.map((k) => set[k]), d.id);
    return getDeal(d.id);
  }

  /* One source of truth for who may do what. Every action route calls can(). */
  function actionsFor(d, u) {
    const a = [], s = d.status, isB = u.id === d.brand_id, isC = u.id === d.creator_id;
    const rows = msRows(d.id);
    const cur = rows.length ? currentMs(rows) : null;
    const curFunded = cur && ['funded', 'proof'].includes(cur.status);
    if (isC) {
      if (s === 'offered') a.push('accept', 'decline');
      if (s === 'payment_secured' && curFunded) a.push('start');
      if ((s === 'payment_secured' || s === 'in_progress') && curFunded) a.push('submit', 'withdraw');
      if (s === 'proof_submitted' && reviewElapsed(d)) a.push('dispute');
    }
    if (isB) {
      if (s === 'offered' || (s === 'pending_payment' && !rows.some((m) => m.payment_id))) a.push('cancel');
      if (s === 'pending_payment' && cur && cur.status === 'payable') a.push('pay');
      if (s === 'proof_submitted') { a.push('approve'); if (d.revisions_used < MAX_REVISIONS) a.push('changes'); a.push('dispute'); }
      if (s === 'releasing') a.push('approve');
      if ((s === 'payment_secured' || s === 'in_progress') && overdue(d)) a.push('dispute');
    }
    if (u.role === 'admin' && s === 'disputed') a.push('resolve');
    return a;
  }
  function can(c, d, action) {
    if (!actionsFor(d, c.user).includes(action)) throw new HttpError(409, 'That is not possible at this stage of the collaboration');
  }
  function access(c, id) {
    const u = c.user;
    if (u.role !== 'admin' && u.status !== 'approved') throw new HttpError(403, 'Your account has not been approved by an admin yet');
    const d = getDeal(Number(id));
    if (!d || (u.role !== 'admin' && u.id !== d.brand_id && u.id !== d.creator_id)) throw new HttpError(404, 'Collaboration not found');
    ensureMs(d);
    return getDeal(d.id);
  }
  const side = (d, u) => u.role === 'admin' ? 'admin' : u.id === d.brand_id ? 'brand' : 'creator';
  const nameOf = (id) => (getUser(id) || {}).name || 'Deleted member';

  function view(d, u, full = false) {
    const sd = side(d, u);
    const lab = LABEL[d.status];
    const label = Array.isArray(lab) ? lab[sd === 'creator' ? 1 : 0] : lab;
    const rows = msRows(d.id);
    const cur = rows.length ? currentMs(rows) : null;
    const v = {
      id: d.id, title: d.title, status: d.status, label, side: sd, dueDate: d.due_date, createdAt: d.created_at, updatedAt: d.updated_at,
      brand: { name: nameOf(d.brand_id) }, creator: { name: nameOf(d.creator_id) },
      actions: actionsFor(d, u), revisionsLeft: Math.max(0, MAX_REVISIONS - d.revisions_used), reviewDays: REVIEW_DAYS,
      money: sd === 'brand' ? { price: d.price_paise, fee: d.brand_fee_paise, total: d.total_paise } : sd === 'creator' ? { price: d.price_paise, fee: d.creator_fee_paise, net: d.net_paise } : { price: d.price_paise, brandFee: d.brand_fee_paise, creatorFee: d.creator_fee_paise, total: d.total_paise, net: d.net_paise },
      funded: !!d.funded_at, released: !!d.released_at,
      milestones: rows.map((m) => {
        const mine = m.status === 'payable' ? m.total_paise : m.status === 'pending' ? null : sd === 'brand' ? m.total_paise : sd === 'creator' ? m.net_paise : m.total_paise;
        return { id: m.id, seq: m.seq, title: m.title, pct: m.pct, status: m.status, statusLabel: MS_LABEL[m.status] || m.status, current: !!cur && cur.id === m.id, amount: sd === 'creator' ? m.net_paise : mine, price: m.price_paise, total: m.total_paise, net: m.net_paise, fundedAt: m.funded_at, releasedAt: m.released_at, proofAt: m.proof_at };
      }),
      currentMilestone: cur ? { id: cur.id, seq: cur.seq, title: cur.title, status: cur.status, total: cur.total_paise, net: cur.net_paise, price: cur.price_paise } : null
    };
    if (d.status === 'disputed') v.dispute = { by: d.dispute_by === d.brand_id ? 'Brand' : d.dispute_by === d.creator_id ? 'Creator' : 'System', reason: d.dispute_reason, at: d.dispute_at };
    if (full) {
      v.brief = d.brief; v.deliverables = d.deliverables;
      v.events = all('SELECT at, by, text FROM deal_events WHERE deal_id=? ORDER BY id', d.id);
      v.messages = all('SELECT m.at, m.text, m.sender_id AS s FROM deal_messages m WHERE m.deal_id=? ORDER BY m.id', d.id).map((m) => ({ at: m.at, text: m.text, from: m.s === d.brand_id ? 'Brand' : 'Creator', mine: m.s === u.id }));
      v.canMessage = sd !== 'admin' && !['declined', 'cancelled'].includes(d.status);
      v.proofs = all('SELECT id, at, round, kind, url, note, file_name AS fileName, mime, size, milestone_id AS milestoneId FROM deal_proofs WHERE deal_id=? ORDER BY id', d.id);
      v.ledger = ledgerFor(d.id, sd);
      v.payments = all("SELECT id, seq, title, status, total_paise AS total, net_paise AS net, funded_at AS fundedAt, released_at AS releasedAt, payment_id AS paymentId, order_id AS orderId, transfer_id AS transferId FROM deal_milestones WHERE deal_id=? ORDER BY seq", d.id);
      if (sd === 'admin') v.gateway = { orderId: d.order_id, paymentId: d.payment_id, transferId: d.transfer_id, payoutAccount: d.payout_account };
    }
    return v;
  }
  const LEDGER_TEXT = { paid: 'Payment received from the brand', secured: 'Held until the brand approves the work', released: 'Released to the creator', refunded: 'Returned to the brand', dup_refunded: 'Duplicate payment returned to the brand' };
  function ledgerFor(id, sd) {
    const rows = all('SELECT at, kind, brand_paise, creator_paise, ref FROM deal_ledger WHERE deal_id=? ORDER BY id', id).map((r) => {
      const amt = sd === 'brand' ? r.brand_paise : sd === 'creator' ? r.creator_paise : (r.brand_paise ?? r.creator_paise);
      return amt == null ? null : { at: r.at, kind: r.kind, text: LEDGER_TEXT[r.kind] || r.kind, amount: amt, ref: sd === 'admin' ? r.ref : undefined };
    }).filter(Boolean);
    /* Payment rows repeat per milestone; one line per event is easier to read. */
    const seen = new Set();
    return rows.filter((r) => { const k = r.kind + '|' + r.at + '|' + r.amount; if (seen.has(k)) return false; seen.add(k); return true; });
  }

  /* ---------- gateway-backed transitions ---------- */
  function msByOrder(orderId) { return one('SELECT * FROM deal_milestones WHERE order_id=?', orderId); }

  async function fundDeal(d, paymentId, by) {
    let p = await payments.fetchPayment(paymentId);
    if (p.status === 'authorized') p = await payments.capture(paymentId, p.amount);
    const ok = p.order_id && p.currency === 'INR' && p.status === 'captured';
    if (!ok) throw bad('The payment has not completed yet');
    d = getDeal(d.id);
    let ms = p.order_id ? msByOrder(p.order_id) : null;
    if (!ms && d.order_id === p.order_id) { ensureMs(d); ms = currentMs(msRows(d.id)); }
    const matches = ms && p.order_id === ms.order_id && p.amount === ms.total_paise;
    if (ms && ms.payment_id === paymentId) return getDeal(d.id);
    if (!matches || ms.status !== 'payable' || d.status !== 'pending_payment') {
      if (p.order_id === (ms ? ms.order_id : d.order_id) && ms && p.amount !== ms.total_paise) event(d.id, null, 'System', 'A payment with the wrong amount was received and is being returned');
      await refundStray(d, p);
      return getDeal(d.id);
    }
    /* Check the held transfer that Razorpay created for this payment. */
    let tr = null, mismatch = '';
    try {
      const t = await payments.paymentTransfers(paymentId);
      tr = (t.items || []).find((x) => x.recipient === ms.payout_account) || null;
      if (!tr && (t.items || []).length) mismatch = 'The transfer did not go to the expected account';
      else if (tr && (tr.amount !== ms.net_paise || tr.on_hold !== true)) mismatch = 'The transfer amount or hold did not match';
    } catch (e) { /* the transfer list can lag; the release step fetches it again */ }
    if (mismatch) {
      if (!move(d.id, ['pending_payment'], 'disputed', { payment_id: paymentId, funded_at: now(), dispute_reason: 'Automatic hold: ' + mismatch + '. An admin will review it.', dispute_at: now() })) return getDeal(d.id);
      run("UPDATE deal_milestones SET status='funded', payment_id=?, transfer_id=?, funded_at=? WHERE id=?", paymentId, tr ? tr.id : null, now(), ms.id);
      ledger(d.id, 'paid', ms.total_paise, null, paymentId);
      event(d.id, null, 'System', 'Payment received, but the settings did not match what we asked for. The money was not released. An admin will review it.');
      log(null, 'deal-hold-mismatch', d.id, mismatch);
      notify(d.brand_id, d.id, 'Your payment is safe but needs an admin check'); notify(d.creator_id, d.id, 'A payment needs an admin check before work starts');
      return getDeal(d.id);
    }
    if (!moveMs(ms.id, ['payable'], 'funded', { payment_id: paymentId, transfer_id: tr ? tr.id : null, funded_at: now() })) return getDeal(d.id);
    if (!move(d.id, ['pending_payment'], 'payment_secured', { payment_id: paymentId, transfer_id: tr ? tr.id : null, order_id: ms.order_id, payout_account: ms.payout_account, funded_at: d.funded_at || now() })) {
      moveMs(ms.id, ['funded'], 'payable', { payment_id: null, transfer_id: null, funded_at: null });
      return getDeal(d.id);
    }
    ledger(d.id, 'paid', ms.total_paise, null, paymentId);
    ledger(d.id, 'secured', ms.price_paise, ms.net_paise, tr ? tr.id : paymentId);
    event(d.id, null, by, `Part ${ms.seq} (${ms.title}) payment received and held. It will not be released until the brand approves the work.`);
    log(null, 'deal-funded', d.id, 'part ' + ms.seq);
    notify(d.creator_id, d.id, `Payment of ${inr(ms.net_paise)} for part ${ms.seq} (${ms.title}) is secured for "${d.title}". You can start work.`);
    notify(d.brand_id, d.id, `Your payment for part ${ms.seq} of "${d.title}" is secured and held`);
    return getDeal(d.id);
  }
  async function refundStray(d, p) {
    if (one('SELECT 1 FROM deal_ledger WHERE deal_id=? AND kind=? AND ref=?', d.id, 'dup_refunded', p.id)) return;
    await payments.refund(p.id, p.amount, { deal_id: String(d.id), reason: 'duplicate or unmatched payment' });
    ledger(d.id, 'dup_refunded', p.amount, null, p.id);
    event(d.id, null, 'System', 'An extra payment was returned to the brand automatically');
    log(null, 'deal-stray-refund', d.id, p.id);
  }

  async function transferIdFor(ms) {
    if (ms.transfer_id) return ms.transfer_id;
    const t = await payments.paymentTransfers(ms.payment_id);
    const tr = (t.items || []).find((x) => x.recipient === ms.payout_account);
    if (!tr) throw new HttpError(409, 'The payment is still being processed. Try again in a minute.');
    run('UPDATE deal_milestones SET transfer_id=? WHERE id=?', tr.id, ms.id);
    return tr.id;
  }
  async function transferState(ms) {
    const t = await payments.paymentTransfers(ms.payment_id);
    return (t.items || []).find((x) => x.recipient === ms.payout_account) || null;
  }
  function advanceAfterRelease(d, ms) {
    const rows = msRows(d.id);
    const next = rows.find((m) => m.seq > ms.seq && ['pending', 'payable'].includes(m.status));
    if (!next) {
      if (!move(d.id, ['releasing'], 'released', { released_at: now() })) return;
      log(null, 'deal-released', d.id);
      notify(d.creator_id, d.id, `${inr(ms.net_paise)} has been released to you for "${d.title}". The collaboration is complete.`);
      notify(d.brand_id, d.id, `Payment released for "${d.title}". The collaboration is complete.`);
      return;
    }
    run("UPDATE deal_milestones SET status='payable' WHERE id=?", next.id);
    if (!move(d.id, ['releasing'], 'pending_payment', { released_at: null, proof_at: null, payment_id: null, transfer_id: null, order_id: null, dispute_by: null, dispute_reason: null, dispute_at: null })) return;
    event(d.id, null, 'System', `Part ${ms.seq} released. Part ${next.seq} (${next.title}) is now waiting for the brand's payment.`);
    notify(d.brand_id, d.id, `Part ${ms.seq} of "${d.title}" is released. Pay part ${next.seq} (${next.title}) to continue.`);
    notify(d.creator_id, d.id, `Part ${ms.seq} of "${d.title}" was released. The brand will pay part ${next.seq} next.`);
  }
  function finishRelease(d, ms, actor, by, how) {
    if (!moveMs(ms.id, ['funded', 'proof'], 'released', { released_at: now() })) {
      /* Already released by a parallel request: still make sure the deal moved on. */
      if (ms.status === 'released') advanceAfterRelease(getDeal(d.id), ms);
      return;
    }
    ledger(d.id, 'released', ms.price_paise, ms.net_paise, ms.transfer_id || ms.payment_id);
    event(d.id, actor, by, how);
    log(actor, 'deal-released', d.id, 'part ' + ms.seq);
    advanceAfterRelease(getDeal(d.id), ms);
  }
  async function releaseMs(d, ms, actor, by, how) {
    const prevDeal = d.status;
    if (prevDeal === 'releasing') {
      let t = null; try { t = await transferState(ms); } catch (e) { /* unknown */ }
      if (t && t.on_hold === false) { finishRelease(getDeal(d.id), ms, actor, by, how); return; }
      throw new HttpError(409, 'The release is already in progress. Check again in a moment.');
    }
    if (!move(d.id, [prevDeal], 'releasing')) throw new HttpError(409, 'This payment is already being handled');
    try {
      const p = await payments.fetchPayment(ms.payment_id);
      if (p.status !== 'captured' || (p.amount_refunded || 0) > 0) throw new HttpError(409, 'The payment is not in a state that can be released');
      const tid = await transferIdFor(ms);
      const t = await transferState(ms);
      if (!t || t.on_hold !== false) await payments.setHold(tid, false);
    } catch (e) {
      let done = false; try { const t = await transferState(ms); done = !!t && t.on_hold === false; } catch (x) { /* unknown */ }
      if (!done) {
        move(d.id, ['releasing'], prevDeal);
        if (e instanceof HttpError) throw e;
        throw new HttpError(502, 'The payment provider did not confirm the release. Nothing was released. Please try again.');
      }
    }
    finishRelease(getDeal(d.id), getMs(ms.id), actor, by, how);
  }
  async function refundMs(d, ms, actor, by, how) {
    const prevDeal = d.status;
    if (!move(d.id, [prevDeal], 'refunding')) throw new HttpError(409, 'This payment is already being handled');
    try {
      try { await payments.refund(ms.payment_id, ms.total_paise, { deal_id: String(d.id) }); }
      catch (e) { const p = await payments.fetchPayment(ms.payment_id); if (!((p.amount_refunded || 0) >= p.amount)) throw e; }
    } catch (e) {
      move(d.id, ['refunding'], prevDeal);
      throw new HttpError(502, 'The payment provider did not confirm the refund. Nothing changed. Please try again.');
    }
    moveMs(ms.id, ['funded', 'proof'], 'refunded', {});
    run("UPDATE deal_milestones SET status='cancelled' WHERE deal_id=? AND status IN ('pending','payable')", d.id);
    move(d.id, ['refunding'], 'refunded', { released_at: null });
    ledger(d.id, 'refunded', ms.total_paise, ms.net_paise, ms.payment_id);
    event(d.id, actor, by, how);
    log(actor, 'deal-refunded', d.id, 'part ' + ms.seq);
    notify(d.brand_id, d.id, `${inr(ms.total_paise)} is being returned to you for "${d.title}"`);
    notify(d.creator_id, d.id, `"${d.title}" was closed and the payment was returned to the brand`);
  }
  const getMs = (id) => one('SELECT * FROM deal_milestones WHERE id=?', id);

  /* Finish anything that was interrupted (server restart in the middle of a release or refund). */
  async function reconcile() {
    if (payments.mode !== 'razorpay') return;
    for (const d of all("SELECT * FROM deals WHERE status IN ('releasing','refunding')")) {
      try {
        const rows = ensureMs(d), ms = currentMs(rows);
        if (d.status === 'releasing') {
          const t = ms.transfer_id ? await transferState(ms) : null;
          if (t && t.on_hold === false) finishRelease(d, ms, null, 'System', 'Payment released');
          else move(d.id, ['releasing'], ms.status === 'proof' ? 'proof_submitted' : 'payment_secured');
        } else {
          if (!ms.payment_id) { move(d.id, ['refunding'], 'pending_payment'); continue; }
          const p = await payments.fetchPayment(ms.payment_id);
          if ((p.amount_refunded || 0) >= p.amount) {
            moveMs(ms.id, ['funded', 'proof'], 'refunded', {});
            move(d.id, ['refunding'], 'refunded');
            ledger(d.id, 'refunded', ms.total_paise, ms.net_paise, ms.payment_id);
            event(d.id, null, 'System', 'Payment returned to the brand');
          } else move(d.id, ['refunding'], ms.status === 'proof' ? 'proof_submitted' : 'payment_secured');
        }
      } catch (e) { console.error('[deals] reconcile', d.id, e.message); }
    }
  }
  /* Offers that nobody paid for in OFFER_DAYS close by themselves. A late payment on a closed deal is refunded automatically. */
  function expireOffers() {
    const cutoff = new Date(Date.now() - OFFER_DAYS * 86400e3).toISOString();
    for (const d of all("SELECT * FROM deals WHERE status IN ('offered','pending_payment') AND created_at < ?", cutoff)) {
      if (!move(d.id, ['offered', 'pending_payment'], 'cancelled')) continue;
      event(d.id, null, 'System', `Offer closed automatically after ${OFFER_DAYS} days without payment`);
      notify(d.brand_id, d.id, `"${d.title}" expired without payment`); notify(d.creator_id, d.id, `"${d.title}" expired without payment`);
    }
  }
  /* Gentle reminders, each sent once. They go in the site and by email when email is on. */
  run('CREATE TABLE IF NOT EXISTS reminders(deal_id INTEGER NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(deal_id, kind))');
  function sendReminders() {
    const ago = (days) => new Date(Date.now() - days * 86400e3).toISOString(), today = now().slice(0, 10);
    const once = (d, kind, to, text) => { if (run('INSERT OR IGNORE INTO reminders(deal_id,kind,at) VALUES(?,?,?)', d.id, kind, now()).changes === 1) notify(to, d.id, text); };
    for (const d of all("SELECT * FROM deals WHERE status IN ('offered','pending_payment','payment_secured','in_progress','proof_submitted')")) {
      if (d.status === 'offered' && d.created_at < ago(3)) once(d, 'offer3', d.creator_id, `Reminder: an offer for "${d.title}" is waiting for your answer`);
      if (d.status === 'pending_payment' && d.updated_at < ago(3)) once(d, 'pay3', d.brand_id, `Reminder: "${d.title}" is accepted and waiting for your payment`);
      if (d.status === 'proof_submitted' && d.proof_at && d.proof_at < ago(3)) once(d, 'proof3', d.brand_id, `Reminder: proof for "${d.title}" is waiting for your review`);
      if (d.status === 'proof_submitted' && d.proof_at && d.proof_at < ago(REVIEW_DAYS)) { once(d, 'proof7', d.brand_id, `"${d.title}" has been waiting ${REVIEW_DAYS} days. The creator can now open a dispute.`); once(d, 'proof7c', d.creator_id, `You can now open a dispute on "${d.title}" because the brand has not responded`); }
      if ((d.status === 'payment_secured' || d.status === 'in_progress') && d.due_date === today) once(d, 'due', d.creator_id, `"${d.title}" is due today`);
      if ((d.status === 'payment_secured' || d.status === 'in_progress') && d.due_date < today) once(d, 'late', d.brand_id, `"${d.title}" is past its deadline. You can open a dispute if you need to.`);
    }
  }
  dealHooks.sendReminders = sendReminders;
  const tick = () => { try { expireOffers(); sendReminders(); } catch (e) { console.error('[deals] expire', e.message); } return reconcile(); };
  dealHooks.tick = tick;
  setTimeout(tick, 3000).unref();
  setInterval(tick, 10 * 60e3).unref();

  /* ---------- admin: payout accounts ---------- */
  route('POST', '/api/admin/users/:id/payout', 'admin', (c) => {
    const u = getUser(Number(c.params.id));
    if (!u || u.role !== 'creator') throw new HttpError(404, 'Creator not found');
    const v = String(c.body.accountId ?? '').trim();
    if (v && !/^acc_[A-Za-z0-9]{8,30}$/.test(v)) throw bad('A Razorpay linked account id looks like acc_XXXXXXXXXXXXXX');
    if (v && one('SELECT 1 FROM users WHERE payout_ref=? AND id<>?', v, u.id)) throw bad('That account is already linked to another member');
    if (!v && one(`SELECT 1 FROM deals WHERE creator_id=? AND status IN (${inList(HELD)})`, u.id)) throw bad('This creator has money held in a collaboration. Resolve it first.');
    run('UPDATE users SET payout_ref=?, payout_state=?, payout_last4=NULL, payout_method=NULL WHERE id=?', v || null, v ? 'ready' : null, u.id);
    log(c.user.id, v ? 'payout-linked' : 'payout-cleared', u.id);
    return { ok: true, connected: !!v };
  });

  /* ---------- create and list ---------- */
  function partsFrom(inrAmt, parts) {
    /* Split the price into parts that add up to exactly the same paise. */
    const list = Array.isArray(parts) && parts.length ? parts : [{ title: 'Full payment', pct: 100 }];
    if (list.length > MAX_PARTS) throw bad(`A collaboration can be split into at most ${MAX_PARTS} parts`);
    let sum = 0;
    const clean = list.map((p, i) => {
      const pct = Math.floor(Number(p && p.pct));
      if (!Number.isFinite(pct) || pct < 1 || pct > 100) throw bad('Each part must be between 1% and 100% of the price');
      sum += pct;
      return { pct, title: str((p && p.title) || `Part ${i + 1}`, 'Part name', { min: 2, max: 60 }) };
    });
    if (clean.length === 1 && clean[0].pct !== 100) throw bad('A single part must be the whole price');
    if (clean.length > 1 && sum !== 100) throw bad('The parts must add up to 100% of the price');
    /* money: split in paise, giving the last part any rounding remainder */
    const price = Math.round(inrAmt * 100);
    let left = price, paid = 0;
    return clean.map((p, i) => {
      const amt = i === clean.length - 1 ? price - paid : Math.round(price * p.pct / 100);
      paid += amt;
      const q = quote(amt / 100);
      /* use the exact split amount, rounding fees the same way quote() does */
      const cf = ip(amt * CREATOR_FEE / 100), bf = ip(amt * BRAND_FEE / 100);
      return { ...p, price_paise: amt, brand_fee_paise: bf, creator_fee_paise: cf, total_paise: amt + bf, net_paise: amt - cf };
    });
  }
  const createDeal = (c) => {
    if (payments.mode !== 'razorpay') throw new HttpError(503, 'Payments are not switched on yet, so collaborations cannot start');
    if (limited('deal:' + c.user.id, 20, 3600e3)) throw new HttpError(429, 'Too many new collaborations. Try again later.');
    const b = c.body;
    const cr = getUser(Number(b.creatorId));
    if (!cr || cr.role !== 'creator' || cr.status !== 'approved') throw bad('Choose a creator from the directory');
    if (!payReady(cr)) throw bad('This creator has not been set up to receive payments yet');
    const title = str(b.title, 'Title', { min: 3, max: 80 }), brief = str(b.brief, 'What you want', { min: 10, max: 1000 }), deliverables = str(b.deliverables, 'Deliverables', { min: 5, max: 600 });
    const due = String(b.dueDate || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(due))) throw bad('Choose a deadline');
    const today = now().slice(0, 10); if (due < today) throw bad('The deadline cannot be in the past'); if (Date.parse(due) - Date.now() > 366 * 86400e3) throw bad('The deadline is too far away');
    const inrAmt = b.priceInr;
    if (!Number.isInteger(inrAmt) || inrAmt < MIN_INR || inrAmt > MAX_INR) throw bad(`The agreed price must be a whole number of rupees between ₹${MIN_INR.toLocaleString('en-IN')} and ₹${MAX_INR.toLocaleString('en-IN')}`);
    const parts = partsFrom(inrAmt, b.milestones);
    const price = parts.reduce((s, p) => s + p.price_paise, 0), bf = parts.reduce((s, p) => s + p.brand_fee_paise, 0), cf = parts.reduce((s, p) => s + p.creator_fee_paise, 0);
    const total = parts.reduce((s, p) => s + p.total_paise, 0), net = parts.reduce((s, p) => s + p.net_paise, 0);
    const t = now();
    const r = run("INSERT INTO deals(brand_id,creator_id,title,brief,deliverables,due_date,price_paise,brand_fee_paise,creator_fee_paise,total_paise,net_paise,status,created_at,updated_at,milestones_used) VALUES(?,?,?,?,?,?,?,?,?,?,?,'offered',?,?,?)",
      c.user.id, cr.id, title, brief, deliverables, due, price, bf, cf, total, net, t, t, parts.length);
    const id = Number(r.lastInsertRowid);
    parts.forEach((p, i) => run(`INSERT INTO deal_milestones(deal_id,seq,title,pct,price_paise,brand_fee_paise,creator_fee_paise,total_paise,net_paise,status) VALUES(?,?,?,?,?,?,?,?,?,'pending')`,
      id, i + 1, p.title, p.pct, p.price_paise, p.brand_fee_paise, p.creator_fee_paise, p.total_paise, p.net_paise));
    event(id, c.user.id, 'Brand', parts.length > 1 ? `Collaboration offered in ${parts.length} parts` : 'Collaboration offered');
    notify(cr.id, id, `${c.user.name} sent you a collaboration offer: "${title}"`);
    log(c.user.id, 'deal-created', id, parts.length > 1 ? parts.length + ' parts' : 'single payment');
    return { deal: view(getDeal(id), c.user, true) };
  };
  route('POST', '/api/deals', 'brand', createDeal);
  dealHooks.create = (user, body) => createDeal({ user, body });

  route('GET', '/api/deals', 'user', (c) => {
    const u = c.user;
    if (u.role !== 'admin' && u.status !== 'approved') throw new HttpError(403, 'Your account has not been approved by an admin yet');
    const st = c.url.searchParams.get('status');
    let rows;
    if (u.role === 'admin') {
      const q = (c.url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 60);
      rows = (st ? all('SELECT * FROM deals WHERE status=? ORDER BY updated_at DESC LIMIT 1000', st) : all('SELECT * FROM deals ORDER BY updated_at DESC LIMIT 1000'));
      if (q) rows = rows.filter((d) => (d.title + ' ' + nameOf(d.brand_id) + ' ' + nameOf(d.creator_id) + ' #' + d.id).toLowerCase().includes(q));
      rows = rows.slice(0, 300);
    }
    else rows = all('SELECT * FROM deals WHERE brand_id=? OR creator_id=? ORDER BY updated_at DESC LIMIT 300', u.id, u.id);
    rows.forEach(ensureMs);
    return { items: rows.map((d) => view(d, u)), config: cfgOut() };
  });
  const cfgOut = () => ({ minInr: MIN_INR, maxInr: MAX_INR, creatorFeePct: CREATOR_FEE, brandFeePct: BRAND_FEE, maxRevisions: MAX_REVISIONS, reviewDays: REVIEW_DAYS, maxParts: MAX_PARTS, uploadMaxMb: Math.round(UPLOAD_MAX / 1048576), keyId: payments.mode === 'razorpay' ? payments.keyId : null });
  route('GET', '/api/deals/:id', 'user', (c) => ({ deal: view(access(c, c.params.id), c.user, true), config: cfgOut() }));

  /* ---------- creator actions ---------- */
  route('POST', '/api/deals/:id/accept', 'creator', (c) => {
    const d = access(c, c.params.id); can(c, d, 'accept');
    const cr = getUser(d.creator_id); if (!payReady(cr)) throw bad('Your payout account is not ready yet. Finish payout setup on your profile first.');
    const first = msRows(d.id)[0];
    if (!move(d.id, ['offered'], 'pending_payment')) throw new HttpError(409, 'Already handled');
    run("UPDATE deal_milestones SET status='payable' WHERE id=?", first.id);
    event(d.id, c.user.id, 'Creator', 'Offer accepted. Waiting for the brand to pay the first part.');
    notify(d.brand_id, d.id, `${c.user.name} accepted "${d.title}". You can pay now.`);
    return { deal: view(getDeal(d.id), c.user, true) };
  });
  route('POST', '/api/deals/:id/decline', 'creator', (c) => {
    const d = access(c, c.params.id); can(c, d, 'decline');
    if (!move(d.id, ['offered'], 'declined')) throw new HttpError(409, 'Already handled');
    event(d.id, c.user.id, 'Creator', 'Offer declined'); notify(d.brand_id, d.id, `${c.user.name} declined "${d.title}"`);
    return { deal: view(getDeal(d.id), c.user, true) };
  });
  route('POST', '/api/deals/:id/start', 'creator', (c) => {
    const d = access(c, c.params.id); can(c, d, 'start');
    if (!move(d.id, ['payment_secured'], 'in_progress')) throw new HttpError(409, 'Already handled');
    event(d.id, c.user.id, 'Creator', 'Work started'); notify(d.brand_id, d.id, `${c.user.name} started work on "${d.title}"`);
    return { deal: view(getDeal(d.id), c.user, true) };
  });
  route('POST', '/api/deals/:id/withdraw', 'creator', async (c) => {
    const d = access(c, c.params.id); can(c, d, 'withdraw');
    const ms = currentMs(msRows(d.id));
    await refundMs(d, ms, c.user.id, 'Creator', 'Creator withdrew from the collaboration. The payment for this part is returned to the brand.');
    return { deal: view(getDeal(d.id), c.user, true) };
  });

  const sniff = (b) => {
    if (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
    if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
    if (b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp') return 'video/mp4';
    if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
    return null;
  };
  const cleanUrl = (v) => {
    const s = String(v || '').trim(); if (!s) return '';
    if (s.length > 300) throw bad('A link is too long');
    let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (e) { throw bad('One of the links is not valid'); }
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw bad('One of the links is not valid');
    return u.href;
  };

  /* Large proof files (phone videos) are streamed to disk, never base64 in the JSON body. */
  route('POST', '/api/deals/:id/proofs/file', 'creator', (c) => new Promise((resolve, reject) => {
    let d;
    try { d = access(c, c.params.id); can(c, d, 'submit'); } catch (e) { return reject(e); }
    const raw = String(c.req.headers['x-file-name'] || 'proof').replace(/[^\w. -]/g, '_').slice(0, 80) || 'proof';
    const tmpName = crypto.randomBytes(12).toString('hex') + '.part';
    const finalName = tmpName.replace('.part', '');
    const tmp = path.join(UPLOAD_DIR, tmpName), dest = path.join(UPLOAD_DIR, finalName);
    const out = fs.createWriteStream(tmp);
    let n = 0, sniffed = Buffer.alloc(0), done = false;
    const fail = (status, msg) => {
      if (done) return; done = true;
      try { c.req.destroy(); } catch (e) {}
      try { out.destroy(); } catch (e) {}
      try { fs.rmSync(tmp, { force: true }); } catch (e) {}
      reject(new HttpError(status, msg));
    };
    c.req.on('data', (chunk) => {
      if (done) return;
      n += chunk.length;
      if (sniffed.length < 16) sniffed = Buffer.concat([sniffed, chunk.subarray(0, 16 - sniffed.length)]);
      if (n > UPLOAD_MAX) return fail(413, `That video is too large (max ${Math.round(UPLOAD_MAX / 1048576)} MB).`);
      if (!out.write(chunk)) { c.req.pause(); out.once('drain', () => c.req.resume()); }
    });
    c.req.on('aborted', () => fail(400, 'The upload stopped. Please try again.'));
    c.req.on('error', () => fail(400, 'The upload stopped. Please try again.'));
    c.req.on('end', () => {
      out.end(() => {
        if (done) return;
        const mime = sniff(fs.readFileSync(tmp));
        const isImage = mime && mime.startsWith('image/');
        if (!mime) { try { fs.rmSync(tmp, { force: true }); } catch (e) {} return fail(400, 'Upload a PNG, JPEG, WebP, MP4 or WebM file, or paste a link'); }
        if (isImage && n > IMAGE_MAX) { try { fs.rmSync(tmp, { force: true }); } catch (e) {} return fail(413, 'That screenshot is too large (max 6 MB).'); }
        if (!n) { try { fs.rmSync(tmp, { force: true }); } catch (e) {} return fail(400, 'The file is empty'); }
        try { fs.renameSync(tmp, dest); } catch (e) { return fail(500, 'The file could not be saved'); }
        const r = run('INSERT INTO proof_uploads(deal_id,creator_id,at,name,mime,size,stored_name) VALUES(?,?,?,?,?,?,?)', d.id, c.user.id, now(), raw, mime, n, finalName);
        done = true;
        resolve({ upload: { id: Number(r.lastInsertRowid), name: raw, mime, size: n } });
      });
    });
  }), { raw: true });

  function proofFile(c, p) {
    if (p.stored_name) {
      const file = path.join(UPLOAD_DIR, path.basename(p.stored_name));
      if (!fs.existsSync(file)) throw new HttpError(404, 'Not found');
      const total = fs.statSync(file).size;
      const h = { 'Content-Type': p.mime, 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes', 'Content-Disposition': 'inline' };
      const m = /^bytes=(\d*)-(\d*)$/.exec(c.req.headers.range || '');
      let start = 0, end = total - 1, status = 200;
      if (m && (m[1] || m[2])) {
        start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2]));
        end = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
        if (start > end || start >= total) { c.res.writeHead(416, { ...securityHeaders(), 'Content-Range': `bytes */${total}` }); c.res.end(); return; }
        status = 206; h['Content-Range'] = `bytes ${start}-${end}/${total}`;
      }
      c.res.writeHead(status, { ...securityHeaders(), ...h, 'Content-Length': end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(c.res);
      return;
    }
    const buf = Buffer.from(p.data || []), total = buf.length;
    let status = 200, body = buf; const h = { 'Content-Type': p.mime, 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes', 'Content-Disposition': 'inline' };
    const m = /^bytes=(\d*)-(\d*)$/.exec(c.req.headers.range || '');
    if (m && (m[1] || m[2])) {
      const s = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2])), e = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      if (s > e || s >= total) { c.res.writeHead(416, { ...securityHeaders(), 'Content-Range': `bytes */${total}` }); c.res.end(); return; }
      status = 206; body = buf.subarray(s, e + 1); h['Content-Range'] = `bytes ${s}-${e}/${total}`;
    }
    c.res.writeHead(status, { ...securityHeaders(), ...h, 'Content-Length': body.length }); c.res.end(body);
  }

  route('POST', '/api/deals/:id/proof', 'creator', (c) => {
    const d = access(c, c.params.id); can(c, d, 'submit');
    const b = c.body;
    const ms = currentMs(msRows(d.id));
    const links = (Array.isArray(b.links) ? b.links : []).slice(0, 5).map(cleanUrl).filter(Boolean);
    const note = str(b.note, 'Note', { optional: true, max: 600 });
    let file = null;
    if (b.fileId) {
      const up = one('SELECT * FROM proof_uploads WHERE id=? AND deal_id=? AND creator_id=? AND attached=0', Number(b.fileId), d.id, c.user.id);
      if (!up) throw bad('That upload was not found. Please choose the file again.');
      file = { upload: up, name: up.name, mime: up.mime };
    } else if (b.file) {
      /* Small files from older clients still arrive as a data URL. */
      const m = /^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.file.data || ''));
      if (!m) throw bad('That file could not be read');
      const buf = Buffer.from(m[1], 'base64');
      if (buf.length > 2 * 1024 * 1024) throw bad('The file is too large. Refresh the page and upload it again.');
      const mime = sniff(buf); if (!mime) throw bad('Upload a PNG, JPEG, WebP, MP4 or WebM file, or paste a link');
      file = { buf, mime, name: String(b.file.name || 'proof').replace(/[^\w. -]/g, '_').slice(0, 60) };
    }
    if (!links.length && !file) throw bad('Add at least one link or file as proof');
    const round = d.revisions_used + 1;
    db.exec('BEGIN');
    try {
      if (!move(d.id, ['payment_secured', 'in_progress'], 'proof_submitted', { proof_at: now() })) throw new HttpError(409, 'Already handled');
      if (!moveMs(ms.id, ['funded'], 'proof', { proof_at: now() })) { db.exec('ROLLBACK'); throw new HttpError(409, 'That part is not ready for proof'); }
      links.forEach((u, i) => run("INSERT INTO deal_proofs(deal_id,at,round,kind,url,note,milestone_id) VALUES(?,?,?,'link',?,?,?)", d.id, now(), round, u, i === 0 && !file ? note : null, ms.id));
      if (file && file.upload) run("INSERT INTO deal_proofs(deal_id,at,round,kind,note,file_name,mime,size,stored_name,milestone_id) VALUES(?,?,?,'file',?,?,?,?,?,?)", d.id, now(), round, note || null, file.name, file.mime, file.upload.size, file.upload.stored_name, ms.id);
      else if (file) run("INSERT INTO deal_proofs(deal_id,at,round,kind,note,file_name,mime,size,data,milestone_id) VALUES(?,?,?,'file',?,?,?,?,?,?)", d.id, now(), round, note || null, file.name, file.mime, file.buf.length, file.buf, ms.id);
      if (file && file.upload) run('UPDATE proof_uploads SET attached=1 WHERE id=?', file.upload.id);
      event(d.id, c.user.id, 'Creator', `Proof submitted for part ${ms.seq} (${ms.title})`);
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch (x) {} throw e; }
    notify(d.brand_id, d.id, `${c.user.name} submitted proof for "${d.title}". Review it and approve to release this part's payment.`);
    return { deal: view(getDeal(d.id), c.user, true) };
  });
  route('GET', '/api/deals/:id/proofs/:pid/file', 'user', (c) => {
    const d = access(c, c.params.id);
    const p = one("SELECT * FROM deal_proofs WHERE id=? AND deal_id=? AND kind='file'", Number(c.params.pid), d.id);
    if (!p) throw new HttpError(404, 'Not found');
    proofFile(c, p);
    return { _handled: true };
  });

  /* ---------- brand actions ---------- */
  route('POST', '/api/deals/:id/cancel', 'brand', (c) => {
    const d = access(c, c.params.id); can(c, d, 'cancel');
    if (!move(d.id, ['offered', 'pending_payment'], 'cancelled')) throw new HttpError(409, 'Already handled');
    event(d.id, c.user.id, 'Brand', 'Offer cancelled before payment'); notify(d.creator_id, d.id, `"${d.title}" was cancelled by the brand`);
    return { deal: view(getDeal(d.id), c.user, true) };
  });

  route('POST', '/api/deals/:id/pay', 'brand', async (c) => {
    if (payments.mode !== 'razorpay') throw new HttpError(503, 'Payments are not switched on yet');
    if (limited('pay:' + c.user.id, 12, 600e3)) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
    let d = access(c, c.params.id); can(c, d, 'pay');
    const cr = getUser(d.creator_id);
    if (!cr || cr.status !== 'approved' || !payReady(cr)) throw new HttpError(409, 'The creator cannot receive payments right now');
    const ms = currentMs(msRows(d.id));
    if (ms.status !== 'payable') throw new HttpError(409, 'This part is not waiting for payment');
    /* Reuse the open order so one part never has two live orders. */
    if (!ms.order_id || ms.payout_account !== cr.payout_ref) {
      const o = await payments.createOrder({ amountPaise: ms.total_paise, receipt: `deal_${d.id}_p${ms.seq}_` + crypto.randomBytes(3).toString('hex'), accountId: cr.payout_ref, transferPaise: ms.net_paise, notes: { deal_id: String(d.id), milestone: String(ms.seq) } });
      if (!o || !o.id || o.amount !== ms.total_paise) throw new HttpError(502, 'The payment provider returned an unexpected order');
      const r = run("UPDATE deal_milestones SET order_id=?, payout_account=? WHERE id=? AND status='payable' AND order_id IS ?", o.id, cr.payout_ref, ms.id, ms.order_id);
      if (r.changes !== 1) throw new HttpError(409, 'Another payment attempt is in progress. Refresh and try again.');
      run("UPDATE deals SET order_id=?, payout_account=?, updated_at=? WHERE id=?", o.id, cr.payout_ref, now(), d.id);
      event(d.id, c.user.id, 'Brand', `Payment started for part ${ms.seq} (${ms.title})`);
      d = getDeal(d.id);
    }
    return { checkout: { keyId: payments.keyId, orderId: ms.order_id || d.order_id, amount: ms.total_paise, currency: 'INR', name: 'clearcollab', description: `${d.title} — part ${ms.seq}: ${ms.title}`.slice(0, 120), milestone: { seq: ms.seq, title: ms.title } } };
  });

  route('POST', '/api/deals/:id/verify', 'brand', async (c) => {
    const d = access(c, c.params.id);
    const orderId = String(c.body.orderId || ''), paymentId = String(c.body.paymentId || ''), sig = String(c.body.signature || '');
    if (!/^order_\w{6,40}$/.test(orderId) || !/^pay_\w{6,40}$/.test(paymentId) || !/^[a-f0-9]{64}$/.test(sig)) throw bad('Invalid payment details');
    const ms = one('SELECT * FROM deal_milestones WHERE order_id=? AND deal_id=?', orderId, d.id);
    if (!ms) throw bad('That payment does not belong to this collaboration');
    if (!payments.verifyCheckout(orderId, paymentId, sig)) { log(c.user.id, 'deal-bad-signature', d.id); throw bad('The payment could not be verified'); }
    const nd = await fundDeal(d, paymentId, 'System');
    return { deal: view(nd, c.user, true) };
  });

  route('POST', '/api/deals/:id/approve', 'brand', async (c) => {
    if (c.body.confirm !== true) throw bad('Please confirm that you want to release the payment');
    const d = access(c, c.params.id);
    if (d.status === 'released') return { deal: view(d, c.user, true) };
    can(c, d, 'approve');
    const ms = currentMs(msRows(d.id));
    if (d.status === 'proof_submitted' && !one("SELECT 1 FROM deal_proofs WHERE deal_id=? AND round=? AND milestone_id=?", d.id, d.revisions_used + 1, ms.id)) throw bad('There is no proof to approve');
    await releaseMs(d, ms, c.user.id, 'Brand', `Brand approved part ${ms.seq} (${ms.title}). Payment released to the creator.`);
    return { deal: view(getDeal(d.id), c.user, true) };
  });

  route('POST', '/api/deals/:id/changes', 'brand', (c) => {
    const d = access(c, c.params.id); can(c, d, 'changes');
    const ms = currentMs(msRows(d.id));
    const note = str(c.body.note, 'What should change', { min: 5, max: 600 });
    if (!move(d.id, ['proof_submitted'], 'in_progress', { revisions_used: d.revisions_used + 1 })) throw new HttpError(409, 'Already handled');
    moveMs(ms.id, ['proof'], 'funded', { proof_at: null });
    event(d.id, c.user.id, 'Brand', `Changes requested for part ${ms.seq}: ` + note);
    notify(d.creator_id, d.id, `${c.user.name} asked for changes on "${d.title}"`);
    return { deal: view(getDeal(d.id), c.user, true) };
  });

  /* ---------- disputes ---------- */
  route('POST', '/api/deals/:id/dispute', 'member', (c) => {
    const d = access(c, c.params.id); can(c, d, 'dispute');
    const reason = str(c.body.reason, 'Reason', { min: 20, max: 1000 });
    const by = c.user.id === d.brand_id ? 'Brand' : 'Creator';
    if (!move(d.id, ['proof_submitted', 'payment_secured', 'in_progress'], 'disputed', { dispute_by: c.user.id, dispute_reason: reason, dispute_at: now() })) throw new HttpError(409, 'Already handled');
    event(d.id, c.user.id, by, 'Dispute opened: ' + reason);
    log(c.user.id, 'deal-dispute', d.id);
    notify(c.user.id === d.brand_id ? d.creator_id : d.brand_id, d.id, `A dispute was opened on "${d.title}". The payment stays held until an admin decides.`);
    return { deal: view(getDeal(d.id), c.user, true) };
  });
  route('POST', '/api/admin/deals/:id/resolve', 'admin', async (c) => {
    const d = access(c, Number(c.params.id)); if (!d) throw new HttpError(404, 'Not found');
    can(c, d, 'resolve');
    const outcome = oneOf(c.body.outcome, ['release', 'refund'], 'outcome'), note = str(c.body.note, 'Decision note', { min: 10, max: 600 });
    const ms = currentMs(msRows(d.id));
    if (!ms || !ms.payment_id) throw new HttpError(409, 'No payment is attached to this collaboration');
    if (outcome === 'release') await releaseMs(d, ms, c.user.id, 'Admin', `Admin decision: part ${ms.seq} payment released to the creator. ` + note);
    else await refundMs(d, ms, c.user.id, 'Admin', 'Admin decision: payment returned to the brand. ' + note);
    return { deal: view(getDeal(d.id), c.user, true) };
  });

  /* ---------- messages, receipts, reports ---------- */
  const CONTACT = /[\w.+-]+@[\w-]+\.[\w.-]+|(?:\d[\s().-]*){9,}/;
  route('POST', '/api/deals/:id/messages', 'member', (c) => {
    const d = access(c, c.params.id);
    if (c.user.id !== d.brand_id && c.user.id !== d.creator_id) throw new HttpError(403, 'Only the brand and creator can message here');
    if (['declined', 'cancelled'].includes(d.status)) throw new HttpError(409, 'This collaboration is closed');
    if (limited('msg:' + c.user.id, 40, 600e3)) throw new HttpError(429, 'Too many messages. Try again in a few minutes.');
    const text = str(c.body.text, 'Message', { min: 1, max: 1000 });
    if (CONTACT.test(text)) throw bad('Please keep emails and phone numbers out of messages. Everything you need is on this page, and payments stay protected only when you work here.');
    run('INSERT INTO deal_messages(deal_id,at,sender_id,text) VALUES(?,?,?,?)', d.id, now(), c.user.id, text);
    notify(c.user.id === d.brand_id ? d.creator_id : d.brand_id, d.id, `New message from ${c.user.name} about "${d.title}"`);
    return { deal: view(getDeal(d.id), c.user, true) };
  });
  route('GET', '/api/deals/:id/receipt', 'member', (c) => {
    const d = access(c, c.params.id);
    if (!d.funded_at) throw new HttpError(409, 'There is no payment to show yet');
    const sd = side(d, c.user), v = view(d, c.user, true);
    return { receipt: { number: 'CC-' + String(d.id).padStart(6, '0'), title: d.title, brand: v.brand.name, creator: v.creator.name, status: v.label, paidAt: d.funded_at, releasedAt: d.released_at, money: v.money, side: sd, ledger: v.ledger, milestones: v.payments, paymentRef: d.payment_id } };
  });
  route('POST', '/api/deals/:id/report', 'member', (c) => {
    const d = access(c, c.params.id);
    if (c.user.id !== d.brand_id && c.user.id !== d.creator_id) throw new HttpError(403, 'Not allowed');
    if (limited('report:' + c.user.id, 5, 3600e3)) throw new HttpError(429, 'Too many reports. Try again later.');
    const reason = str(c.body.reason, 'What happened', { min: 10, max: 1000 });
    run('INSERT INTO reports(deal_id,reporter_id,target_id,reason,at) VALUES(?,?,?,?,?)', d.id, c.user.id, c.user.id === d.brand_id ? d.creator_id : d.brand_id, reason, now());
    event(d.id, c.user.id, c.user.id === d.brand_id ? 'Brand' : 'Creator', 'Reported a problem to the admin team');
    log(c.user.id, 'report', d.id);
    return { ok: true };
  });
  route('GET', '/api/admin/reports', 'admin', () => ({
    items: all("SELECT r.id, r.deal_id AS dealId, r.reason, r.status, r.at, r.closed_note AS note, d.title, (SELECT name FROM users WHERE id=r.reporter_id) AS reporter, (SELECT name FROM users WHERE id=r.target_id) AS target FROM reports r JOIN deals d ON d.id=r.deal_id ORDER BY (r.status='open') DESC, r.id DESC LIMIT 200")
  }));
  route('POST', '/api/admin/reports/:id/close', 'admin', (c) => {
    const note = str(c.body.note, 'Note', { min: 3, max: 400 });
    const r = run("UPDATE reports SET status='closed', closed_note=? WHERE id=? AND status='open'", note, Number(c.params.id));
    if (r.changes !== 1) throw new HttpError(404, 'Report not found or already closed');
    log(c.user.id, 'report-closed', Number(c.params.id));
    return { ok: true };
  });

  /* ---------- history and notifications ---------- */
  route('GET', '/api/transactions', 'member', (c) => {
    const rows = all('SELECT d.id AS dealId, d.title, d.brand_id, d.creator_id FROM deals d WHERE d.brand_id=? OR d.creator_id=?', c.user.id, c.user.id);
    const items = [];
    for (const d of rows) for (const l of ledgerFor(d.dealId, c.user.id === d.brand_id ? 'brand' : 'creator')) items.push({ ...l, dealId: d.dealId, title: d.title });
    items.sort((a, b) => (a.at < b.at ? 1 : -1));
    return { items: items.slice(0, 500) };
  });
  route('GET', '/api/notifications', 'user', (c) => ({
    unread: one('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read=0', c.user.id).n,
    items: all('SELECT id, deal_id AS dealId, at, text, read FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 40', c.user.id)
  }));
  route('POST', '/api/notifications/read', 'user', (c) => { run('UPDATE notifications SET read=1 WHERE user_id=?', c.user.id); return { ok: true }; });

  /* ---------- Razorpay webhook ---------- */
  route('POST', '/api/webhooks/razorpay', 'none', async (c) => {
    if (!payments.webhookConfigured) throw new HttpError(503, 'Webhook is not configured');
    const sig = c.req.headers['x-razorpay-signature'];
    if (!payments.verifyWebhook(c.rawBody, sig)) throw new HttpError(400, 'Bad signature');
    const ev = c.body || {}, type = String(ev.event || '');
    const evId = String(c.req.headers['x-razorpay-event-id'] || crypto.createHash('sha256').update(c.rawBody).digest('hex'));
    if (one('SELECT 1 FROM webhook_events WHERE id=?', evId)) return { ok: true, duplicate: true };
    const pay = ev.payload && ev.payload.payment && ev.payload.payment.entity;
    if (pay && pay.id && ['payment.authorized', 'payment.captured', 'order.paid', 'payment.failed'].includes(type)) {
      let d = pay.order_id ? one("SELECT d.* FROM deals d JOIN deal_milestones m ON m.deal_id=d.id WHERE m.order_id=?", pay.order_id) : null;
      if (!d && pay.order_id) d = one('SELECT * FROM deals WHERE order_id=?', pay.order_id);
      if (!d && pay.notes && pay.notes.deal_id) d = getDeal(Number(pay.notes.deal_id));
      if (d && type === 'payment.failed') { event(d.id, null, 'System', 'A payment attempt failed. You can try again.'); }
      else if (d) await fundDeal(d, pay.id, 'System');
    }
    run('INSERT OR IGNORE INTO webhook_events(id,type,at) VALUES(?,?,?)', evId, type.slice(0, 60), now());
    return { ok: true };
  }, { rawText: true });
}

module.exports = { register };

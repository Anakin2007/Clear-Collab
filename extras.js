'use strict';
/* Creator payout onboarding, reviews, brand verification, campaigns, admin finance tools, backups. */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const payments = require('./payments');

function register(ctx) {
  const { db, route, HttpError, bad, str, oneOf, log, now, limited, DATA_DIR, securityHeaders, dealHooks } = ctx;
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const getUser = (id) => one('SELECT * FROM users WHERE id=?', id);

  db.exec(`
CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER NOT NULL REFERENCES deals(id), author_id INTEGER NOT NULL, target_id INTEGER NOT NULL, stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5), text TEXT, at TEXT NOT NULL, UNIQUE(deal_id, author_id));
CREATE INDEX IF NOT EXISTS ix_reviews_target ON reviews(target_id);
CREATE TABLE IF NOT EXISTS campaigns(id INTEGER PRIMARY KEY AUTOINCREMENT, brand_id INTEGER NOT NULL REFERENCES users(id), title TEXT NOT NULL, brief TEXT NOT NULL, deliverables TEXT NOT NULL, budget_inr INTEGER NOT NULL, due_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS applications(id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER NOT NULL REFERENCES campaigns(id), creator_id INTEGER NOT NULL REFERENCES users(id), pitch TEXT NOT NULL, price_inr INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'applied', deal_id INTEGER, at TEXT NOT NULL, UNIQUE(campaign_id, creator_id));
`);
  const payReady = (u) => !!u && !!u.payout_ref && (u.payout_state || 'ready') === 'ready';

  /* ================= Creator payout onboarding =================
     The creator's PAN and bank details go straight to Razorpay and are never stored here.
     We keep only the linked account id, the last 4 digits of the account, and a state. */
  const PAN = /^[A-Z]{3}P[A-Z][0-9]{4}[A-Z]$/, IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/, VPA = /^[\w.-]{2,60}@[A-Za-z]{2,30}$/;
  const digits = (v) => String(v || '').replace(/\D/g, '');

  /* Razorpay reports whether the account is active and the bank or UPI check passed. Only when both say so is it "ready". */
  function stateFrom(acc) {
    const pc = acc && acc.product_config, status = acc && acc.status;
    if (status && /suspend|reject|closed/i.test(status)) return 'failed';
    const act = pc && pc.activation_status, sa = pc && pc.active_configuration && (pc.active_configuration.settlement_accounts || [])[0];
    const ver = sa && sa.verification_status;
    if (act && /suspend|reject/i.test(act)) return 'failed';
    if (ver && /fail/i.test(ver)) return 'failed';
    if (act === 'activated' && ver === 'verified') return 'ready';
    if (act === 'needs_clarification') return 'needs_info';
    return 'pending';
  }
  async function refreshPayout(u) {
    if (!u.payout_ref) throw new HttpError(409, 'No payout account yet');
    let acc; try { acc = await payments.fetchLinkedAccount(u.payout_ref); } catch (e) { throw new HttpError(502, 'Razorpay did not answer. Check again in a few minutes.'); }
    const st = stateFrom(acc);
    /* A state never goes backwards to "ready" without Razorpay saying so, and a ready account only changes if Razorpay says it failed. */
    const cur = u.payout_state || 'ready';
    const next = cur === 'ready' && st === 'pending' ? 'ready' : st;
    if (next !== cur) { run('UPDATE users SET payout_state=? WHERE id=?', next, u.id); log(u.id, 'payout-state', u.id, next); }
    return next;
  }
  const payoutOut = (u) => ({ state: u.payout_ref ? (u.payout_state || 'ready') : '', last4: u.payout_last4 || '', method: u.payout_method || '' });

  route('GET', '/api/me/payout', 'creator', (c) => payoutOut(getUser(c.user.id)));
  route('POST', '/api/me/payout/setup', 'creator', async (c) => {
    if (payments.mode !== 'razorpay') throw new HttpError(503, 'Payments are not switched on yet');
    const u = getUser(c.user.id);
    if (u.status !== 'approved') throw new HttpError(403, 'Your account has not been approved yet');
    if (u.payout_ref && (u.payout_state || 'ready') !== 'failed') throw new HttpError(409, 'A payout account is already set up');
    const b = c.body;
    if (b.accept !== true) throw bad('Please accept the payout terms');
    const legalName = str(b.legalName, 'Name as on your PAN', { min: 4, max: 120 });
    const pan = String(b.pan || '').toUpperCase().replace(/\s/g, ''); if (!PAN.test(pan)) throw bad('Enter your personal PAN (for example ABCPE1234F)');
    const phone = digits(b.phone || u.phone).slice(-10); if (phone.length < 8) throw bad('Enter a valid phone number');
    const street = str(b.street, 'Street address', { min: 10, max: 255 }), city = str(b.city, 'City', { min: 2, max: 32 }), state = str(b.state, 'State', { min: 2, max: 32 });
    const postal = String(b.postalCode || '').trim(); if (!/^\d{6}$/.test(postal)) throw bad('Enter a 6-digit PIN code');
    const method = oneOf(b.method, ['bank_account', 'upi'], 'payout method');
    const benef = str(b.beneficiaryName, 'Account holder name', { min: 2, max: 120 });
    let settlement, last4;
    if (method === 'bank_account') {
      const acct = digits(b.accountNumber); if (acct.length < 5 || acct.length > 20) throw bad('Enter your bank account number');
      const ifsc = String(b.ifsc || '').toUpperCase().trim(); if (!IFSC.test(ifsc)) throw bad('Enter the 11-character IFSC code');
      settlement = { method: 'bank_account', bank_account: { account_number: acct, beneficiary_name: benef, code_type: 'ifsc', code: ifsc, currency: 'INR', is_default: true } }; last4 = acct.slice(-4);
    } else {
      const vpa = String(b.vpa || '').trim(); if (!VPA.test(vpa)) throw bad('Enter a valid UPI ID like name@bank');
      settlement = { method: 'upi', upi: { vpa, beneficiary_name: benef, currency: 'INR', is_default: true } }; last4 = vpa.split('@')[0].slice(-2);
    }
    if (limited('payout:' + u.id, 5, 3600e3)) throw new HttpError(429, 'Too many attempts. Try again in an hour.');
    const ref = `cc_${u.id}_${crypto.randomBytes(4).toString('hex')}`;
    const body = {
      type: 'route', tnc_accepted: true, reference_id: ref, legal_business_name: legalName, business_type: 'individual', phone,
      stakeholder: { name: legalName, email: u.email, phone: { primary: Number(phone) }, kyc: { pan }, addresses: { residential: { street, city, state, postal_code: postal, country: 'IN' } } },
      settlement_accounts: [settlement]
    };
    let acc;
    try { acc = await payments.createLinkedAccount(body, ref); }
    catch (e) { log(u.id, 'payout-setup-failed', u.id, String(e.status || '')); throw new HttpError(e.status >= 400 && e.status < 500 ? 400 : 502, e.status >= 400 && e.status < 500 ? 'Razorpay could not accept these details: ' + e.message : 'Razorpay is not reachable right now. Please try again.'); }
    if (!acc || !/^acc_[A-Za-z0-9]{8,30}$/.test(acc.id || '')) throw new HttpError(502, 'Razorpay returned an unexpected answer. Nothing was saved.');
    if (one('SELECT 1 FROM users WHERE payout_ref=? AND id<>?', acc.id, u.id)) throw new HttpError(409, 'That payout account is already linked to another member');
    const st = stateFrom(acc);
    run('UPDATE users SET payout_ref=?, payout_state=?, payout_last4=?, payout_method=? WHERE id=?', acc.id, st, last4, method, u.id);
    log(u.id, 'payout-setup', u.id, st);
    return payoutOut(getUser(u.id));
  });
  route('POST', '/api/me/payout/refresh', 'creator', async (c) => { if (limited('payref:' + c.user.id, 20, 3600e3)) throw new HttpError(429, 'Please wait a bit'); const u = getUser(c.user.id); await refreshPayout(u); return payoutOut(getUser(u.id)); });
  route('POST', '/api/admin/users/:id/payout/refresh', 'admin', async (c) => { const u = getUser(Number(c.params.id)); if (!u || u.role !== 'creator') throw new HttpError(404, 'Creator not found'); await refreshPayout(u); return payoutOut(getUser(u.id)); });
  async function pollPayouts() {
    if (payments.mode !== 'razorpay') return;
    for (const u of all("SELECT * FROM users WHERE payout_ref IS NOT NULL AND payout_state IN ('pending','needs_info')")) { try { await refreshPayout(u); } catch (e) { /* try again next time */ } }
  }

  /* ================= Brand verification (GSTIN) ================= */
  const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, CH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function gstinOk(g) {
    if (!GSTIN.test(g)) return false;
    let sum = 0;
    for (let i = 0; i < 14; i++) { const v = CH.indexOf(g[i]) * (i % 2 ? 2 : 1); sum += Math.floor(v / 36) + (v % 36); }
    return CH[(36 - (sum % 36)) % 36] === g[14];
  }
  route('POST', '/api/me/gstin', 'brand', (c) => {
    const g = String(c.body.gstin || '').toUpperCase().replace(/\s/g, '');
    if (!g) { run('UPDATE users SET gstin=NULL, verified_brand=0 WHERE id=?', c.user.id); return { ok: true, gstin: '' }; }
    if (!gstinOk(g)) throw bad('That GSTIN is not valid. Check all 15 characters.');
    if (one('SELECT 1 FROM users WHERE gstin=? AND id<>?', g, c.user.id)) throw bad('That GSTIN is already used by another brand');
    run('UPDATE users SET gstin=?, verified_brand=0 WHERE id=?', g, c.user.id);
    log(c.user.id, 'gstin-set', c.user.id);
    return { ok: true, gstin: g };
  });
  route('POST', '/api/admin/users/:id/verify', 'admin', (c) => {
    const u = getUser(Number(c.params.id));
    if (!u || u.role !== 'brand') throw new HttpError(404, 'Brand not found');
    const v = c.body.verified === true;
    if (v && !u.gstin) throw bad('This brand has not added a GSTIN');
    run('UPDATE users SET verified_brand=? WHERE id=?', v ? 1 : 0, u.id);
    log(c.user.id, v ? 'brand-verified' : 'brand-unverified', u.id);
    return { ok: true, verified: v };
  });

  /* ================= Reviews (hidden until both have reviewed, or 7 days after release) ================= */
  const reveal = (d, mine, theirs) => (mine && theirs) || (d.released_at && Date.parse(d.released_at) + 7 * 86400e3 < Date.now());
  route('GET', '/api/deals/:id/reviews', 'member', (c) => {
    const d = one('SELECT * FROM deals WHERE id=?', Number(c.params.id));
    if (!d || (c.user.id !== d.brand_id && c.user.id !== d.creator_id)) throw new HttpError(404, 'Not found');
    const mine = one('SELECT stars, text FROM reviews WHERE deal_id=? AND author_id=?', d.id, c.user.id);
    const theirs = one('SELECT stars, text FROM reviews WHERE deal_id=? AND author_id<>?', d.id, c.user.id);
    return { canReview: d.status === 'released' && !mine, mine: mine || null, theirs: reveal(d, mine, theirs) ? theirs || null : null, waiting: !!theirs && !reveal(d, mine, theirs) };
  });
  route('POST', '/api/deals/:id/review', 'member', (c) => {
    const d = one('SELECT * FROM deals WHERE id=?', Number(c.params.id));
    if (!d || (c.user.id !== d.brand_id && c.user.id !== d.creator_id)) throw new HttpError(404, 'Not found');
    if (d.status !== 'released') throw new HttpError(409, 'You can review after the payment is released');
    const stars = c.body.stars; if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw bad('Choose 1 to 5 stars');
    const text = str(c.body.text, 'Comment', { optional: true, max: 500 });
    const target = c.user.id === d.brand_id ? d.creator_id : d.brand_id;
    if (run('INSERT OR IGNORE INTO reviews(deal_id,author_id,target_id,stars,text,at) VALUES(?,?,?,?,?,?)', d.id, c.user.id, target, stars, text || null, now()).changes !== 1) throw new HttpError(409, 'You already reviewed this collaboration');
    log(c.user.id, 'review', d.id);
    return { ok: true };
  });

  /* ================= Campaigns ================= */
  const MIN_INR = Number(process.env.MIN_DEAL_INR) || 2000, MAX_INR = Number(process.env.MAX_DEAL_INR) || 500000;
  const campView = (x, u, full) => {
    const b = getUser(x.brand_id) || {};
    const v = { id: x.id, title: x.title, status: x.status, dueDate: x.due_date, budgetInr: x.budget_inr, createdAt: x.created_at, brand: { name: b.name || 'Deleted member', verified: !!b.verified_brand }, mine: x.brand_id === u.id };
    if (full) { v.brief = x.brief; v.deliverables = x.deliverables; }
    if (x.brand_id === u.id) v.applicants = one('SELECT COUNT(*) AS n FROM applications WHERE campaign_id=?', x.id).n;
    if (u.role === 'creator') { const a = one('SELECT status, price_inr AS priceInr, deal_id AS dealId FROM applications WHERE campaign_id=? AND creator_id=?', x.id, u.id); if (a) v.myApplication = a; }
    return v;
  };
  const myCampaign = (c, id) => { const x = one('SELECT * FROM campaigns WHERE id=?', Number(id)); if (!x || x.brand_id !== c.user.id) throw new HttpError(404, 'Campaign not found'); return x; };

  route('POST', '/api/campaigns', 'brand', (c) => {
    if (limited('camp:' + c.user.id, 10, 3600e3)) throw new HttpError(429, 'Too many campaigns. Try again later.');
    const b = c.body, title = str(b.title, 'Title', { min: 3, max: 80 }), brief = str(b.brief, 'Brief', { min: 10, max: 1500 }), del = str(b.deliverables, 'Deliverables', { min: 5, max: 600 });
    const due = String(b.dueDate || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(due)) || due < now().slice(0, 10)) throw bad('Choose a deadline in the future');
    if (!Number.isInteger(b.budgetInr) || b.budgetInr < MIN_INR || b.budgetInr > MAX_INR) throw bad(`The budget per creator must be a whole number of rupees between ₹${MIN_INR.toLocaleString('en-IN')} and ₹${MAX_INR.toLocaleString('en-IN')}`);
    const r = run('INSERT INTO campaigns(brand_id,title,brief,deliverables,budget_inr,due_date,created_at) VALUES(?,?,?,?,?,?,?)', c.user.id, title, brief, del, b.budgetInr, due, now());
    log(c.user.id, 'campaign-created', Number(r.lastInsertRowid));
    return { campaign: campView(one('SELECT * FROM campaigns WHERE id=?', Number(r.lastInsertRowid)), c.user, true) };
  });
  route('GET', '/api/campaigns', 'member', (c) => {
    if (c.user.status !== 'approved') throw new HttpError(403, 'Your account has not been approved yet');
    if (c.user.role === 'brand') return { items: all('SELECT * FROM campaigns WHERE brand_id=? ORDER BY id DESC LIMIT 100', c.user.id).map((x) => campView(x, c.user, false)) };
    const today = now().slice(0, 10);
    return { items: all("SELECT * FROM campaigns WHERE status='open' AND due_date>=? ORDER BY id DESC LIMIT 100", today).filter((x) => { const b = getUser(x.brand_id); return b && b.status === 'approved'; }).map((x) => campView(x, c.user, false)) };
  });
  route('GET', '/api/campaigns/:id', 'member', (c) => {
    if (c.user.status !== 'approved') throw new HttpError(403, 'Your account has not been approved yet');
    const x = one('SELECT * FROM campaigns WHERE id=?', Number(c.params.id));
    if (!x || (c.user.role === 'brand' && x.brand_id !== c.user.id) || (c.user.role === 'creator' && x.status !== 'open' && !one('SELECT 1 FROM applications WHERE campaign_id=? AND creator_id=?', x.id, c.user.id))) throw new HttpError(404, 'Campaign not found');
    const v = campView(x, c.user, true);
    if (x.brand_id === c.user.id) {
      v.applications = all('SELECT a.id, a.creator_id, a.pitch, a.price_inr AS priceInr, a.status, a.deal_id AS dealId, a.at FROM applications a WHERE a.campaign_id=? ORDER BY a.id', x.id).map((a) => {
        const u = getUser(a.creator_id) || {}, p = ctx.parse(u);
        return { id: a.id, name: u.name || 'Deleted member', handle: p.handle, platform: p.platform, niche: p.niche, followers: p.followers, rating: null, pitch: a.pitch, priceInr: a.priceInr, status: a.status, dealId: a.dealId, at: a.at, payReady: payReady(u) };
      });
    }
    return { campaign: v };
  });
  route('POST', '/api/campaigns/:id/apply', 'creator', (c) => {
    if (c.user.status !== 'approved') throw new HttpError(403, 'Your account has not been approved yet');
    const x = one("SELECT * FROM campaigns WHERE id=? AND status='open' AND due_date>=?", Number(c.params.id), now().slice(0, 10));
    if (!x) throw new HttpError(404, 'This campaign is closed');
    const br = getUser(x.brand_id); if (!br || br.status !== 'approved') throw new HttpError(404, 'This campaign is closed');
    if (!payReady(getUser(c.user.id))) throw bad('Finish your payout setup first, so the brand can pay you if they choose you');
    if (limited('apply:' + c.user.id, 30, 3600e3)) throw new HttpError(429, 'Too many applications. Try again later.');
    const pitch = str(c.body.pitch, 'Your pitch', { min: 10, max: 800 });
    const price = c.body.priceInr; if (!Number.isInteger(price) || price < MIN_INR || price > MAX_INR) throw bad(`Your price must be a whole number of rupees between ₹${MIN_INR.toLocaleString('en-IN')} and ₹${MAX_INR.toLocaleString('en-IN')}`);
    if (run('INSERT OR IGNORE INTO applications(campaign_id,creator_id,pitch,price_inr,at) VALUES(?,?,?,?,?)', x.id, c.user.id, pitch, price, now()).changes !== 1) throw new HttpError(409, 'You already applied');
    run('INSERT INTO notifications(user_id,deal_id,at,text) VALUES(?,?,?,?)', x.brand_id, null, now(), `${c.user.name} applied to "${x.title}"`);
    return { ok: true };
  });
  route('POST', '/api/campaigns/:id/close', 'brand', (c) => { const x = myCampaign(c, c.params.id); run("UPDATE campaigns SET status='closed' WHERE id=?", x.id); return { ok: true }; });
  /* Choosing an applicant creates a normal offer. The creator still has to accept and the brand still has to pay. */
  route('POST', '/api/campaigns/:id/applications/:aid/choose', 'brand', (c) => {
    const x = myCampaign(c, c.params.id);
    if (x.status !== 'open') throw new HttpError(409, 'This campaign is closed');
    const a = one('SELECT * FROM applications WHERE id=? AND campaign_id=?', Number(c.params.aid), x.id);
    if (!a) throw new HttpError(404, 'Application not found');
    if (a.status === 'chosen') throw new HttpError(409, 'You already chose this creator');
    const r = dealHooks.create(c.user, { creatorId: a.creator_id, title: x.title, brief: x.brief, deliverables: x.deliverables, dueDate: x.due_date, priceInr: a.price_inr });
    run("UPDATE applications SET status='chosen', deal_id=? WHERE id=?", r.deal.id, a.id);
    return { deal: r.deal };
  });

  /* ================= Admin finance ================= */
  route('GET', '/api/admin/finance', 'admin', () => {
    /* Count each released part, so a partly released collaboration still shows its money. */
    const rows = all("SELECT substr(released_at,1,7) AS month, COUNT(*) AS deals, SUM(total_paise) AS gross, SUM(brand_fee_paise+creator_fee_paise) AS fees, SUM(net_paise) AS payouts FROM deal_milestones WHERE status='released' AND released_at IS NOT NULL GROUP BY month ORDER BY month DESC LIMIT 24");
    /* Money held is counted per part: a part is held once paid and until it is released or refunded. */
    const held = one("SELECT COUNT(DISTINCT deal_id) AS n, COALESCE(SUM(total_paise),0) AS amt FROM deal_milestones WHERE status IN ('funded','proof')");
    return { months: rows, held: { deals: held.n, amount: held.amt } };
  });
  const csvCell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  route('GET', '/api/admin/deals.csv', 'admin', (c) => {
    const head = ['id', 'created', 'status', 'title', 'brand', 'creator', 'price_inr', 'brand_fee_inr', 'creator_fee_inr', 'brand_paid_inr', 'creator_receives_inr', 'parts', 'part_titles', 'funded_at', 'released_at', 'payment_id'];
    const name = (id) => (getUser(id) || {}).name;
    const parts = (id) => all('SELECT seq, title FROM deal_milestones WHERE deal_id=? ORDER BY seq', id);
    const lines = [head.join(',')].concat(all('SELECT * FROM deals ORDER BY id').map((d) => { const ps = parts(d.id); return [d.id, d.created_at, d.status, d.title, name(d.brand_id), name(d.creator_id), d.price_paise / 100, d.brand_fee_paise / 100, d.creator_fee_paise / 100, d.total_paise / 100, d.net_paise / 100, ps.length || 1, ps.map((p) => p.title).join(' | '), d.funded_at, d.released_at, d.payment_id].map(csvCell).join(','); }));
    const body = Buffer.from(lines.join('\n') + '\n', 'utf8');
    c.res.writeHead(200, { ...securityHeaders(), 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="clearcollab-deals.csv"', 'Cache-Control': 'no-store', 'Content-Length': body.length });
    c.res.end(body);
    log(c.user.id, 'export-deals', 0);
    return { _handled: true };
  });

  /* ================= Backups and system check ================= */
  const BACKUP_DIR = path.join(DATA_DIR, 'backups'), KEEP = Number(process.env.BACKUP_KEEP) || 7;
  const lastBackup = () => { try { const f = fs.readdirSync(BACKUP_DIR).filter((x) => x.endsWith('.db')).sort(); return f.length ? f[f.length - 1] : null; } catch (e) { return null; } };
  function backup(force) {
    try {
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
      const last = lastBackup();
      if (!force && last && Date.now() - fs.statSync(path.join(BACKUP_DIR, last)).mtimeMs < 23 * 3600e3) return;
      const name = 'clearcollab-' + new Date().toISOString().replace(/[:.]/g, '-') + '.db';
      db.exec(`VACUUM INTO '${path.join(BACKUP_DIR, name).replace(/'/g, "''")}'`);
      fs.chmodSync(path.join(BACKUP_DIR, name), 0o600);
      for (const old of fs.readdirSync(BACKUP_DIR).filter((x) => x.endsWith('.db')).sort().slice(0, -KEEP)) fs.rmSync(path.join(BACKUP_DIR, old), { force: true });
    } catch (e) { console.error('[backup]', e.message); if (ctx.reportError) ctx.reportError('backup', e); }
  }
  route('GET', '/api/admin/system', 'admin', () => {
    const last = lastBackup(); let at = null; try { if (last) at = fs.statSync(path.join(BACKUP_DIR, last)).mtime.toISOString(); } catch (e) { /* ignore */ }
    const mail = require('./mail');
    return { payments: payments.mode === 'razorpay', webhook: payments.webhookConfigured, email: !!mail.enabled, publicUrl: !!process.env.PUBLIC_URL, errorAlerts: !!process.env.ERROR_WEBHOOK_URL, lastBackup: at, backupsKept: KEEP };
  });
  route('POST', '/api/admin/backup', 'admin', (c) => { backup(true); log(c.user.id, 'backup', 0); return { ok: true, lastBackup: lastBackup() }; });

  route('POST', '/api/admin/maintenance', 'admin', async (c) => { if (dealHooks.tick) await dealHooks.tick(); await pollPayouts(); backup(false); log(c.user.id, 'maintenance', 0); return { ok: true }; });

  /* ================= Legal and contact details (shown only when you set them) ================= */
  route('GET', '/api/public/legal', 'none', () => ({
    legalName: process.env.LEGAL_NAME || '', address: process.env.COMPANY_ADDRESS || '', supportEmail: process.env.SUPPORT_EMAIL || '',
    grievanceName: process.env.GRIEVANCE_OFFICER || '', grievanceEmail: process.env.GRIEVANCE_EMAIL || ''
  }));

  setTimeout(() => { backup(false); pollPayouts(); }, 5000).unref();
  setInterval(() => { backup(false); pollPayouts(); }, 3600e3).unref();
}

module.exports = { register };

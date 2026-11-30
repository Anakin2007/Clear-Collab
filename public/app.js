'use strict';
/* clearcollab front end. Talks to the server in server.js. No demo data lives here. */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
const num = (n) => Number(n).toLocaleString('en-IN');
const NICHES = ['Food', 'Fitness', 'Beauty', 'Tech', 'Travel', 'Education', 'Fashion', 'Gaming', 'Other'];
const LANGS = ['English', 'Hindi', 'Telugu', 'Tamil', 'Other'];
const PLATFORMS = ['Instagram', 'YouTube', 'Other'];
const INDUSTRIES = ['D2C skincare', 'Snacks', 'Apparel', 'Gadgets', 'Fitness', 'Edtech', 'Local restaurant', 'Home decor', 'Other'];
const I18N = {
  en: { nav_creators: 'For Creators', nav_brands: 'For Brands', nav_how: 'How it works', nav_privacy: 'Your data', login: 'Log in', signup: 'Sign up',
    hero_h: 'Brand deals for creators who want clear pay, clear terms, and no chasing.', hero_sub: 'A membership community where creators and brands find each other for paid collaborations. Every member is reviewed by our team.',
    join: 'Join as a creator', hire: 'Join as a brand' },
  hi: { nav_creators: 'क्रिएटर्स के लिए', nav_brands: 'ब्रांड्स के लिए', nav_how: 'यह कैसे काम करता है', nav_privacy: 'आपका डेटा', login: 'लॉग इन', signup: 'साइन अप',
    hero_h: 'उन क्रिएटर्स के लिए ब्रांड डील, जो चाहते हैं साफ़ पैसा, साफ़ शर्तें और पीछे न भागना।', hero_sub: 'एक मेंबरशिप कम्युनिटी जहाँ क्रिएटर्स और ब्रांड्स पेड कोलैबोरेशन के लिए एक-दूसरे को ढूँढते हैं। हर सदस्य की हमारी टीम समीक्षा करती है।',
    join: 'क्रिएटर के रूप में जुड़ें', hire: 'ब्रांड के रूप में जुड़ें' },
  te: { nav_creators: 'క్రియేటర్ల కోసం', nav_brands: 'బ్రాండ్ల కోసం', nav_how: 'ఇది ఎలా పనిచేస్తుంది', nav_privacy: 'మీ డేటా', login: 'లాగిన్', signup: 'సైన్ అప్',
    hero_h: 'స్పష్టమైన చెల్లింపు, స్పష్టమైన నిబంధనలు, వెంటపడాల్సిన అవసరం లేని క్రియేటర్ల కోసం బ్రాండ్ డీల్స్.', hero_sub: 'చెల్లింపు కోలాబరేషన్ల కోసం క్రియేటర్లు, బ్రాండ్లు ఒకరినొకరు కనుగొనే సభ్యత్వ సముదాయం. ప్రతి సభ్యుడిని మా బృందం సమీక్షిస్తుంది.',
    join: 'క్రియేటర్‌గా చేరండి', hire: 'బ్రాండ్‌గా చేరండి' }
};
let lang = 'en', me = null, stats = { published: false };
let pub = { items: [], totals: { creators: 0, brands: 0 }, categories: { creator: [], brand: [] } }, logoV = Date.now();
try { lang = localStorage.getItem('cc-lang') || 'en'; } catch (e) {}
const t = (k) => (I18N[lang] && I18N[lang][k]) || I18N.en[k];

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (!r.ok) { const msg = j.error || 'Something went wrong. Please try again.'; const e = new Error(window.CC_I18N ? CC_I18N.t(msg) : msg); e.status = r.status; throw e; }
  return j;
}
let toastT;
function toast(m) {
  let e = $('.toast');
  if (!e) {
    e = document.createElement('div'); e.className = 'toast hide'; e.setAttribute('role', 'status');
    e.innerHTML = '<span class="toast-m"></span><button type="button" class="toast-x" aria-label="Dismiss">×</button>';
    e.querySelector('.toast-x').addEventListener('click', () => e.classList.add('hide'));
    document.body.appendChild(e);
  }
  e.querySelector('.toast-m').textContent = m;
  requestAnimationFrame(() => e.classList.remove('hide'));
  clearTimeout(toastT); toastT = setTimeout(() => e.classList.add('hide'), 4200);
}
const av = (n, sz = 40) => { let h = 0; for (const c of String(n)) h = (h * 31 + c.charCodeAt(0)) % 360; return `<span class="av" style="--h:${h};width:${sz}px;height:${sz}px;font-size:${Math.round(sz * .38)}px" aria-hidden="true">${esc(String(n).split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span>`; };
const fmtF = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.0', '') + 'k' : String(n));
const when = (iso) => { try { return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return ''; } };
const link = (w) => { w = String(w || '').trim(); if (!w) return ''; const u = /^https?:\/\//i.test(w) ? w : 'https://' + w; return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer nofollow">${esc(w)}</a>`; };
const STATUS = { pending: ['Waiting for approval', 'a'], approved: ['Approved', 'g'], rejected: ['Not approved', 'r'], suspended: ['Suspended', 'r'] };
const chip = (s) => `<span class="chip ${STATUS[s][1]}">${STATUS[s][0]}</span>`;
const faq = (items) => `<div class="faq">${items.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>`;
const inp = (id, label, o = {}) => `<div class="f"><label for="${id}">${label}</label><input id="${id}" name="${id}" type="${o.type || 'text'}" value="${esc(o.val ?? '')}" placeholder="${esc(o.ph || '')}" ${o.req ? 'required' : ''} ${o.min != null ? `min="${o.min}"` : ''} ${o.max ? `maxlength="${o.max}"` : ''} ${o.auto ? `autocomplete="${o.auto}"` : ''}>${o.type === 'password' ? `<button type="button" class="lnk" data-a="showpw" data-p="${id}" aria-pressed="false">Show password</button>` : ''}${o.hint ? `<small>${o.hint}</small>` : ''}</div>`;
const sel = (id, label, opts, val) => `<div class="f"><label for="${id}">${label}</label><select id="${id}" name="${id}">${opts.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${v == val ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select></div>`;
const checks = (name, label, opts, vals = []) => `<fieldset style="border:0;padding:0;margin:0 0 14px"><legend style="font-weight:600;font-size:.9rem;margin-bottom:6px">${label}</legend><div class="chk-row">${opts.map((o) => `<label class="chk"><input type="checkbox" name="${name}" value="${o}" ${vals.includes(o) ? 'checked' : ''}> ${o}</label>`).join('')}</div></fieldset>`;
const empty = (a, b, btn = '') => `<div class="empty card"><b>${a}</b><p>${b}</p>${btn}</div>`;

/* ---------- Layout ---------- */
function header(route) {
  const sel_ = `<select data-ch="lang" aria-label="Language"><option value="en" ${lang === 'en' ? 'selected' : ''}>English</option><option value="hi" ${lang === 'hi' ? 'selected' : ''}>हिन्दी</option><option value="te" ${lang === 'te' ? 'selected' : ''}>తెలుగు</option></select>`;
  let nav;
  if (me && me.role === 'admin') nav = [['admin', 'Admin'], ['account', 'Account']];
  else if (me && me.status === 'approved') nav = [['member', 'My profile'], ['directory', me.role === 'creator' ? 'Brands' : 'Creators'], ['campaigns', 'Campaigns'], ['collabs', 'Collaborations' + (notif.unread ? ` <span class="badge">${notif.unread}</span>` : '')], ['account', 'Account'], ['tools', 'Free tools']];
  else if (me) nav = [['waiting', 'My application'], ['tools', 'Free tools']];
  else nav = [['community', 'Community'], ['for-creators', t('nav_creators')], ['for-brands', t('nav_brands')], ['how-it-works', t('nav_how')], ['privacy', t('nav_privacy')], ['tools', 'Free tools']];
  const right = me ? `<span class="who">${av(me.name, 32)}<button class="btn ghost sm" data-a="logout">Log out</button></span>` : `<a class="btn ghost sm" href="#login">${t('login')}</a><a class="btn accent sm" href="#signup">${t('signup')}</a>`;
  return `<header class="hdr"><div class="wrap"><a class="logo" href="#home" aria-label="clearcollab home"><i>c</i><span>clear<em>collab</em></span></a><nav class="nav" id="site-nav" aria-label="Main">${nav.map(([r, l]) => `<a href="#${r}" class="${route === r ? 'on' : ''}"${route === r ? ' aria-current="page"' : ''}>${l}</a>`).join('')}<div class="lang-row"><span class="muted sm">Language</span>${sel_.replace('aria-label="Language"', 'aria-label="Language" style="width:100%"')}</div></nav><div class="right">${sel_}${right}</div><button class="menu-btn" type="button" data-a="menu" aria-expanded="false" aria-controls="site-nav" aria-label="Open menu">☰</button><div class="scrim" data-a="menu" aria-hidden="true"></div></div></header>`;
}
const footer = () => `<footer class="ftr"><div class="wrap"><div class="cols"><div><a class="logo" href="#home" style="margin-bottom:8px"><i>c</i><span>clear<em>collab</em></span></a><p class="muted">Clear pay, clear terms, and no chasing for creator brand deals.</p></div>
<div><b>Site</b><a href="#community">Community</a><a href="#for-creators">For creators</a><a href="#for-brands">For brands</a><a href="#how-it-works">How it works</a><a href="#learn">Learning hub</a></div>
<div><b>Trust</b><a href="#privacy">Your data, plainly</a><a href="#terms">Terms of use</a><span class="muted sm" style="max-width:220px">One essential cookie keeps you signed in. No tracking or advertising cookies.</span><a href="#refunds">Refunds and disputes</a><a href="#tools">Free tools</a></div>
<div><b>Early access</b><p class="muted sm">Every member is approved by a person on our team. Approved members can start collaborations where the payment is held until the brand approves the work.</p></div></div></div></footer>`;

/* ---------- Public pages ---------- */
function statBand() {
  if (!stats.published) return '';
  const tiles = [[stats.collabs, 'collaborations between creators and brands'], [stats.brands, 'brands involved'], [stats.creators, 'creators involved']];
  if (stats.totalAmount) tiles.push([inr(stats.totalAmount), 'total value of those collaborations']);
  return `<section class="band statband"><div class="wrap"><h2>Collaborations so far</h2><div class="grid g4" style="margin-top:12px">${tiles.map(([n, l]) => `<div><div class="kpi">${typeof n === 'number' ? num(n) : n}</div><div class="kpi-l">${l}</div></div>`).join('')}</div><p class="sm" style="margin:16px 0 0">Counted from our own records, as of ${esc(when(stats.asOf))}. Totals only. No names are shared.</p></div></section>`;
}
function pHome() {
  return `<section class="band hero-band"><div class="wrap hero"><div><div class="eyebrow">Early access · members reviewed by hand</div><h1>${t('hero_h')}</h1><p class="lead">${t('hero_sub')}</p><div class="flex"><a class="btn accent lg" href="#signup-creator">${t('join')}</a><a class="btn ghost lg" href="#signup-brand">${t('hire')}</a></div></div>
<aside class="card pop stack" style="gap:12px"><h3 style="margin:0">What is clearcollab?</h3><p class="muted" style="margin:0">A place where creators and brands meet for paid work. Creators show who they are and what they make. Brands show who they are and what they sell. Our team checks both sides before anyone gets in, so you are talking to real people.</p><div class="hero-steps" aria-hidden="true"><div class="hero-step"><i>✓</i>Creator applies</div><div class="hero-step"><i>✓</i>Our team approves</div><div class="hero-step now"><i>₹</i>Brand pays, money is held</div><div class="hero-step"><i>→</i>Proof approved, payment released</div></div><a class="btn ghost sm" href="#how-it-works" style="align-self:flex-start">See how it works</a></aside></div></section>
${statBand()}
${communityStrip()}
<section class="band${pub.items.length ? '' : ' alt'}"><div class="wrap"><div class="eyebrow">Why it exists</div><h2>Brand deals should not depend on luck</h2><div class="grid g2"><div class="card"><h3>For creators</h3><p class="muted" style="margin:0">Many creators get ghosted, underpaid, or asked to work for "exposure". It is hard to tell which brands are serious. clearcollab puts you in front of brands that were checked by a person, and keeps the focus on paid work.</p></div><div class="card"><h3>For brands</h3><p class="muted" style="margin:0">Small brands and local businesses want to work with creators but do not know who to trust. clearcollab lets you find creators by niche, language and city, and only shows you members who were approved.</p></div></div></div></section>
<section class="band"><div class="wrap"><div class="eyebrow">How it works</div><h2>Four steps, and you know where you stand</h2><ol class="flow"><li><b>Sign up</b><br><span class="muted sm">Tell us who you are. We ask only for what is needed to review you.</span></li><li><b>We review you</b><br><span class="muted sm">A person on our team looks at every application. You can check your status any time.</span></li><li><b>Get access</b><br><span class="muted sm">Approved creators see approved brands, and brands see creators. Contact details stay private.</span></li><li><b>Work together</b><br><span class="muted sm">Written deal terms and protected payments are being added step by step as members join.</span></li></ol></div></section>
<section class="band alt"><div class="wrap grid g2" style="align-items:center"><div><div class="eyebrow">Your data, plainly</div><h2>We show only what the other side needs</h2><p class="muted">Other members never see your email or phone number. Visitors see only a name, logo, category and short bio, and only for members who choose to be shown. Admins see your application so they can review it, and every decision is logged.</p><a class="btn ghost" href="#privacy">See exactly who sees what</a></div><div class="card"><ul class="muted" style="margin:0;padding-left:18px"><li>No selling or sharing of your data</li><li>No tracking or advertising cookies</li><li>Download or delete your data any time</li><li>Public numbers are totals, never names</li></ul></div></div></section>
<section class="band"><div class="wrap"><div class="between"><h2>Free tools, no sign-up needed</h2><a class="btn ghost sm" href="#tools">Open tools</a></div><div class="grid"><a class="card" href="#rate-calculator" style="text-decoration:none;color:inherit"><div class="ic">₹</div><h3 style="margin-top:12px">Rate calculator</h3><p class="muted" style="margin:0">Get a fair price range for a post, based on followers and engagement.</p></a><a class="card" href="#invoice-helper" style="text-decoration:none;color:inherit"><div class="ic">☰</div><h3 style="margin-top:12px">Invoice helper</h3><p class="muted" style="margin:0">A clean invoice layout with a GST field.</p></a><a class="card" href="#article-pricing" style="text-decoration:none;color:inherit"><div class="ic">✎</div><h3 style="margin-top:12px">How to price your first deal</h3><p class="muted" style="margin:0">A short guide in plain language.</p></a></div></div></section>
<section class="band alt"><div class="wrap" style="max-width:820px"><h2>Questions</h2>${faq(FAQ)}</div></section>
<section class="band"><div class="wrap" style="text-align:center"><h2>Ready to apply?</h2><p class="muted">Applying takes about two minutes. We will review it and you can check the result by logging in.</p><div class="flex" style="justify-content:center"><a class="btn accent lg" href="#signup-creator">${t('join')}</a><a class="btn ghost lg" href="#signup-brand">${t('hire')}</a></div></div></section>`;
}
const FAQ = [
  ['Is it free?', 'Joining is free during early access. Any fee on a future deal will be shown to you before you agree to anything.'],
  ['Who approves members?', 'A person on our team reviews every application. Nobody gets in automatically.'],
  ['How long does approval take?', 'We do not promise a fixed time. Log in any time to see where your application stands. If we say no or pause an account, you will see the reason.'],
  ['What can visitors see about me?', 'Only if you choose to be shown: your name, logo, category (niche or industry) and a short public bio you write yourself. Nothing else, and never your email or phone.'],
  ['What can other members see about me?', 'Creators appear to approved brands with name, handle, platform, niche, city, languages and follower count. Brands appear to approved creators with name, industry, city and website. Email and phone are never shown. You can also hide yourself from the directory.'],
  ['Can I delete my data?', 'Yes. In your account you can download everything we store about you, or delete your account. Deleting removes your details right away.'],
  ['How are payments protected?', 'A brand pays through Razorpay, a licensed payment company. The creator’s share is held and is released only after the brand approves the proof of work. If there is a disagreement, the money stays held and an admin decides. This is a delayed-settlement arrangement run by Razorpay, not a legal escrow account. We never see or store your card, UPI or bank details.'],
  ['Do I need many followers?', 'No. We welcome micro and nano creators, including regional-language creators.']
];
function pHow() {
  return `<section class="band"><div class="wrap"><div class="eyebrow">How it works</div><h1>From application to collaboration</h1><ol class="flow" style="margin-top:20px"><li><b>Apply</b><br><span class="muted sm">Creators share their platform, niche, city, languages and follower count. Brands share their name, industry, city and website.</span></li><li><b>Our team reviews</b><br><span class="muted sm">An admin checks the details and approves, or tells you why not.</span></li><li><b>Find each other</b><br><span class="muted sm">Approved members browse the other side of the community and see only the details listed on the Your data page.</span></li><li><b>Agree and deliver</b><br><span class="muted sm">The brand sends an offer, the creator accepts, the brand pays and the money is held. The creator uploads proof, the brand approves, and the payment is released.</span></li></ol></div></section>
<section class="band alt"><div class="wrap"><div class="between"><h2>What is live and what is next</h2></div><div class="grid g2"><div class="card"><span class="chip g">Live now</span><ul class="muted"><li>Applications reviewed by a person</li><li>Member profiles you control</li><li>Member directory with limited details</li><li>Download or delete your data</li><li>Collaboration offers with held payments, proof upload, approval and disputes</li><li>Free rate calculator and invoice helper</li></ul></div><div class="card"><span class="chip a">Planned</span><ul class="muted"><li>Campaign posts and applications</li><li>Written terms and templates</li><li>Reviews between members after a finished deal</li></ul></div></div><p class="sm muted" style="margin-top:12px">Planned features can change. We will not describe them as live until they are.</p></div></section>`;
}
function pForCreators() {
  return `<section class="band"><div class="wrap"><div class="eyebrow">For creators</div><h1>Be seen by brands that were checked first</h1><p class="lead muted" style="max-width:60ch">Built for creators with 5k to 100k followers, including regional-language creators.</p><a class="btn accent lg" href="#signup-creator">${t('join')}</a></div></section>
<section class="band alt"><div class="wrap grid">${[['A profile you control', 'Share your platform, niche, city, languages and followers. Edit or hide it any time.'], ['Reviewed brands only', 'Brands in the directory were approved by our team.'], ['Private contact details', 'Your email and phone are never shown to brands.'], ['Free tools', 'A rate calculator and an invoice helper, even before you are approved.']].map(([a, b]) => `<div class="card"><h3>${a}</h3><p class="muted" style="margin:0">${b}</p></div>`).join('')}</div></section>`;
}
function pForBrands() {
  return `<section class="band"><div class="wrap"><div class="eyebrow">For brands</div><h1>Find creators without agencies or guesswork</h1><p class="lead muted" style="max-width:60ch">Built for D2C startups and local businesses that want trustworthy creators.</p><a class="btn accent lg" href="#signup-brand">${t('hire')}</a></div></section>
<section class="band alt"><div class="wrap grid">${[['Search your way', 'Filter approved creators by niche, language and city.'], ['Reviewed creators only', 'Every creator in the directory was approved by our team.'], ['Your business, your terms', 'Only your brand name, industry, city and website are shown to creators.'], ['No sales calls', 'Sign up, get reviewed, start browsing.']].map(([a, b]) => `<div class="card"><h3>${a}</h3><p class="muted" style="margin:0">${b}</p></div>`).join('')}</div></section>`;
}
function visTable() {
  const rows = [
    ['Name (or brand name)', 'Yes', 'Yes, if you are listed', 'Only if you choose'], ['Logo and short public bio', 'Yes', 'Yes, if you are listed', 'Only if you choose'], ['Category (niche or industry)', 'Yes', 'Yes, if you are listed', 'Only if you choose'],
    ['Email address', 'Yes', 'Never', 'Never'], ['Phone number (optional)', 'Yes', 'Never', 'Never'],
    ['Creator: handle, platform, city, languages, followers', 'Yes', 'Brands, if you are listed', 'Never'], ['Brand: city, website', 'Yes', 'Creators, if you are listed', 'Never'],
    ['Collaboration details, proof and payment history', 'Yes (to settle disputes)', 'Only the brand and creator involved', 'Never'], ['Card, UPI or bank details', 'Never (entered on Razorpay only)', 'Never', 'Never'], ['Payout account id (set by admin)', 'Yes', 'Never', 'Never'],
    ['Your password', 'Never (stored as a one-way hash)', 'Never', 'Never']
  ];
  return `<div class="vis"><div class="r h"><span>What we store</span><span>Admin team</span><span>Other approved members</span><span>Public</span></div>${rows.map((r) => `<div class="r"><span>${r[0]}</span>${r.slice(1).map((c) => `<span class="${/^Yes|^Brands|^Creators|^Only/.test(c) ? 'y' : 'n'}">${c}</span>`).join('')}</div>`).join('')}</div>`;
}
function pPrivacy() {
  return `<section class="band"><div class="wrap" style="max-width:900px"><div class="eyebrow">Your data, plainly</div><h1>What we store, why, and who sees it</h1><p class="lead muted">We ask for the least we need to review you and to introduce you to the other side. Nothing else.</p>${visTable()}
<div class="grid g2" style="margin-top:24px"><div class="card"><h3>Why we need it</h3><p class="muted" style="margin:0">Name, email and city help our team decide whether an application is real. Platform, niche, languages and followers (or industry and website) are what the other side needs to decide if they want to work with you.</p></div>
<div class="card"><h3>What we do not do</h3><ul class="muted" style="margin:0;padding-left:18px"><li>We do not sell or share your data</li><li>We do not run ads or tracking</li><li>We do not show anyone publicly who has not chosen to be shown</li><li>We do not show your email or phone to members</li></ul></div>
<div class="card"><h3>Public numbers</h3><p class="muted" style="margin:0">If the home page shows collaboration numbers, they are totals uploaded by an admin. The file with names is not stored, and no names are ever published.</p></div>
<div class="card"><h3>Accountability</h3><p class="muted" style="margin:0">Every approval, rejection, suspension and data upload by an admin is written to a log. If we reject or suspend you, you see the reason.</p></div>
<div class="card"><h3>Your controls</h3><p class="muted" style="margin:0">Hide yourself from the directory, edit your details, download everything we store, or delete your account. All from your Account page.</p></div>
<div class="card"><h3>Cookies</h3><p class="muted" style="margin:0">One cookie keeps you logged in. It is not used for tracking.</p></div></div></div></section>`;
}
/* ---------- Public community: only name, logo, category and the public bio ---------- */
const lg = (x, sz = 46) => x.hasLogo ? `<img class="pimg" src="/api/public/logo/${x.id}?v=${logoV}" alt="Logo of ${esc(x.name)}" width="${sz}" height="${sz}" style="width:${sz}px;height:${sz}px" loading="lazy">` : av(x.name, sz);
const snip = (b, n = 110) => (b.length > n ? b.slice(0, n) + '…' : b);
const pubCard = (x) => `<a class="card person" href="#profile-${x.id}" style="text-decoration:none;color:inherit"><div class="who">${lg(x, 52)}<div style="min-width:0"><b>${esc(x.name)}</b><br><span class="chip t" style="margin-top:4px">${esc(x.category || (x.kind === 'brand' ? 'Brand' : 'Creator'))}</span></div></div>${x.bio ? `<p class="muted sm" style="margin:0">${esc(snip(x.bio))}</p>` : ''}</a>`;
const catTags = (list, k) => list.map((c) => `<button class="tag" data-a="cmcat" data-p="${k}|${esc(c.label)}" style="cursor:pointer">${esc(c.label)} · ${c.count}</button>`).join(' ');
function communityStrip() {
  if (!pub.items.length) return '';
  const tags = (list) => list.slice(0, 6).map((c) => `<span class="tag">${esc(c.label)} · ${c.count}</span>`).join(' ');
  return `<section class="band alt"><div class="wrap"><div class="between"><div><div class="eyebrow">Who is here</div><h2 style="margin:0">Creators and brands in the community</h2></div><a class="btn ghost sm" href="#community">Browse everyone</a></div>
<div class="grid g2" style="margin-top:16px">${[['Creators', pub.totals.creators, pub.categories.creator], ['Brands', pub.totals.brands, pub.categories.brand]].filter((x) => x[1]).map(([l, n, c]) => `<div class="card stack" style="gap:8px"><h3 style="margin:0">${l} <span class="muted">· ${n}</span></h3><div class="flex" style="gap:6px">${tags(c)}</div></div>`).join('')}</div>
<div class="grid" style="margin-top:16px">${pub.items.slice(0, 6).map(pubCard).join('')}</div><p class="sm muted" style="margin:12px 0 0">Only members who chose to be shown appear here, with a name, logo, category and short bio. Contact details are never shown.</p></div></section>`;
}
const CM = { kind: '', category: '', q: '' };
function cmList() {
  const items = pub.items.filter((x) => (!CM.kind || x.kind === CM.kind) && (!CM.category || x.category === CM.category) && (!CM.q || x.name.toLowerCase().includes(CM.q.toLowerCase())));
  return items.length ? `<div class="grid">${items.map(pubCard).join('')}</div>` : empty('No matches', pub.items.length ? 'Try another category or clear the search.' : 'Members who choose to be shown will appear here.');
}
async function pCommunity() {
  await refreshPublic();
  const cats = [...new Set([...pub.categories.creator, ...pub.categories.brand].map((c) => c.label))].sort();
  return `<section class="band"><div class="wrap stack"><div><div class="eyebrow">Community</div><h1>Who is on clearcollab</h1><p class="lead muted" style="max-width:62ch">See the kinds of creators and brands in the community. Members choose to be shown, and you see only a name, logo, category and short bio. Contact details are never shown.</p></div>
${pub.items.length ? `<div class="grid g2"><div class="card stack" style="gap:8px"><h3 style="margin:0">Creators <span class="muted">· ${pub.totals.creators}</span></h3><div class="flex" style="gap:6px">${catTags(pub.categories.creator, 'creator') || '<span class="muted sm">None listed yet</span>'}</div></div><div class="card stack" style="gap:8px"><h3 style="margin:0">Brands <span class="muted">· ${pub.totals.brands}</span></h3><div class="flex" style="gap:6px">${catTags(pub.categories.brand, 'brand') || '<span class="muted sm">None listed yet</span>'}</div></div></div>` : ''}
<div class="card"><div class="row">${sel('cm-k', 'Show', [['', 'Creators and brands'], ['creator', 'Creators'], ['brand', 'Brands']], CM.kind).replace('<select', '<select data-ch="cm"')}${sel('cm-c', 'Category', [['', 'Any category'], ...cats.map((c) => [c, c])], CM.category).replace('<select', '<select data-ch="cm"')}<div class="f"><label for="cm-q">Search by name</label><input id="cm-q" data-in="cm" value="${esc(CM.q)}" placeholder="Search"></div></div></div>
<div id="cm-list">${cmList()}</div>
${me ? '' : `<div class="card pop between"><div><b>Want to work with them?</b><br><span class="muted sm">Apply to join to see more and get introduced.</span></div><div class="flex"><a class="btn accent" href="#signup-creator">${t('join')}</a><a class="btn ghost" href="#signup-brand">${t('hire')}</a></div></div>`}</div></section>`;
}
async function pProfile(id) {
  let m; try { m = (await api('GET', '/api/public/members/' + encodeURIComponent(id))).member; } catch (e) { return `<section class="band"><div class="wrap">${empty('This profile is not public', 'The member may have chosen not to be shown, or the link is wrong.', '<a class="btn" href="#community">Back to the community</a>')}</div></section>`; }
  const cta = !me ? `<div class="flex"><a class="btn accent" href="#signup-creator">${t('join')}</a><a class="btn ghost" href="#signup-brand">${t('hire')}</a><a class="btn ghost" href="#login">${t('login')}</a></div>` : (me.status === 'approved' && me.role !== 'admin' ? '<a class="btn ghost" href="#directory">Open the member directory</a>' : '');
  return `<section class="band"><div class="wrap" style="max-width:720px"><a href="#community" class="sm">← Community</a><div class="card pop stack" style="margin-top:12px"><div class="who">${lg(m, 84)}<div style="min-width:0"><h1 style="font-size:1.8rem;margin:0">${esc(m.name)}</h1><div class="flex" style="gap:6px;margin-top:8px"><span class="chip n">${m.kind === 'creator' ? 'Creator' : 'Brand'}</span><span class="chip t">${esc(m.category || '')}</span>${vbadge(m)}${stars(m.rating)}</div></div></div>${m.bio ? `<p style="margin:0">${esc(m.bio)}</p>` : '<p class="muted" style="margin:0">This member has not added a bio yet.</p>'}
<div class="note info">You are seeing the public profile only. Contact details and other private information are never shown.</div>${cta}</div></div></section>`;
}

/* free tools */
const RATE = { Reel: 150, Story: 40, Video: 300, Post: 90, Blog: 60 }, NM = { Tech: 1.3, Beauty: 1.15, Fashion: 1.1, Food: 1, Fitness: 1.1, Travel: 1, Education: 1.2, Gaming: 1, Other: 1 };
function rateOut(v) {
  const f = +v.followers || 0, er = +v.er || 0, em = er < 2 ? .8 : er < 4 ? 1 : er < 6 ? 1.15 : 1.3, pm = v.platform === 'YouTube' ? 1.3 : 1;
  const base = f / 1000 * (RATE[v.type] || 100) * (NM[v.niche] || 1) * em * pm, r = (x) => Math.max(500, Math.round(x / 100) * 100);
  return `<div class="kpi-l">Suggested price per ${esc(v.type)}</div><div class="kpi">${inr(r(base * .8))} – ${inr(r(base * 1.2))}</div><p class="muted sm" style="margin:8px 0 0">A simple starting formula based on followers, engagement, niche and platform. It is a guide to test, not market data.</p>`;
}
let toolTab = 'rate';
function invOut(v) {
  return `<div class="paper"><div class="between"><h4 style="margin:0">INVOICE</h4><span>${esc(v.date)}</span></div><p style="margin:10px 0"><b>From:</b> ${esc(v.name) || '…'}<br><b>To:</b> ${esc(v.brand) || '…'}${v.gst ? `<br><b>GSTIN:</b> ${esc(v.gst)}` : ''}</p><table><thead><tr><th>Description</th><th class="r">Amount</th></tr></thead><tbody><tr><td>${esc(v.desc) || '…'}</td><td class="r">${inr(v.amt)}</td></tr></tbody><tfoot><tr><td><b>Total</b></td><td class="r"><b>${inr(v.amt)}</b></td></tr></tfoot></table><p style="margin:10px 0 0;font-size:.8rem;opacity:.7">Layout only. Check GST and TDS treatment with an accountant.</p></div>`;
}
function pTools(route) {
  if (route === 'rate-calculator') toolTab = 'rate'; if (route === 'invoice-helper') toolTab = 'invoice';
  const today = new Date().toISOString().slice(0, 10);
  const body = toolTab === 'rate'
    ? `<div class="grid g2"><form class="card" id="rate-form" data-in="rate">${sel('r-plat', 'Platform', ['Instagram', 'YouTube'], 'Instagram')}${sel('r-niche', 'Niche', NICHES, 'Food')}${inp('r-fol', 'Follower count', { type: 'number', val: 10000, min: 0 })}${inp('r-er', 'Engagement rate (%)', { type: 'number', val: 4 })}${sel('r-type', 'Content type', Object.keys(RATE), 'Reel')}</form><div class="card pop" id="rate-out">${rateOut({ platform: 'Instagram', niche: 'Food', followers: 10000, er: 4, type: 'Reel' })}</div></div>`
    : `<div class="grid g2"><form class="card" id="inv-form" data-in="inv">${inp('i-name', 'Your name')}${inp('i-brand', 'Brand')}${inp('i-desc', 'Work done', { ph: 'e.g. 1 Instagram Reel' })}${inp('i-amt', 'Amount (₹)', { type: 'number', min: 0 })}${inp('i-gst', 'GST number (optional)')}${inp('i-date', 'Date', { type: 'date', val: today })}</form><div id="inv-out">${invOut({ name: '', brand: '', desc: '', amt: 0, gst: '', date: today })}</div></div>`;
  return `<section class="band"><div class="wrap"><div class="eyebrow">Free tools</div><h1>No account needed</h1><div class="tabs"><button class="${toolTab === 'rate' ? 'on' : ''}" data-a="tooltab" data-p="rate">Rate calculator</button><button class="${toolTab === 'invoice' ? 'on' : ''}" data-a="tooltab" data-p="invoice">Invoice helper</button></div>${body}</div></section>`;
}
const ART = [['Start with what the brand gets', 'A brand is buying attention from a specific audience. Before you name a number, write down your average reach on a Reel, your engagement rate and where your followers live. Those three facts do more for your price than your follower count does.'], ['Use a simple starting formula', 'A common starting point is a rate per thousand followers, adjusted for content type and engagement. Our rate calculator uses this idea. Treat the result as a range to test, not a rule.'], ['Price the work, not only the post', 'Ask what is included. Raw footage, extra revisions, posting on more than one platform, running the content as an ad (usage rights) and exclusivity all take time or limit your future income. Each of these should add to the price or be a clear no.'], ['Never go below your cost of effort', 'Estimate hours for planning, shooting, editing and revisions. If a fee works out to less than you would earn elsewhere for those hours, say so politely and propose a smaller scope instead of a lower price.'], ['Put it in writing', 'Agree the price, deliverables, deadline, revisions and payment date before you start. A short written agreement protects both sides.'], ['Raise your rates as you grow', 'After each good deal, note your results. Revisit your rates every three months. Repeat brands are the best sign you are priced fairly.']];
const ARTICLES = ['How to price your first brand deal', 'What is usage rights and why it matters', 'GST and TDS basics for creators', 'How to pitch a brand in 5 lines', 'Spotting a fake or risky brand offer', 'What to put in a deal agreement'];
const pLearn = () => `<section class="band"><div class="wrap"><div class="eyebrow">Learning hub</div><h1>Plain-language guides for creators</h1><div class="grid" style="margin-top:20px">${ARTICLES.map((a, i) => i === 0 ? `<a class="card pop" href="#article-pricing" style="text-decoration:none;color:inherit"><span class="chip g">Read · 3 min</span><h3 style="margin-top:10px">${a}</h3></a>` : `<div class="card"><span class="chip n">Coming soon</span><h3 style="margin-top:10px">${a}</h3></div>`).join('')}</div></div></section>`;
const pArticle = () => `<section class="band"><div class="wrap" style="max-width:720px"><a href="#learn" class="sm">← Learning hub</a><h1 style="margin-top:12px">${ARTICLES[0]}</h1>${ART.map(([h, p]) => `<h3>${h}</h3><p>${p}</p>`).join('')}<div class="card pop between"><b>Try the rate calculator</b><a class="btn accent" href="#rate-calculator">Open calculator</a></div></div></section>`;

/* sign up and log in */
function pLogin() {
  return `<section class="band"><div class="wrap" style="max-width:440px"><form class="card pop" data-f="login"><h1 style="font-size:1.8rem">Log in</h1>${inp('l-email', 'Email', { type: 'email', req: 1, auto: 'email' })}${inp('l-pw', 'Password', { type: 'password', req: 1, auto: 'current-password' })}<label class="chk"><input type="checkbox" id="l-rem" name="l-rem"> <span>Keep me signed in for 30 days on this device<br><small class="muted">Only on your own device. We never save your password; your browser’s password manager can, if you allow it.</small></span></label><div class="msg-err" id="err" role="alert"></div><button class="btn accent" style="width:100%">Log in</button><p class="sm" style="text-align:center;margin:12px 0 0"><a href="#forgot">Forgot your password?</a></p><p class="sm" style="text-align:center;margin-top:14px">New here? <a href="#signup">Apply to join</a></p></form></div></section>`;
}
const pSignup = () => `<section class="band"><div class="wrap" style="max-width:720px"><h1 style="text-align:center">Apply to join clearcollab</h1><p class="muted" style="text-align:center">Every application is reviewed by a person on our team.</p><div class="grid g2"><a class="card pop" href="#signup-creator" style="text-decoration:none;color:inherit"><div class="ic">☺</div><h3 style="margin-top:12px">I am a creator</h3><p class="muted" style="margin:0">Show brands who you are.</p></a><a class="card pop" href="#signup-brand" style="text-decoration:none;color:inherit"><div class="ic">▤</div><h3 style="margin-top:12px">I am a brand</h3><p class="muted" style="margin:0">Find creators to work with.</p></a></div></div></section>`;
const consent = () => `<label class="chk" style="margin-bottom:12px;align-items:flex-start"><input type="checkbox" id="show-public" checked> <span>Show my name, logo, category and a short bio on the public community page once I am approved. I can change this any time. Email, phone and everything else stays private.</span></label><div class="note info" style="margin-bottom:14px"><b>Who sees what:</b> our admin team sees everything below to review you. Approved members see only the profile details listed on the privacy page, never your email or phone. <a href="#privacy">Full details</a></div><label class="chk" style="margin-bottom:14px"><input type="checkbox" id="consent" required> <span>I have read what clearcollab stores and who sees it, and I accept the <a href="#terms" target="_blank">terms of use</a> and <a href="#refunds" target="_blank">refund and dispute rules</a>.</span></label>`;
const pSignupC = () => `<section class="band"><div class="wrap" style="max-width:560px"><form class="card pop" data-f="signupc"><div class="eyebrow">Creator application</div><h1 style="font-size:1.8rem">Tell us about you</h1>${inp('s-name', 'Full name', { req: 1, max: 80, auto: 'name' })}${inp('s-email', 'Email', { type: 'email', req: 1, auto: 'email', hint: 'Only our admin team sees this.' })}${inp('s-phone', 'Phone (optional)', { type: 'tel', auto: 'tel', hint: 'Only our admin team sees this.' })}${inp('s-pw', 'Password', { type: 'password', req: 1, auto: 'new-password', hint: 'At least 8 characters.' })}<div class="row">${sel('s-plat', 'Main platform', PLATFORMS)}${inp('s-handle', 'Handle', { req: 1, ph: '@yourname', max: 40 })}</div><div class="row">${sel('s-niche', 'Niche', NICHES)}${inp('s-city', 'City', { req: 1, max: 60 })}</div>${checks('s-langs', 'Languages you create in', LANGS, ['English'])}${inp('s-fol', 'Follower count', { type: 'number', req: 1, min: 0, hint: 'Approximate is fine.' })}${consent()}<div class="msg-err" id="err" role="alert"></div><button class="btn accent lg" style="width:100%">Submit application</button><p class="sm" style="text-align:center;margin-top:12px">Are you a brand? <a href="#signup-brand">Apply as a brand</a></p></form></div></section>`;
const pSignupB = () => `<section class="band"><div class="wrap" style="max-width:560px"><form class="card pop" data-f="signupb"><div class="eyebrow">Brand application</div><h1 style="font-size:1.8rem">Tell us about your brand</h1>${inp('s-name', 'Brand name', { req: 1, max: 80 })}${inp('s-email', 'Work email', { type: 'email', req: 1, auto: 'email', hint: 'Only our admin team sees this.' })}${inp('s-phone', 'Phone (optional)', { type: 'tel', auto: 'tel', hint: 'Only our admin team sees this.' })}${inp('s-pw', 'Password', { type: 'password', req: 1, auto: 'new-password', hint: 'At least 8 characters.' })}${inp('s-web', 'Website', { ph: 'yourbrand.com', max: 120 })}<div class="row">${sel('s-ind', 'Industry', INDUSTRIES)}${inp('s-city', 'City', { req: 1, max: 60 })}</div>${consent()}<div class="msg-err" id="err" role="alert"></div><button class="btn accent lg" style="width:100%">Submit application</button><p class="sm" style="text-align:center;margin-top:12px">Are you a creator? <a href="#signup-creator">Apply as a creator</a></p></form></div></section>`;

/* ---------- Member pages ---------- */
function pWaiting() {
  const m = me, p = m.profile || {};
  const msg = { pending: ['Your application is with our team', 'A person will review it. You can close this page and log in later to check. Until you are approved you cannot see the directory.'], rejected: ['Your application was not approved', 'You can delete your account below, or apply again with a different email if the details were wrong.'], suspended: ['Your account is paused', 'Directory access is switched off while the reason below is looked at.'] }[m.status] || ['Status', ''];
  return `<section class="band"><div class="wrap" style="max-width:640px"><div class="card pop stack"><div class="between"><h1 style="font-size:1.6rem;margin:0">${msg[0]}</h1>${chip(m.status)}</div><p class="muted" style="margin:0">${msg[1]}</p>${m.statusNote ? `<div class="note ${m.status === 'pending' ? 'info' : 'bad'}"><b>Message from our team:</b> ${esc(m.statusNote)}</div>` : ''}
<h3 style="margin:8px 0 0">What you submitted</h3><dl class="kv"><dt>Name</dt><dd>${esc(m.name)}</dd><dt>Email</dt><dd>${esc(m.email)}</dd>${m.phone ? `<dt>Phone</dt><dd>${esc(m.phone)}</dd>` : ''}${profileKv(m)}<dt>Submitted</dt><dd>${when(m.createdAt)}</dd></dl>
<div class="flex"><button class="btn ghost" data-a="refresh">Check my status</button><a class="btn ghost" href="#account">Download or delete my data</a></div></div></div></section>`;
}
function profileKv(m) {
  const p = m.profile || {};
  return m.role === 'creator' ? `<dt>Platform</dt><dd>${esc(p.platform)} ${esc(p.handle)}</dd><dt>Niche</dt><dd>${esc(p.niche)}</dd><dt>City</dt><dd>${esc(p.city)}</dd><dt>Languages</dt><dd>${esc((p.languages || []).join(', '))}</dd><dt>Followers</dt><dd>${num(p.followers || 0)}</dd>`
    : `<dt>Industry</dt><dd>${esc(p.industry)}</dd><dt>City</dt><dd>${esc(p.city)}</dd><dt>Website</dt><dd>${esc(p.website || '-')}</dd>`;
}
function profileFields(m) {
  const p = m.profile || {};
  return m.role === 'creator'
    ? `<div class="row">${sel('p-plat', 'Main platform', PLATFORMS, p.platform)}${inp('p-handle', 'Handle', { val: p.handle, req: 1, max: 40 })}</div><div class="row">${sel('p-niche', 'Niche', NICHES, p.niche)}${inp('p-city', 'City', { val: p.city, req: 1, max: 60 })}</div>${checks('p-langs', 'Languages', LANGS, p.languages)}${inp('p-fol', 'Follower count', { type: 'number', val: p.followers, min: 0, req: 1 })}`
    : `${inp('p-web', 'Website', { val: p.website, max: 120 })}<div class="row">${sel('p-ind', 'Industry', INDUSTRIES, p.industry)}${inp('p-city', 'City', { val: p.city, req: 1, max: 60 })}</div>`;
}
function ownListing(m) {
  const p = m.profile || {};
  return m.role === 'creator' ? `<b>${esc(m.name)}</b><br><span class="muted sm">${esc(p.handle)} · ${esc(p.platform)} · ${esc(p.niche)} · ${esc(p.city)} · ${esc((p.languages || []).join(', '))} · ${fmtF(p.followers || 0)} followers</span>` : `<b>${esc(m.name)}</b><br><span class="muted sm">${esc(p.industry)} · ${esc(p.city)}${p.website ? ' · ' + esc(p.website) : ''}</span>`;
}
function pMember() {
  const cat = me.role === 'creator' ? me.profile.niche : me.profile.industry;
  const preview = me.showPublic ? pubCard({ id: me.id, kind: me.role, name: me.name, category: cat, bio: me.publicBio, hasLogo: me.hasLogo }) : '<p class="muted sm" style="margin:0">You are not shown on the public community page.</p>';
  return `<section class="band"><div class="wrap stack" style="max-width:760px"><div class="between"><h1 style="font-size:1.7rem;margin:0">Welcome, ${esc(me.name)}</h1>${chip('approved')}</div>${verifyBanner()}${payCard()}
<div class="grid g2"><div class="card stack" style="gap:10px"><h3 style="margin:0">What visitors see</h3>${preview}<p class="sm muted" style="margin:0">Name, logo, category and bio only.</p></div><div class="card stack" style="gap:10px"><h3 style="margin:0">What other members see</h3><div class="card" style="background:var(--bg)">${ownListing(me)}</div><p class="sm muted" style="margin:0">${me.listed ? 'You are listed. Email and phone are never shown.' : 'You are hidden from the member directory.'}</p><a class="btn ghost sm" style="align-self:flex-start" href="#directory">Browse the ${me.role === 'creator' ? 'brands' : 'creators'} directory</a></div></div>
<div class="card"><h3>Logo or profile picture</h3><div class="who">${lg({ id: me.id, name: me.name, hasLogo: me.hasLogo }, 64)}<div><div class="flex"><label class="btn ghost sm" for="logo-file" style="margin:0">Choose image</label><input id="logo-file" type="file" accept="image/png,image/jpeg,image/webp" class="hide" data-ch="logofile">${me.hasLogo ? '<button class="btn ghost sm" data-a="logoremove">Remove</button>' : ''}</div><small class="muted" style="display:block;margin-top:6px">PNG, JPEG or WebP, up to 300 KB. It is shown only to the people you allow below.</small></div></div></div>
<form class="card" data-f="profile"><h3>Your details</h3>${inp('p-name', me.role === 'brand' ? 'Brand name' : 'Full name', { val: me.name, req: 1, max: 80 })}<div class="f"><label for="p-bio">Public bio (optional, up to 200 characters)</label><textarea id="p-bio" name="p-bio" maxlength="200" style="min-height:72px">${esc(me.publicBio || '')}</textarea><small>Write this for anyone to read. Do not include contact details.</small></div>${inp('p-phone', 'Phone (optional, only admins see it)', { type: 'tel', val: me.phone })}${profileFields(me)}
<label class="chk" style="margin-bottom:10px;align-items:flex-start"><input type="checkbox" id="p-public" ${me.showPublic ? 'checked' : ''}> <span>Show my name, logo, category and bio on the public community page</span></label><label class="chk" style="margin-bottom:14px"><input type="checkbox" id="p-listed" ${me.listed ? 'checked' : ''}> Show me in the member directory</label><div class="msg-err" id="err" role="alert"></div><button class="btn">Save changes</button></form></div></section>`;
}
async function pDirectory() {
  const kind = me.role === 'creator' ? 'brands' : 'creators';
  return `<section class="band"><div class="wrap stack"><div><h1 style="font-size:1.7rem">${kind === 'brands' ? 'Approved brands' : 'Approved creators'}</h1><p class="muted">Only members approved by our team who chose to be listed. Contact details are not shown. Messaging between members opens later.</p></div>
<div class="card"><div class="row"><div class="f"><label for="d-q">Search by name${kind === 'creators' ? ' or handle' : ''}</label><input id="d-q" data-in="dir" placeholder="Search"></div>${sel('d-n', kind === 'creators' ? 'Niche' : 'Industry', [['', 'Any'], ...(kind === 'creators' ? NICHES : INDUSTRIES).map((x) => [x, x])], '').replace('<select', '<select data-ch="dir"')}<div class="f"><label for="d-c">City</label><input id="d-c" data-in="dir" placeholder="Any city"></div></div></div><div id="dir-list"><p class="spin">Loading…</p></div></div></section>`;
}
async function loadDir() {
  const qs = new URLSearchParams({ q: $('#d-q')?.value || '', niche: $('#d-n')?.value || '', city: $('#d-c')?.value || '' });
  try {
    const r = await api('GET', '/api/directory?' + qs);
    $('#dir-list').innerHTML = r.items.length ? `<div class="grid">${r.items.map(dirCard).join('')}</div>` : empty('Nobody here yet', 'Members appear here once an admin approves them. Check back soon.');
  } catch (e) { $('#dir-list') && ($('#dir-list').innerHTML = `<div class="note bad">${esc(e.message)}</div>`); }
}
const dirCard = (x) => x.kind === 'creator'
  ? `<article class="card person"><div class="who">${lg(x, 46)}<div style="min-width:0"><b>${esc(x.name)}</b> ${stars(x.rating)}<br><span class="muted sm">${esc(x.handle)} · ${esc(x.platform)}</span></div></div>${x.bio ? `<p class="muted sm" style="margin:0">${esc(x.bio)}</p>` : ''}<div class="flex" style="gap:6px"><span class="tag">${esc(x.niche)}</span><span class="tag">${esc(x.city)}</span>${(x.languages || []).map((l) => `<span class="tag">${esc(l)}</span>`).join('')}</div><div><div class="kpi-l">Followers</div><b>${fmtF(x.followers || 0)}</b></div>${payOn() ? (x.payReady ? `<a class="btn sm" href="#newdeal-${x.id}">Start collaboration</a>` : '<span class="muted sm">Not set up for payments yet</span>') : ''}</article>`
  : `<article class="card person"><div class="who">${lg(x, 46)}<div style="min-width:0"><b>${esc(x.name)}</b> ${vbadge(x)} ${stars(x.rating)}<br><span class="muted sm">${esc(x.industry)} · ${esc(x.city)}</span></div></div>${x.bio ? `<p class="muted sm" style="margin:0">${esc(x.bio)}</p>` : ''}${x.website ? `<div class="sm">${link(x.website)}</div>` : ''}</article>`;
function pAccount() {
  return `<section class="band"><div class="wrap stack" style="max-width:760px"><h1 style="font-size:1.7rem;margin:0">Account and privacy</h1>${verifyBanner()}<div class="card"><h3>Who can see your information</h3>${visTable()}</div>
<form class="card" data-f="password"><h3>Change password</h3>${inp('c-cur', 'Current password', { type: 'password', req: 1, auto: 'current-password' })}${inp('c-new', 'New password', { type: 'password', req: 1, auto: 'new-password', hint: 'At least 8 characters.' })}<div class="msg-err" id="err" role="alert"></div><button class="btn">Change password</button></form>
<div class="card stack"><h3 style="margin:0">Where you are signed in</h3><div id="sess" class="stack" style="gap:10px"><p class="spin">Loading…</p></div></div>
<div class="card stack"><h3 style="margin:0">Your data</h3><p class="muted" style="margin:0">Download everything we store about you as a file.</p><div><a class="btn ghost" href="/api/me/export" download>Download my data</a></div></div>
<form class="card stack" data-f="delete"><h3 style="margin:0">Delete my account</h3><p class="muted" style="margin:0">This removes your details right away and cannot be undone.</p>${inp('x-pw', 'Confirm with your password', { type: 'password', req: 1, auto: 'current-password' })}<div class="msg-err" id="err" role="alert"></div><div><button class="btn danger">Delete my account</button></div></form></div></section>`;
}

/* ---------- Admin ---------- */
const AD = { tab: 'pending', status: '', role: '', q: '' };
function pAdmin() {
  return `<section class="band"><div class="wrap stack"><div class="between"><h1 style="font-size:1.7rem;margin:0">Admin</h1></div><div id="adm-sum"></div><div class="tabs">${[['pending', 'Approvals'], ['members', 'All members'], ['deals', 'Payments'], ['reports', 'Reports'], ['resets', 'Password resets'], ['stats', 'Collaboration numbers'], ['log', 'Activity log']].map(([k, l]) => `<button class="${AD.tab === k ? 'on' : ''}" data-a="admtab" data-p="${k}">${l}</button>`).join('')}</div><div id="adm"><p class="spin">Loading…</p></div></div></section>`;
}
async function loadAdmin() {
  try {
    const s = await api('GET', '/api/admin/summary');
    $('#adm-sum').innerHTML = `<div class="grid g4"><div class="card"><div class="kpi">${s.pending}</div><div class="kpi-l">Waiting for approval</div></div><div class="card"><div class="kpi">${s.creators}</div><div class="kpi-l">Approved creators</div></div><div class="card"><div class="kpi">${s.brands}</div><div class="kpi-l">Approved brands</div></div><div class="card"><div class="kpi">${s.rejected + s.suspended}</div><div class="kpi-l">Rejected or suspended</div></div></div>`;
    if (AD.tab === 'pending') return adminUsers('pending');
    if (AD.tab === 'members') return adminMembers();
    if (AD.tab === 'deals') return adminDeals();
    if (AD.tab === 'reports') return adminReports();
    if (AD.tab === 'resets') return adminResets();
    if (AD.tab === 'stats') return adminStats();
    return adminLog();
  } catch (e) { $('#adm').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; }
}
function applicant(u, mode) {
  const acts = u.status === 'pending' ? `<button class="btn sm" data-a="approve" data-p="${u.id}">Approve</button><button class="btn sm danger" data-a="reject" data-p="${u.id}">Reject</button>`
    : u.status === 'approved' ? `<button class="btn sm danger" data-a="suspend" data-p="${u.id}">Suspend</button>`
    : `<button class="btn sm" data-a="approve" data-p="${u.id}">${u.status === 'suspended' ? 'Reinstate' : 'Approve'}</button>`;
  return `<article class="card stack" style="gap:10px"><div class="between"><div class="who">${av(u.name, 44)}<div><b>${esc(u.name)}</b><br><span class="muted sm">${u.role === 'creator' ? 'Creator' : 'Brand'} · applied ${when(u.createdAt)}</span></div></div>${chip(u.status)}</div><dl class="kv"><dt>Email</dt><dd>${esc(u.email)}</dd>${u.phone ? `<dt>Phone</dt><dd>${esc(u.phone)}</dd>` : ''}${profileKv(u)}${u.statusNote ? `<dt>Note</dt><dd>${esc(u.statusNote)}</dd>` : ''}</dl>
<div class="f" style="margin:0"><label for="note-${u.id}">Reason (required to reject or suspend; the member will see it)</label><input id="note-${u.id}" maxlength="300" placeholder="e.g. Could not verify the website"></div>${u.role === 'creator' && u.status === 'approved' ? `<div class="f" style="margin:0"><label for="po-${u.id}">Manual override: Razorpay payout account id (only if the creator cannot use self-setup)</label><div class="flex"><input id="po-${u.id}" value="${esc(u.payoutRef || '')}" placeholder="acc_XXXXXXXXXXXXXX" maxlength="40"><button class="btn sm" data-a="payout" data-p="${u.id}">Save</button></div></div>` : ''}${adminExtra(u)}<div class="flex">${acts}</div></article>`;
}
async function adminUsers(status) {
  const r = await api('GET', '/api/admin/users?status=' + status);
  $('#adm').innerHTML = r.items.length ? `<div class="grid g2">${r.items.map(applicant).join('')}</div>` : empty('Nothing waiting', 'New applications will appear here.');
}
async function adminMembers() {
  $('#adm').innerHTML = `<div class="card"><div class="row"><div class="f"><label for="m-q">Search name or email</label><input id="m-q" data-in="mem" value="${esc(AD.q)}"></div>${sel('m-s', 'Status', [['', 'Any'], 'pending', 'approved', 'rejected', 'suspended'], AD.status).replace('<select', '<select data-ch="mem"')}${sel('m-r', 'Type', [['', 'Any'], 'creator', 'brand'], AD.role).replace('<select', '<select data-ch="mem"')}</div></div><div id="mlist" style="margin-top:16px"></div>`;
  loadMembers();
}
async function loadMembers() {
  AD.q = $('#m-q')?.value || ''; AD.status = $('#m-s')?.value || ''; AD.role = $('#m-r')?.value || '';
  const qs = new URLSearchParams({ q: AD.q, status: AD.status, role: AD.role });
  const r = await api('GET', '/api/admin/users?' + qs);
  $('#mlist').innerHTML = r.items.length ? `<div class="grid g2">${r.items.map(applicant).join('')}</div>` : empty('No members match', 'Try a different search.');
}
function statsCard(s) {
  if (!s) return `<div class="card"><h3>Nothing uploaded yet</h3><p class="muted" style="margin:0">The home page shows no numbers until you upload data.</p></div>`;
  return `<div class="card stack"><div class="between"><h3 style="margin:0">Current numbers</h3><span class="chip ${s.published ? 'g' : 'a'}">${s.published ? 'Showing on home page' : 'Hidden from home page'}</span></div><div class="grid g4"><div><div class="kpi">${num(s.collabs)}</div><div class="kpi-l">collaborations</div></div><div><div class="kpi">${num(s.brands)}</div><div class="kpi-l">brands</div></div><div><div class="kpi">${num(s.creators)}</div><div class="kpi-l">creators</div></div>${s.totalAmount ? `<div><div class="kpi">${inr(s.totalAmount)}</div><div class="kpi-l">total value</div></div>` : ''}</div><p class="sm muted" style="margin:0">From ${esc(s.sourceName || 'uploaded file')}, as of ${esc(when(s.asOf))}, uploaded ${when(s.uploadedAt)}${s.rowsSkipped ? `. ${s.rowsSkipped} row${s.rowsSkipped > 1 ? 's' : ''} skipped because a brand or creator was missing` : ''}.</p><div class="flex"><button class="btn ghost sm" data-a="statvis" data-p="${s.published ? 0 : 1}">${s.published ? 'Hide from home page' : 'Show on home page'}</button><button class="btn danger sm" data-a="statdel">Remove numbers</button></div></div>`;
}
async function adminStats() {
  const r = await api('GET', '/api/admin/stats');
  $('#adm').innerHTML = `<div class="stack"><div id="stat-cur">${statsCard(r.stats)}</div>
<form class="card stack" data-f="statup"><h3 style="margin:0">Upload collaboration data</h3><p class="muted sm" style="margin:0">Upload a CSV or JSON file when you have real data. One row per collaboration, with at least a <b>brand</b> and a <b>creator</b>. Optional: <b>date</b> and <b>amount</b>. <a href="/collab-template.csv" download>Download a CSV template</a>.</p><div class="note info">Only the totals are saved. The file itself, with names, is read once and not stored.</div><div class="f" style="margin:0"><label for="up-file">File (.csv or .json, up to 3 MB)</label><input id="up-file" type="file" accept=".csv,.json,text/csv,application/json" required></div><label class="chk"><input type="checkbox" id="up-pub" checked> Show the numbers on the home page right away</label><div class="msg-err" id="err" role="alert"></div><div><button class="btn accent">Upload</button></div></form></div>`;
}
async function adminLog() {
  const r = await api('GET', '/api/admin/audit');
  $('#adm').innerHTML = r.items.length ? `<div class="tw card"><table class="rs"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Member #</th><th>Detail</th></tr></thead><tbody>${r.items.map((a) => `<tr><td data-l="When">${esc(new Date(a.at).toLocaleString('en-IN'))}</td><td data-l="Who">${esc(a.actor || 'Member')}</td><td data-l="Action">${esc(a.action)}</td><td data-l="Member #">${a.targetId ?? ''}</td><td data-l="Detail">${esc(a.detail || '')}</td></tr>`).join('')}</tbody></table></div>` : empty('No activity yet', '');
}

/* ---------- Collaborations and held payments ---------- */
let cfg = { paymentsMode: 'off' }, notif = { unread: 0, items: [] };
const payOn = () => cfg.paymentsMode === 'razorpay';
const paise = (n) => '₹' + (n / 100).toLocaleString('en-IN', { minimumFractionDigits: n % 100 ? 2 : 0, maximumFractionDigits: 2 });
const DCHIP = { offered: 'a', pending_payment: 'a', payment_secured: 'g', in_progress: 'g', proof_submitted: 'a', releasing: 'a', released: 'g', disputed: 'r', refunding: 'a', refunded: 'r', declined: 'r', cancelled: 'r' };
const dchip = (d) => `<span class="chip ${DCHIP[d.status] || 'a'}">${esc(d.label)}</span>`;
const STEP_IDX = { pending_payment: 0, payment_secured: 1, in_progress: 2, proof_submitted: 3, releasing: 3, released: 4 };
function tracker(d) {
  if (!(d.status in STEP_IDX)) return '';
  const cur = STEP_IDX[d.status], names = ['Pending Payment', 'Payment Secured', 'Work in Progress', d.side === 'brand' ? 'Awaiting Approval' : 'Proof Submitted', 'Payment Released'];
  return `<ol class="trk" aria-label="Payment progress">${names.map((n, i) => `<li class="${i < cur ? 'done' : i === cur ? 'now' : ''}"${i === cur ? ' aria-current="step"' : ''}><span>${i < cur ? '✓' : i + 1}</span>${n}</li>`).join('')}</ol>`;
}
const moneyBox = (d) => {
  const m = d.money, r = (a, b, bold) => `<div class="between"${bold ? ' style="border-top:1px solid var(--line);padding-top:8px;font-weight:700"' : ''}><span>${a}</span><span>${b}</span></div>`;
  if (d.side === 'brand') return r('Agreed price', paise(m.price)) + r('Platform fee', paise(m.fee)) + r('You pay', paise(m.total), 1);
  if (d.side === 'creator') return r('Agreed price', paise(m.price)) + r('Platform fee', '− ' + paise(m.fee)) + r('You receive', paise(m.net), 1);
  return r('Agreed price', paise(m.price)) + r('Brand fee', paise(m.brandFee)) + r('Brand pays', paise(m.total)) + r('Creator fee', paise(m.creatorFee)) + r('Creator receives', paise(m.net), 1);
};
const HELD_NOTE = 'The brand pays through Razorpay. The creator’s share is held and is not released until the brand approves the proof. This is a delayed-settlement arrangement run by Razorpay, not a legal escrow account.';

async function pCollabs() {
  let r, tx, n;
  try { [r, tx, n] = await Promise.all([api('GET', '/api/deals'), api('GET', '/api/transactions'), api('GET', '/api/notifications')]); }
  catch (e) { return `<section class="band"><div class="wrap">${empty('Could not load', esc(e.message))}</div></section>`; }
  if (n.unread) api('POST', '/api/notifications/read').then(() => { notif.unread = 0; }).catch(() => {});
  const row = (d) => { const parts = d.milestones && d.milestones.length > 1; const cur = d.currentMilestone; const amt = d.side === 'brand' ? (parts && cur ? cur.total : d.money.total) : d.money.net; return `<a class="card deal" href="#deal-${d.id}"><div class="between"><b>${esc(d.title)}</b>${dchip(d)}</div><span class="muted sm">${me.role === 'brand' ? 'with ' + esc(d.creator.name) : 'from ' + esc(d.brand.name)} · due ${esc(d.dueDate)}${parts && cur ? ` · part ${cur.seq} of ${d.milestones.length}` : ''}</span><span class="sm"><b>${paise(amt)}</b> ${d.side === 'brand' ? 'to pay for this part' : 'to receive'}</span></a>`; };
  const need = r.items.filter((d) => d.actions.length);
  return `<section class="band"><div class="wrap stack" style="max-width:860px"><div class="between"><h1 style="font-size:1.7rem;margin:0">Collaborations</h1>${me.role === 'brand' ? '<a class="btn" href="#directory">Find a creator</a>' : ''}</div>
${payOn() ? '' : '<div class="note">Payments are not switched on yet, so new collaborations cannot start.</div>'}
<p class="muted sm" style="margin:0">${HELD_NOTE}</p>
${n.items.length ? `<div class="card stack" style="gap:8px"><h3 style="margin:0">Notifications</h3>${n.items.slice(0, 6).map((x) => `<a class="nt${x.read ? '' : ' new'}" href="${x.dealId ? '#deal-' + x.dealId : '#campaigns'}">${esc(x.text)} <span class="muted sm">${when(x.at)}</span></a>`).join('')}</div>` : ''}
${need.length ? `<h2 style="font-size:1.2rem;margin:0">Needs you</h2><div class="stack" style="gap:10px">${need.map(row).join('')}</div>` : ''}
<h2 style="font-size:1.2rem;margin:0">All collaborations</h2>${r.items.length ? `<div class="stack" style="gap:10px">${r.items.map(row).join('')}</div>` : empty('No collaborations yet', me.role === 'brand' ? 'Open the creator directory and start one.' : 'When a brand sends you an offer it appears here.')}
<h2 style="font-size:1.2rem;margin:0">Payment history</h2>${tx.items.length ? `<div class="tw card"><table class="rs"><thead><tr><th>Date</th><th>Collaboration</th><th>What happened</th><th>Amount</th></tr></thead><tbody>${tx.items.map((x) => `<tr><td data-l="Date">${when(x.at)}</td><td data-l="Collaboration"><a href="#deal-${x.dealId}">${esc(x.title)}</a></td><td data-l="What happened">${esc(x.text)}</td><td data-l="Amount">${paise(x.amount)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted sm">No payments yet.</p>'}
</div></section>`;
}

function msBox(d) {
  if (!d.milestones || d.milestones.length < 2) return '';
  const amt = (m) => m.amount != null ? paise(m.amount) : m.pct + '%';
  return `<div class="card stack" style="gap:8px"><h3 style="margin:0">Payment parts</h3>${d.milestones.map((m) => `<div class="between sm"${m.current ? ' style="font-weight:600"' : ''}><span>Part ${m.seq}: ${esc(m.title)} · ${m.pct}%<br><span class="muted">${esc(m.statusLabel)}</span></span><span>${amt(m)}</span></div>`).join('')}<p class="muted sm" style="margin:0">Each part is paid and held separately and released when the brand approves that part's proof.</p></div>`;
}
function proofHtml(d) {
  if (!d.proofs.length) return '<p class="muted sm" style="margin:0">No proof uploaded yet.</p>';
  return d.proofs.map((p) => {
    const file = `/api/deals/${d.id}/proofs/${p.id}/file`;
    const body = p.kind === 'link' ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(p.url)}</a>` : /^video\//.test(p.mime) ? `<video controls preload="metadata" src="${file}" style="max-width:100%;border-radius:10px"></video>` : `<a href="${file}" target="_blank" rel="noopener"><img src="${file}" alt="Uploaded proof ${esc(p.fileName)}" style="max-width:100%;max-height:360px;border-radius:10px;border:1px solid var(--line)"></a>`;
    return `<div class="stack" style="gap:4px"><span class="muted sm">Round ${p.round} · ${when(p.at)}${p.kind === 'file' ? ' · ' + esc(p.fileName) : ''}</span>${body}${p.note ? `<span class="sm">${esc(p.note)}</span>` : ''}</div>`;
  }).join('<hr class="hr">');
}
function dealActions(d) {
  const a = d.actions, id = d.id, h = [];
  const btn = (act, label, cls = '') => `<button type="button" class="btn ${cls}" data-a="dact" data-p="${id}|${act}">${label}</button>`;
  if (a.includes('accept')) h.push(`<div class="card stack"><h3 style="margin:0">Accept this offer?</h3><p class="muted sm" style="margin:0">The brand then pays. You start work only after the payment is secured.</p><div class="flex">${btn('accept', 'Accept offer')}${btn('decline', 'Decline', 'ghost')}</div></div>`);
  if (a.includes('pay')) { const c = d.currentMilestone; h.push(`<div class="card stack"><h3 style="margin:0">Pay ${paise(c ? c.total : d.money.total)} securely${c && d.milestones.length > 1 ? ` · part ${c.seq}` : ''}</h3><p class="muted sm" style="margin:0">${c && d.milestones.length > 1 ? `This is part ${c.seq} (${esc(c.title)}). ` : ''}You pay on Razorpay’s own window. We never see your card, UPI or bank details. ${HELD_NOTE}</p><div class="flex"><button class="btn big" data-a="dpay" data-p="${id}">Pay ${paise(c ? c.total : d.money.total)}</button>${btn('cancel', 'Cancel offer', 'ghost')}</div></div>`); }
  else if (a.includes('cancel')) h.push(`<div class="card flex">${btn('cancel', 'Cancel offer', 'ghost')}</div>`);
  if (a.includes('start')) h.push(`<div class="card stack"><h3 style="margin:0">Payment is secured</h3><p class="muted sm" style="margin:0">${paise(d.money.net)} is held for you. Do the work, then upload proof.</p><div class="flex">${btn('start', 'Start work')}</div></div>`);
  if (a.includes('submit')) h.push(`<form class="card stack" data-f="dealproof"><input type="hidden" name="id" value="${id}"><h3 style="margin:0">Upload proof of completion${d.currentMilestone && d.milestones.length > 1 ? ` · part ${d.currentMilestone.seq}` : ''}</h3><p class="muted sm" style="margin:0">Paste links to your posts or videos (one per line), and/or upload a screenshot (PNG, JPEG, WebP) or a phone video (MP4, WebM) up to ${cfg.uploadMaxMb || 60} MB. Large videos are uploaded straight from your device.</p><div class="f"><label for="pf-links">Links</label><textarea id="pf-links" name="links" rows="3" maxlength="1500" placeholder="https://instagram.com/p/..."></textarea></div><div class="f"><label for="pf-file">Screenshot or video</label><input id="pf-file" name="file" type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm"></div><div class="f"><label for="pf-note">Note to the brand (optional)</label><textarea id="pf-note" name="note" rows="2" maxlength="600"></textarea></div><div class="flex"><button class="btn" type="submit">Submit proof</button>${a.includes('withdraw') ? btn('withdraw', 'Withdraw and refund the brand', 'danger') : ''}</div></form>`);
  if (a.includes('approve')) { const c = d.currentMilestone, more = d.milestones ? d.milestones.filter((m) => !['released', 'refunded', 'cancelled'].includes(m.status)).length > 1 : false; h.push(`<div class="card stack ok-card"><h3 style="margin:0">Review the proof</h3><p class="muted sm" style="margin:0">${d.status === 'releasing' ? 'A release is already in progress. Press again to check it.' : `Approving sends ${paise(c ? c.price : d.money.price)} to the creator’s payout account for this part. This cannot be undone.${more ? ' The next part then becomes payable.' : ''}`}</p><div class="flex"><button class="btn big ok" data-a="dapprove" data-p="${id}">✓ Approve &amp; Release${c && d.milestones.length > 1 ? ` Part ${c.seq}` : ' Payment'}</button></div></div>`); }
  if (a.includes('changes')) h.push(`<form class="card stack" data-f="dealchanges"><input type="hidden" name="id" value="${id}"><h3 style="margin:0">Not quite right?</h3><div class="f"><label for="ch-note">What should change (${d.revisionsLeft} change request${d.revisionsLeft === 1 ? '' : 's'} left)</label><textarea id="ch-note" name="note" rows="3" maxlength="600" required></textarea></div><button class="btn ghost" type="submit">Ask for changes</button></form>`);
  if (a.includes('dispute')) h.push(`<form class="card stack" data-f="dealdispute"><input type="hidden" name="id" value="${id}"><h3 style="margin:0">Open a dispute</h3><p class="muted sm" style="margin:0">The payment stays held while an admin reviews both sides. ${d.side === 'creator' ? `Available because the brand did not respond within ${d.reviewDays} days.` : ''}</p><div class="f"><label for="ds-r">What went wrong (at least 20 characters)</label><textarea id="ds-r" name="reason" rows="3" minlength="20" maxlength="1000" required></textarea></div><button class="btn danger" type="submit">Open dispute</button></form>`);
  if (a.includes('resolve')) h.push(`<form class="card stack" data-f="dealresolve"><input type="hidden" name="id" value="${id}"><h3 style="margin:0">Decide this dispute</h3><div class="f"><label for="rs-o">Decision</label><select id="rs-o" name="outcome"><option value="release">Release payment to the creator</option><option value="refund">Return payment to the brand</option></select></div><div class="f"><label for="rs-n">Reason (both sides see this)</label><textarea id="rs-n" name="note" rows="2" minlength="10" maxlength="600" required></textarea></div><button class="btn" type="submit">Confirm decision</button></form>`);
  return h.join('');
}
async function pDeal(id) {
  let r;
  try { r = await api('GET', '/api/deals/' + encodeURIComponent(id)); }
  catch (e) { return `<section class="band"><div class="wrap">${empty('Not found', esc(e.message), '<a class="btn" href="#collabs">Back</a>')}</div></section>`; }
  const d = r.deal;
  const rv = await reviewBox(d);
  const banner = d.status === 'disputed' ? `<div class="note bad"><b>Disputed.</b> The payment stays held until an admin decides. ${d.dispute ? esc(d.dispute.by) + ' said: ' + esc(d.dispute.reason) : ''}</div>`
    : d.status === 'refunded' ? '<div class="note bad">This payment was returned to the brand.</div>' : d.status === 'released' ? '<div class="note ok">Payment released to the creator.</div>' : '';
  return `<section class="band"><div class="wrap stack" style="max-width:860px"><a class="muted sm" href="${d.side === 'admin' ? '#admin' : '#collabs'}">← Back</a>
<div class="between"><h1 style="font-size:1.6rem;margin:0">${esc(d.title)}</h1>${dchip(d)}</div>
<p class="muted sm" style="margin:0">${esc(d.brand.name)} → ${esc(d.creator.name)} · due ${esc(d.dueDate)}</p>
${tracker(d)}${banner}
<div class="grid g2"><div class="card stack" style="gap:8px"><h3 style="margin:0">What was agreed</h3><p style="margin:0;white-space:pre-wrap">${esc(d.brief)}</p><p class="muted sm" style="margin:0;white-space:pre-wrap"><b>Deliverables:</b> ${esc(d.deliverables)}</p></div><div class="card stack" style="gap:8px"><h3 style="margin:0">Money</h3>${moneyBox(d)}<p class="muted sm" style="margin:0">${d.status === 'pending_payment' || d.status === 'offered' ? 'Nothing has been paid yet.' : d.released ? 'Released.' : d.funded ? 'Held until the brand approves the proof.' : ''}</p></div></div>
${dealActions(d)}
${msBox(d)}
<div class="card stack" style="gap:10px"><h3 style="margin:0">Proof of completion</h3>${proofHtml(d)}</div>
${rv}
<div class="card stack" style="gap:8px"><h3 style="margin:0">Messages</h3>${d.messages.length ? d.messages.map((m) => `<div class="msg${m.mine ? ' me' : ''}"><span class="muted sm">${esc(m.from)} · ${when(m.at)}</span><span style="white-space:pre-wrap">${esc(m.text)}</span></div>`).join('') : '<p class="muted sm" style="margin:0">No messages yet.</p>'}${d.canMessage ? `<form class="stack" style="gap:8px" data-f="dealmsg"><input type="hidden" name="id" value="${d.id}"><label class="sr" for="m-t">Message</label><textarea id="m-t" name="text" rows="2" maxlength="1000" required placeholder="Write a message"></textarea><div class="flex"><button class="btn sm" type="submit">Send</button><span class="muted sm">Please do not share emails or phone numbers. Payments stay protected only when you work here.</span></div></form>` : ''}</div>
<div class="grid g2"><div class="card stack" style="gap:8px"><h3 style="margin:0">Payment history</h3>${d.ledger.length ? d.ledger.map((l) => `<div class="between sm"><span>${esc(l.text)}<br><span class="muted">${when(l.at)}</span></span><b>${paise(l.amount)}</b></div>`).join('') : '<p class="muted sm" style="margin:0">No payments yet.</p>'}</div>
<div class="card stack" style="gap:8px"><h3 style="margin:0">Timeline</h3>${d.events.map((e) => `<div class="sm"><b>${esc(e.by)}</b> · <span class="muted">${when(e.at)}</span><br>${esc(e.text)}</div>`).join('')}</div></div>
${d.funded ? `<div class="flex"><a class="btn sm ghost" href="#receipt-${d.id}">Payment receipt</a>${d.side !== 'admin' ? `<button class="btn sm ghost" data-a="dreport" data-p="${d.id}">Report a problem</button>` : ''}</div>` : (d.side !== 'admin' ? `<div class="flex"><button class="btn sm ghost" data-a="dreport" data-p="${d.id}">Report a problem</button></div>` : '')}
${d.gateway ? `<div class="card sm muted">Gateway refs: order ${esc(d.gateway.orderId || '-')} · payment ${esc(d.gateway.paymentId || '-')} · transfer ${esc(d.gateway.transferId || '-')} · payout ${esc(d.gateway.payoutAccount || '-')}</div>` : ''}
</div></section>`;
}
async function pNewDeal(cid) {
  let c = null;
  try { c = (await api('GET', '/api/directory/creators')).items.find((x) => String(x.id) === String(cid)); } catch (e) {}
  if (!c || !c.payReady || !payOn()) return `<section class="band"><div class="wrap">${empty('Cannot start yet', !payOn() ? 'Payments are not switched on yet.' : 'This creator is not listed, or has not been set up to receive payments yet.', '<a class="btn" href="#directory">Back to creators</a>')}</div></section>`;
  const today = new Date().toISOString().slice(0, 10);
  return `<section class="band"><div class="wrap" style="max-width:640px"><form class="card stack" data-f="dealnew" data-in="deal"><input type="hidden" name="creatorId" value="${c.id}"><h1 style="font-size:1.5rem;margin:0">Start a collaboration with ${esc(c.name)}</h1><p class="muted sm" style="margin:0">${esc(c.handle)} · ${esc(c.platform)}. The creator must accept before you pay.</p>
${inp('n-title', 'Title', { req: 1, max: 80, ph: 'Launch reel for our new snack' })}
<div class="f"><label for="n-brief">What you want</label><textarea id="n-brief" name="n-brief" rows="4" maxlength="1000" required></textarea></div>
<div class="f"><label for="n-del">Deliverables</label><textarea id="n-del" name="n-del" rows="3" maxlength="600" required placeholder="1 Instagram reel (30s) and 3 stories"></textarea></div>
<div class="row"><div class="f"><label for="n-due">Deadline</label><input id="n-due" name="n-due" type="date" min="${today}" required></div><div class="f"><label for="n-price">Agreed price (₹)</label><input id="n-price" name="n-price" type="number" min="${cfg.minDealInr}" step="1" required></div></div>
<div class="f"><label for="n-parts">Pay in parts?</label><select id="n-parts" name="n-parts" data-ch="parts"><option value="1">One payment</option>${Array.from({ length: (cfg.maxParts || 4) - 1 }, (_, i) => `<option value="${i + 2}">${i + 2} parts</option>`).join('')}</select><small>Each part is paid and held separately, and released when you approve that part's proof. The parts must add up to 100%.</small></div>
<div id="n-parts-list" class="stack" style="gap:8px"></div>
<div id="n-quote" class="card sm" style="background:var(--bg)"></div><button class="btn" type="submit">Send offer</button><p class="muted sm" style="margin:0">${HELD_NOTE}</p><div id="err" class="err" role="alert"></div></form></div></section>`;
}
function partsEditor() {
  const el = $('#n-parts-list'); if (!el) return;
  const n = Number($('#n-parts')?.value || 1);
  if (n < 2) { el.innerHTML = ''; return; }
  const labels = ['Advance (on acceptance)', 'After first delivery', 'Midway delivery', 'Final delivery'];
  const even = Math.floor(100 / n);
  el.innerHTML = `<div class="between"><p class="muted sm" style="margin:0">Describe each part and how much of the price it is.</p><button type="button" class="btn sm ghost" data-a="spliteven">Split evenly</button></div>`
    + Array.from({ length: n }, (_, i) => `<div class="row"><div class="f" style="margin:0"><label for="mp-t-${i}">Part ${i + 1} name</label><input id="mp-t-${i}" maxlength="60" required value="${esc(labels[i] || 'Part ' + (i + 1))}"></div><div class="f" style="margin:0;max-width:130px"><label for="mp-p-${i}">Share (%)</label><input id="mp-p-${i}" type="number" min="1" max="99" step="1" required value="${i === n - 1 ? 100 - even * (n - 1) : even}"></div></div>`).join('')
    + `<div class="splitbar" id="mp-bar" aria-hidden="true"></div><p class="sm" style="margin:0">Part shares: <span id="mp-sum" class="chip n"></span></p>`;
  const update = () => {
    const p = Array.from({ length: n }, (_, i) => Number($(`#mp-p-${i}`)?.value) || 0);
    const total = p.reduce((a, b) => a + b, 0);
    const bar = $('#mp-bar');
    if (bar) bar.innerHTML = p.map((x) => `<i style="width:${Math.max(0, Math.min(100, x))}%"></i>`).join('');
    const s = $('#mp-sum');
    if (s) { s.textContent = total + '% of 100%'; s.className = 'chip ' + (total === 100 ? 'g' : total > 100 ? 'r' : 'a'); }
  };
  el.querySelectorAll('input[type=number]').forEach((x) => x.addEventListener('input', update));
  update();
}
function quoteOut() {
  const p = Math.round(Number($('#n-price')?.value) || 0), bf = Math.round(p * cfg.brandFeePct / 100), cf = Math.round(p * cfg.creatorFeePct / 100);
  const e = $('#n-quote'); if (!e) return;
  e.innerHTML = p ? `<div class="between"><span>Agreed price</span><b>${inr(p)}</b></div><div class="between"><span>Platform fee (${cfg.brandFeePct}%)</span><span>${inr(bf)}</span></div><div class="between"><span>You pay</span><b>${inr(p + bf)}</b></div><div class="between muted"><span>Creator receives after their ${cfg.creatorFeePct}% fee</span><span>${inr(p - cf)}</span></div>` : `Minimum ${inr(cfg.minDealInr)}. Fees are shown before you pay anything.`;
}
function loadRzp() {
  return new Promise((res, rej) => { if (window.Razorpay) return res(); const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = res; s.onerror = () => rej(new Error('Could not load the payment window')); document.head.appendChild(s); });
}


/* ---------- Password reset, email confirmation, devices ---------- */
const pForgot = () => `<section class="band"><div class="wrap" style="max-width:440px"><form class="card pop stack" data-f="forgot"><h1 style="font-size:1.8rem;margin:0">Forgot your password?</h1><p class="muted" style="margin:0">Enter the email you signed up with. If we have it, we send a link that works for 1 hour and only once.</p>${inp('f-email', 'Email', { type: 'email', req: 1, auto: 'email' })}<div class="msg-err" id="err" role="alert"></div><button class="btn accent">Send reset link</button><p class="sm" style="text-align:center;margin:0"><a href="#login">Back to log in</a></p></form></div></section>`;
async function pReset(token) {
  let valid = false; try { valid = (await api('POST', '/api/password/check', { token })).valid; } catch (e) {}
  if (!valid) return `<section class="band"><div class="wrap" style="max-width:440px">${empty('This link no longer works', 'Reset links work once and expire. Ask for a new one.', '<a class="btn" href="#forgot">Get a new link</a>')}</div></section>`;
  return `<section class="band"><div class="wrap" style="max-width:440px"><form class="card pop stack" data-f="reset"><input type="hidden" name="token" value="${esc(token)}"><h1 style="font-size:1.8rem;margin:0">Choose a new password</h1>${inp('r-pw', 'New password', { type: 'password', req: 1, auto: 'new-password', hint: 'At least 8 characters. Avoid common passwords.' })}<p class="muted sm" style="margin:0">You will be signed out everywhere and asked to log in again.</p><div class="msg-err" id="err" role="alert"></div><button class="btn accent">Save new password</button></form></div></section>`;
}
async function pVerify(token) {
  let okv = false, msg = ''; try { await api('POST', '/api/email/verify', { token }); okv = true; if (me) await refreshMe(); } catch (e) { msg = e.message; }
  return `<section class="band"><div class="wrap" style="max-width:440px">${okv ? empty('Email confirmed', 'Thank you. Your email address is now verified.', `<a class="btn" href="#${me ? 'account' : 'login'}">${me ? 'Go to my account' : 'Log in'}</a>`) : empty('This link no longer works', esc(msg), '<a class="btn" href="#account">Open my account</a>')}</div></section>`;
}
const verifyBanner = () => me && me.role !== 'admin' && !me.emailVerified ? `<div class="note" id="vbn">Your email address is not confirmed yet.${me.emailCanVerify ? ' <button class="lnk" data-a="resendverify">Send me the confirmation email</button>' : ' Email sending is not switched on for this site yet.'}</div>` : '';
async function loadSessions() {
  const el = $('#sess'); if (!el) return;
  try {
    const r = await api('GET', '/api/me/sessions');
    el.innerHTML = r.items.map((x) => `<div class="between sm" style="gap:10px"><span><b>${esc(x.device)}</b>${x.current ? ' <span class="chip g">This device</span>' : ''}<br><span class="muted">Last used ${when(x.lastUsed)} · ${x.remember ? 'stays signed in until ' + when(x.expiresAt) : 'ends when you close the browser'}</span></span>${x.current ? '' : `<button class="btn sm ghost" data-a="revoke" data-p="${x.id}">Sign out</button>`}</div>`).join('') + (r.items.length > 1 ? '<div><button class="btn sm ghost" data-a="revokeall">Sign out all other devices</button></div>' : '');
  } catch (e) { el.textContent = 'Could not load.'; }
}
async function adminResets() {
  const r = await api('GET', '/api/admin/resets');
  $('#adm').innerHTML = `<div class="card stack"><p class="muted sm" style="margin:0">These people asked to reset a password while email sending is off. Check it is really them (call them on the number we hold) before you create a link, then send it to them yourself. A link works once for 24 hours.</p>${r.items.length ? r.items.map((x) => `<div class="between sm" style="gap:10px"><span><b>${esc(x.name)}</b> (${esc(x.role)}) · ${esc(x.email)} · ${esc(x.phone || 'no phone')}<br><span class="muted">Asked ${when(x.requestedAt)}</span><span id="rl-${x.id}"></span></span><button class="btn sm" data-a="resetlink" data-p="${x.id}">Create link</button></div>`).join('<hr class="hr">') : '<p class="muted">No open requests.</p>'}</div>`;
}

async function pReceipt(id) {
  let r;
  try { r = (await api('GET', `/api/deals/${encodeURIComponent(id)}/receipt`)).receipt; } catch (e) { return `<section class="band"><div class="wrap">${empty('No receipt yet', esc(e.message), '<a class="btn" href="#collabs">Back</a>')}</div></section>`; }
  const m = r.money, row = (a, b, bold) => `<tr${bold ? ' style="font-weight:700"' : ''}><td>${a}</td><td style="text-align:right">${b}</td></tr>`;
  const lines = r.side === 'brand' ? row('Agreed price', paise(m.price)) + row('Platform fee', paise(m.fee)) + row('Total paid', paise(m.total), 1) : r.side === 'creator' ? row('Agreed price', paise(m.price)) + row('Platform fee', '− ' + paise(m.fee)) + row('Amount payable to you', paise(m.net), 1) : row('Agreed price', paise(m.price)) + row('Brand fee', paise(m.brandFee)) + row('Creator fee', paise(m.creatorFee)) + row('Brand paid', paise(m.total), 1);
  return `<section class="band"><div class="wrap stack" style="max-width:640px"><div class="flex no-print"><a class="btn ghost sm" href="#deal-${id}">← Back</a><button class="btn sm" data-a="print">Print or save as PDF</button></div>
<div class="card stack" id="receipt"><div class="between"><h1 style="font-size:1.4rem;margin:0">Payment receipt</h1><b>${esc(r.number)}</b></div>
<div class="between sm"><span>Collaboration</span><b>${esc(r.title)}</b></div><div class="between sm"><span>Brand</span><span>${esc(r.brand)}</span></div><div class="between sm"><span>Creator</span><span>${esc(r.creator)}</span></div><div class="between sm"><span>Paid on</span><span>${when(r.paidAt)}</span></div><div class="between sm"><span>Status</span><span>${esc(r.status)}</span></div>${r.releasedAt ? `<div class="between sm"><span>Released on</span><span>${when(r.releasedAt)}</span></div>` : ''}
<table style="width:100%;border-collapse:collapse" class="sm"><tbody>${lines}</tbody></table>
${r.milestones && r.milestones.length > 1 ? `<div class="stack" style="gap:4px"><b class="sm">Payment parts</b>${r.milestones.map((m) => `<div class="between sm"><span>Part ${m.seq}: ${esc(m.title)}</span><span>${paise((m.net || 0))} · ${esc(m.status)}</span></div>`).join('')}</div>` : ''}
<p class="muted sm" style="margin:0">Payment reference ${esc(r.paymentRef || '-')}. Processed by Razorpay. This is a record of the payment, not a tax invoice. Platform fees may attract GST: ask your accountant.</p></div></div></section>`;
}
const legalPage = (title, items) => `<section class="band"><div class="wrap stack" style="max-width:760px"><h1 style="font-size:1.8rem;margin:0">${title}</h1><p class="muted sm" style="margin:0">Last updated 25 November 2026. Plain-language summary of how clearcollab works. Have a lawyer review this before launch.</p>${items.map(([h, t]) => `<div class="card stack" style="gap:6px"><h3 style="margin:0">${h}</h3><p style="margin:0">${t}</p></div>`).join('')}${legalBox()}</div></section>`;
const pTerms = () => legalPage('Terms of use', [
  ['What clearcollab is', 'A members-only place where brands and creators find each other and agree collaborations. We are not a party to your collaboration, not your employer or agent, and we do not guarantee results.'],
  ['Membership', 'Every account is reviewed by a person. Give true information, keep one account, and keep your password private. We can reject, suspend or remove accounts that break these terms or put others at risk.'],
  ['Payments', 'Brands pay through Razorpay, a licensed payment company. The creator’s share is held and released only when the brand approves the proof of work or an admin decides a dispute. This is a delayed-settlement arrangement, not a legal escrow account. We never see or store card, UPI or bank details.'],
  ['Fees', 'The platform fee for each side is shown before the brand pays. Fees are not refunded after payment is released.'],
  ['Working together', 'Do the agreed work in good faith. Upload real proof. Do not take payment for the same collaboration outside the site, and do not share emails or phone numbers in messages to avoid the platform.'],
  ['Not allowed', 'Fake accounts, fake or reused proof, harassment, illegal or misleading promotion, scraping the directory, or trying to bypass payment protections.'],
  ['Your content', 'You keep your content. You allow us to show what you chose to make public, and to show proof and messages to the other party and to admins when needed to settle a dispute.'],
  ['Limits', 'The site is provided as is. To the extent the law allows, our liability is limited to the fees we received for the collaboration in question. These terms are governed by the laws of India.']]);
const pRefunds = () => legalPage('Refunds and disputes', [
  ['Before payment', 'Nothing is charged until the creator accepts and the brand pays. A brand can cancel an unpaid offer at any time. Unpaid offers close by themselves after 14 days.'],
  ['After payment, before work is submitted', 'The creator can withdraw, and the brand is refunded in full, including the platform fee.'],
  ['After proof is submitted', 'The brand can approve and release payment, ask for up to 2 changes, or open a dispute. The creator can open a dispute if the brand does not respond within 7 days.'],
  ['Disputes', 'While a dispute is open the money stays held. An admin reads the brief, the proof and the messages, then either releases the payment to the creator or refunds the brand. The decision and the reason are shown to both sides.'],
  ['After release', 'Released payments cannot be reversed from the site. If something went seriously wrong, report it from the collaboration page and the admin team will look into it.'],
  ['Duplicate or wrong payments', 'Extra or wrong-amount payments are returned to the payer automatically.'],
  ['How long refunds take', 'We start the refund straight away. Your bank sets how long it takes to appear, usually 5 to 7 working days.']]);
async function adminReports() {
  const r = await api('GET', '/api/admin/reports');
  $('#adm').innerHTML = `<div class="card stack">${r.items.length ? r.items.map((x) => `<div class="stack" style="gap:6px;border-bottom:1px solid var(--line);padding-bottom:10px"><div class="between"><b>${esc(x.title)} <span class="muted sm">(deal #${x.dealId})</span></b><span class="chip ${x.status === 'open' ? 'a' : 'g'}">${x.status}</span></div><span class="sm">${esc(x.reporter)} reported ${esc(x.target)} · ${when(x.at)}</span><span style="white-space:pre-wrap">${esc(x.reason)}</span>${x.status === 'open' ? `<div class="flex"><input id="rp-${x.id}" placeholder="What you did" maxlength="400" style="flex:1"><button class="btn sm" data-a="rpclose" data-p="${x.id}">Close</button><a class="btn sm ghost" href="#deal-${x.dealId}">Open deal</a></div>` : `<span class="muted sm">${esc(x.note || '')}</span>`}</div>`).join('') : '<p class="muted">No reports.</p>'}</div>`;
}
/* ---------- Payout setup, reviews, verification, campaigns, admin tools ---------- */
let legal = {};
const stars = (r) => !r ? '' : r.avg !== undefined ? `<span class="rt" title="${r.count} reviews">★ ${r.avg.toFixed(1)} <span class="muted sm">(${r.count})</span></span>` : `<span class="muted sm">${r.count} review${r.count === 1 ? '' : 's'}</span>`;
const vbadge = (x) => x.verified ? '<span class="chip g" title="Business details checked by our team">Verified brand</span>' : '';
const PSTATE = { pending: ['a', 'Razorpay is checking your details'], needs_info: ['a', 'Razorpay needs more information'], failed: ['r', 'Setup did not go through'], ready: ['g', 'Payout account ready'] };
function payoutForm() {
  return `<form class="stack" style="gap:8px" data-f="payoutsetup" autocomplete="off"><p class="muted sm" style="margin:0">These details go straight to Razorpay for identity and bank checks. clearcollab never stores your PAN or bank account number. Use your own personal PAN and an account in your own name.</p>
${inp('po-name', 'Full name as on your PAN', { req: 1, max: 120, auto: 'name' })}${inp('po-pan', 'Personal PAN', { req: 1, max: 10, ph: 'ABCPE1234F' })}
${inp('po-street', 'Street address', { req: 1, max: 255, auto: 'street-address' })}<div class="row">${inp('po-city', 'City', { req: 1, max: 32, auto: 'address-level2' })}${inp('po-state', 'State', { req: 1, max: 32, auto: 'address-level1' })}${inp('po-pin', 'PIN code', { req: 1, max: 6, auto: 'postal-code' })}</div>
<div class="f"><label for="po-method">Where should we pay you?</label><select id="po-method" name="po-method" data-ch="pomethod"><option value="bank_account">Bank account</option><option value="upi">UPI ID</option></select></div>
${inp('po-holder', 'Account holder name', { req: 1, max: 120 })}
<div id="po-bank" class="stack" style="gap:8px">${inp('po-acct', 'Bank account number', { max: 20 })}${inp('po-ifsc', 'IFSC code', { max: 11, ph: 'HDFC0001234' })}</div>
<div id="po-upi" class="stack" style="gap:8px" hidden>${inp('po-vpa', 'UPI ID', { max: 60, ph: 'name@bank' })}</div>
<label class="chk"><input type="checkbox" id="po-accept" required> <span>I agree to Razorpay’s terms for receiving payouts and confirm these details are mine.</span></label><div class="msg-err" id="err" role="alert"></div><button class="btn" type="submit">Submit to Razorpay</button></form>`;
}
const payCard = () => !payOn() ? '' : me.role === 'creator'
  ? (() => { const st = me.payoutState || ''; const ps = PSTATE[st];
    return `<div class="card stack" style="gap:8px"><div class="between"><h3 style="margin:0">Getting paid</h3>${ps ? `<span class="chip ${ps[0]}">${ps[1]}</span>` : '<span class="chip a">Not set up</span>'}</div>
${st === 'ready' ? `<p class="muted sm" style="margin:0">Brands can start paid collaborations with you. Money is held until the brand approves your proof.${me.payoutLast4 ? ` Paying out to ${me.payoutMethod === 'upi' ? 'UPI ID ending' : 'account ending'} ${esc(me.payoutLast4)}.` : ''}</p>`
 : st === 'pending' || st === 'needs_info' ? `<p class="muted sm" style="margin:0">Bank checks usually take 10 to 15 minutes, identity checks can take longer. ${st === 'needs_info' ? 'Razorpay needs more information: contact support.' : ''}</p><div><button class="btn sm" data-a="payoutrefresh">Check status</button></div>`
 : `<p class="muted sm" style="margin:0">${st === 'failed' ? 'Razorpay could not complete your setup. You can try again with corrected details.' : 'Set up where you get paid. Until then brands cannot start paid collaborations with you.'}</p><details><summary class="btn sm">${st === 'failed' ? 'Try again' : 'Set up payouts'}</summary><div style="margin-top:12px">${payoutForm()}</div></details>`}
<div><a class="btn sm ghost" href="#collabs">Your collaborations</a> <a class="btn sm ghost" href="#campaigns">Open campaigns</a></div></div>`; })()
  : `<div class="card flex" style="justify-content:space-between"><span><b>Collaborations and campaigns</b><br><span class="muted sm">Offers, payments held, proof, approvals, and briefs creators can apply to.</span></span><span class="flex"><a class="btn sm" href="#collabs">Collaborations</a><a class="btn sm ghost" href="#campaigns">Campaigns</a></span></div>${gstCard()}`;
const gstCard = () => `<form class="card stack" style="gap:8px" data-f="gstin"><div class="between"><h3 style="margin:0">Business verification</h3>${me.verifiedBrand ? '<span class="chip g">Verified brand</span>' : me.gstin ? '<span class="chip a">Waiting for review</span>' : '<span class="chip n">Not verified</span>'}</div><p class="muted sm" style="margin:0">Add your GSTIN and our team checks it. Verified brands get a badge that creators see. Your GSTIN itself is never shown to other members.</p><div class="f" style="margin:0"><label for="g-in">GSTIN</label><input id="g-in" maxlength="15" value="${esc(me.gstin || '')}" placeholder="27AAAPL1234C1Z5" style="text-transform:uppercase"></div><div class="msg-err" id="err" role="alert"></div><div><button class="btn sm" type="submit">Save GSTIN</button></div></form>`;

async function reviewBox(d) {
  if (d.status !== 'released') return '';
  let r; try { r = await api('GET', `/api/deals/${d.id}/reviews`); } catch (e) { return ''; }
  const who = d.side === 'brand' ? d.creator.name : d.brand.name, st = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
  return `<div class="card stack" style="gap:8px"><h3 style="margin:0">Reviews</h3>${r.mine ? `<div class="sm"><b>Your review of ${esc(who)}:</b> <span class="rt">${st(r.mine.stars)}</span>${r.mine.text ? '<br>' + esc(r.mine.text) : ''}</div>` : ''}
${r.canReview ? `<form class="stack" style="gap:8px" data-f="dealreview"><input type="hidden" name="id" value="${d.id}"><div class="f" style="margin:0"><label for="rv-s">How was working with ${esc(who)}?</label><select id="rv-s" name="stars"><option value="5">★★★★★ Excellent</option><option value="4">★★★★ Good</option><option value="3">★★★ Okay</option><option value="2">★★ Poor</option><option value="1">★ Bad</option></select></div><div class="f" style="margin:0"><label for="rv-t">Comment (optional)</label><textarea id="rv-t" name="text" rows="2" maxlength="500"></textarea></div><p class="muted sm" style="margin:0">Reviews stay hidden until both of you have reviewed, or 7 days after payment.</p><button class="btn sm" type="submit">Post review</button></form>` : ''}
${r.theirs ? `<div class="sm"><b>${esc(who)}’s review of you:</b> <span class="rt">${st(r.theirs.stars)}</span>${r.theirs.text ? '<br>' + esc(r.theirs.text) : ''}</div>` : r.waiting ? '<p class="muted sm" style="margin:0">The other side has reviewed. You will see it once you review too.</p>' : ''}</div>`;
}

/* Campaigns */
async function pCampaigns() {
  let r; try { r = await api('GET', '/api/campaigns'); } catch (e) { return `<section class="band"><div class="wrap">${empty('Could not load', esc(e.message))}</div></section>`; }
  const row = (x) => `<a class="card deal" href="#campaign-${x.id}"><div class="between"><b>${esc(x.title)}</b><span class="chip ${x.status === 'open' ? 'g' : 'n'}">${x.status === 'open' ? 'Open' : 'Closed'}</span></div><span class="muted sm">${me.role === 'brand' ? `${x.applicants} applicant${x.applicants === 1 ? '' : 's'}` : esc(x.brand.name) + (x.brand.verified ? ' · Verified' : '')} · due ${esc(x.dueDate)}</span><span class="sm"><b>${inr(x.budgetInr)}</b> budget per creator${x.myApplication ? ` · <span class="chip a">${x.myApplication.status === 'chosen' ? 'You were chosen' : 'You applied'}</span>` : ''}</span></a>`;
  const today = new Date().toISOString().slice(0, 10);
  return `<section class="band"><div class="wrap stack" style="max-width:820px"><h1 style="font-size:1.7rem;margin:0">Campaigns</h1>
${me.role === 'brand' ? `<form class="card stack" data-f="campnew"><h3 style="margin:0">Post a campaign</h3><p class="muted sm" style="margin:0">Describe what you need. Creators apply with a pitch and a price. You choose who to work with, then the normal protected-payment flow starts.</p>${inp('cp-title', 'Title', { req: 1, max: 80 })}<div class="f"><label for="cp-brief">Brief</label><textarea id="cp-brief" name="cp-brief" rows="3" maxlength="1500" required></textarea></div><div class="f"><label for="cp-del">Deliverables</label><textarea id="cp-del" name="cp-del" rows="2" maxlength="600" required></textarea></div><div class="row"><div class="f"><label for="cp-due">Deadline</label><input id="cp-due" name="cp-due" type="date" min="${today}" required></div><div class="f"><label for="cp-bud">Budget per creator (₹)</label><input id="cp-bud" name="cp-bud" type="number" min="${cfg.minDealInr || 2000}" step="1" required></div></div><div class="msg-err" id="err" role="alert"></div><button class="btn" type="submit">Post campaign</button></form>` : ''}
<h2 style="font-size:1.2rem;margin:0">${me.role === 'brand' ? 'Your campaigns' : 'Open campaigns'}</h2>${r.items.length ? `<div class="stack" style="gap:10px">${r.items.map(row).join('')}</div>` : empty('Nothing here yet', me.role === 'brand' ? 'Post your first campaign above.' : 'New campaigns from approved brands appear here.')}</div></section>`;
}
async function pCampaign(id) {
  let c; try { c = (await api('GET', '/api/campaigns/' + encodeURIComponent(id))).campaign; } catch (e) { return `<section class="band"><div class="wrap">${empty('Not found', esc(e.message), '<a class="btn" href="#campaigns">Back</a>')}</div></section>`; }
  const head = `<a class="muted sm" href="#campaigns">← Campaigns</a><div class="between"><h1 style="font-size:1.6rem;margin:0">${esc(c.title)}</h1><span class="chip ${c.status === 'open' ? 'g' : 'n'}">${c.status === 'open' ? 'Open' : 'Closed'}</span></div><p class="muted sm" style="margin:0">${esc(c.brand.name)} ${c.brand.verified ? vbadge({ verified: 1 }) : ''} · due ${esc(c.dueDate)} · budget ${inr(c.budgetInr)} per creator</p><div class="card stack" style="gap:6px"><p style="margin:0;white-space:pre-wrap">${esc(c.brief)}</p><p class="muted sm" style="margin:0;white-space:pre-wrap"><b>Deliverables:</b> ${esc(c.deliverables)}</p></div>`;
  let body = '';
  if (c.mine) {
    body = `${c.status === 'open' ? `<div><button class="btn sm ghost" data-a="campclose" data-p="${c.id}">Close this campaign</button></div>` : ''}<h2 style="font-size:1.2rem;margin:0">Applicants (${c.applications.length})</h2>${c.applications.length ? c.applications.map((a) => `<div class="card stack" style="gap:6px"><div class="between"><b>${esc(a.name)}</b><b>${inr(a.priceInr)}</b></div><span class="muted sm">${esc(a.handle || '')} · ${esc(a.platform || '')} · ${esc(a.niche || '')} · ${fmtF(a.followers || 0)} followers</span><p style="margin:0;white-space:pre-wrap">${esc(a.pitch)}</p>${a.status === 'chosen' ? `<a class="btn sm ghost" href="#deal-${a.dealId}">Open the collaboration</a>` : c.status === 'open' ? `<div><button class="btn sm" data-a="campchoose" data-p="${c.id}|${a.id}">Choose and send offer at ${inr(a.priceInr)}</button></div>` : ''}</div>`).join('') : '<p class="muted">No applications yet.</p>'}`;
  } else if (c.myApplication) body = `<div class="note ok">You applied at ${inr(c.myApplication.priceInr)}. ${c.myApplication.status === 'chosen' ? `You were chosen: <a href="#deal-${c.myApplication.dealId}">open the offer</a>.` : 'The brand will contact you here if you are chosen.'}</div>`;
  else if (c.status === 'open') body = `<form class="card stack" data-f="campapply"><input type="hidden" name="id" value="${c.id}"><h3 style="margin:0">Apply</h3><div class="f"><label for="ap-p">Your pitch</label><textarea id="ap-p" name="pitch" rows="3" maxlength="800" required></textarea></div><div class="f"><label for="ap-r">Your price (₹)</label><input id="ap-r" name="price" type="number" min="${cfg.minDealInr || 2000}" step="1" value="${c.budgetInr}" required></div>${me.payoutState === 'ready' ? '' : '<div class="note info">Finish payout setup on your profile before applying, so the brand can pay you.</div>'}<button class="btn" type="submit">Send application</button></form>`;
  return `<section class="band"><div class="wrap stack" style="max-width:760px">${head}${body}</div></section>`;
}

/* Admin extras */
const adminExtra = (u) => u.role === 'creator' && u.status === 'approved' && u.payoutRef ? `<div class="flex"><span class="chip ${(PSTATE[u.payoutState] || ['a'])[0]}">Payout: ${esc(u.payoutState || 'ready')}</span>${u.payoutLast4 ? `<span class="muted sm">ending ${esc(u.payoutLast4)}</span>` : ''}<button class="btn sm ghost" data-a="adminpayref" data-p="${u.id}">Re-check with Razorpay</button></div>`
  : u.role === 'brand' && u.status === 'approved' ? `<div class="flex"><span class="sm">GSTIN: <b>${esc(u.gstin || 'not added')}</b></span>${u.gstin ? `<span class="chip ${u.verifiedBrand ? 'g' : 'a'}">${u.verifiedBrand ? 'Verified' : 'Not verified'}</span><button class="btn sm ghost" data-a="verifybrand" data-p="${u.id}|${u.verifiedBrand ? 0 : 1}">${u.verifiedBrand ? 'Remove badge' : 'Mark verified'}</button>` : ''}</div>` : '';
async function adminDeals() {
  const st = AD.dst || '', q = AD.dq || '';
  const [r, fin, sys] = await Promise.all([api('GET', '/api/deals?status=' + encodeURIComponent(st) + '&q=' + encodeURIComponent(q)), api('GET', '/api/admin/finance'), api('GET', '/api/admin/system')]);
  const opts = [['', 'All'], ['disputed', 'Disputed'], ['proof_submitted', 'Awaiting approval'], ['in_progress', 'Work in progress'], ['payment_secured', 'Payment secured'], ['pending_payment', 'Pending payment'], ['released', 'Released'], ['refunded', 'Refunded']];
  const ok = (v, l) => `<span class="chip ${v ? 'g' : 'r'}">${l}: ${v ? 'on' : 'off'}</span>`;
  $('#adm').innerHTML = `<div class="card stack"><h3 style="margin:0">System check</h3><div class="flex" style="gap:6px">${ok(sys.payments, 'Razorpay')}${ok(sys.webhook, 'Webhook secret')}${ok(sys.email, 'Email')}${ok(sys.publicUrl, 'Public URL')}${ok(sys.errorAlerts, 'Error alerts')}</div><p class="muted sm" style="margin:0">Last backup: ${sys.lastBackup ? when(sys.lastBackup) : 'none yet'} (keeping ${sys.backupsKept}).</p><div class="flex"><button class="btn sm ghost" data-a="backupnow">Back up now</button><button class="btn sm ghost" data-a="runchecks">Run reminders and checks now</button><a class="btn sm ghost" href="/api/admin/deals.csv" download>Download all deals (CSV)</a></div></div>
<div class="card stack"><h3 style="margin:0">Money</h3><p style="margin:0">Held right now: <b>${paise(fin.held.amount)}</b> across ${fin.held.deals} collaboration${fin.held.deals === 1 ? '' : 's'}.</p>${fin.months.length ? `<div class="tw"><table class="rs"><thead><tr><th>Month</th><th>Released</th><th>Brands paid</th><th>Platform fees</th><th>Paid to creators</th></tr></thead><tbody>${fin.months.map((m) => `<tr><td data-l="Month">${esc(m.month)}</td><td data-l="Released">${m.deals}</td><td data-l="Brands paid">${paise(m.gross)}</td><td data-l="Platform fees">${paise(m.fees)}</td><td data-l="Paid to creators">${paise(m.payouts)}</td></tr>`).join('')}</tbody></table></div><p class="muted sm" style="margin:0">Fees are before GST and Razorpay charges.</p>` : '<p class="muted sm" style="margin:0">Nothing released yet.</p>'}</div>
<div class="card stack"><div class="flex"><div class="f" style="margin:0;min-width:200px"><label for="d-st">Show</label><select id="d-st" data-ch="dst">${opts.map(([v, l]) => `<option value="${v}" ${v === st ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="f" style="margin:0;flex:1;min-width:200px"><label for="d-q">Search</label><input id="d-q" data-in="dq" value="${esc(q)}" placeholder="title, brand, creator or #id"></div></div>${r.items.length ? `<div class="tw"><table class="rs"><thead><tr><th>#</th><th>Collaboration</th><th>Brand → Creator</th><th>Status</th><th>Brand pays</th><th></th></tr></thead><tbody>${r.items.map((d) => `<tr><td data-l="#">${d.id}</td><td data-l="Collaboration">${esc(d.title)}</td><td data-l="Parties">${esc(d.brand.name)} → ${esc(d.creator.name)}</td><td data-l="Status">${dchip(d)}</td><td data-l="Brand pays">${paise(d.money.total)}</td><td><a class="btn sm ghost" href="#deal-${d.id}">Open</a></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nothing here.</p>'}</div>`;
}
const legalBox = () => (legal.legalName || legal.grievanceEmail || legal.supportEmail) ? `<div class="card stack" style="gap:4px"><h3 style="margin:0">Who runs this site</h3>${legal.legalName ? `<span>${esc(legal.legalName)}</span>` : ''}${legal.address ? `<span class="muted sm">${esc(legal.address)}</span>` : ''}${legal.supportEmail ? `<span class="sm">Support: ${esc(legal.supportEmail)}</span>` : ''}${legal.grievanceEmail ? `<span class="sm">Grievance officer${legal.grievanceName ? ': ' + esc(legal.grievanceName) : ''}: ${esc(legal.grievanceEmail)}</span>` : ''}</div>` : '';

/* ---------- Router ---------- */
const PUB = { terms: pTerms, refunds: pRefunds, home: pHome, community: pCommunity, 'how-it-works': pHow, 'for-creators': pForCreators, 'for-brands': pForBrands, privacy: pPrivacy, tools: pTools, 'rate-calculator': pTools, 'invoice-helper': pTools, learn: pLearn, 'article-pricing': pArticle, login: pLogin, forgot: pForgot, signup: pSignup, 'signup-creator': pSignupC, 'signup-brand': pSignupB };
const MEM = { member: pMember, directory: pDirectory, campaigns: pCampaigns, collabs: pCollabs, account: pAccount };
const home = () => !me ? 'home' : me.role === 'admin' ? 'admin' : me.status === 'approved' ? 'member' : 'waiting';
function guard(h) {
  if (['login', 'signup', 'signup-creator', 'signup-brand'].includes(h) && me) return home();
  if (h.startsWith('campaign-')) return !me ? 'login' : me.status === 'approved' && me.role !== 'admin' ? null : home();
  if (h.startsWith('receipt-')) return !me ? 'login' : me.role === 'admin' || me.status === 'approved' ? null : 'waiting';
  if (h.startsWith('deal-')) return !me ? 'login' : me.role === 'admin' || me.status === 'approved' ? null : 'waiting';
  if (h.startsWith('newdeal-')) return !me ? 'login' : me.role === 'brand' && me.status === 'approved' ? null : home();
  if (h === 'admin') return me && me.role === 'admin' ? null : (me ? home() : 'login');
  if (h === 'account') return me ? null : 'login';
  if (h === 'waiting') return !me ? 'login' : me.role === 'admin' ? 'admin' : me.status === 'approved' ? 'member' : null;
  if (MEM[h]) { if (!me) return 'login'; if (me.role === 'admin') return 'admin'; if (me.status !== 'approved') return h === 'account' ? null : 'waiting'; }
  return null;
}
let revealObs = null;
function countUp(el) {
  if (el.dataset.counted) return;
  const raw = el.textContent.trim();
  const m = /^([^\d]*)([\d,]+)(.*)$/.exec(raw);
  if (!m) return;
  const n = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 10) return;
  el.dataset.counted = '1';
  const t0 = performance.now(), dur = 900;
  const step = (t) => {
    const p = Math.min(1, (t - t0) / dur), v = Math.round(n * (1 - Math.pow(1 - p, 3)));
    el.textContent = m[1] + v.toLocaleString('en-IN') + m[3];
    if (p < 1) requestAnimationFrame(step); else el.textContent = raw;
  };
  requestAnimationFrame(step);
}
function enhance() {
  document.body.classList.remove('nav-open');
  const mb = $('.menu-btn');
  if (mb) { mb.textContent = '☰'; mb.setAttribute('aria-expanded', 'false'); mb.setAttribute('aria-label', 'Open menu'); }
  if (revealObs) { revealObs.disconnect(); revealObs = null; }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce && 'IntersectionObserver' in window) {
    revealObs = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add('in'); revealObs.unobserve(en.target); }
    }), { rootMargin: '0px 0px -6% 0px', threshold: 0.05 });
    $$('#main .band, #main .card, #main .flow li, #main .trust div').forEach((el, i) => {
      if (!el.classList.contains('reveal')) {
        el.classList.add('reveal');
        const d = i % 4; if (d) el.classList.add('d' + d);
      }
      revealObs.observe(el);
    });
    $$('.statband .kpi').forEach(countUp);
  }
}
let lastRoute = '';
async function render() {
  const h = location.hash.slice(1) || 'home', g = guard(h);
  if (g) { location.hash = '#' + g; return; }
  if (me && me.role !== 'admin' && me.status === 'approved') { try { notif = await api('GET', '/api/notifications'); } catch (e) {} }
  let html;
  if (PUB[h]) html = await PUB[h](h);
  else if (MEM[h]) html = await MEM[h]();
  else if (h.startsWith('reset-')) html = await pReset(h.slice(6));
  else if (h.startsWith('verify-')) html = await pVerify(h.slice(7));
  else if (h.startsWith('campaign-')) html = await pCampaign(h.slice(9));
  else if (h.startsWith('receipt-')) html = await pReceipt(h.slice(8));
  else if (h.startsWith('deal-')) html = await pDeal(h.slice(5));
  else if (h.startsWith('newdeal-')) html = await pNewDeal(h.slice(8));
  else if (h.startsWith('profile-')) html = await pProfile(h.slice(8));
  else if (h === 'waiting') html = pWaiting();
  else if (h === 'admin') html = pAdmin();
  else html = `<section class="band"><div class="wrap">${empty('Page not found', 'That page does not exist.', '<a class="btn" href="#home">Back to home</a>')}</div></section>`;
  document.documentElement.lang = lang;
  $('#app').innerHTML = header(h) + `<main id="main">${html}</main>` + footer();
  if (window.CC_I18N) CC_I18N.apply(lang);
  if (h !== lastRoute) { window.scrollTo(0, 0); lastRoute = h; }
  if (h === 'directory') loadDir();
  if (h === 'admin') loadAdmin();
  if (h === 'account') loadSessions();
  if (h.startsWith('newdeal-')) { quoteOut(); partsEditor(); }
  enhance();
}
addEventListener('hashchange', () => { document.body.classList.remove('nav-open'); render(); });
const go = (h) => { if (location.hash === '#' + h) render(); else location.hash = '#' + h; };
async function refreshMe() { try { me = (await api('GET', '/api/me')).user; } catch (e) { me = null; } }
const showErr = (m) => { const e = $('#err'); if (e) e.textContent = m; else toast(m); };
const readChecks = (name) => $$(`input[name="${name}"]:checked`).map((e) => e.value);

/* ---------- Actions ---------- */
const A = {
  async logout() { try { await api('POST', '/api/logout'); } catch (e) {} me = null; go('home'); },
  menu() {
    const open = document.body.classList.toggle('nav-open');
    const mb = $('.menu-btn');
    if (mb) { mb.setAttribute('aria-expanded', String(open)); mb.textContent = open ? '✕' : '☰'; mb.setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); }
  },
  totop() { window.scrollTo({ top: 0, behavior: 'smooth' }); },
  spliteven() {
    const n = Number($('#n-parts')?.value || 1), base = Math.floor(100 / n);
    for (let i = 0; i < n; i++) { const inp = $(`#mp-p-${i}`); if (inp) inp.value = i === n - 1 ? 100 - base * (n - 1) : base; }
    const first = $('#mp-p-0'); if (first) first.dispatchEvent(new Event('input', { bubbles: true }));
  },
  async refresh() { await refreshMe(); toast(me && me.status === 'approved' ? 'You are approved' : 'Status updated'); go(home()); },
  tooltab(p) { toolTab = p; render(); },
  cmcat(p) { const [k, c] = p.split('|'); CM.kind = k; CM.category = c; render(); },
  async logoremove() { try { me = (await api('DELETE', '/api/me/logo')).user; logoV = Date.now(); await refreshPublic(); toast('Logo removed'); render(); } catch (e) { toast(e.message); } },
  admtab(p) { AD.tab = p; render(); },
  showpw(id, el) { const i = $('#' + id); const show = i.type === 'password'; i.type = show ? 'text' : 'password'; el.textContent = show ? 'Hide password' : 'Show password'; el.setAttribute('aria-pressed', String(show)); },
  async resendverify() { try { await api('POST', '/api/me/email/resend'); toast('Confirmation email sent'); } catch (e) { toast(e.message); } },
  async revoke(id) { try { await api('DELETE', '/api/me/sessions/' + id); toast('Signed out'); loadSessions(); } catch (e) { toast(e.message); } },
  async revokeall() { try { const r = await api('POST', '/api/me/sessions/others'); toast(`Signed out ${r.revoked} device${r.revoked === 1 ? '' : 's'}`); loadSessions(); } catch (e) { toast(e.message); } },
  async resetlink(id) { if (!confirm('Only create this link if you are sure the request is from the account owner. Continue?')) return; try { const r = await api('POST', `/api/admin/resets/${id}/link`); $('#rl-' + id).innerHTML = `<br>Send this to them (works once, ${r.hours} hours): <code class="sm" style="word-break:break-all">${esc(location.origin + r.path)}</code>`; } catch (e) { toast(e.message); } },
  print() { window.print(); },
  async payoutrefresh() { try { const r = await api('POST', '/api/me/payout/refresh'); toast(r.state === 'ready' ? 'Your payout account is ready' : 'Still being checked'); await refreshMe(); render(); } catch (e) { toast(e.message); } },
  async adminpayref(id) { try { const r = await api('POST', `/api/admin/users/${id}/payout/refresh`); toast('Payout state: ' + r.state); loadAdmin(); } catch (e) { toast(e.message); } },
  async verifybrand(p) { const [id, v] = p.split('|'); try { await api('POST', `/api/admin/users/${id}/verify`, { verified: v === '1' }); toast(v === '1' ? 'Marked verified' : 'Badge removed'); loadAdmin(); } catch (e) { toast(e.message); } },
  async backupnow() { try { await api('POST', '/api/admin/backup'); toast('Backup saved'); loadAdmin(); } catch (e) { toast(e.message); } },
  async runchecks() { try { await api('POST', '/api/admin/maintenance'); toast('Checks done'); loadAdmin(); } catch (e) { toast(e.message); } },
  async campclose(id) { if (!confirm('Close this campaign? Creators will no longer be able to apply.')) return; try { await api('POST', `/api/campaigns/${id}/close`); toast('Closed'); render(); } catch (e) { toast(e.message); } },
  async campchoose(p) { const [c, a] = p.split('|'); if (!confirm('Send this creator an offer? You pay only after they accept.')) return; try { const r = await api('POST', `/api/campaigns/${c}/applications/${a}/choose`); toast('Offer sent'); go('deal-' + r.deal.id); } catch (e) { toast(e.message); } },
  async dreport(id) { const t = prompt('What went wrong? (at least 10 characters). The admin team will look into it.'); if (!t) return; try { await api('POST', `/api/deals/${id}/report`, { reason: t }); toast('Report sent to the admin team'); render(); } catch (e) { toast(e.message); } },
  async rpclose(id) { try { await api('POST', `/api/admin/reports/${id}/close`, { note: $(`#rp-${id}`).value }); toast('Closed'); loadAdmin(); } catch (e) { toast(e.message); } },
  async dact(p) { const [id, act] = p.split('|'); if (act === 'withdraw' && !confirm('Withdraw and return the full payment to the brand?')) return; if (act === 'cancel' && !confirm('Cancel this offer?')) return; try { await api('POST', `/api/deals/${id}/${act}`); toast('Done'); render(); } catch (e) { toast(e.message); render(); } },
  async dapprove(id) {
    if (!confirm('Release the payment to the creator? This cannot be undone.')) return;
    try { await api('POST', `/api/deals/${id}/approve`, { confirm: true }); toast('Payment released'); } catch (e) { toast(e.message); }
    render();
  },
  async dpay(id, el) {
    if (el) el.disabled = true;
    try {
      const { checkout: o } = await api('POST', `/api/deals/${id}/pay`); await loadRzp();
      const rp = new window.Razorpay({ key: o.keyId, order_id: o.orderId, amount: o.amount, currency: o.currency, name: o.name, description: o.description,
        handler: async (r) => { try { await api('POST', `/api/deals/${id}/verify`, { orderId: r.razorpay_order_id, paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }); toast('Payment secured'); } catch (e) { toast('We are confirming your payment. If you were charged, this page will update shortly.'); } render(); },
        modal: { ondismiss: () => { if (el) el.disabled = false; } } });
      rp.on('payment.failed', () => toast('The payment failed. You can try again.'));
      rp.open();
    } catch (e) { toast(e.message); if (el) el.disabled = false; }
  },
  async payout(id) { try { const r = await api('POST', `/api/admin/users/${id}/payout`, { accountId: $(`#po-${id}`).value.trim() }); toast(r.connected ? 'Payout account saved' : 'Payout account removed'); loadAdmin(); } catch (e) { toast(e.message); } },
  async approve(id) { await decide(id, 'approved'); },
  async reject(id) { await decide(id, 'rejected'); },
  async suspend(id) { await decide(id, 'suspended'); },
  async statvis(p) { try { const r = await api('POST', '/api/admin/stats/visibility', { published: p === '1' }); $('#stat-cur').innerHTML = statsCard(r.stats); toast(p === '1' ? 'Numbers are now on the home page' : 'Numbers are hidden'); await refreshStats(); } catch (e) { toast(e.message); } },
  async statdel() { try { await api('DELETE', '/api/admin/stats'); $('#stat-cur').innerHTML = statsCard(null); toast('Numbers removed'); await refreshStats(); } catch (e) { toast(e.message); } }
};
async function decide(id, status) {
  const note = ($(`#note-${id}`)?.value || '').trim();
  if ((status === 'rejected' || status === 'suspended') && !note) { toast('Add a short reason first. The member will see it.'); $(`#note-${id}`)?.focus(); return; }
  try { await api('POST', `/api/admin/users/${id}/status`, { status, note }); toast(status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Suspended'); refreshPublic(); loadAdmin(); } catch (e) { toast(e.message); }
}
async function refreshStats() { try { stats = await api('GET', '/api/public/stats'); } catch (e) {} }
async function refreshPublic() { try { pub = await api('GET', '/api/public/members'); } catch (e) {} }
const FM = {
  async login(d) { try { const r = await api('POST', '/api/login', { email: d.get('l-email'), password: d.get('l-pw'), remember: d.get('l-rem') === 'on' }); await refreshMe(); go(home()); } catch (e) { showErr(e.message); } },
  async signupc(d) {
    if (!readChecks('s-langs').length) return showErr('Choose at least one language');
    try { await api('POST', '/api/signup', { role: 'creator', name: d.get('s-name'), email: d.get('s-email'), phone: d.get('s-phone'), password: d.get('s-pw'), consent: $('#consent').checked, showPublic: $('#show-public').checked, profile: { platform: d.get('s-plat'), handle: d.get('s-handle'), niche: d.get('s-niche'), city: d.get('s-city'), languages: readChecks('s-langs'), followers: Number(d.get('s-fol')) } }); await refreshMe(); toast('Application submitted'); go('waiting'); } catch (e) { showErr(e.message); }
  },
  async signupb(d) {
    try { await api('POST', '/api/signup', { role: 'brand', name: d.get('s-name'), email: d.get('s-email'), phone: d.get('s-phone'), password: d.get('s-pw'), consent: $('#consent').checked, showPublic: $('#show-public').checked, profile: { website: d.get('s-web'), industry: d.get('s-ind'), city: d.get('s-city') } }); await refreshMe(); toast('Application submitted'); go('waiting'); } catch (e) { showErr(e.message); }
  },
  async profile(d) {
    const profile = me.role === 'creator' ? { platform: d.get('p-plat'), handle: d.get('p-handle'), niche: d.get('p-niche'), city: d.get('p-city'), languages: readChecks('p-langs'), followers: Number(d.get('p-fol')) } : { website: d.get('p-web'), industry: d.get('p-ind'), city: d.get('p-city') };
    try { me = (await api('PATCH', '/api/me/profile', { name: d.get('p-name'), phone: d.get('p-phone'), bio: d.get('p-bio'), showPublic: $('#p-public').checked, profile, listed: $('#p-listed').checked })).user; toast('Saved'); await refreshPublic(); render(); } catch (e) { showErr(e.message); }
  },
  async forgot(d) { try { const r = await api('POST', '/api/password/forgot', { email: d.get('f-email') }); $('[data-f="forgot"]').innerHTML = `<h1 style="font-size:1.8rem;margin:0">Check your email</h1><p style="margin:0">${r.emailEnabled ? 'If that address belongs to an account, a reset link is on its way. It works for 1 hour and only once.' : 'If that address belongs to an account, we have told the admin team. They will contact you on the phone number you signed up with and send a link.'}</p><p class="sm" style="margin:0"><a href="#login">Back to log in</a></p>`; } catch (e) { showErr(e.message); } },
  async reset(d) { try { await api('POST', '/api/password/reset', { token: d.get('token'), password: d.get('r-pw') }); me = null; toast('Password changed. Log in with your new password.'); go('login'); } catch (e) { showErr(e.message); } },
  async dealnew(d) {
    const n = Number($('#n-parts')?.value || 1);
    const milestones = n > 1 ? Array.from({ length: n }, (_, i) => ({ title: $(`#mp-t-${i}`)?.value, pct: Number($(`#mp-p-${i}`)?.value) })) : undefined;
    if (milestones && milestones.reduce((a, m) => a + m.pct, 0) !== 100) return showErr('The parts must add up to 100%');
    try { const r = await api('POST', '/api/deals', { creatorId: Number(d.get('creatorId')), title: d.get('n-title'), brief: d.get('n-brief'), deliverables: d.get('n-del'), dueDate: d.get('n-due'), priceInr: Number(d.get('n-price')), milestones }); toast('Offer sent'); go('deal-' + r.deal.id); } catch (e) { showErr(e.message); }
  },
  async dealproof(d) {
    const id = d.get('id'), file = $('#pf-file').files[0];
    const body = { links: String(d.get('links') || '').split(/\n/).map((x) => x.trim()).filter(Boolean), note: d.get('note') };
    try {
      if (file) {
        const max = (cfg.uploadMaxMb || 60) * 1024 * 1024;
        if (file.size > max) return toast(`Choose a file under ${cfg.uploadMaxMb || 60} MB, or paste a link`);
        toast('Uploading ' + file.name + '…');
        const up = await uploadProof(id, file);
        body.fileId = up.upload.id;
      }
      await api('POST', `/api/deals/${id}/proof`, body); toast('Proof submitted. The brand has been notified.'); render();
    } catch (e) { toast(e.message); }
  },
  async payoutsetup(d) {
    const bank = d.get('po-method') === 'bank_account';
    try { const r = await api('POST', '/api/me/payout/setup', { legalName: d.get('po-name'), pan: d.get('po-pan'), street: d.get('po-street'), city: d.get('po-city'), state: d.get('po-state'), postalCode: d.get('po-pin'), method: d.get('po-method'), beneficiaryName: d.get('po-holder'), accountNumber: bank ? d.get('po-acct') : undefined, ifsc: bank ? d.get('po-ifsc') : undefined, vpa: bank ? undefined : d.get('po-vpa'), accept: $('#po-accept').checked }); toast(r.state === 'ready' ? 'Payout account ready' : 'Submitted. Razorpay is checking your details.'); await refreshMe(); render(); } catch (e) { showErr(e.message); }
  },
  async gstin(d) { try { await api('POST', '/api/me/gstin', { gstin: $('#g-in').value }); toast('Saved'); await refreshMe(); render(); } catch (e) { showErr(e.message); } },
  async dealreview(d) { try { await api('POST', `/api/deals/${d.get('id')}/review`, { stars: Number(d.get('stars')), text: d.get('text') }); toast('Thank you'); render(); } catch (e) { toast(e.message); } },
  async campnew(d) { try { const r = await api('POST', '/api/campaigns', { title: d.get('cp-title'), brief: d.get('cp-brief'), deliverables: d.get('cp-del'), dueDate: d.get('cp-due'), budgetInr: Number(d.get('cp-bud')) }); toast('Campaign posted'); go('campaign-' + r.campaign.id); } catch (e) { showErr(e.message); } },
  async campapply(d) { try { await api('POST', `/api/campaigns/${d.get('id')}/apply`, { pitch: d.get('pitch'), priceInr: Number(d.get('price')) }); toast('Application sent'); render(); } catch (e) { toast(e.message); } },
  async dealmsg(d) { try { await api('POST', `/api/deals/${d.get('id')}/messages`, { text: d.get('text') }); render(); } catch (e) { toast(e.message); } },
  async dealchanges(d) { try { await api('POST', `/api/deals/${d.get('id')}/changes`, { note: d.get('note') }); toast('Sent'); render(); } catch (e) { toast(e.message); } },
  async dealdispute(d) { if (!confirm('Open a dispute? The payment stays held until an admin decides.')) return; try { await api('POST', `/api/deals/${d.get('id')}/dispute`, { reason: d.get('reason') }); toast('Dispute opened'); render(); } catch (e) { toast(e.message); } },
  async dealresolve(d) { if (!confirm('Confirm this decision? It moves real money.')) return; try { await api('POST', `/api/admin/deals/${d.get('id')}/resolve`, { outcome: d.get('outcome'), note: d.get('note') }); toast('Decision recorded'); render(); } catch (e) { toast(e.message); } },
  async password(d, f) { try { await api('POST', '/api/me/password', { current: d.get('c-cur'), next: d.get('c-new') }); f.reset(); toast('Password changed'); } catch (e) { showErr(e.message); } },
  async delete(d) { try { await api('DELETE', '/api/me', { password: d.get('x-pw') }); me = null; toast('Your account was deleted'); go('home'); } catch (e) { showErr(e.message); } },
  async statup(d, f) {
    const file = $('#up-file').files[0]; if (!file) return showErr('Choose a file');
    const format = /\.json$/i.test(file.name) ? 'json' : 'csv';
    try {
      const content = await file.text();
      const r = await api('POST', '/api/admin/stats', { format, content, fileName: file.name, publish: $('#up-pub').checked });
      $('#stat-cur').innerHTML = statsCard(r.stats); f.reset(); $('#up-pub').checked = true; $('#err').textContent = '';
      toast(r.stats.published ? 'Uploaded. The numbers are now on the home page.' : 'Uploaded. The numbers are hidden for now.'); await refreshStats();
    } catch (e) { showErr(e.message); }
  }
};
async function uploadProof(id, file) {
  const r = await fetch(`/api/deals/${id}/proofs/file`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/octet-stream', 'x-file-name': file.name }, body: file });
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error(j.error || 'The upload failed. Please try again.');
  return j;
}
let tm;
function uploadLogo(file) {
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('Use a PNG, JPEG or WebP image');
  if (file.size > 300 * 1024) return toast('Choose an image under 300 KB');
  const r = new FileReader();
  r.onload = async () => { try { me = (await api('POST', '/api/me/logo', { data: String(r.result) })).user; logoV = Date.now(); await refreshPublic(); toast('Logo saved'); render(); } catch (e) { toast(e.message); } };
  r.readAsDataURL(file);
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (el && A[el.dataset.a]) { if (el.tagName === 'A') e.preventDefault(); A[el.dataset.a](el.dataset.p, el); }
  if (e.target.closest('#site-nav a') && document.body.classList.contains('nav-open')) A.menu();
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-f]'); if (!f || !FM[f.dataset.f]) return;
  e.preventDefault();
  const btn = f.querySelector('button[type="submit"],button:not([type]):not([data-a])');
  if (btn && !btn.disabled) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
  const clear = () => { if (btn && btn.isConnected) { btn.disabled = false; btn.removeAttribute('aria-busy'); } };
  Promise.resolve(FM[f.dataset.f](new FormData(f), f)).catch(clear).finally(clear);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('nav-open')) { A.menu(); return; }
  const tab = e.target.closest('.tabs button');
  if (!tab || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
  const list = [...tab.parentElement.querySelectorAll('button')];
  const next = list[(list.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
  if (next) { next.focus(); e.preventDefault(); }
});
const onScroll = () => {
  const y = window.scrollY || 0, max = document.documentElement.scrollHeight - window.innerHeight;
  const bar = $('#top-progress'); if (bar) bar.style.width = (max > 0 ? Math.min(100, y / max * 100) : 0) + '%';
  document.body.classList.toggle('scrolled', y > 8);
};
addEventListener('scroll', onScroll, { passive: true });
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-ch]'); if (!el) return;
  if (el.dataset.ch === 'lang') { lang = el.value; try { localStorage.setItem('cc-lang', lang); } catch (x) {} if (window.CC_I18N) CC_I18N.apply(lang); render(); }
  if (el.dataset.ch === 'dir') loadDir();
  if (el.dataset.ch === 'cm') { CM.kind = $('#cm-k').value; CM.category = $('#cm-c').value; $('#cm-list').innerHTML = cmList(); }
  if (el.dataset.ch === 'dst') { AD.dst = el.value; loadAdmin(); }
  if (el.dataset.ch === 'pomethod') { $('#po-bank').hidden = el.value !== 'bank_account'; $('#po-upi').hidden = el.value === 'bank_account'; }
  if (el.dataset.ch === 'logofile') uploadLogo(el.files[0]);
  if (el.dataset.ch === 'parts') partsEditor();
  if (el.dataset.ch === 'mem') loadMembers();
});
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-in]'); const kind = el ? el.dataset.in : e.target.closest('form[data-in]')?.dataset.in;
  if (kind === 'dir') { clearTimeout(tm); tm = setTimeout(loadDir, 250); }
  if (kind === 'deal') quoteOut();
  if (kind === 'dq') { clearTimeout(window.__dq); window.__dq = setTimeout(() => { AD.dq = el.value; loadAdmin().then(() => { const i = $('#d-q'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 350); }
  if (kind === 'cm') { CM.q = $('#cm-q').value; $('#cm-list').innerHTML = cmList(); }
  if (kind === 'mem') { clearTimeout(tm); tm = setTimeout(loadMembers, 250); }
  if (kind === 'rate') $('#rate-out').innerHTML = rateOut({ platform: $('#r-plat').value, niche: $('#r-niche').value, followers: $('#r-fol').value, er: $('#r-er').value, type: $('#r-type').value });
  if (kind === 'inv') $('#inv-out').innerHTML = invOut({ name: $('#i-name').value, brand: $('#i-brand').value, desc: $('#i-desc').value, amt: +$('#i-amt').value || 0, gst: $('#i-gst').value, date: $('#i-date').value });
});
(async () => { await Promise.all([refreshMe(), refreshStats(), refreshPublic(), api('GET', '/api/public/config').then((c) => { cfg = c; }).catch(() => {}), api('GET', '/api/public/legal').then((c) => { legal = c; }).catch(() => {})]); render(); })();

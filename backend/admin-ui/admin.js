// Business Cards admin panel. Plain JS, no build step. All data is inserted as text (never as HTML).
'use strict';

const $app = document.getElementById('app');

/** Element helper: h('div', { class: 'x', onclick }, child, 'text', ...) */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c === undefined || c === null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

async function api(path, opts = {}) {
  const res = await fetch('/admin/api' + path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') {
    renderLogin();
    throw new Error('signed out');
  }
  if (!res.ok) {
    const e = body.error || {};
    const issues = (e.issues || []).map((i) => (i.path ? i.path + ': ' : '') + i.message).join('; ');
    throw new Error((e.message || 'HTTP ' + res.status) + (issues ? ' — ' + issues : ''));
  }
  return body;
}

const fmtDate = (s) => (s ? new Date(s).toLocaleString() : '—');
const fmtDay = (s) => (s ? new Date(s).toLocaleDateString() : '—');
function ago(s) {
  if (!s) return '—';
  const d = (Date.now() - new Date(s).getTime()) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return Math.floor(d / 60) + ' min ago';
  if (d < 86400) return Math.floor(d / 3600) + ' h ago';
  if (d < 86400 * 30) return Math.floor(d / 86400) + ' d ago';
  return fmtDay(s);
}
const n = (x) => Number(x || 0).toLocaleString();
const statusChip = (s) => h('span', { class: 'chip ' + ({ open: 'bad', resolved: 'ok', ignored: '' }[s] || '') }, s);
const accessChip = (s) => h('span', { class: 'chip ' + ({ free: 'ok', trial: 'ok', subscribed: 'ok', expired: 'bad' }[s] || '') }, s);

let me = null;

function shell(active, ...content) {
  const link = (hash, label) => h('a', { href: hash, class: active === hash ? 'active' : '' }, label);
  $app.replaceChildren(
    h('div', { class: 'shell' },
      h('nav', {},
        h('div', { class: 'brand' }, 'Business Cards'),
        link('#/overview', 'Overview'),
        link('#/users', 'Users'),
        link('#/installs', 'Installs'),
        link('#/errors', 'Bugs'),
        link('#/deletions', 'Deleted accounts'),
        link('#/settings', 'Free period & billing'),
        h('div', { class: 'spacer' }),
        h('div', { class: 'who' }, me ? me.email : ''),
        h('a', { href: '#', onclick: async (e) => { e.preventDefault(); await api('/logout', { method: 'POST' }).catch(() => {}); me = null; renderLogin(); } }, 'Sign out'),
      ),
      h('main', {}, ...content),
    ),
  );
}

function renderLogin() {
  const email = h('input', { type: 'email', autocomplete: 'username', required: true });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const err = h('div', { class: 'err' });
  const btn = h('button', { class: 'primary', type: 'submit' }, 'Sign in');
  $app.replaceChildren(
    h('form', {
      class: 'login',
      onsubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true; err.textContent = '';
        try {
          const r = await api('/login', { method: 'POST', body: { email: email.value, password: pw.value } });
          me = r.admin;
          if (!location.hash || location.hash === '#/login') location.hash = '#/overview';
          route();
        } catch (x) {
          err.textContent = x.message;
        } finally {
          btn.disabled = false;
        }
      },
    },
      h('h1', {}, 'Admin sign in'),
      h('p', {}, 'Business Cards workspace'),
      h('label', {}, 'Email'), email,
      h('label', {}, 'Password'), pw,
      btn, err,
    ),
  );
  email.focus();
}

function tile(label, value, sub) {
  return h('div', { class: 'tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
}

function bars(rows, days = 14) {
  const map = new Map(rows.map((r) => [r.day, r.n]));
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    series.push({ d, v: map.get(d) || 0 });
  }
  const max = Math.max(1, ...series.map((s) => s.v));
  return h('div', {},
    h('div', { class: 'bars' }, series.map((s) => h('div', { class: 'bar', title: `${s.d}: ${s.v}`, style: `height:${(s.v / max) * 100}%` }))),
    h('div', { class: 'bars-x' }, h('span', {}, series[0].d.slice(5)), h('span', {}, 'today')),
  );
}

function table(headers, rows, onRow) {
  return h('div', { class: 'panel' },
    h('table', {},
      h('thead', {}, h('tr', {}, headers.map((x) => h('th', { class: x.num ? 'num' : '' }, x.label || x)))),
      h('tbody', {}, rows.length ? rows.map((r) => {
        const tr = h('tr', { class: onRow ? 'click' : '' }, r.cells.map((c, i) => h('td', { class: headers[i].num ? 'num' : '' }, c)));
        if (onRow) tr.addEventListener('click', () => onRow(r));
        return tr;
      }) : h('tr', {}, h('td', { colspan: headers.length, class: 'muted' }, 'Nothing here yet.'))),
    ),
  );
}

function pager(page, pageSize, total, go) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return h('div', { class: 'pager' },
    h('span', { class: 'muted' }, `${n(total)} total · page ${page} of ${pages}`),
    h('button', { disabled: page <= 1, onclick: () => go(page - 1) }, '‹ Prev'),
    h('button', { disabled: page >= pages, onclick: () => go(page + 1) }, 'Next ›'),
  );
}

const PASSWORD_RULES = [
  ['At least 8 characters', (p) => p.length >= 8],
  ['An uppercase letter (A–Z)', (p) => /[A-Z]/.test(p)],
  ['A lowercase letter (a–z)', (p) => /[a-z]/.test(p)],
  ['A number (0–9)', (p) => /[0-9]/.test(p)],
  ['A symbol (e.g. @ # $ ! -)', (p) => /[^A-Za-z0-9]/.test(p)],
];
/** Password input with a live checklist of the rules. */
function passwordField(placeholder) {
  const input = h('input', { type: 'text', autocomplete: 'new-password', placeholder, spellcheck: 'false' });
  const list = h('div', { class: 'rules' });
  const paint = () => list.replaceChildren(...PASSWORD_RULES.map(([label, ok]) => h('div', { class: ok(input.value) ? 'rule ok' : 'rule' }, (ok(input.value) ? '✓ ' : '○ ') + label)));
  input.addEventListener('input', paint);
  paint();
  return { input, list, valid: () => PASSWORD_RULES.every(([, ok]) => ok(input.value)) };
}

// ---------------------------------------------------------------- pages

async function overview() {
  const o = await api('/overview');
  const s = o.settings;
  shell('#/overview',
    h('h1', {}, 'Overview'),
    h('div', { class: 'grid' },
      tile('Users', n(o.users.total), `${n(o.users.new7d)} new this week · ${n(o.users.deleted30d)} deleted in 30 days`),
      tile('Active (7 days)', n(o.users.active7d)),
      tile('App installs', n(o.installs.total), `${n(o.installs.new7d)} new this week · ${n(o.installs.signedIn)} signed in`),
      tile('Open bugs', n(o.errors.open), `${n(o.errors.events24h)} reports in 24 h`),
      tile('Cards created', n(o.cards.profiles), `${n(o.cards.publicLinks)} public web links`),
      tile('Access', s.billingEnabled ? 'Billing on' : 'Free for all', s.billingEnabled ? `${s.freeDays}-day free period, then subscription` : `New users get ${s.freeDays} free days once billing starts`),
    ),
    h('div', { class: 'two' },
      h('div', {}, h('h2', {}, 'Sign-ups, last 14 days'), h('div', { class: 'panel' }, bars(o.signupsByDay))),
      h('div', {}, h('h2', {}, 'New installs, last 14 days'), h('div', { class: 'panel' }, bars(o.installsByDay))),
    ),
    h('div', { class: 'two' },
      h('div', {}, h('h2', {}, 'Installs by platform'),
        table(['Platform', { label: 'Installs', num: true }], o.installs.byPlatform.map((r) => ({ cells: [r.platform, n(r.n)] })))),
      h('div', {}, h('h2', {}, 'Installs by app version'),
        table(['Version', { label: 'Installs', num: true }], o.installs.byVersion.map((r) => ({ cells: [r.version, n(r.n)] })))),
    ),
    h('h2', {}, 'Latest open bugs'),
    table(['Bug', 'Where', { label: 'Count', num: true }, 'Last seen'],
      o.errors.top.map((g) => ({ g, cells: [g.message, g.source, n(g.count), ago(g.last_seen_at)] })),
      (r) => (location.hash = '#/errors/' + r.g.fingerprint)),
  );
}

async function users(params) {
  const page = Number(params.get('page') || 1);
  const q = params.get('q') || '';
  const r = await api(`/users?page=${page}&q=${encodeURIComponent(q)}`);
  const search = h('input', { type: 'search', placeholder: 'Search email or name', value: q });
  const go = (p, query = q) => (location.hash = `#/users?page=${p}&q=${encodeURIComponent(query)}`);
  shell('#/users',
    h('h1', {}, 'Users'),
    h('form', { class: 'toolbar', onsubmit: (e) => { e.preventDefault(); go(1, search.value); } },
      search, h('button', { type: 'submit' }, 'Search'),
      h('span', { style: 'flex:1' }),
      h('button', { type: 'button', class: 'primary', onclick: () => (location.hash = '#/users/new') }, '+ Create user')),
    table(
      ['Name / contact', 'Sign-in', 'Signed up', 'Last seen', 'Devices', { label: 'Saved contacts', num: true }, 'Free until'],
      r.users.map((u) => ({
        u,
        cells: [
          h('div', {}, h('div', {}, u.name || '—'), h('div', { class: 'muted' }, u.email), u.phone ? h('div', { class: 'muted' }, u.phone) : null,
            u.disabled_at ? h('span', { class: 'chip bad' }, 'disabled') : null, u.created_by === 'admin' ? h('span', { class: 'chip' }, 'created by admin') : null),
          u.google ? 'Google' : 'Email / phone',
          fmtDay(u.created_at),
          ago(u.last_seen_at),
          u.installs ? `${u.installs} · ${u.platforms || ''} ${u.app_version ? 'v' + u.app_version : ''}` : 'none',
          n(u.contacts),
          fmtDay(u.free_until),
        ],
      })),
      (row) => (location.hash = '#/users/' + row.u.id),
    ),
    pager(r.page, r.pageSize, r.total, (p) => go(p)),
  );
}

function createUser() {
  const f = (label, input, hint) => [h('div', {}, label), h('div', {}, input, hint ? h('div', { class: 'muted', style: 'margin-top:4px' }, hint) : null)];
  const inp = (attrs) => h('input', Object.assign({ type: 'text', style: 'width:100%' }, attrs));
  const name = inp({ required: true, maxlength: 100 });
  const email = inp({ type: 'email', required: true });
  const phone = inp({ type: 'tel', required: true, placeholder: '+91 98765 43210' });
  const pw = passwordField('Starting password');
  pw.input.style.width = '100%';
  const card = {
    jobTitle: inp({ maxlength: 100 }), company: inp({ maxlength: 100 }),
    businessWebsite: inp({ type: 'url', placeholder: 'https://' }), personalWebsite: inp({ type: 'url', placeholder: 'https://' }),
    linkedin: inp({ type: 'url', placeholder: 'https://www.linkedin.com/in/…' }), instagram: inp({ type: 'url', placeholder: 'https://instagram.com/…' }),
    bio: h('textarea', { maxlength: 280 }),
  };
  const err = h('div', { class: 'err' });
  const btn = h('button', { class: 'primary', type: 'submit' }, 'Create user');
  shell('#/users',
    h('p', {}, h('a', { href: '#/users' }, '‹ All users')),
    h('h1', {}, 'Create user'),
    h('p', { class: 'muted' }, 'The person can then sign in on the app with this email or phone number and the starting password. Their card is filled in from the details below; they can edit it in the app.'),
    h('form', {
      class: 'panel',
      onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        if (!pw.valid()) { err.textContent = 'The password does not meet all the rules.'; return; }
        btn.disabled = true;
        try {
          const body = { name: name.value, email: email.value, phone: phone.value, password: pw.input.value, card: {} };
          for (const [k, el] of Object.entries(card)) body.card[k] = el.value;
          const r = await api('/users', { method: 'POST', body });
          location.hash = '#/users/' + r.user.id;
        } catch (x) {
          err.textContent = x.message;
        } finally {
          btn.disabled = false;
        }
      },
    },
      h('div', { class: 'kv' },
        f('Full name *', name),
        f('Email *', email, 'One account per email address.'),
        f('Phone *', phone, 'One account per phone number. 10-digit numbers are treated as Indian (+91).'),
        f('Starting password *', h('div', {}, pw.input, pw.list), 'Share it with the person privately; they can sign in with it right away.'),
        f('Job title', card.jobTitle), f('Company', card.company),
        f('Business website', card.businessWebsite), f('Personal website', card.personalWebsite),
        f('LinkedIn', card.linkedin), f('Instagram', card.instagram), f('Short bio', card.bio),
      ),
      h('div', { class: 'row-actions' }, btn, err),
    ),
  );
  name.focus();
}

async function userDetail(id) {
  const r = await api('/users/' + id);
  const u = r.user;
  const e = r.entitlement;
  const until = h('input', { type: 'date', value: e.freeUntil.slice(0, 10) });
  const msg = h('span', { class: 'muted' });
  const save = async (body, text) => {
    try {
      await api('/users/' + id, { method: 'PATCH', body });
      msg.textContent = text;
      setTimeout(route, 600);
    } catch (x) {
      msg.textContent = x.message;
    }
  };
  const card = r.card;
  const npw = passwordField('New password');
  const pwMsg = h('span', { class: 'muted' });
  const resetPw = h('div', { class: 'row-actions', style: 'align-items:flex-start' },
    h('div', {}, npw.input, npw.list),
    h('button', {
      onclick: async () => {
        if (!npw.valid()) { pwMsg.textContent = 'The password does not meet all the rules.'; return; }
        if (!confirm('Reset this user\'s password? They will be signed out on all phones.')) return;
        try {
          await api('/users/' + id, { method: 'PATCH', body: { password: npw.input.value } });
          pwMsg.textContent = 'Password changed. Share the new password with them privately.';
          npw.input.value = '';
        } catch (x) {
          pwMsg.textContent = x.message;
        }
      },
    }, 'Reset password'),
    pwMsg,
  );
  shell('#/users',
    h('p', {}, h('a', { href: '#/users' }, '‹ All users')),
    h('h1', {}, u.name || u.email),
    h('div', { class: 'two' },
      h('div', {},
        h('h2', {}, 'Account'),
        h('div', { class: 'panel' },
          h('div', { class: 'kv' },
            h('div', {}, 'Email'), h('div', {}, u.email),
            h('div', {}, 'Phone'), h('div', {}, u.phone || '—'),
            h('div', {}, 'Sign-in'), h('div', {}, u.google ? 'Google' : 'Email or phone + password'),
            h('div', {}, 'Created by'), h('div', {}, u.created_by === 'admin' ? 'Admin (manual)' : 'Self sign-up'),
            h('div', {}, 'Signed up'), h('div', {}, fmtDate(u.created_at)),
            h('div', {}, 'Last seen'), h('div', {}, fmtDate(u.last_seen_at)),
            h('div', {}, 'Status'), h('div', {}, u.disabled_at ? h('span', { class: 'chip bad' }, 'disabled ' + fmtDay(u.disabled_at)) : h('span', { class: 'chip ok' }, 'active')),
            h('div', {}, 'Access'), h('div', {}, accessChip(e.status), ' ', e.billingEnabled ? '' : h('span', { class: 'muted' }, '(billing is off — everyone is free)')),
            h('div', {}, 'Free period ends'), h('div', {}, fmtDay(e.freeUntil), u.access_until ? h('span', { class: 'muted' }, ' (custom)') : h('span', { class: 'muted' }, ' (default)')),
            h('div', {}, 'Subscription'), h('div', {}, e.subscriptionUntil ? 'until ' + fmtDay(e.subscriptionUntil) : '—'),
            h('div', {}, 'Saved contacts'), h('div', {}, n(r.contacts), h('span', { class: 'muted' }, ' backed up')),
            h('div', {}, 'Public card link'), h('div', {}, r.publicLink ? h('a', { href: r.publicLink, target: '_blank', rel: 'noopener' }, r.publicLink) : 'off'),
          ),
          h('div', { class: 'row-actions' },
            h('span', {}, 'Free until'), until,
            h('button', { onclick: () => until.value && save({ accessUntil: new Date(until.value + 'T23:59:59Z').toISOString() }, 'Saved.') }, 'Set'),
            h('button', { onclick: () => save({ accessUntil: null }, 'Back to default.') }, 'Use default'),
            u.disabled_at
              ? h('button', { onclick: () => save({ disabled: false }, 'Enabled.') }, 'Enable account')
              : h('button', { class: 'danger', onclick: () => confirm('Disable this account? They will be signed out and cannot sign in.') && save({ disabled: true }, 'Disabled.') }, 'Disable account'),
            msg,
          ),
          resetPw,
        ),
      ),
      h('div', {},
        h('h2', {}, 'Their card'),
        h('div', { class: 'panel' },
          card
            ? h('div', { class: 'kv' }, Object.entries(card).filter(([k]) => k !== 'cardId').flatMap(([k, v]) => [h('div', {}, k), h('div', {}, String(v))]))
            : h('div', { class: 'kv' }, h('div', {}, 'No card yet'), h('div', {}, '')),
        ),
      ),
    ),
    h('h2', {}, 'Devices (installs)'),
    table(['Platform', 'Device', 'OS', 'App version', 'First seen', 'Last seen'],
      r.installs.map((i) => ({ cells: [i.platform, i.device_model || '—', i.os_version || '—', i.app_version || '—', fmtDate(i.first_seen_at), ago(i.last_seen_at)] }))),
    h('h2', {}, 'Recent bugs from this user'),
    table(['Bug', 'Version', 'When', 'Status'],
      r.errors.map((x) => ({ x, cells: [x.message, x.app_version || '—', ago(x.created_at), statusChip(x.status)] })),
      (row) => (location.hash = '#/errors/' + row.x.fingerprint)),
  );
}

async function installs(params) {
  const page = Number(params.get('page') || 1);
  const q = params.get('q') || '';
  const r = await api(`/installs?page=${page}&q=${encodeURIComponent(q)}`);
  const search = h('input', { type: 'search', placeholder: 'Search email, device, install id', value: q });
  const go = (p, query = q) => (location.hash = `#/installs?page=${p}&q=${encodeURIComponent(query)}`);
  shell('#/installs',
    h('h1', {}, 'Installs'),
    h('p', { class: 'muted' }, 'Every phone that has opened the app. "Not signed in" means the app was installed but the person has not signed in yet.'),
    h('form', { class: 'toolbar', onsubmit: (e) => { e.preventDefault(); go(1, search.value); } }, search, h('button', { type: 'submit' }, 'Search')),
    table(['User', 'Platform', 'Device', 'OS', 'App version', 'Installed', 'Last opened'],
      r.installs.map((i) => ({
        i,
        cells: [
          i.email ? h('div', {}, h('div', {}, i.name || i.email), i.name ? h('div', { class: 'muted' }, i.email) : null) : h('span', { class: 'muted' }, 'Not signed in'),
          i.platform, i.device_model || '—', i.os_version || '—', i.app_version || '—', fmtDay(i.first_seen_at), ago(i.last_seen_at),
        ],
      })),
      (row) => row.i.user_id && (location.hash = '#/users/' + row.i.user_id)),
    pager(r.page, r.pageSize, r.total, (p) => go(p)),
  );
}

async function errors(params) {
  const status = params.get('status') || 'open';
  const source = params.get('source') || 'all';
  const page = Number(params.get('page') || 1);
  const r = await api(`/errors?status=${status}&source=${source}&page=${page}`);
  const go = (s, so, p) => (location.hash = `#/errors?status=${s}&source=${so}&page=${p}`);
  const sel = (value, opts, onchange) => h('select', { onchange: (e) => onchange(e.target.value) }, opts.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
  shell('#/errors',
    h('h1', {}, 'Bugs'),
    h('p', { class: 'muted' }, 'Crashes and errors from the app and the server, grouped so the same bug appears once. A resolved bug reopens automatically if it happens again.'),
    h('div', { class: 'toolbar' },
      sel(status, [['open', 'Open'], ['resolved', 'Resolved'], ['ignored', 'Ignored'], ['all', 'All']], (v) => go(v, source, 1)),
      sel(source, [['all', 'App + server'], ['app', 'App only'], ['api', 'Server only']], (v) => go(status, v, 1)),
    ),
    table(['Bug', 'Where', 'Level', { label: 'Reports', num: true }, { label: 'People', num: true }, 'First seen', 'Last seen', 'Status'],
      r.groups.map((g) => ({ g, cells: [g.message, g.source, g.level, n(g.count), n(g.affected), ago(g.first_seen_at), ago(g.last_seen_at), statusChip(g.status)] })),
      (row) => (location.hash = '#/errors/' + row.g.fingerprint)),
    pager(r.page, r.pageSize, r.total, (p) => go(status, source, p)),
  );
}

async function errorDetail(fp) {
  const r = await api('/errors/' + fp);
  const g = r.group;
  const note = h('textarea', { placeholder: 'Notes (e.g. cause, fix, which version fixes it)' });
  note.value = g.note || '';
  const msg = h('span', { class: 'muted' });
  const patch = async (body, text) => {
    try {
      await api('/errors/' + fp, { method: 'PATCH', body });
      msg.textContent = text;
      setTimeout(route, 500);
    } catch (x) {
      msg.textContent = x.message;
    }
  };
  shell('#/errors',
    h('p', {}, h('a', { href: '#/errors' }, '‹ All bugs')),
    h('h1', {}, g.message),
    h('div', { class: 'panel' },
      h('div', { class: 'kv' },
        h('div', {}, 'Status'), h('div', {}, statusChip(g.status)),
        h('div', {}, 'Where'), h('div', {}, g.source === 'app' ? 'Mobile app' : 'Server'),
        h('div', {}, 'Reports'), h('div', {}, n(g.count)),
        h('div', {}, 'First seen'), h('div', {}, fmtDate(g.first_seen_at)),
        h('div', {}, 'Last seen'), h('div', {}, fmtDate(g.last_seen_at)),
        h('div', {}, 'App versions'), h('div', {}, r.versions.map((v) => `${v.v} (${v.n})`).join(', ') || '—'),
      ),
      h('div', { class: 'row-actions' }, note),
      h('div', { class: 'row-actions' },
        h('button', { class: 'primary', onclick: () => patch({ status: 'resolved', note: note.value || null }, 'Marked resolved.') }, 'Mark resolved'),
        h('button', { onclick: () => patch({ status: 'ignored', note: note.value || null }, 'Ignored.') }, 'Ignore'),
        h('button', { onclick: () => patch({ status: 'open', note: note.value || null }, 'Reopened.') }, 'Reopen'),
        h('button', { onclick: () => patch({ note: note.value || null }, 'Note saved.') }, 'Save note'),
        msg,
      ),
    ),
    h('h2', {}, 'Latest reports'),
    ...r.events.map((e) =>
      h('div', { class: 'panel', style: 'margin-bottom:10px' },
        h('div', { class: 'kv' },
          h('div', {}, 'When'), h('div', {}, fmtDate(e.created_at)),
          h('div', {}, 'User'), h('div', {}, e.user_id ? h('a', { href: '#/users/' + e.user_id }, e.email || e.user_id) : h('span', { class: 'muted' }, 'not signed in')),
          h('div', {}, 'Device'), h('div', {}, [e.platform, e.device_model, e.os_version, e.app_version && 'app ' + e.app_version].filter(Boolean).join(' · ') || '—'),
          e.context ? h('div', {}, 'Details') : null, e.context ? h('div', {}, h('pre', { class: 'mono' }, JSON.stringify(e.context, null, 2))) : null,
          e.stack ? h('div', {}, 'Stack') : null, e.stack ? h('div', {}, h('pre', { class: 'mono' }, e.stack)) : null,
        ),
      )),
  );
}

async function deletions(params) {
  const page = Number(params.get('page') || 1);
  const r = await api(`/deletions?page=${page}`);
  const label = (k) => r.reasons[k] || k;
  shell('#/deletions',
    h('h1', {}, 'Deleted accounts'),
    h('p', { class: 'muted' }, 'Feedback people gave when they deleted their account in the app. Their data is gone; only the answer, a masked email and basic stats are kept.'),
    h('div', { class: 'grid' },
      tile('Deleted (all time)', n(r.total)),
      tile('Deleted (30 days)', n(r.last30d)),
    ),
    h('h2', {}, 'Why people left'),
    table(['Reason', { label: 'People', num: true }, { label: 'Share', num: true }],
      r.byReason.map((x) => ({ cells: [label(x.reason), n(x.n), r.total ? Math.round((x.n / r.total) * 100) + '%' : '—'] }))),
    h('h2', {}, 'Latest'),
    table(['When', 'Reason', 'Comment', 'Account', 'Used for', { label: 'Saved contacts', num: true }, 'Device'],
      r.deletions.map((d) => ({
        cells: [
          fmtDate(d.deleted_at), label(d.reason), d.comment || h('span', { class: 'muted' }, '—'),
          h('div', {}, d.email_masked || '—', d.created_by === 'admin' ? h('div', { class: 'muted' }, 'created by admin') : null),
          d.account_age_days === 0 ? 'less than a day' : `${d.account_age_days} days`,
          n(d.contacts_count), [d.platform, d.app_version && 'v' + d.app_version].filter(Boolean).join(' ') || '—',
        ],
      }))),
    pager(r.page, r.pageSize, r.total, (p) => (location.hash = `#/deletions?page=${p}`)),
  );
}

async function settings() {
  const { settings: s } = await api('/settings');
  const billing = h('input', { type: 'checkbox', checked: s.billingEnabled });
  const days = h('input', { type: 'number', min: 0, max: 36500, value: s.freeDays, style: 'width:110px' });
  const msg = h('span', { class: 'muted' });
  shell('#/settings',
    h('h1', {}, 'Free period & billing'),
    h('div', { class: 'panel' },
      h('div', { class: 'kv' },
        h('div', {}, 'Billing'),
        h('div', {}, h('label', {}, billing, ' Require a subscription after the free period'),
          h('p', { class: 'muted' }, 'Off (now): everyone can use the app for free, no matter when they signed up. ',
            'On: each user can use the app for the free period counted from their sign-up date; after that they need a subscription. ',
            'Turn this on only once in-app subscriptions are live in the app.')),
        h('div', {}, 'Free period'),
        h('div', {}, days, ' days from sign-up',
          h('p', { class: 'muted' }, 'Applies to every user without a custom date (set a custom date on a user\'s page to give them more or less time).')),
      ),
      h('div', { class: 'row-actions' },
        h('button', {
          class: 'primary',
          onclick: async () => {
            if (billing.checked && !s.billingEnabled && !confirm('Turn billing on? Users past their free period will lose access until they subscribe.')) return;
            try {
              await api('/settings', { method: 'PUT', body: { billingEnabled: billing.checked, freeDays: Number(days.value) } });
              msg.textContent = 'Saved.';
            } catch (x) {
              msg.textContent = x.message;
            }
          },
        }, 'Save'),
        msg,
      ),
    ),
  );
}

// ---------------------------------------------------------------- router

async function route() {
  const hash = location.hash || '#/overview';
  const [path, query] = hash.slice(1).split('?');
  const params = new URLSearchParams(query || '');
  const parts = path.split('/').filter(Boolean);
  try {
    if (!me) me = (await api('/me')).admin;
    if (parts[0] === 'users' && parts[1] === 'new') createUser();
    else if (parts[0] === 'users' && parts[1]) await userDetail(parts[1]);
    else if (parts[0] === 'users') await users(params);
    else if (parts[0] === 'installs') await installs(params);
    else if (parts[0] === 'errors' && parts[1]) await errorDetail(parts[1]);
    else if (parts[0] === 'errors') await errors(params);
    else if (parts[0] === 'settings') await settings();
    else if (parts[0] === 'deletions') await deletions(params);
    else await overview();
  } catch (e) {
    if (e.message !== 'signed out') shell('', h('h1', {}, 'Something went wrong'), h('p', { class: 'err' }, e.message));
  }
}

window.addEventListener('hashchange', route);
route();

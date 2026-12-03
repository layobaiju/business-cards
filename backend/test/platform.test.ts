import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';
import { db, run, nowIso } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { setGoogleVerifierForTests } from '../src/google.js';
import { fingerprint } from '../src/monitoring.js';

const app = createApp();
let ip = 0;
const fresh = () => `10.9.${Math.floor(++ip / 250)}.${ip % 250}`;
const r = () => {
  const x = fresh();
  return {
    post: (u: string) => request(app).post(u).set('X-Forwarded-For', x),
    get: (u: string) => request(app).get(u).set('X-Forwarded-For', x),
    put: (u: string) => request(app).put(u).set('X-Forwarded-For', x),
    patch: (u: string) => request(app).patch(u).set('X-Forwarded-For', x),
  };
};

setGoogleVerifierForTests(async (token) => {
  if (token === 'google-token-alice-xxxxxxxx') return { sub: 'g-alice', email: 'alice@gmail.com', name: 'Alice G' };
  if (token === 'google-token-linked-xxxxxxx') return { sub: 'g-linked', email: 'linked@example.com', name: 'Linked' };
  const { HttpError } = await import('../src/errors.js');
  throw new HttpError(401, 'INVALID_GOOGLE_TOKEN', 'bad');
});

const PW = 'Correct-Horse-9';
let phoneN = 0;
const signup = (email: string) => ({ name: 'Test User', email, phone: `+9197${String(++phoneN).padStart(8, '0')}`, password: PW });

const ADMIN_EMAIL = 'admin@example.test';
const ADMIN_PW = 'Admin-Test-Pass-1';

beforeAll(async () => {
  migrate(() => undefined);
  run('INSERT INTO admins (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)', randomUUID(), ADMIN_EMAIL, await hashPassword(ADMIN_PW), nowIso());
});
afterAll(() => db.close());

async function adminLogin() {
  const res = await r().post('/admin/api/login').set('X-Admin-Request', '1').send({ email: ADMIN_EMAIL, password: ADMIN_PW });
  expect(res.status).toBe(200);
  const cookie = res.headers['set-cookie'][0] as string;
  expect(cookie).toMatch(/^__Host-bc_admin=/);
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/Secure/);
  expect(cookie).toMatch(/SameSite=Strict/);
  return cookie.split(';')[0];
}

describe('google sign-in', () => {
  it('creates an account on first sign-in and signs in the same account next time', async () => {
    const a = await r().post('/api/v1/auth/google').send({ idToken: 'google-token-alice-xxxxxxxx' });
    expect(a.status).toBe(201);
    expect(a.body.user).toMatchObject({ email: 'alice@gmail.com', name: 'Alice G' });
    const b = await r().post('/api/v1/auth/google').send({ idToken: 'google-token-alice-xxxxxxxx' });
    expect(b.status).toBe(200);
    expect(b.body.user.id).toBe(a.body.user.id);
    // A Google-only account has no password.
    const pw = await r().post('/api/v1/auth/login').send({ email: 'alice@gmail.com', password: 'anything at all' });
    expect(pw.status).toBe(401);
  });

  it('links to an existing email account with the same verified email', async () => {
    const reg = await r().post('/api/v1/auth/register').send(signup('linked@example.com'));
    const g = await r().post('/api/v1/auth/google').send({ idToken: 'google-token-linked-xxxxxxx' });
    expect(g.status).toBe(200);
    expect(g.body.user.id).toBe(reg.body.user.id);
  });

  it('rejects invalid Google tokens', async () => {
    expect((await r().post('/api/v1/auth/google').send({ idToken: 'forged-token-xxxxxxxxxxxxxxx' })).status).toBe(401);
  });
});

describe('access (free now, subscription later)', () => {
  it('is free for everyone while billing is off, and respects the free period once on', async () => {
    const u = await r().post('/api/v1/auth/register').send(signup('ent@example.com'));
    const auth = `Bearer ${u.body.accessToken}`;
    let e = (await r().get('/api/v1/me/entitlement').set('Authorization', auth)).body.entitlement;
    expect(e).toMatchObject({ status: 'free', hasAccess: true, billingEnabled: false });

    const cookie = await adminLogin();
    await r().put('/admin/api/settings').set('Cookie', cookie).set('X-Admin-Request', '1').send({ billingEnabled: true, freeDays: 30 });
    e = (await r().get('/api/v1/me/entitlement').set('Authorization', auth)).body.entitlement;
    expect(e.status).toBe('trial');

    // Admin moves this user's free period into the past -> expired.
    await r().patch(`/admin/api/users/${u.body.user.id}`).set('Cookie', cookie).set('X-Admin-Request', '1')
      .send({ accessUntil: '2020-01-01T00:00:00.000Z' });
    e = (await r().get('/api/v1/me/entitlement').set('Authorization', auth)).body.entitlement;
    expect(e).toMatchObject({ status: 'expired', hasAccess: false });

    await r().put('/admin/api/settings').set('Cookie', cookie).set('X-Admin-Request', '1').send({ billingEnabled: false, freeDays: 365 });
    e = (await r().get('/api/v1/me/entitlement').set('Authorization', auth)).body.entitlement;
    expect(e.status).toBe('free');
  });
});

describe('installs and bug reports', () => {
  it('registers installs, links them to the user, and groups app errors', async () => {
    const installId = randomUUID();
    const dev = { installId, platform: 'android', appVersion: '1.0.0', osVersion: '14', deviceModel: 'Pixel 8' };
    expect((await r().post('/api/v1/installs').send(dev)).status).toBe(200);
    const u = await r().post('/api/v1/auth/register').send(signup('dev@example.com'));
    await r().post('/api/v1/installs').set('Authorization', `Bearer ${u.body.accessToken}`).send(dev);

    const report = (line: number) => ({
      level: 'error', message: 'Exchange failed after 1234 ms', stack: `Error: x\n    at connect (controller.ts:${line}:5)`, context: { phase: 'connecting' },
    });
    const res = await r().post('/api/v1/errors').set('Authorization', `Bearer ${u.body.accessToken}`).send({ ...dev, reports: [report(10), report(10)] });
    expect(res.status).toBe(200);
    // Invalid payloads are refused.
    expect((await r().post('/api/v1/errors').send({ ...dev, reports: [] })).status).toBe(400);

    const cookie = await adminLogin();
    const list = await r().get('/admin/api/errors?status=open&source=app').set('Cookie', cookie);
    const g = list.body.groups.find((x: any) => x.message.startsWith('Exchange failed'));
    expect(g.count).toBe(2);
    expect(g.affected).toBe(1);
    const detail = await r().get(`/admin/api/errors/${g.fingerprint}`).set('Cookie', cookie);
    expect(detail.body.events[0]).toMatchObject({ email: 'dev@example.com', device_model: 'Pixel 8', context: { phase: 'connecting' } });

    // Resolved bugs reopen when they happen again.
    await r().patch(`/admin/api/errors/${g.fingerprint}`).set('Cookie', cookie).set('X-Admin-Request', '1').send({ status: 'resolved' });
    await r().post('/api/v1/errors').send({ ...dev, reports: [report(10)] });
    const again = await r().get(`/admin/api/errors/${g.fingerprint}`).set('Cookie', cookie);
    expect(again.body.group.status).toBe('open');

    const installs = await r().get('/admin/api/installs').set('Cookie', cookie);
    expect(installs.body.installs.find((i: any) => i.install_id === installId)).toMatchObject({ email: 'dev@example.com' });
  });

  it('fingerprints ignore numbers and line positions', () => {
    const a = fingerprint({ source: 'app', message: 'Timeout after 5000 ms', stack: 'at f (a.ts:1:2)' });
    const b = fingerprint({ source: 'app', message: 'Timeout after 7000 ms', stack: 'at f (a.ts:9:9)' });
    expect(a).toBe(b);
  });
});

describe('admin panel security', () => {
  it('requires a session, rejects wrong passwords, and blocks cross-site writes', async () => {
    expect((await r().get('/admin/api/overview')).status).toBe(401);
    expect((await r().post('/admin/api/login').set('X-Admin-Request', '1').send({ email: ADMIN_EMAIL, password: 'wrong' })).status).toBe(401);
    // App bearer tokens never grant admin access.
    const u = await r().post('/api/v1/auth/register').send(signup('sneaky@example.com'));
    expect((await r().get('/admin/api/overview').set('Authorization', `Bearer ${u.body.accessToken}`)).status).toBe(401);

    const cookie = await adminLogin();
    expect((await r().get('/admin/api/overview').set('Cookie', cookie)).status).toBe(200);
    // Missing custom header or foreign origin => refused.
    expect((await r().put('/admin/api/settings').set('Cookie', cookie).send({ billingEnabled: false, freeDays: 1 })).status).toBe(403);
    expect(
      (await r().put('/admin/api/settings').set('Cookie', cookie).set('X-Admin-Request', '1').set('Origin', 'https://evil.example')
        .send({ billingEnabled: false, freeDays: 1 })).status,
    ).toBe(403);
    // Logout ends the session.
    await r().post('/admin/api/logout').set('Cookie', cookie).set('X-Admin-Request', '1');
    expect((await r().get('/admin/api/overview').set('Cookie', cookie)).status).toBe(401);
  });

  it('serves the admin website', async () => {
    const res = await r().get('/admin/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('/admin/admin.js');
    expect(res.headers['x-robots-tag']).toContain('noindex');
  });

  it('disabling a user signs them out everywhere', async () => {
    const u = await r().post('/api/v1/auth/register').send(signup('bad@example.com'));
    const cookie = await adminLogin();
    await r().patch(`/admin/api/users/${u.body.user.id}`).set('Cookie', cookie).set('X-Admin-Request', '1').send({ disabled: true });
    expect((await r().get('/api/v1/me/profile').set('Authorization', `Bearer ${u.body.accessToken}`)).status).toBe(403);
    expect((await r().post('/api/v1/auth/refresh').send({ refreshToken: u.body.refreshToken })).status).toBe(401);
    expect((await r().post('/api/v1/auth/login').send(signup('bad@example.com'))).status).toBe(403);
  });
});

describe('admin-created accounts', () => {
  it('admin creates a user with a card; the user signs in with phone; admin resets the password', async () => {
    const cookie = await adminLogin();
    const admin = (u: string) => r().post(u).set('Cookie', cookie).set('X-Admin-Request', '1');
    const res = await admin('/admin/api/users').send({
      name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9123456780', password: 'Start-Pass-1',
      card: { company: 'Plant Bill', jobTitle: 'Manager', businessWebsite: '', bio: '' },
    });
    expect(res.status).toBe(201);
    // Duplicate email/phone refused, weak password refused.
    expect((await admin('/admin/api/users').send({ name: 'X', email: 'ravi@example.com', phone: '9000000001', password: 'Start-Pass-1' })).status).toBe(409);
    expect((await admin('/admin/api/users').send({ name: 'X', email: 'x2@example.com', phone: '9123456780', password: 'Start-Pass-1' })).status).toBe(409);
    expect((await admin('/admin/api/users').send({ name: 'X', email: 'x3@example.com', phone: '9000000002', password: 'weak' })).status).toBe(400);

    const login = await r().post('/api/v1/auth/login').send({ login: '+91 91234 56780', password: 'Start-Pass-1' });
    expect(login.status).toBe(200);
    const profile = await r().get('/api/v1/me/profile').set('Authorization', `Bearer ${login.body.accessToken}`);
    expect(profile.body.profile).toMatchObject({ fullName: 'Ravi Kumar', company: 'Plant Bill', jobTitle: 'Manager', phone: '+919123456780' });
    expect(profile.body.profile.bio).toBeUndefined();

    const id = res.body.user.id;
    expect((await r().patch(`/admin/api/users/${id}`).set('Cookie', cookie).set('X-Admin-Request', '1').send({ password: 'weak' })).status).toBe(400);
    expect((await r().patch(`/admin/api/users/${id}`).set('Cookie', cookie).set('X-Admin-Request', '1').send({ password: 'New-Pass-22' })).status).toBe(200);
    expect((await r().post('/api/v1/auth/login').send({ login: 'ravi@example.com', password: 'Start-Pass-1' })).status).toBe(401);
    expect((await r().post('/api/v1/auth/login').send({ login: 'ravi@example.com', password: 'New-Pass-22' })).status).toBe(200);
    // Old sessions were ended by the reset.
    expect((await r().post('/api/v1/auth/refresh').send({ refreshToken: login.body.refreshToken })).status).toBe(401);
    const list = await r().get('/admin/api/users?q=9123456780').set('Cookie', cookie);
    expect(list.body.users[0]).toMatchObject({ email: 'ravi@example.com', created_by: 'admin', phone: '+919123456780' });
  });
});

describe('account deletion', () => {
  it('deletes everything for the account, records the feedback, and frees the email and phone', async () => {
    const body = signup('leaver@example.com');
    const u = await r().post('/api/v1/auth/register').send(body);
    const auth = `Bearer ${u.body.accessToken}`;
    const card = { cardId: randomUUID(), fullName: 'Leaver' };
    await r().put('/api/v1/me/profile').set('Authorization', auth).send({ profile: card });
    await r().put(`/api/v1/contacts/${randomUUID()}`).set('Authorization', auth).send({ card: { cardId: randomUUID(), fullName: 'X' }, exchangedAt: new Date().toISOString() }).catch(() => undefined);

    expect((await request(app).delete('/api/v1/account').set('Authorization', auth).send({ reason: 'nonsense' })).status).toBe(400);
    const del = await request(app).delete('/api/v1/account').set('Authorization', auth).send({ reason: 'privacy', comment: 'Just because', platform: 'android', appVersion: '1.0.0' });
    expect(del.status).toBe(200);

    expect((await r().get('/api/v1/me/profile').set('Authorization', auth)).status).toBe(401);
    expect((await r().post('/api/v1/auth/refresh').send({ refreshToken: u.body.refreshToken })).status).toBe(401);
    expect((await r().post('/api/v1/auth/login').send({ login: body.email, password: PW })).status).toBe(401);
    // Same email and phone can sign up again as a new account.
    expect((await r().post('/api/v1/auth/register').send(body)).status).toBe(201);

    const cookie = await adminLogin();
    const d = await r().get('/admin/api/deletions').set('Cookie', cookie);
    expect(d.body.deletions[0]).toMatchObject({ reason: 'privacy', comment: 'Just because', email_masked: 'le***@example.com', platform: 'android' });
    expect(JSON.stringify(d.body)).not.toContain('leaver@example.com');
    expect(d.body.byReason[0]).toMatchObject({ reason: 'privacy', n: 1 });
  });
});

describe('website', () => {
  it('serves the home page, privacy policy and account deletion page', async () => {
    for (const path of ['/', '/privacy', '/delete-account']) {
      const res = await r().get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
    }
    expect((await r().get('/')).text).toContain('Swap business cards');
  });
});

describe('public card pages', () => {
  it('shows only the fields the user chose, escapes HTML, and offers a vCard', async () => {
    const u = await r().post('/api/v1/auth/register').send(signup('pub@example.com'));
    const auth = `Bearer ${u.body.accessToken}`;
    const card = { cardId: randomUUID(), fullName: 'Zoë <script>alert(1)</script>', phone: '+91 98765 43210', email: 'pub@example.com', company: 'Acme' };
    await r().put('/api/v1/me/profile').set('Authorization', auth).send({ profile: card });
    const fields = { photo: false, phone: true, email: false, company: true, jobTitle: false, businessWebsite: false, personalWebsite: false, linkedin: false, instagram: false, bio: false };
    const pc = await r().put('/api/v1/me/public-card').set('Authorization', auth).send({ enabled: true, fields });
    expect(pc.body.publicCard.url).toMatch(/^https:\/\/cards\.dofida\.in\/c\/[A-Za-z0-9_-]+$/);
    const slug = pc.body.publicCard.url.split('/c/')[1];

    const page = await r().get(`/c/${slug}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('&lt;script&gt;');
    expect(page.text).not.toContain('<script>alert');
    expect(page.text).toContain('+91 98765 43210');
    expect(page.text).not.toContain('pub@example.com'); // email not chosen
    const vcf = await r().get(`/c/${slug}.vcf`);
    expect(vcf.headers['content-type']).toContain('text/vcard');
    expect(vcf.text).toContain('TEL;TYPE=CELL:+91 98765 43210');
    expect(vcf.text).toContain('ORG:Acme');
    expect(vcf.text).not.toContain('EMAIL');

    // Turning it off hides the page; a new link invalidates the old one.
    await r().put('/api/v1/me/public-card').set('Authorization', auth).send({ enabled: false, fields });
    expect((await r().get(`/c/${slug}`)).status).toBe(404);
    const again = await r().put('/api/v1/me/public-card').set('Authorization', auth).send({ enabled: true, fields, newLink: true });
    expect(again.body.publicCard.url).not.toContain(slug);
    expect((await r().get(`/c/${slug}`)).status).toBe(404);
    expect((await r().get('/c/does-not-exist-123')).status).toBe(404);
  });
});

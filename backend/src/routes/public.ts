import { Router } from 'express';
import { config } from '../config.js';
import { get } from '../db.js';
import { Card, SHAREABLE_FIELDS } from '../card.js';
import { HttpError } from '../errors.js';

/** Public card pages for people who don't have the app: https://<host>/c/<slug> */
export const publicRouter = Router();

const SLUG = /^[A-Za-z0-9_-]{8,32}$/;

function loadPublicCard(slug: string): Card {
  if (!SLUG.test(slug)) throw new HttpError(404, 'NOT_FOUND', 'Card not found');
  const row = get<{ card: string; public_fields: string | null }>(
    `SELECT p.card, p.public_fields FROM profiles p JOIN users u ON u.id = p.user_id
      WHERE p.public_slug = ? AND p.public_enabled = 1 AND u.disabled_at IS NULL`,
    slug,
  );
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Card not found');
  const card = JSON.parse(row.card) as Card;
  const fields = row.public_fields ? (JSON.parse(row.public_fields) as Record<string, boolean>) : {};
  const out: Record<string, unknown> = { cardId: card.cardId, fullName: card.fullName };
  for (const f of SHAREABLE_FIELDS) if (fields[f] && card[f] !== undefined) out[f] = card[f];
  return out as Card;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// vCard 3.0 text escaping
const vesc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => '\\' + c);

export function toVCard(c: Card) {
  const parts = c.fullName.trim().split(/\s+/);
  const last = parts.length > 1 ? parts.pop()! : '';
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${vesc(c.fullName)}`, `N:${vesc(last)};${vesc(parts.join(' '))};;;`];
  if (c.company) lines.push(`ORG:${vesc(c.company)}`);
  if (c.jobTitle) lines.push(`TITLE:${vesc(c.jobTitle)}`);
  if (c.phone) lines.push(`TEL;TYPE=CELL:${vesc(c.phone)}`);
  if (c.email) lines.push(`EMAIL;TYPE=INTERNET:${vesc(c.email)}`);
  for (const u of [c.businessWebsite, c.personalWebsite, c.linkedin, c.instagram]) if (u) lines.push(`URL:${vesc(u)}`);
  if (c.bio) lines.push(`NOTE:${vesc(c.bio)}`);
  const photo = c.photo && /^data:image\/(jpeg|png);base64,(.+)$/.exec(c.photo);
  if (photo) lines.push(`PHOTO;ENCODING=b;TYPE=${photo[1] === 'png' ? 'PNG' : 'JPEG'}:${photo[2]}`);
  lines.push('END:VCARD');
  return lines.join('\r\n') + '\r\n';
}

function page(c: Card, slug: string) {
  const link = (label: string, href: string, text = href.replace(/^https?:\/\//, '')) =>
    `<a class="row" href="${esc(href)}" rel="noopener nofollow" target="_blank"><span>${label}</span><b>${esc(text)}</b></a>`;
  const rows = [
    c.phone && link('Phone', `tel:${c.phone.replace(/[^+0-9]/g, '')}`, c.phone),
    c.email && link('Email', `mailto:${c.email}`, c.email),
    c.businessWebsite && link('Website', c.businessWebsite),
    c.personalWebsite && link('Personal site', c.personalWebsite),
    c.linkedin && link('LinkedIn', c.linkedin),
    c.instagram && link('Instagram', c.instagram),
  ].filter(Boolean).join('');
  const initials = c.fullName.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const title = [c.jobTitle, c.company].filter(Boolean).join(' · ');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(c.fullName)} — Business card</title>
<style>
  :root { color-scheme: light dark; --bg:#f4f4f6; --card:#fff; --ink:#15151a; --muted:#6b6b76; --line:#e6e6ea; --accent:#3b5bdb; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0f0f12; --card:#1a1a20; --ink:#f2f2f5; --muted:#a0a0ab; --line:#2a2a33; --accent:#7c94ff; } }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--ink); }
  main { max-width:440px; margin:0 auto; padding:32px 16px 48px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:20px; padding:28px 22px; text-align:center; }
  .avatar { width:96px; height:96px; border-radius:50%; object-fit:cover; display:block; margin:0 auto 14px; background:var(--accent); color:#fff; font-size:34px; font-weight:600; line-height:96px; }
  h1 { font-size:24px; margin:0; text-wrap:balance; }
  .sub { color:var(--muted); margin-top:4px; }
  .bio { margin:16px 0 0; text-wrap:pretty; }
  .rows { margin-top:20px; text-align:left; border-top:1px solid var(--line); }
  .row { display:flex; justify-content:space-between; gap:12px; padding:13px 2px; border-bottom:1px solid var(--line); color:inherit; text-decoration:none; }
  .row span { color:var(--muted); } .row b { font-weight:500; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .btn { display:block; margin-top:22px; padding:14px; border-radius:12px; background:var(--accent); color:#fff; font-weight:600; text-decoration:none; }
  .btn.ghost { background:transparent; color:var(--accent); border:1px solid var(--line); margin-top:10px; }
  footer { text-align:center; color:var(--muted); font-size:13px; margin-top:18px; }
</style></head>
<body><main>
  <div class="card">
    ${c.photo ? `<img class="avatar" src="${esc(c.photo)}" alt="">` : `<div class="avatar" aria-hidden="true">${esc(initials)}</div>`}
    <h1>${esc(c.fullName)}</h1>
    ${title ? `<div class="sub">${esc(title)}</div>` : ''}
    ${c.bio ? `<p class="bio">${esc(c.bio)}</p>` : ''}
    ${rows ? `<div class="rows">${rows}</div>` : ''}
    <a class="btn" href="/c/${esc(slug)}.vcf">Save contact</a>
    ${config.appDownloadUrl ? `<a class="btn ghost" href="${esc(config.appDownloadUrl)}" rel="noopener">Get the app to share your own card</a>` : ''}
  </div>
  <footer>Shared with Business Cards</footer>
</main></body></html>`;
}

publicRouter.get('/c/:file', (req, res) => {
  const file = String(req.params.file);
  res.set('X-Robots-Tag', 'noindex');
  res.set('Cache-Control', 'no-store');
  if (file.endsWith('.vcf')) {
    const slug = file.slice(0, -4);
    const card = loadPublicCard(slug);
    const name = card.fullName.replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '_') || 'contact';
    res.type('text/vcard; charset=utf-8').set('Content-Disposition', `attachment; filename="${name}.vcf"`).send(toVCard(card));
    return;
  }
  try {
    res.type('html').send(page(loadPublicCard(file), file));
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) {
      res.status(404).type('html').send('<!doctype html><meta name="viewport" content="width=device-width"><title>Not found</title><p style="font:16px system-ui;text-align:center;margin-top:40px">This card link is no longer active.</p>');
      return;
    }
    throw e;
  }
});

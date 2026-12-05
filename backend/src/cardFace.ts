import { Card } from './card.js';

/**
 * Printed business-card look shared by the website pages. Mirrors the app's
 * BusinessCardFace (app/src/components/CardViews.tsx) and finishes (app/src/theme/theme.ts),
 * so a card looks the same in the app and on the web.
 */

export interface CardFinish {
  paper: string;
  ink: string;
  soft: string;
  accent: string;
  edge: string;
}

export const CARD_FINISHES: CardFinish[] = [
  { paper: '#FBF8F1', ink: '#1C1B19', soft: '#6B655B', accent: '#A8894E', edge: '#E8E1D2' }, // ivory
  { paper: '#1F2328', ink: '#F4F1EA', soft: '#A9A49A', accent: '#C9A96E', edge: '#1F2328' }, // charcoal
  { paper: '#14213D', ink: '#F5F3EE', soft: '#AEB5C4', accent: '#C9A96E', edge: '#14213D' }, // navy
  { paper: '#EEEDE9', ink: '#22252A', soft: '#6E7178', accent: '#8C7A5B', edge: '#DCDAD4' }, // stone
];

/** Same hash as the app, so each card keeps its finish everywhere. */
export function finishFor(id: string): CardFinish {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return CARD_FINISHES[h % CARD_FINISHES.length]!;
}

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** "https://www.acme.com/" → "acme.com" */
export const displayUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

/** CSS for `.bcard`; include once per page. */
export const CARD_FACE_CSS = `
  .bcard { --paper:#FBF8F1; --ink:#1C1B19; --soft:#6B655B; --gold:#A8894E; --edge:#E8E1D2;
    position:relative; aspect-ratio:1.75; width:100%; background:var(--paper); color:var(--ink);
    border:1px solid var(--edge); border-radius:10px; padding:7% 7.5% 6.5%;
    display:flex; flex-direction:column; justify-content:space-between;
    box-shadow:0 1px 2px rgba(0,0,0,.08), 0 14px 34px rgba(0,0,0,.14); text-align:left; overflow:hidden; }
  .bcard .top { display:flex; align-items:flex-start; gap:14px; }
  .bcard .who { flex:1; min-width:0; }
  .bcard .name { font-family:Georgia,"Noto Serif","Times New Roman",serif; font-size:clamp(19px,5.4vw,26px); letter-spacing:.01em; line-height:1.15; margin:0; font-weight:400; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .bcard .title { color:var(--soft); font-size:11px; letter-spacing:.14em; text-transform:uppercase; margin-top:5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .bcard .mark { flex:none; width:44px; height:44px; border:1px solid var(--gold); color:var(--gold); display:flex; align-items:center; justify-content:center; font-family:Georgia,"Noto Serif",serif; font-size:17px; letter-spacing:.06em; }
  .bcard img.mark { border-radius:50%; object-fit:cover; padding:0; }
  .bcard .rule { width:38px; height:1px; background:var(--gold); margin-bottom:12px; }
  .bcard .bottom { display:flex; align-items:flex-end; gap:14px; }
  .bcard .company { flex:1; min-width:0; font-size:11px; font-weight:600; letter-spacing:.2em; text-transform:uppercase; }
  .bcard .lines { text-align:right; color:var(--soft); font-size:12px; line-height:1.55; max-width:62%; }
  .bcard .lines div { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
`;

/**
 * One printed-style card. Only filled-in fields appear. `photo` defaults to the card's own photo;
 * pass false to always show the monogram (e.g. decorative mock-ups).
 */
export function cardFaceHtml(c: Partial<Card> & { cardId: string; fullName: string }, opts: { className?: string; photo?: boolean } = {}) {
  const f = finishFor(c.cardId);
  const lines = [c.phone, c.email, c.businessWebsite ? displayUrl(c.businessWebsite) : undefined].filter((v): v is string => !!v);
  const mark =
    opts.photo !== false && c.photo
      ? `<img class="mark" src="${esc(c.photo)}" alt="">`
      : `<div class="mark" aria-hidden="true">${esc(initialsOf(c.fullName))}</div>`;
  const style = `--paper:${f.paper};--ink:${f.ink};--soft:${f.soft};--gold:${f.accent};--edge:${f.edge}`;
  return `<div class="bcard${opts.className ? ' ' + opts.className : ''}" style="${style}">
    <div class="top"><div class="who"><p class="name">${esc(c.fullName)}</p>${c.jobTitle ? `<div class="title">${esc(c.jobTitle)}</div>` : ''}</div>${mark}</div>
    <div><div class="rule"></div><div class="bottom"><div class="company">${c.company ? esc(c.company) : ''}</div>${
      lines.length ? `<div class="lines">${lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>` : ''
    }</div></div>
  </div>`;
}

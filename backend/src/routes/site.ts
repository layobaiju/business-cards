import { Router } from 'express';
import { config } from '../config.js';
import { CARD_FACE_CSS, cardFaceHtml } from '../cardFace.js';

// Fixed ids for the home page's sample cards: they hash to the ivory and navy finishes.
const SAMPLE_IVORY = '00000000-0000-4000-8000-000000000000';
const SAMPLE_NAVY = '00000000-0000-4000-8000-000000000002';

/** The public website: home page and privacy policy (required for the Play Store listing). */
export const siteRouter = Router();

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const CSS = `
  :root { color-scheme: light dark; --bg:#f6f6f8; --panel:#fff; --ink:#15151a; --muted:#62626e; --line:#e5e5ea; --accent:#3b5bdb; --accent-soft:#e8ecfd; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0e0e12; --panel:#18181e; --ink:#f2f2f5; --muted:#a2a2ad; --line:#2a2a33; --accent:#7c94ff; --accent-soft:#1f2440; } }
  * { box-sizing: border-box; }
  body { margin:0; font:17px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--ink); }
  a { color:var(--accent); }
  .wrap { max-width:1040px; margin:0 auto; padding:0 22px; }
  header { display:flex; align-items:center; justify-content:space-between; padding:22px 0; }
  .logo { font-weight:700; font-size:18px; color:inherit; text-decoration:none; display:flex; align-items:center; gap:10px; }
  .logo i { width:28px; height:20px; border-radius:5px; background:var(--accent); display:inline-block; box-shadow:5px 5px 0 var(--accent-soft); }
  .hero { display:grid; grid-template-columns:1.1fr .9fr; gap:48px; align-items:center; padding:48px 0 72px; }
  h1 { font-size:clamp(34px,5vw,54px); line-height:1.08; margin:0 0 18px; letter-spacing:-.02em; text-wrap:balance; }
  .lead { font-size:19px; color:var(--muted); margin:0 0 28px; text-wrap:pretty; max-width:34em; }
  .btn { display:inline-block; padding:14px 22px; border-radius:12px; background:var(--accent); color:#fff; font-weight:600; text-decoration:none; }
  .btn.soon { background:var(--panel); color:var(--muted); border:1px solid var(--line); }
  .note { color:var(--muted); font-size:14px; margin-top:12px; }
  .phones { position:relative; height:380px; }
  ${CARD_FACE_CSS}
  .phones .bcard { position:absolute; width:340px; }
  .phones .bcard .name { font-size:24px; }
  .c1 { top:10px; left:0; transform:rotate(-5deg); }
  .c2 { top:160px; left:90px; transform:rotate(3deg); }
  section { padding:56px 0; border-top:1px solid var(--line); }
  h2 { font-size:28px; margin:0 0 28px; letter-spacing:-.01em; }
  .steps { display:grid; grid-template-columns:repeat(3,1fr); gap:18px; }
  .step { background:var(--panel); border:1px solid var(--line); border-radius:16px; padding:22px; }
  .step .n { width:32px; height:32px; border-radius:50%; background:var(--accent-soft); color:var(--accent); font-weight:700; display:flex; align-items:center; justify-content:center; margin-bottom:12px; }
  .step h3 { margin:0 0 6px; font-size:18px; } .step p { margin:0; color:var(--muted); }
  .feats { display:grid; grid-template-columns:repeat(2,1fr); gap:14px 40px; }
  .feat h3 { margin:0 0 4px; font-size:17px; } .feat p { margin:0; color:var(--muted); }
  footer { padding:28px 0 40px; color:var(--muted); font-size:14px; display:flex; gap:18px; flex-wrap:wrap; border-top:1px solid var(--line); }
  footer a { color:inherit; }
  .doc { max-width:760px; padding:20px 0 60px; } .doc h1 { font-size:34px; } .doc h2 { font-size:21px; margin:32px 0 8px; } .doc p, .doc li { color:var(--ink); }
  @media (max-width:820px) { .hero { grid-template-columns:1fr; padding-top:20px; } .phones { height:min(330px, 88vw); } .phones .bcard { width:min(300px, 78vw); } .phones .bcard .name { font-size:20px; } .c2 { left:auto; right:0; top:min(150px, 40vw); } .steps, .feats { grid-template-columns:1fr; } }
`;

function layout(title: string, body: string) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="Exchange business cards by bringing two phones together. No QR codes, no typing, works offline.">
<style>${CSS}</style></head>
<body><div class="wrap">
<header><a class="logo" href="/"><i></i>Business Cards</a><nav><a href="/privacy">Privacy</a></nav></header>
${body}
<footer><span>© ${new Date().getFullYear()} Business Cards</span><a href="/privacy">Privacy policy</a><a href="/delete-account">Delete your account</a></footer>
</div></body></html>`;
}

siteRouter.get('/', (_req, res) => {
  const cta = config.appDownloadUrl
    ? `<a class="btn" href="${esc(config.appDownloadUrl)}" rel="noopener">Get the app for Android</a>`
    : `<span class="btn soon">Coming soon to Google Play</span>`;
  res.type('html').send(
    layout(
      'Business Cards — exchange cards by bringing phones together',
      `
<div class="hero">
  <div>
    <h1>Swap business cards by bringing two phones together.</h1>
    <p class="lead">Both people open the app and hold their phones close. You each preview the other's card, choose what to share and accept, and the card is saved. No QR codes, no typing numbers, no Wi-Fi needed.</p>
    ${cta}
    <p class="note">Android first. iPhone version coming later.</p>
  </div>
  <div class="phones" aria-hidden="true">
    ${cardFaceHtml(
      { cardId: SAMPLE_IVORY, fullName: 'Aarav Mehta', jobTitle: 'Managing Director', company: 'Mehta Capital', phone: '+91 98450 00000', email: 'aarav@example.com' },
      { className: 'c1' },
    )}
    ${cardFaceHtml(
      { cardId: SAMPLE_NAVY, fullName: 'Priya Raman', jobTitle: 'Chief Executive Officer', company: 'Raman Industries', phone: '+91 99000 00000', businessWebsite: 'https://example.com' },
      { className: 'c2' },
    )}
  </div>
</div>
<section>
  <h2>How it works</h2>
  <div class="steps">
    <div class="step"><div class="n">1</div><h3>Tap Connect</h3><p>Both people open the app and tap Connect. Bluetooth finds the phone right next to you.</p></div>
    <div class="step"><div class="n">2</div><h3>Choose what to share</h3><p>Pick the details for this exchange: phone, email, company, socials, photo.</p></div>
    <div class="step"><div class="n">3</div><h3>Preview and accept</h3><p>Each of you sees the other's card first. It's only saved when both people accept.</p></div>
  </div>
</section>
<section>
  <h2>Made for real meetings</h2>
  <div class="feats">
    <div class="feat"><h3>Private by design</h3><p>The exchange is encrypted phone to phone. Cards you receive stay on your phone unless you turn on backup.</p></div>
    <div class="feat"><h3>Works offline</h3><p>No internet or shared Wi-Fi needed to swap cards: at events, in basements, anywhere.</p></div>
    <div class="feat"><h3>Your choice, every time</h3><p>Nothing is shared without your approval, and you can change what you share for each person.</p></div>
    <div class="feat"><h3>A link for everyone else</h3><p>Someone without the app? Share your card's web link; they can open it in any browser and save you to their contacts.</p></div>
  </div>
</section>`,
    ),
  );
});

siteRouter.get('/privacy', (_req, res) => {
  res.type('html').send(
    layout(
      'Privacy policy — Business Cards',
      `<div class="doc">
<h1>Privacy policy</h1>
<p>Last updated: ${new Date().toISOString().slice(0, 10)}. This policy explains what the Business Cards app and website collect and why.</p>
<h2>Your account</h2>
<p>To use the app you create an account with your name, email address, phone number and a password. Passwords are stored only as a secure one-way hash. We use your email and phone to let you sign in and to contact you about your account.</p>
<h2>Your card</h2>
<p>The card you create (name, photo, phone, email, company, job title, websites, social links, bio) is stored on your phone and on our server so it can be restored on a new phone. You choose which fields to share in each exchange.</p>
<h2>Exchanging cards</h2>
<p>Cards are exchanged directly between two phones over Bluetooth, encrypted end to end. A card is only saved when both people accept. The app uses Bluetooth only to find and connect to the nearby phone; it does not use or store your location.</p>
<h2>Cards you receive</h2>
<p>Received cards are stored on your phone. They are uploaded to your account only if you turn on “Back up received cards”, so they sync to your other phones. You can delete any received card.</p>
<h2>Public card link</h2>
<p>If you turn on the web link to your card, anyone with the link can see the fields you chose and save them as a contact. The link is hard to guess, is not listed in search engines, and you can turn it off or replace it at any time.</p>
<h2>App diagnostics</h2>
<p>To fix problems, the app sends error reports and basic device information (phone model, Android version, app version and a random install ID). These reports never contain card contents.</p>
<h2>Sharing</h2>
<p>We do not sell your data or share it with advertisers. Data is stored on our own server and is only accessed to run and support the service.</p>
<h2>Deleting your data</h2>
<p>You can ask us to delete your account and all its data at any time; see <a href="/delete-account">Delete your account</a>.</p>
<h2>Contact</h2>
<p>Questions about privacy: email <a href="mailto:plantparkgroup@gmail.com">plantparkgroup@gmail.com</a> or call <a href="tel:+917975402266">+91 79754 02266</a>.</p>
</div>`,
    ),
  );
});

siteRouter.get('/delete-account', (_req, res) => {
  res.type('html').send(
    layout(
      'Delete your account — Business Cards',
      `<div class="doc">
<h1>Delete your account</h1>
<p>To delete your Business Cards account and all its data (your card, your backed-up contacts, your public card link and your sign-in details), email <a href="mailto:plantparkgroup@gmail.com?subject=Delete%20my%20Business%20Cards%20account">plantparkgroup@gmail.com</a> from the email address of your account, with the subject “Delete my account”. You can also call <a href="tel:+917975402266">+91 79754 02266</a>.</p>
<p>We delete the account within 30 days and confirm by email. Error reports linked to the account are deleted at the same time. Cards that other people received from you stay on their phones, because those copies belong to them.</p>
</div>`,
    ),
  );
});

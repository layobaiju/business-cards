/**
 * Manage admin-panel accounts on the server. Run through deploy/admin.sh (as the service user):
 *   bash deploy/admin.sh create admin@example.com     # asks for the password (not shown, not saved anywhere else)
 *   bash deploy/admin.sh set-password admin@example.com
 *   bash deploy/admin.sh list
 *   bash deploy/admin.sh delete admin@example.com
 */
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { hashPassword } from '../auth.js';
import { PASSWORD_RULES } from '../accounts.js';
import { all, db, get, nowIso, run } from '../db.js';
import { migrate } from '../migrate.js';

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // Don't echo what is typed.
      (rl as any)._writeToOutput = (s: string) => {
        if (s.includes(question)) process.stdout.write(s);
      };
    }
    rl.question(question, (a) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(a);
    });
  });
}

async function readPassword(): Promise<string> {
  if (!process.stdin.isTTY) {
    // Piped input (e.g. automation): first line is the password.
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0];
  }
  const a = await ask('New admin password: ', true);
  const b = await ask('Repeat password: ', true);
  if (a !== b) throw new Error('Passwords do not match');
  return a;
}

async function main() {
  migrate(() => undefined);
  const [cmd, rawEmail] = process.argv.slice(2);
  const email = rawEmail?.trim().toLowerCase();
  if (cmd === 'list') {
    for (const a of all('SELECT email, created_at, last_login_at FROM admins ORDER BY created_at')) console.log(a);
    return;
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Usage: admin.sh create|set-password|delete <email> | list');
  if (cmd === 'delete') {
    run('DELETE FROM admins WHERE email = ?', email);
    console.log(`Deleted admin ${email} (if it existed).`);
    return;
  }
  if (cmd !== 'create' && cmd !== 'set-password') throw new Error(`Unknown command ${cmd}`);
  const exists = !!get('SELECT 1 FROM admins WHERE email = ?', email);
  if (cmd === 'create' && exists) throw new Error(`Admin ${email} already exists (use set-password).`);
  if (cmd === 'set-password' && !exists) throw new Error(`No admin ${email} (use create).`);
  const pw = await readPassword();
  const missing = PASSWORD_RULES.filter((r) => !r.test(pw)).map((r) => r.label.toLowerCase());
  if (missing.length) throw new Error(`Password needs: ${missing.join(', ')}`);
  const h = await hashPassword(pw);
  if (cmd === 'create') run('INSERT INTO admins (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)', randomUUID(), email, h, nowIso());
  else {
    run('UPDATE admins SET password_hash = ? WHERE email = ?', h, email);
    run('DELETE FROM admin_sessions WHERE admin_id = (SELECT id FROM admins WHERE email = ?)', email);
  }
  console.log(cmd === 'create' ? `Admin ${email} created.` : `Password changed for ${email}; existing admin sessions signed out.`);
}

main()
  .catch((e) => {
    console.error('ERROR:', e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => db.close());

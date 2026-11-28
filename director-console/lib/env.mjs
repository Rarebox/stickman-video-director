import fs from 'node:fs';
import path from 'node:path';
import { CONSOLE_ROOT } from './config.mjs';

/** Minimal .env loader — secrets stay in a local file, never in the browser bundle. */
export function loadEnv(file = process.env.DIRECTOR_ENV_FILE || path.join(CONSOLE_ROOT, '.env')) {
  if (!file || !fs.existsSync(file)) return false;
  let loaded = 0;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || process.env[key] !== undefined) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
    loaded += 1;
  }
  return loaded > 0;
}

export function keyList(name) {
  return String(process.env[name] || '')
    .split(/[\n\r,;]+/)
    .map((s) => s.trim().replace(/^["']+|["']+$/g, ''))
    .filter((s) => s.length >= 8);
}

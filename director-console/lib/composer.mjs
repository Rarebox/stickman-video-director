import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { CONSOLE_ROOT } from './config.mjs';

const COMPOSE_ROOT = path.join(CONSOLE_ROOT, 'compose-jobs');
const ANSI = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;

function dirOf(id) { return path.join(COMPOSE_ROOT, id); }
function stateOf(id) {
  try { return JSON.parse(fs.readFileSync(path.join(dirOf(id), 'state.json'), 'utf8')); }
  catch { return null; }
}
function save(state) {
  const file = path.join(dirOf(state.id), 'state.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(state, null, 2));
  fs.renameSync(file + '.tmp', file);
}

const FILES = ['konu.md', 'script.md', 'storyboard.md'];

export function getCompose(id) {
  if (!/^cmp-[a-z0-9]+$/.test(id || '')) return null;
  const state = stateOf(id);
  if (!state) return null;
  if (state.status === 'done') {
    for (const f of FILES) {
      const p = path.join(dirOf(id), f);
      state[f.replace('.md', '')] = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
    }
  }
  return state;
}

export function createCompose(payload) {
  const id = 'cmp-' + crypto.randomBytes(5).toString('hex');
  fs.mkdirSync(dirOf(id), { recursive: true });
  const language = String(payload.language || 'tr').slice(0, 16);
  const genre = String(payload.genre || 'story').slice(0, 60);
  const duration = Math.min(1200, Math.max(15, Number(payload.duration) || 120));
  const idea = String(payload.idea || '').trim().slice(0, 2000);
  if (!idea) throw new Error('Fikir gerekli');

  const state = {
    id,
    idea,
    language,
    genre,
    duration,
    ratio: payload.ratio === '9:16' ? '9:16' : '16:9',
    style: String(payload.style || 'survival-thriller').slice(0, 80),
    model: String(payload.model || 'opencode-go/hy4-flash-free'),
    status: 'running',
    createdAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  };
  save(state);

  const prompt = `You are a YouTube script writer for faceless stickman (${state.style}) videos.

IDEA (from the user): ${idea}
Video language: ${language}. Genre/format: ${genre}. Target duration: ${duration} seconds. Ratio: ${state.ratio}.

Write the deliverables by CREATING EXACTLY THESE THREE FILES in the current directory (absolute path: ${dirOf(id)}/). Use that absolute path in your Write tool calls. Do not print the long text into chat.
1. konu.md — first line is a short, high-curiosity title (max 12 words); then 3 lines: the contradiction/hook, the question viewers need answered, and why it matters.
2. script.md — full narration script in ${language}, split into about ${Math.max(4, Math.round(duration / 12))} short scenes. Each scene starts with a line "### S001", "### S002", ... followed by 2-4 natural spoken sentences (~10-14 seconds of speech each). Open with a concrete moment in the first 3 seconds. Never use generic intros like "hello friends" or "in this video". Close the hook you opened. Keep the total near ${duration} seconds.
3. storyboard.md — one line per scene id: visible action, character/prop, camera move, and a short caption idea. Scenes must be drawable as stickman illustration; no stock footage, no paid tools.

Use plain UTF-8 text. Keep every line concise. Do not ask follow-up questions; produce the best draft directly.`;

  const log = path.join(dirOf(id), 'log.txt');
  fs.writeFileSync(log, `Konu/senaryo üretimi · ${state.model}\n${prompt}\n\n`, 'utf8');
  let child;
  try {
    child = spawn('opencode', ['run', '--auto', '--standalone', '--model', state.model, prompt], {
      cwd: dirOf(id),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
  } catch (err) {
    state.status = 'error';
    state.error = err.message;
    save(state);
    return state;
  }
  const append = (c) => fs.appendFileSync(log, c.toString().replace(ANSI, ''));
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  child.on('error', (err) => {
    const s = stateOf(id);
    if (!s) return;
    s.status = 'error'; s.error = err.message; s.finishedAt = new Date().toISOString();
    save(s);
  });
  child.on('close', (code) => {
    const s = stateOf(id);
    if (!s || s.status === 'error') return;
    const missing = FILES.filter((f) => !fs.existsSync(path.join(dirOf(id), f)));
    if (code === 0 && !missing.length) {
      s.status = 'done';
      s.error = null;
    } else {
      s.status = 'error';
      s.error = code !== 0
        ? `OpenCode ${code} koduyla çıktı`
        : `Eksik dosyalar: ${missing.join(', ')}`;
    }
    s.finishedAt = new Date().toISOString();
    save(s);
  });
  return state;
}

export async function waitForCompose(id, timeoutMs = 20 * 60 * 1000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const state = getCompose(id);
    if (!state) throw new Error('Taslak kayboldu');
    if (state.status === 'done') return state;
    if (state.status === 'error') throw new Error(state.error || 'Taslak üretilemedi');
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error('Taslak üretimi zaman aşımına uğradı');
}

/** Parse "### S001" style scene headings into {id, text} pairs. */
export function parseScenes(script) {
  const lines = String(script || '').split(/\r?\n/);
  const scenes = [];
  let current = null;
  for (const line of lines) {
    const m = /^\s*#{1,6}\s*S(\d+)\b\s*:?\s*(.*)$/i.exec(line);
    if (m) {
      current = { id: `S${String(m[1]).padStart(3, '0')}`, parts: [] };
      if (m[2].trim()) current.parts.push(m[2].trim());
      scenes.push(current);
      continue;
    }
    if (current && line.trim()) current.parts.push(line.trim());
  }
  const out = scenes.map((s) => ({ id: s.id, text: s.parts.join(' ').trim() })).filter((s) => s.text);
  if (out.length >= 2) return out;

  // Fallback: no scene headings → split narration into ~2-sentence chunks.
  const words = String(script || '').split(/\s+/).filter(Boolean);
  const chunks = [];
  let buf = [];
  for (const w of words) {
    buf.push(w);
    if (/[.!?…]$/.test(w) && buf.length >= 18) {
      chunks.push(buf.join(' ')); buf = [];
    }
  }
  if (buf.length) chunks.push(buf.join(' '));
  return chunks.map((text, i) => ({ id: `S${String(i + 1).padStart(3, '0')}`, text }));
}

export function listCompose() {
  fs.mkdirSync(COMPOSE_ROOT, { recursive: true });
  return fs.readdirSync(COMPOSE_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^cmp-[a-z0-9]+$/.test(d.name))
    .map((d) => stateOf(d.name))
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

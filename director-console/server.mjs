import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import {
  PORT, HOST, STYLES, MODELS, QUALITY, SKILL_ROOT, PUBLIC_ROOT, JOBS_ROOT,
} from './lib/config.mjs';
import {
  createJob, listJobs, readState, saveState, outputs, safeFile, tailLog, validId,
} from './lib/store.mjs';
import { startOrContinue, stopJob, isRunning, recoverInterrupted } from './lib/runner.mjs';
import { createCompose, getCompose, listCompose } from './lib/composer.mjs';
import { loadEnv } from './lib/env.mjs';
import { speechifyStatus, listVoices, speakScene } from './lib/speechify.mjs';
import { createAuto, getAuto, listAuto } from './lib/automate.mjs';
import { APPROVAL_TEXT, PUBLISHING_TEXT, readPublishing } from './lib/publishing.mjs';

loadEnv();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.zip': 'application/zip',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req, limit = 220 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('İstek çok büyük')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('Geçersiz JSON')); }
    });
    req.on('error', reject);
  });
}

let authCache = { at: 0, result: null };
function openCodeAuth() {
  if (Date.now() - authCache.at < 30_000 && authCache.result) return authCache.result;
  const envKey = ['OPENCODE_API_KEY', 'OPENCODE_ZEN_API_KEY']
    .find((name) => String(process.env[name] || '').trim().length >= 8);
  let result = {
    connected: !!envKey,
    detail: envKey ? `${envKey} ortam değişkeni tanımlı` : 'OpenCode CLI bulunamadı',
  };
  try {
    const r = spawnSync('opencode', ['auth', 'list'], { encoding: 'utf8', timeout: 20_000 });
    const text = ((r.stdout || '') + (r.stderr || '')).replace(/\x1B\[[0-9;]*m/g, '').trim();
    if (/stored|environment|configured|connected/i.test(text)) {
      result = { connected: true, detail: text.slice(0, 300) };
    } else if (!envKey) {
      result = { connected: false, detail: text.slice(0, 300) || '(boş)' };
    }
  } catch (err) {
    if (!envKey) result.detail = err.message;
  }
  authCache = { at: Date.now(), result };
  return result;
}

let doctorCache = { at: 0, result: null };
function doctor() {
  if (Date.now() - doctorCache.at < 5 * 60 * 1000 && doctorCache.result) return doctorCache.result;
  let result;
  try {
    const r = spawnSync(process.execPath, [path.join(SKILL_ROOT, 'scripts', 'autopilot.mjs'), 'doctor'], {
      cwd: SKILL_ROOT, encoding: 'utf8', timeout: 45000,
    });
    const text = ((r.stdout || '') + (r.stderr || '')).replace(/\x1B\[[0-9;]*m/g, '');
    result = { ok: r.status === 0, detail: text.trim().split('\n').slice(-12).join('\n') };
  } catch (err) {
    result = { ok: false, detail: err.message };
  }
  doctorCache = { at: Date.now(), result };
  return result;
}

function serveFile(req, res, file) {
  const ext = path.extname(file).toLowerCase();
  const stat = fs.statSync(file);
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  const range = req.headers.range && /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
  if (range) {
    const start = Math.min(Number(range[1]), stat.size - 1);
    const end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); res.end(); return; }
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    headers['Content-Length'] = end - start + 1;
    res.writeHead(206, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
}

function serveZip(res, id) {
  const workspace = path.resolve(path.join(JOBS_ROOT, id));
  const candidates = ['film', 'film-project', 'publishing', 'input', 'DIRECTOR.md',
    'DIRECTOR_PROMPT.txt', 'MODEL.txt', 'REVIEW.md', 'log.txt', 'brief.json'];
  const existing = candidates.filter((p) => fs.existsSync(path.join(workspace, p)));
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="stickman-director-${id}.zip"`,
    'Cache-Control': 'no-store',
  });
  const zip = spawn('zip', ['-q', '-r', '-', ...existing], { cwd: workspace });
  zip.stdout.pipe(res);
  zip.stderr.on('data', () => {});
  zip.on('error', (err) => { if (!res.headersSent) json(res, 500, { error: err.message }); else res.end(); });
  zip.on('close', () => res.end());
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // api, jobs, :id, ...
  if (parts[0] !== 'api') return false;

  if (url.pathname === '/api/config' && req.method === 'GET') {
    return json(res, 200, {
      styles: STYLES, models: MODELS, quality: QUALITY,
      doctor: doctor(), defaultModel: MODELS[0].id,
      speechify: speechifyStatus(),
      opencodeAuth: openCodeAuth(),
    });
  }

  if (url.pathname === '/api/tts/voices' && req.method === 'GET') {
    try {
      const voices = await listVoices({
        language: url.searchParams.get('language') || undefined,
        model: url.searchParams.get('model') || undefined,
        gender: url.searchParams.get('gender') || undefined,
        search: url.searchParams.get('search') || undefined,
      });
      return json(res, 200, { voices });
    } catch (err) { return json(res, 200, { voices: [], error: err.message }); }
  }

  if (url.pathname === '/api/tts/preview' && req.method === 'POST') {
    const body = await readBody(req);
    const text = String(body.text || 'Bu bir ses önizlemesidir. Birkaç saniye sonra devam edeceğiz.').slice(0, 200);
    try {
      const audio = await speakScene(text, {
        voice: body.voice,
        model: body.model,
        language: body.language,
      });
      return json(res, 200, { audio: audio.data, voice: audio.voice, model: audio.model });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (url.pathname === '/api/automate' && req.method === 'GET') {
    return json(res, 200, { runs: listAuto() });
  }

  if (url.pathname === '/api/automate' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      return json(res, 201, { run: createAuto(body) });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (parts[0] === 'api' && parts[1] === 'automate' && parts[2] && req.method === 'GET') {
    const run = getAuto(parts[2]);
    return run ? json(res, 200, { run }) : json(res, 404, { error: 'Otomasyon bulunamadı' });
  }

  if (url.pathname === '/api/compose' && req.method === 'GET') {
    return json(res, 200, { composes: listCompose() });
  }

  if (url.pathname === '/api/compose' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      return json(res, 201, { compose: createCompose(body) });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (parts[0] === 'api' && parts[1] === 'compose' && parts[2] && req.method === 'GET') {
    const compose = getCompose(parts[2]);
    return compose ? json(res, 200, { compose }) : json(res, 404, { error: 'Taslak bulunamadı' });
  }

  if (url.pathname === '/api/jobs' && req.method === 'GET') {
    return json(res, 200, {
      jobs: listJobs().map((j) => ({ ...j, outputs: outputs(j.id), running: isRunning(j.id) })),
    });
  }

  if (url.pathname === '/api/jobs' && req.method === 'POST') {
    const body = await readBody(req);
    if (!body.script && !body.storyboard) return json(res, 400, { error: 'Senaryo veya storyboard gerekli' });
    const job = createJob(body);
    return json(res, 201, { job });
  }

  if (parts[1] !== 'jobs' || !validId(parts[2])) return json(res, 404, { error: 'Bulunamadı' });
  const id = parts[2];
  const job = readState(id);
  if (!job) return json(res, 404, { error: 'İş bulunamadı' });
  const action = parts[3];

  if (!action && req.method === 'GET') {
    return json(res, 200, { job: { ...job, outputs: outputs(id), running: isRunning(id) } });
  }

  if (action === 'logs' && req.method === 'GET') {
    const tail = Number(url.searchParams.get('tail') || 140);
    return json(res, 200, { lines: tailLog(id, tail), running: isRunning(id) });
  }

  if (action === 'file' && (req.method === 'GET' || req.method === 'HEAD')) {
    const file = safeFile(id, url.searchParams.get('path') || '');
    if (!file) return json(res, 404, { error: 'Dosya bulunamadı' });
    return serveFile(req, res, file);
  }

  if (action === 'publishing' && req.method === 'GET') {
    return json(res, 200, readPublishing(path.join(JOBS_ROOT, id)));
  }

  if (action === 'content' && req.method === 'GET') {
    const file = safeFile(id, 'content.json');
    if (!file) return json(res, 404, { error: 'İçerik kaydı henüz yok' });
    return json(res, 200, JSON.parse(fs.readFileSync(file, 'utf8')));
  }

  if (action === 'zip' && req.method === 'GET') return serveZip(res, id);

  if (action === 'reveal' && req.method === 'POST') {
    const folder = path.join(JOBS_ROOT, id);
    try {
      if (process.platform === 'darwin') spawn('open', [folder], { detached: true }).unref();
      else if (process.platform === 'win32') spawn('explorer', [folder], { detached: true }).unref();
      else spawn('xdg-open', [folder], { detached: true }).unref();
    } catch { /* yalnızca kolaylık */ }
    return json(res, 200, { ok: true });
  }

  if (action === 'stop' && req.method === 'POST') {
    const r = stopJob(id);
    return json(res, r.ok ? 200 : 409, r);
  }

  if (action === 'delete' && req.method === 'POST') {
    if (isRunning(id)) return json(res, 409, { error: 'Önce üretimi durdur' });
    fs.rmSync(path.join(JOBS_ROOT, id), { recursive: true, force: true });
    return json(res, 200, { ok: true });
  }

  if (['start', 'instruction', 'approve', 'publishing'].includes(action) && req.method === 'POST') {
    const body = await readBody(req);
    let text = body.text || '';
    let cont = true;
    if (action === 'start') {
      text = '';
      cont = !!job.lastInstruction || fs.existsSync(path.join(JOBS_ROOT, id, 'film-project', 'project.json'));
    } else if (action === 'approve') {
      text = body.text || APPROVAL_TEXT;
      job.status = 'awaiting-approval';
    } else if (action === 'publishing') {
      text = body.text || PUBLISHING_TEXT;
      job.publishingStarted = true;
      saveState(job);
    }
    const r = startOrContinue(id, text, { continueSession: cont });
    return json(res, r.ok ? 200 : 409, { ...r, job: readState(id) });
  }

  return json(res, 404, { error: 'Bilinmeyen işlem' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) { await handleApi(req, res, url); return; }

    let rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.resolve(PUBLIC_ROOT, rel);
    if (!file.startsWith(PUBLIC_ROOT + path.sep)) { json(res, 403, { error: 'Forbidden' }); return; }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      const fallback = path.join(PUBLIC_ROOT, 'index.html');
      if (fs.existsSync(fallback)) return serveFile(req, res, fallback);
      json(res, 404, { error: 'Bulunamadı' }); return;
    }
    serveFile(req, res, file);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) json(res, 500, { error: err.message || 'Sunucu hatası' });
    else res.end();
  }
});

fs.mkdirSync(JOBS_ROOT, { recursive: true });
recoverInterrupted();
const listenPort = Number(process.env.DIRECTOR_PORT || PORT);
server.listen(listenPort, HOST, () => {
  console.log(`Director Console: http://${HOST}:${listenPort}`);
  console.log(`Skill: ${SKILL_ROOT}`);
  console.log(`Speechify: ${speechifyStatus().configured ? `${speechifyStatus().keys} anahtar` : 'anahtar yok (.env)'}`);
});

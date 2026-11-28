import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { JOBS_ROOT } from './config.mjs';
import { jobWorkspace, readState, saveState, detectStage } from './store.mjs';
import { PUBLISHING_TEXT } from './publishing.mjs';
import { ensureThumbnail } from './thumbnail.mjs';
import { saveContent } from './content.mjs';

const processes = new Map();
const ANSI = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;

function logFile(id) {
  return path.join(jobWorkspace(id), 'log.txt');
}

function appendLog(id, text) {
  if (!text) return;
  fs.appendFileSync(logFile(id), String(text).replace(ANSI, ''));
}

function logEvent(id, label, text) {
  appendLog(id, `\n\n===== ${label} · ${new Date().toISOString()} =====\n${text || ''}\n`);
}

export function isRunning(id) {
  const entry = processes.get(id);
  return !!entry && entry.child.exitCode === null && !entry.child.killed;
}

function watch(id, child) {
  const timer = setInterval(() => {
    const job = readState(id);
    if (!job) { clearInterval(timer); return; }
    const detected = detectStage(job);
    if (detected.stage !== job.stage || detected.progress !== job.progress || detected.status !== job.status) {
      Object.assign(job, detected);
      saveState(job);
    }
    if (child.exitCode !== null) clearInterval(timer);
  }, 2500);
  timer.unref?.();
  processes.set(id, { child, timer });
}

function finish(id, code) {
  const job = readState(id);
  if (!job) return;
  const detected = detectStage(job);
  Object.assign(job, detected);
  job.pid = null;
  job.finishedAt = new Date().toISOString();

  if (detected.status === 'done' || (['finished', 'rendering'].includes(detected.stage) && code === 0)) {
    job.status = 'done';
    job.stage = detected.stage === 'rendering' ? 'rendering' : 'finished';
    job.progress = 100;
    job.error = null;
  } else if (detected.stage === 'preview' && code === 0) {
    job.status = 'awaiting-approval';
    job.stage = 'preview';
    job.progress = 45;
    job.error = null;
    appendLog(id, '\n[console] Önizleme hazır. Tam render için kullanıcı onayı bekleniyor.\n');
  } else if (code === 0 || code === 143 || job.status === 'stopped') {
    job.status = 'stopped';
    job.error = null;
  } else {
    job.status = 'error';
    job.error = `OpenCode ${code === null ? 'beklenmedik şekilde kapandı' : `${code} koduyla çıktı`}`;
  }
  if (job.status === 'done') saveContent(jobWorkspace(id), job.title);
  const shouldAutoPublish = job.status === 'done' && job.autoPublish && !job.publishingStarted;
  if (shouldAutoPublish) {
    job.publishingStarted = true;
    job.lastInstruction = 'Otomatik Publishing Kit';
  }
  saveState(job);
  const entry = processes.get(id);
  if (entry) { clearInterval(entry.timer); processes.delete(id); }
  if (shouldAutoPublish) {
    appendLog(id, '\n[console] Final video hazır — Publishing Kit otomatik başlatılıyor.\n');
    startOrContinue(id, PUBLISHING_TEXT, { continueSession: true });
  } else if (job.status === 'done' && job.publishingStarted) {
    let title = job.title;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(jobWorkspace(id), 'publishing', 'youtube.json'), 'utf8'));
      if (meta.title) title = meta.title;
    } catch { /* başlık iş başlığından alınır */ }
    Promise.resolve(ensureThumbnail(jobWorkspace(id), title))
      .then((made) => {
        if (made) appendLog(id, '\n[console] Thumbnail üretilemedi; final kareden yedek kapak oluşturuldu.\n');
        saveContent(jobWorkspace(id), job.title);
      })
      .catch(() => {});
  }
}

export function startOrContinue(id, instruction, { continueSession = false } = {}) {
  const job = readState(id);
  if (!job) return { ok: false, error: 'İş bulunamadı' };
  if (isRunning(id)) return { ok: false, error: 'Bu iş zaten çalışıyor' };

  const workspace = jobWorkspace(id);
  const prompt = instruction
    || fs.readFileSync(path.join(workspace, 'DIRECTOR_PROMPT.txt'), 'utf8');
  const args = ['run', '--auto', '--standalone', '--model', job.model];
  if (continueSession) args.push('--continue');
  args.push(prompt);

  logEvent(id, instruction ? 'TALİMAT' : 'ÜRETİM BAŞLATILDI', prompt.slice(0, 4000));

  let child;
  try {
    child = spawn('opencode', args, {
      cwd: workspace,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
  } catch (err) {
    job.status = 'error';
    job.error = `OpenCode başlatılamadı: ${err.message}`;
    saveState(job);
    appendLog(id, `\n[console] ${job.error}\n`);
    return { ok: false, error: job.error };
  }

  child.stdout.on('data', (chunk) => appendLog(id, chunk.toString()));
  child.stderr.on('data', (chunk) => appendLog(id, chunk.toString()));
  child.on('error', (err) => {
    appendLog(id, `\n[console] spawn error: ${err.message}\n`);
    finish(id, 1);
  });
  child.on('close', (code) => finish(id, code));

  job.status = 'running';
  job.error = null;
  job.pid = child.pid;
  job.startedAt = job.startedAt || new Date().toISOString();
  job.finishedAt = null;
  job.lastInstruction = instruction ? String(instruction).slice(0, 2000) : job.lastInstruction;
  saveState(job);
  watch(id, child);
  return { ok: true, pid: child.pid };
}

export function stopJob(id) {
  const entry = processes.get(id);
  if (!entry || entry.child.exitCode !== null) return { ok: false, error: 'Çalışan süreç yok' };
  const pid = entry.child.pid;
  try { process.kill(-pid, 'SIGTERM'); }
  catch { try { entry.child.kill('SIGTERM'); } catch {} }
  appendLog(id, '\n[console] Kullanıcı üretimi durdurdu.\n');
  const job = readState(id);
  if (job) {
    job.status = 'stopped';
    job.pid = null;
    job.finishedAt = new Date().toISOString();
    saveState(job);
  }
  setTimeout(() => { try { process.kill(-pid, 'SIGKILL'); } catch {} }, 4000).unref?.();
  return { ok: true };
}

export function recoverInterrupted() {
  fs.mkdirSync(JOBS_ROOT, { recursive: true });
  for (const job of fs.readdirSync(JOBS_ROOT, { withFileTypes: true })) {
    if (!job.isDirectory()) continue;
    const state = readState(job.name);
    if (state && state.status === 'running') {
      state.status = 'interrupted';
      state.pid = null;
      saveState(state);
    }
  }
}

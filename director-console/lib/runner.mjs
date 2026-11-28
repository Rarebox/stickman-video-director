import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { JOBS_ROOT, SKILL_ROOT } from './config.mjs';
import { jobWorkspace, readState, saveState, detectStage } from './store.mjs';
import { APPROVAL_TEXT, PUBLISHING_TEXT } from './publishing.mjs';
import { ensureThumbnail } from './thumbnail.mjs';
import { saveContent } from './content.mjs';

const processes = new Map();
const ANSI = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const DEFAULT_BUILDING_TIMEOUT_MS = 15 * 60 * 1000;
const PREVIEW_RECOVERY_TEXT = `Üretim/önizleme hazırlığı süre sınırına ulaştı. Kozmetik düzeltmeleri ve yeni görsel üretimini durdur. Sadece 10 saniyelik önizleme kapsamını çalıştır: node scripts/autopilot.mjs validate PROJECT.json --seconds 10 ve ardından node scripts/autopilot.mjs preview PROJECT.json --seconds 10 --replace. Tam proje validate komutunu ÇALIŞTIRMA; 10 saniye dışındaki sahneleri düzeltme. Yalnızca bu 10 saniyelik kapsamı engelleyen teknik hataları düzelt ve hemen preview.mp4 dosyasını üret. Kullanıcıya sorma.`;
const TECHNICAL_RECOVERY_TEXT = `Mevcut oturuma kaldığın yerden devam et. Son teknik hatayı kullanıcıya sormadan düzelt; yeni sahne veya kozmetik çalışma başlatma. Önce gerçek preview.mp4 çıktısını üretmeyi hedefle.`;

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
  const entry = { child, timer: null, autoSteer: false };
  entry.timer = setInterval(() => {
    const job = readState(id);
    if (!job) { clearInterval(entry.timer); return; }
    const detected = detectStage(job);
    if (detected.stage !== job.stage || detected.progress !== job.progress || detected.status !== job.status) {
      Object.assign(job, detected);
      saveState(job);
    }
    const timeoutMs = Number(process.env.DIRECTOR_BUILDING_TIMEOUT_MS || DEFAULT_BUILDING_TIMEOUT_MS);
    const runStartedAt = new Date(job.runStartedAt || job.startedAt || job.createdAt).getTime();
    if (!entry.autoSteer && job.status === 'running' && ['building', 'preview'].includes(job.stage) && (job.autoSteerCount || 0) < 1
      && timeoutMs > 0 && Date.now() - runStartedAt > timeoutMs) {
      entry.autoSteer = true;
      appendLog(id, `\n[console] Üretim/önizleme hazırlığı ${Math.round(timeoutMs / 60000)} dakikayı aştı; önizleme odaklı kurtarma başlatılıyor.\n`);
      stopJob(id, { autoSteer: true });
      return;
    }
    if (child.exitCode !== null) clearInterval(entry.timer);
  }, 2500);
  entry.timer.unref?.();
  processes.set(id, entry);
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
    job.error = `Üretim süreci ${code === null ? 'beklenmedik şekilde kapandı' : `${code} koduyla çıktı`}`;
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
  if (entry?.autoSteer) {
    job.autoSteerCount = (job.autoSteerCount || 0) + 1;
    saveState(job);
    appendLog(id, '\n[console] Mevcut çalışma korundu; önizleme odaklı talimatla otomatik devam ediliyor.\n');
    startOrContinue(id, PREVIEW_RECOVERY_TEXT, { continueSession: true });
    return;
  }
  if (job.status === 'error' && (job.autoRetryCount || 0) < 1) {
    job.autoRetryCount = (job.autoRetryCount || 0) + 1;
    job.recoveryPending = true;
    saveState(job);
    appendLog(id, '\n[console] Teknik çıkış hatası algılandı; bir kez otomatik kurtarma denenecek.\n');
    startOrContinue(id, TECHNICAL_RECOVERY_TEXT, { continueSession: true });
    return;
  }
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
  const fast = job.quality === 'fast' && job.style === 'survival-thriller' && instruction !== PUBLISHING_TEXT;
  const prompt = instruction
    || fs.readFileSync(path.join(workspace, 'DIRECTOR_PROMPT.txt'), 'utf8');
  const executable = fast ? process.execPath : 'opencode';
  const args = fast
    ? [path.join(SKILL_ROOT, 'scripts', 'fast-render.mjs'), workspace, instruction === APPROVAL_TEXT ? '--full' : '--preview']
    : ['run', '--auto', '--standalone', '--model', job.model];
  if (!fast && continueSession) args.push('--continue');
  if (!fast) args.push(prompt);

  logEvent(id, instruction ? 'TALİMAT' : 'ÜRETİM BAŞLATILDI', fast
    ? `Deterministic Hızlı renderer · ${instruction === APPROVAL_TEXT ? 'tam film' : 'önizleme'}`
    : prompt.slice(0, 4000));

  let child;
  try {
    child = spawn(executable, args, {
      cwd: workspace,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
  } catch (err) {
    job.status = 'error';
    job.error = `Üretim süreci başlatılamadı: ${err.message}`;
    job.recoveryPending = false;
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
  job.runStartedAt = new Date().toISOString();
  job.recoveryPending = false;
  job.finishedAt = null;
  job.lastInstruction = instruction ? String(instruction).slice(0, 2000) : job.lastInstruction;
  saveState(job);
  watch(id, child);
  return { ok: true, pid: child.pid };
}

export function stopJob(id, { autoSteer = false } = {}) {
  const entry = processes.get(id);
  if (!entry || entry.child.exitCode !== null) return { ok: false, error: 'Çalışan süreç yok' };
  if (autoSteer) entry.autoSteer = true;
  const pid = entry.child.pid;
  try { process.kill(-pid, 'SIGTERM'); }
  catch { try { entry.child.kill('SIGTERM'); } catch {} }
  appendLog(id, autoSteer
    ? '\n[console] Süre sınırına ulaşıldığı için üretim önizleme odaklı kurtarmaya yönlendiriliyor.\n'
    : '\n[console] Kullanıcı üretimi durdurdu.\n');
  const job = readState(id);
  if (job) {
    job.status = 'stopped';
    job.pid = null;
    if (autoSteer) job.recoveryPending = true;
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

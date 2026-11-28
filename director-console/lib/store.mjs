import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { JOBS_ROOT } from './config.mjs';
import { createWorkspace } from './package.mjs';

const MAX_FILE_BYTES = 25 * 1024 * 1024;

export function jobWorkspace(id) {
  return path.join(JOBS_ROOT, id);
}

export function stateFile(id) {
  return path.join(jobWorkspace(id), 'state.json');
}

export function newId() {
  return 'job-' + crypto.randomBytes(5).toString('hex') + '-' + Date.now().toString(36);
}

export function validId(id) {
  return typeof id === 'string' && /^job-[a-z0-9-]+$/.test(id);
}

export function readState(id) {
  if (!validId(id)) return null;
  try { return JSON.parse(fs.readFileSync(stateFile(id), 'utf8')); }
  catch { return null; }
}

export function saveState(job) {
  job.updatedAt = new Date().toISOString();
  fs.mkdirSync(jobWorkspace(job.id), { recursive: true });
  const tmp = stateFile(job.id) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(job, null, 2));
  fs.renameSync(tmp, stateFile(job.id));
}

export function listJobs() {
  fs.mkdirSync(JOBS_ROOT, { recursive: true });
  return fs.readdirSync(JOBS_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && validId(d.name))
    .map((d) => readState(d.name))
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function sanitizeName(name) {
  return String(name || '').split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'voice.mp3';
}

export function saveVoiceFiles(id, files) {
  const dir = path.join(jobWorkspace(id), 'input', 'voice');
  fs.mkdirSync(dir, { recursive: true });
  const saved = [];
  for (const file of files || []) {
    const name = sanitizeName(file.name);
    const data = Buffer.from(String(file.data || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (!data.length) throw new Error(`Ses dosyası boş: ${name}`);
    if (data.length > MAX_FILE_BYTES) throw new Error(`Ses dosyası çok büyük (25 MB sınırı): ${name}`);
    fs.writeFileSync(path.join(dir, name), data);
    saved.push(name);
  }
  return saved;
}

export function createJob(payload) {
  const id = newId();
  const job = {
    id,
    title: String(payload.title || 'Stickman Director').slice(0, 200),
    style: String(payload.style || 'survival-thriller'),
    mode: payload.mode === 'model' ? 'model' : 'code',
    quality: ['final', 'fast'].includes(payload.quality) ? payload.quality : 'draft',
    language: String(payload.language || 'tr').slice(0, 10),
    genre: String(payload.genre || '').slice(0, 100),
    ratio: payload.ratio === '9:16' ? '9:16' : '16:9',
    duration: Math.min(1200, Math.max(5, Number(payload.duration) || 60)),
    model: String(payload.model || 'opencode-go/glm-5.3-flash'),
    script: String(payload.script || ''),
    storyboard: String(payload.storyboard || ''),
    series: String(payload.series || ''),
    voiceTimeline: payload.voiceTimeline ? String(payload.voiceTimeline).slice(0, 2_000_000) : '',
    paidApproved: !!payload.paidApproved,
    autoPublish: !!payload.autoPublish,
    publishingStarted: false,
    voiceFiles: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'queued',
    stage: 'new',
    progress: 0,
    pid: null,
    error: null,
    startedAt: null,
    runStartedAt: null,
    autoSteerCount: 0,
    autoRetryCount: 0,
    recoveryPending: false,
    finishedAt: null,
    lastInstruction: null,
  };

  fs.mkdirSync(jobWorkspace(id), { recursive: true });
  job.voiceFiles = saveVoiceFiles(id, payload.voiceFiles);
  createWorkspace(job, jobWorkspace(id));
  saveState(job);
  return job;
}

const OUTPUT_FILES = [
  'film-project/output/film.mp4',
  'film-project/output/preview.mp4',
  'film/video.mp4',
  'film/video_preview.mp4',
  'film-project/output/REVIEW.md',
  'REVIEW.md',
  'film-project/project.json',
  'film-project/captions.json',
  'content.json',
];

export function outputs(id) {
  const base = jobWorkspace(id);
  const list = [];
  for (const rel of OUTPUT_FILES) {
    const full = path.join(base, rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      list.push({ path: rel, size: fs.statSync(full).size });
    }
  }
  const pub = path.join(base, 'publishing');
  if (fs.existsSync(pub)) {
    const walk = (dir, prefix) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = path.join(prefix, e.name);
        if (e.isDirectory()) walk(path.join(dir, e.name), rel);
        else if (fs.statSync(path.join(dir, e.name)).size) {
          list.push({ path: path.join('publishing', rel), size: fs.statSync(path.join(dir, e.name)).size });
        }
      }
    };
    walk(pub, '');
  }
  return list;
}

export function detectStage(job) {
  const base = jobWorkspace(job.id);
  const has = (rel) => fs.existsSync(path.join(base, rel));
  const final = has('film/video.mp4') || has('film-project/output/film.mp4');
  const preview = has('film-project/output/preview.mp4') || has('film/video_preview.mp4');
  const review = has('REVIEW.md') || has('film-project/output/REVIEW.md');
  const project = has('film-project/project.json');

  if (final && review) return { stage: 'finished', progress: 100, status: 'done' };
  if (final) return { stage: 'rendering', progress: 80, status: job.status === 'running' ? 'running' : job.status };
  if (preview) return { stage: 'preview', progress: 45, status: job.status === 'running' ? 'running' : 'awaiting-approval' };
  if (project) return { stage: 'building', progress: 25, status: job.status === 'running' ? 'running' : job.status };
  return { stage: 'init', progress: 8, status: job.status };
}

export function safeFile(id, rel) {
  if (!validId(id) || typeof rel !== 'string' || rel.includes('\0')) return null;
  const base = path.resolve(jobWorkspace(id));
  const full = path.resolve(base, rel);
  if (!full.startsWith(base + path.sep) && full !== base) return null;
  return fs.existsSync(full) && fs.statSync(full).isFile() ? full : null;
}

export function tailLog(id, lines = 120) {
  const file = safeFile(id, 'log.txt');
  if (!file) return [];
  const text = fs.readFileSync(file, 'utf8');
  return text.split(/\r?\n/).slice(-Math.min(500, Math.max(1, lines)));
}

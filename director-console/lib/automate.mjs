import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONSOLE_ROOT } from './config.mjs';
import { createCompose, waitForCompose, parseScenes } from './composer.mjs';
import { speakScene } from './speechify.mjs';
import { createJob, readState } from './store.mjs';
import { startOrContinue } from './runner.mjs';
import { APPROVAL_TEXT } from './publishing.mjs';

const AUTO_ROOT = path.join(CONSOLE_ROOT, 'auto-jobs');
const dirOf = (id) => path.join(AUTO_ROOT, id);
const valid = (id) => /^auto-[a-z0-9]+$/.test(id || '');

function load(id) {
  try { return JSON.parse(fs.readFileSync(path.join(dirOf(id), 'state.json'), 'utf8')); }
  catch { return null; }
}
function save(state) {
  fs.mkdirSync(dirOf(state.id), { recursive: true });
  const file = path.join(dirOf(state.id), 'state.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(state, null, 2));
  fs.renameSync(file + '.tmp', file);
}
function note(state, text) {
  state.logs.push(`[${new Date().toLocaleTimeString('tr-TR')}] ${text}`);
  if (state.logs.length > 40) state.logs.shift();
  save(state);
}

export function getAuto(id) { return valid(id) ? load(id) : null; }
export function listAuto() {
  fs.mkdirSync(AUTO_ROOT, { recursive: true });
  return fs.readdirSync(AUTO_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && valid(d.name))
    .map((d) => load(d.name))
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

async function autoApprovePreview(jobId, state) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 90 * 60 * 1000) {
    await new Promise((r) => setTimeout(r, 3000));
    const job = readState(jobId);
    if (!job) return;
    if (job.status === 'awaiting-approval' || (job.stage === 'preview' && !job.running)) {
      note(state, 'Önizleme otomatik onaylandı; tam render başlıyor');
      startOrContinue(jobId, APPROVAL_TEXT, { continueSession: true });
      return;
    }
    if (['done', 'error', 'stopped', 'interrupted'].includes(job.status)) {
      if (job.recoveryPending) continue;
      return;
    }
  }
  note(state, 'Önizleme 90 dakika içinde gelmedi; otomatik onay atlandı');
}

async function run(state, payload) {
  const draft = await createCompose({
    idea: payload.idea,
    language: payload.language,
    genre: payload.genre,
    duration: payload.duration,
    ratio: payload.ratio,
    style: payload.style,
    model: payload.composeModel || 'opencode-go/hy4-flash-free',
  });
  state.composeId = draft.id;
  note(state, `Konu ve senaryo üretimi başladı (${draft.model})`);
  const written = await waitForCompose(draft.id);

  state.step = 'voice';
  state.progress = 40;
  const scenes = parseScenes(written.script);
  note(state, `${scenes.length} sahne bulundu; Speechify sesleri üretiliyor`);
  const files = [];
  const timeline = [];
  let cursor = 0;
  for (let i = 0; i < scenes.length; i += 1) {
    const scene = scenes[i];
    const audio = await speakScene(scene.text, {
      voice: payload.voice,
      model: payload.ttsModel,
      language: payload.language,
    });
    const name = `ses-${String(i + 1).padStart(2, '0')}.mp3`;
    files.push({ name, data: audio.data });
    timeline.push({
      index: i + 1,
      id: scene.id,
      text: scene.text,
      file: name,
      start: Math.round(cursor * 10) / 10,
      duration: audio.seconds,
    });
    cursor += audio.seconds;
    state.voiceCount = i + 1;
    state.totalSeconds = Math.round(cursor * 10) / 10;
    state.progress = 40 + Math.round(((i + 1) / scenes.length) * 30);
    note(state, `${name} hazır (${audio.seconds} sn)`);
    save(state);
  }

  state.step = 'job';
  state.progress = 75;
  note(state, 'Director işi kuruluyor ve başlatılıyor');
  const title = (written.konu || '').split('\n').map((l) => l.trim()).find(Boolean)
    || String(payload.idea || 'Stickman Director').slice(0, 100);
  const job = createJob({
    title: title.replace(/^#+\s*/, ''),
    style: payload.style,
    mode: payload.mode || 'code',
    quality: payload.quality || 'final',
    autoPublish: !!payload.autoPublish,
    language: payload.language,
    genre: payload.genre,
    ratio: payload.ratio,
    duration: Math.round(cursor) || payload.duration,
    model: payload.model,
    script: written.script,
    storyboard: written.storyboard,
    series: written.konu || '',
    voiceFiles: files,
    voiceTimeline: JSON.stringify(timeline),
  });
  const started = startOrContinue(job.id, '', { continueSession: false });
  if (!started.ok) throw new Error(started.error || 'Director başlatılamadı');

  state.jobId = job.id;
  if (payload.autoApprove) {
    state.step = 'awaiting-preview';
    state.progress = 85;
    note(state, 'Önizleme bekleniyor; onay gelince tam render otomatik başlayacak');
    save(state);
    await autoApprovePreview(job.id, state);
  }
  state.step = 'done';
  state.status = 'done';
  state.progress = 100;
  note(state, `İş oluşturuldu: ${job.id}`);
}

export function createAuto(payload) {
  if (!String(payload.idea || '').trim()) throw new Error('Fikir gerekli');
  const state = {
    id: 'auto-' + crypto.randomBytes(5).toString('hex'),
    idea: String(payload.idea).trim().slice(0, 2000),
    style: payload.style || 'survival-thriller',
    model: payload.model || 'opencode-go/glm-5.3-flash',
    composeModel: payload.composeModel || 'opencode-go/hy4-flash-free',
    autoApprove: !!payload.autoApprove,
    voice: payload.voice || '',
    ttsModel: payload.ttsModel || '',
    language: payload.language || 'tr',
    status: 'running',
    step: 'compose',
    progress: 5,
    composeId: null,
    jobId: null,
    voiceCount: 0,
    totalSeconds: 0,
    logs: [],
    createdAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  };
  save(state);
  run(state, payload)
    .catch((err) => {
      const current = load(state.id);
      if (!current) return;
      current.status = 'error';
      current.error = err.message || 'Otomasyon başarısız';
      current.finishedAt = new Date().toISOString();
      note(current, `HATA: ${current.error}`);
    });
  return state;
}

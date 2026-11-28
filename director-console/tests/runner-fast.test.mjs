import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createJob, readState} from '../lib/store.mjs';
import {startOrContinue, stopJob} from '../lib/runner.mjs';
import {APPROVAL_TEXT} from '../lib/publishing.mjs';
import {jobWorkspace} from '../lib/store.mjs';

const waitFor = async (id, statuses, timeout = 30000) => {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const job = readState(id);
    if (job && statuses.includes(job.status)) return job;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${statuses.join('/')}: ${JSON.stringify(readState(id))}`);
};

test('fast job runs deterministic preview then full render without OpenCode', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stickman-runner-fast-'));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const voice = path.join(tmp, 'voice.wav');
  const made = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=2', voice], {encoding: 'utf8'});
  assert.equal(made.status, 0, made.stderr);
  const data = fs.readFileSync(voice).toString('base64');
  const job = createJob({
    title: 'Runner fast test', style: 'survival-thriller', mode: 'code', quality: 'fast',
    language: 'tr', genre: 'test', ratio: '16:9', duration: 2, model: 'opencode-go/hy4-flash-free',
    script: '### S001\nTest anlatımı.\n', storyboard: 'S001 | Eylem: test | Karakter/Prop: çubuk adam | Kamera: sabit | Metin: "Test"',
    voiceTimeline: JSON.stringify([{index: 1, id: 'S001', text: 'Test anlatımı.', file: 'ses-01.mp3', start: 0, duration: 2}]),
    voiceFiles: [{name: 'ses-01.mp3', data}], autoPublish: false,
  });
  t.after(() => { try { stopJob(job.id); } catch {} fs.rmSync(jobWorkspace(job.id), {recursive: true, force: true}); });
  const started = startOrContinue(job.id, '', {continueSession: false});
  assert.equal(started.ok, true, started.error);
  await waitFor(job.id, ['awaiting-approval']);
  assert.ok(fs.existsSync(path.join(jobWorkspace(job.id), 'film-project/output/preview.mp4')));
  const approved = startOrContinue(job.id, APPROVAL_TEXT, {continueSession: true});
  assert.equal(approved.ok, true, approved.error);
  await waitFor(job.id, ['done']);
  assert.ok(fs.existsSync(path.join(jobWorkspace(job.id), 'film-project/output/film.mp4')));
  assert.ok(fs.existsSync(path.join(jobWorkspace(job.id), 'film-project/output/REVIEW.md')));
});

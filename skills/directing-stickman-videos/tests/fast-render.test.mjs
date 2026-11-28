import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(ROOT, 'scripts/fast-render.mjs');
const run = (exe, args) => spawnSync(exe, args, {encoding: 'utf8', timeout: 120000});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stickman-fast-render-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  fs.mkdirSync(path.join(dir, 'input/voice'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({title: 'Fast test', quality: 'fast', style: 'survival-thriller'}));
  fs.writeFileSync(path.join(dir, 'input/voice/timeline.json'), JSON.stringify([
    {index: 1, id: 'S001', text: 'Su yükseliyor.', file: 'ses-01.mp3', start: 0, duration: 1},
    {index: 2, id: 'S002', text: 'Derinlik altmış metre.', file: 'ses-02.mp3', start: 1, duration: 1},
  ]));
  fs.writeFileSync(path.join(dir, 'input/storyboard.md'), 'S001 | Eylem: su yükselir | Karakter/Prop: çubuk adam, su | Kamera: sabit | Metin: "Su yükseliyor"\nS002 | Eylem: derinlik görünür | Karakter/Prop: çubuk adam, telefon | Kamera: yakın | Metin: "60 metre"\n');
  for (const [index, frequency] of [[1, 330], [2, 440]]) {
    const r = run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${frequency}:duration=1`, path.join(dir, `input/voice/ses-${String(index).padStart(2, '0')}.mp3`)]);
    assert.equal(r.status, 0, r.stderr);
  }
  return dir;
}

test('deterministic fast renderer creates preview and full H.264/AAC videos', t => {
  const dir = fixture(t);
  for (const mode of ['--preview', '--full']) {
    const r = run(process.execPath, [script, dir, mode, '--seconds', '2']);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const output = path.join(dir, 'film-project/output', mode === '--full' ? 'film.mp4' : 'preview.mp4');
    assert.ok(fs.existsSync(output));
    const probe = run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-show_entries', 'stream=codec_type,codec_name,width,height', '-of', 'json', output]);
    assert.equal(probe.status, 0, probe.stderr);
    const data = JSON.parse(probe.stdout);
    assert.equal(Number(data.format.duration), 2);
    const video = data.streams.find(stream => stream.codec_type === 'video');
    const audio = data.streams.find(stream => stream.codec_type === 'audio');
    assert.equal(video.codec_name, 'h264');
    assert.equal(video.width, 1280);
    assert.equal(video.height, 720);
    assert.equal(audio.codec_name, 'aac');
  }
  assert.ok(fs.existsSync(path.join(dir, 'film-project/output/REVIEW.md')));
});

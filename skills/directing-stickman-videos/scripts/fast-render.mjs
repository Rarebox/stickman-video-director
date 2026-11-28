#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createCanvas, GlobalFonts} from '@napi-rs/canvas';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = 1280, H = 720, FPS = 30;
const C = {
  bg: '#0b171b', bg2: '#13272c', panel: '#173138', ink: '#10191c',
  white: '#f7f1df', muted: '#9fb7b5', teal: '#67b7a7', teal2: '#2d716b',
  coral: '#ee695b', gold: '#f5c56b', water: '#246d78', blue: '#7fd0d6',
};
const args = process.argv.slice(2);
const workspace = path.resolve(args[0] || '');
const mode = args.includes('--full') ? 'full' : 'preview';
const secondsArg = args.includes('--seconds') ? Number(args[args.indexOf('--seconds') + 1]) : undefined;
if (!workspace || !fs.existsSync(workspace)) throw new Error('Workspace required');

GlobalFonts.registerFromPath(path.join(ROOT, 'assets/fonts/NotoSans.ttf'), 'FastNoto');
GlobalFonts.registerFromPath(path.join(ROOT, 'assets/fonts/Nunito.ttf'), 'FastNunito');

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function sha(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}
function unquote(value) {
  return clean(value).replace(/^["“]|["”]$/g, '');
}
function parseStoryboard(source) {
  const out = new Map();
  const sections = [...source.matchAll(/^###\s+(S\d+)\b.*$/gm)];
  if (sections.length) {
    sections.forEach((match, index) => {
      const body = source.slice(match.index + match[0].length, index + 1 < sections.length ? sections[index + 1].index : source.length);
      const get = key => {
        const line = body.split(/\r?\n/).find(item => item.trim().toLowerCase().startsWith(key.toLowerCase() + ':'));
        return line ? clean(line.slice(line.indexOf(':') + 1)) : '';
      };
      const action = get('Aksiyon') || get('Eylem');
      const props = get('Karakter/Prop') || get('Karakter / Prop');
      const camera = get('Kamera');
      const title = unquote(get('Alt Yazı Fikri') || get('Metin') || get('Caption')) || action.split(/[.;]/)[0].slice(0, 70);
      out.set(match[1], {id: match[1], action, props, camera, title});
    });
    return out;
  }
  for (const line of source.split(/\r?\n/)) {
    const m = line.match(/^\s*(S\d+)\b/i);
    if (!m) continue;
    const fields = {};
    for (const part of line.split('|')) {
      const at = part.indexOf(':');
      if (at > 0) fields[clean(part.slice(0, at)).toLowerCase()] = clean(part.slice(at + 1));
    }
    const action = fields['eylem'] || fields['aksiyon'] || '';
    const props = fields['karakter/prop'] || fields['karakter / prop'] || '';
    const camera = fields['kamera'] || '';
    const title = unquote(fields['metin'] || fields['caption'] || fields['alt yazı fikri']) || action.split(/[.;]/)[0].slice(0, 70);
    out.set(m[1].toUpperCase(), {id: m[1].toUpperCase(), action, props, camera, title});
  }
  return out;
}
function sceneType(scene) {
  const text = `${scene.action} ${scene.props}`.toLocaleLowerCase('tr-TR');
  if (/kurtarma|ip attı|ışık huzmesi|kapı araland|kıyıda|gökyüzü/.test(text)) return 'rescue';
  if (/telefon|fener|şebeke|çekmiyor|karanlık/.test(text)) return 'phone';
  if (/merdiven|basamak|tırman|yukarı doğru/.test(text)) return 'ladder';
  if (/oksijen|fan|havalandırma|nefes|maske|%o2/.test(text)) return 'oxygen';
  if (/kapı|kilit|servis kapak/.test(text)) return 'door';
  if (/tren|vagon|platform/.test(text)) return 'train';
  if (/damla|su yüksel|su göğs|sel|su katman|derinlik|altmış|60 metre/.test(text)) return 'water';
  return 'train';
}
function chunks(text, maxWords = 8) {
  const words = clean(text).split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < words.length; i += maxWords) out.push(words.slice(i, i + maxWords).join(' '));
  return out.length ? out : [''];
}
function prepareScenes(workspace) {
  const timelineFile = path.join(workspace, 'input/voice/timeline.json');
  const timeline = readJson(timelineFile, []);
  if (!Array.isArray(timeline) || !timeline.length) throw new Error('input/voice/timeline.json missing or empty');
  const storyboard = parseStoryboard(fs.readFileSync(path.join(workspace, 'input/storyboard.md'), 'utf8'));
  return timeline.map((item, index) => {
    const id = String(item.id || `S${String(index + 1).padStart(3, '0')}`).toUpperCase();
    const board = storyboard.get(id) || {id, action: '', props: '', camera: '', title: `Sahne ${index + 1}`};
    const scene = {...board, id, start: Number(item.start), duration: Number(item.duration), text: clean(item.text)};
    scene.type = sceneType(scene);
    scene.chunks = chunks(scene.text, scene.duration > 12 ? 9 : 8);
    return scene;
  });
}
function mergeNarration(workspace, scenes) {
  const dir = path.join(workspace, 'film-project/audio');
  fs.mkdirSync(dir, {recursive: true});
  const output = path.join(dir, 'narration.wav');
  const total = Math.max(...scenes.map(scene => scene.start + scene.duration));
  const inputs = [], filters = [];
  scenes.forEach((scene, index) => {
    const file = path.join(workspace, 'input/voice', `ses-${String(index + 1).padStart(2, '0')}.mp3`);
    if (!fs.existsSync(file)) throw new Error(`Missing voice file: ${file}`);
    inputs.push('-i', file);
    const delay = Math.round(scene.start * 1000);
    filters.push(`[${index}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${delay}|${delay}[a${index}]`);
  });
  filters.push(`${scenes.map((_, index) => `[a${index}]`).join('')}amix=inputs=${scenes.length}:normalize=0:dropout_transition=0,apad=whole_dur=${total.toFixed(3)},atrim=0:${total.toFixed(3)}[out]`);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', filters.join(';'), '-map', '[out]', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', output], {encoding: 'utf8'});
  if (r.status !== 0) throw new Error(`Narration merge failed: ${r.stderr || r.stdout}`);
  return {output, total};
}
function rounded(ctx, x, y, w, h, r, fill, stroke = C.ink, lw = 4) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function line(ctx, points, color = C.ink, width = 6) {
  ctx.beginPath(); points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
}
function circle(ctx, x, y, r, fill, stroke = C.ink, lw = 4) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function text(ctx, value, x, y, size = 28, color = C.white, weight = 700, align = 'left') {
  ctx.font = `${weight} ${size}px FastNoto`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(value, x, y);
}
function wrapText(ctx, value, x, y, maxWidth, size, lineHeight, color = C.white, weight = 700) {
  ctx.font = `${weight} ${size}px FastNoto`;
  const words = clean(value).split(' '); let lineValue = '', lines = [];
  for (const word of words) {
    const test = lineValue ? `${lineValue} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && lineValue) { lines.push(lineValue); lineValue = word; }
    else lineValue = test;
  }
  if (lineValue) lines.push(lineValue);
  lines.slice(0, 3).forEach((item, index) => text(ctx, item, x, y + index * lineHeight, size, color, weight));
}
function stickman(ctx, x, y, s, t, pose = 'stand') {
  const bob = Math.sin(t * 2.2) * 2 * s;
  ctx.save(); ctx.translate(x, y + bob); ctx.scale(s, s);
  circle(ctx, 0, -92, 26, C.white, C.ink, 5);
  circle(ctx, -8, -96, 3.2, C.ink, null); circle(ctx, 8, -96, 3.2, C.ink, null);
  line(ctx, [[0, -62], [0, 8]], C.ink, 8);
  if (pose === 'sit') {
    line(ctx, [[0, 0], [34, 30], [62, 30]], C.ink, 8); line(ctx, [[0, 0], [-28, 32], [-56, 32]], C.ink, 8);
    line(ctx, [[0, -46], [30, -22], [52, -8]], C.ink, 7); line(ctx, [[0, -46], [-28, -18], [-44, 2]], C.ink, 7);
  } else if (pose === 'climb') {
    line(ctx, [[0, 0], [-20, 42], [-38, 66]], C.ink, 8); line(ctx, [[0, 0], [26, 38], [42, 58]], C.ink, 8);
    line(ctx, [[0, -48], [-32, -78], [-40, -112]], C.ink, 7); line(ctx, [[0, -48], [34, -76], [44, -108]], C.ink, 7);
  } else if (pose === 'reach') {
    line(ctx, [[0, 0], [-22, 42], [-40, 70]], C.ink, 8); line(ctx, [[0, 0], [24, 42], [42, 68]], C.ink, 8);
    line(ctx, [[0, -48], [-42, -66], [-72, -74]], C.ink, 7); line(ctx, [[0, -48], [42, -72], [78, -96]], C.ink, 7);
  } else {
    line(ctx, [[0, 0], [-24, 44], [-38, 76]], C.ink, 8); line(ctx, [[0, 0], [24, 44], [38, 76]], C.ink, 8);
    line(ctx, [[0, -48], [-36, -20], [-48, 10]], C.ink, 7); line(ctx, [[0, -48], [36, -20], [48, 10]], C.ink, 7);
  }
  const hands = pose === 'climb' ? [[-40, -112], [44, -108]] : pose === 'reach' ? [[-72, -74], [78, -96]] : pose === 'sit' ? [[52, -8], [-44, 2]] : [[-48, 10], [48, 10]];
  hands.forEach(([hx, hy]) => circle(ctx, hx, hy, 10, C.white, C.ink, 3));
  ctx.restore();
}
function background(ctx, t) {
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, C.bg); g.addColorStop(1, C.bg2); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.12; ctx.strokeStyle = C.teal; ctx.lineWidth = 1;
  for (let x = -100; x < W + 100; x += 90) { ctx.beginPath(); ctx.moveTo(x + Math.sin(t * 0.2) * 10, 0); ctx.lineTo(x - 180, H); ctx.stroke(); }
  ctx.globalAlpha = 1;
}
function train(ctx, t, scene, variant = 0) {
  rounded(ctx, 70, 70, 1140, 560, 40, '#20383d', C.ink, 8);
  ctx.fillStyle = '#0d2228'; ctx.fillRect(110, 120, 1060, 300);
  for (let i = 0; i < 3; i++) {
    const x = 135 + i * 350;
    rounded(ctx, x, 145, 300, 230, 24, '#17454d', '#071519', 8);
    ctx.save(); ctx.beginPath(); ctx.roundRect(x + 8, 153, 284, 214, 18); ctx.clip();
    for (let j = 0; j < 7; j++) {
      const y = 175 + j * 29 + Math.sin(t * 1.2 + j) * 4;
      line(ctx, [[x + 10, y], [x + 290, y - 8]], j % 2 ? C.teal2 : C.water, 5);
    }
    ctx.restore();
  }
  const flicker = Math.sin(t * 17) > 0.82 ? 0.25 : 1;
  ctx.globalAlpha = flicker; rounded(ctx, 565, 88, 150, 24, 12, C.gold, C.ink, 4); ctx.globalAlpha = 1;
  rounded(ctx, 960, 260, 150, 82, 10, '#e8e0c8', C.ink, 5); text(ctx, '60 m', 1035, 301, 40, C.ink, 900, 'center');
  stickman(ctx, variant === 1 ? 700 : 480, 540, variant === 1 ? 1.25 : 1.05, t, variant === 1 ? 'reach' : variant === 2 ? 'stand' : 'sit');
  if (scene.id === 'S001') {
    ctx.globalAlpha = 0.18 + 0.12 * Math.sin(t * 2); ctx.fillStyle = C.blue; ctx.fillRect(650, 120, 580, 300); ctx.globalAlpha = 1;
  }
}
function water(ctx, t, scene, variant = 0) {
  const g = ctx.createRadialGradient(640, 330, 40, 640, 330, 760); g.addColorStop(0, '#17414a'); g.addColorStop(1, '#07171d');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 6; i++) {
    ctx.beginPath(); ctx.ellipse(640, 350, 560 - i * 72, 330 - i * 43, 0, 0, Math.PI * 2);
    ctx.strokeStyle = i % 2 ? '#2b5b63' : '#3c7378'; ctx.lineWidth = 10 - i; ctx.stroke();
  }
  line(ctx, [[0, 565], [360, 545], [470, 570], [760, 550], [1280, 568]], '#31545a', 22);
  const level = 390 + variant * 18 + Math.sin(t * 1.6) * 24 + (scene.id === 'S008' ? 120 : 0);
  ctx.fillStyle = C.water; ctx.fillRect(0, level, W, H - level);
  for (let i = 0; i < 7; i++) {
    const y = level + 14 + i * 38 + Math.sin(t * 1.8 + i) * 6;
    line(ctx, [[0, y], [W, y - 10]], i % 2 ? C.teal2 : C.blue, 3);
  }
  rounded(ctx, 1010, 115, 150, 330, 18, '#e8e0c8', C.ink, 5);
  text(ctx, 'DERİNLİK', 1085, 155, 22, C.ink, 900, 'center');
  const depth = Math.min(60, Math.max(0, Math.round(t * 6)));
  text(ctx, String(depth), 1085, 235, 66, depth >= 55 ? C.coral : C.ink, 900, 'center');
  text(ctx, 'metre', 1085, 290, 28, C.ink, 700, 'center');
  for (let i = 0; i <= 6; i++) line(ctx, [[1025, 330 + i * 14], [1042, 330 + i * 14]], C.ink, 3);
  for (let i = 0; i < 16; i++) {
    const x = 120 + (i * 83) % 850, y = H - ((t * 52 + i * 47) % 390);
    circle(ctx, x, y, 4 + i % 5, 'rgba(127,208,214,0.42)', null);
  }
  stickman(ctx, variant === 1 ? 720 : 430, 610, 1.1, t, scene.id === 'S008' ? 'climb' : variant === 1 ? 'reach' : 'stand');
}
function door(ctx, t, variant = 0) {
  rounded(ctx, 390, 80, 500, 560, 26, '#29454a', C.ink, 9);
  rounded(ctx, 430, 120, 420, 520, 16, '#1a3036', '#071519', 7);
  circle(ctx, 790, 390, 16, C.gold, C.ink, 4);
  rounded(ctx, 520, 210, 240, 80, 12, C.coral, C.ink, 4); text(ctx, 'KİLİTLİ', 640, 250, 34, C.white, 900, 'center');
  stickman(ctx, variant === 1 ? 350 : 300, 600, variant === 1 ? 1.3 : 1.15, t, 'reach');
  for (let i = 0; i < 3; i++) {
    ctx.globalAlpha = 0.5 - i * 0.12; line(ctx, [[840 + i * 24, 300], [880 + i * 24, 300]], C.gold, 5); ctx.globalAlpha = 1;
  }
}
function oxygen(ctx, t) {
  rounded(ctx, 140, 120, 1000, 480, 36, '#183238', C.ink, 8);
  const cx = 390, cy = 330;
  circle(ctx, cx, cy, 120, '#0e2228', C.ink, 8);
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * 3.2);
  for (let i = 0; i < 4; i++) { ctx.rotate(Math.PI / 2); rounded(ctx, -18, -105, 36, 100, 16, C.teal, C.ink, 4); }
  ctx.restore(); circle(ctx, cx, cy, 24, C.gold, C.ink, 5);
  rounded(ctx, 650, 210, 330, 190, 24, '#0d1d22', C.ink, 7);
  text(ctx, '%O₂', 815, 270, 40, C.muted, 700, 'center');
  const value = 21 - Math.floor(t / 3) % 6; text(ctx, String(value), 815, 335, 74, value < 18 ? C.coral : C.teal, 900, 'center');
  stickman(ctx, 270, 620, 0.9, t, 'stand');
}
function ladder(ctx, t) {
  ctx.fillStyle = '#10252b'; ctx.fillRect(0, 0, W, H);
  line(ctx, [[500, 720], [590, 40]], C.muted, 22); line(ctx, [[780, 720], [690, 40]], C.muted, 22);
  for (let i = 0; i < 12; i++) {
    const y = 690 - i * 55, x = 515 + i * 6;
    line(ctx, [[x, y], [x + 250, y]], C.gold, 14);
  }
  const climb = (Math.sin(t * 0.9) + 1) * 28;
  stickman(ctx, 650, 570 - climb, 0.95, t, 'climb');
  ctx.fillStyle = 'rgba(36,109,120,0.55)'; ctx.fillRect(0, 650, W, 70);
}
function phone(ctx, t, variant = 0) {
  rounded(ctx, 130, 90, 1020, 540, 38, '#173138', C.ink, 8);
  const beam = ctx.createLinearGradient(760, 260, 1120, 520); beam.addColorStop(0, 'rgba(245,197,107,0.32)'); beam.addColorStop(1, 'rgba(245,197,107,0)');
  ctx.fillStyle = beam; ctx.beginPath(); ctx.moveTo(770, 300); ctx.lineTo(1130, 170); ctx.lineTo(1130, 610); ctx.closePath(); ctx.fill();
  rounded(ctx, 760, 190, 210, 360, 28, '#071519', C.ink, 8);
  rounded(ctx, 778, 215, 174, 285, 16, '#1d3b42', null);
  text(ctx, '23:47', 865, 275, 38, C.white, 700, 'center');
  text(ctx, 'ŞEBEKE YOK', 865, 350, 24, C.coral, 900, 'center');
  for (let i = 0; i < 4; i++) circle(ctx, 840 + i * 17, 405, 4, C.muted, null);
  stickman(ctx, variant === 1 ? 500 : 610, 610, variant === 1 ? 1.2 : 1.05, t, variant === 1 ? 'stand' : 'reach');
}
function rescue(ctx, t) {
  const glow = ctx.createRadialGradient(850, 280, 20, 850, 280, 420); glow.addColorStop(0, 'rgba(245,197,107,0.55)'); glow.addColorStop(1, 'rgba(245,197,107,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  rounded(ctx, 720, 80, 360, 560, 24, '#f5d98f', C.ink, 8);
  rounded(ctx, 770, 130, 260, 510, 12, '#fff4cf', null);
  line(ctx, [[850, 0], [850 + Math.sin(t) * 18, 590]], C.gold, 12);
  stickman(ctx, 560, 620, 1.0, t, 'reach');
  circle(ctx, 850, 590 + Math.sin(t * 2) * 10, 18, C.white, C.ink, 4);
  text(ctx, 'KURTARMA', 900, 150, 32, C.ink, 900, 'center');
}
function drawScene(ctx, scene, local, absolute) {
  background(ctx, absolute);
  const beat = Math.floor(local / 3), beatLocal = local - beat * 3;
  const p = Math.max(0, Math.min(1, beatLocal / 3)), variant = beat % 3;
  const views = [
    {zoom: 1.02 + p * 0.025, dx: 0, dy: 0},
    {zoom: 1.16 + p * 0.035, dx: -70 + p * 20, dy: 18},
    {zoom: 1.10 + p * 0.025, dx: 95 - p * 25, dy: -28},
  ];
  const view = views[variant];
  ctx.save();
  ctx.translate(W / 2 + view.dx, H / 2 + view.dy); ctx.scale(view.zoom, view.zoom); ctx.translate(-W / 2, -H / 2);
  if (scene.type === 'water') water(ctx, local, scene, variant);
  else if (scene.type === 'door') door(ctx, local, variant);
  else if (scene.type === 'oxygen') oxygen(ctx, local);
  else if (scene.type === 'ladder') ladder(ctx, local);
  else if (scene.type === 'phone') phone(ctx, local, variant);
  else if (scene.type === 'rescue') rescue(ctx, local);
  else train(ctx, local, scene, variant);
  ctx.restore();
  const edge = Math.min(local, scene.duration - local);
  if (edge < 0.28) { ctx.fillStyle = `rgba(4,10,12,${1 - edge / 0.28})`; ctx.fillRect(0, 0, W, H); }
  if (beatLocal < 0.16) { ctx.fillStyle = `rgba(3,9,11,${1 - beatLocal / 0.16})`; ctx.fillRect(0, 0, W, H); }
}
function drawOverlay(ctx, scene, local, absolute, total) {
  const gradient = ctx.createLinearGradient(0, 0, 0, 170); gradient.addColorStop(0, 'rgba(4,10,12,0.82)'); gradient.addColorStop(1, 'rgba(4,10,12,0)');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, W, 170);
  const beat = Math.floor(local / 3);
  text(ctx, scene.id, 54, 48, 20, C.teal, 900);
  wrapText(ctx, scene.title || `Sahne ${scene.id}`, 54, 92, 900, 34, 42, C.white, 900);
  text(ctx, `60 METRE DERİNDE · ${String(beat + 1).padStart(2, '0')}`, 1225, 48, 19, C.gold, 900, 'right');
  const totalWords = scene.chunks.reduce((sum, item) => sum + item.split(/\s+/).length, 0);
  let cursor = 0, caption = scene.chunks[0] || '';
  for (const item of scene.chunks) {
    const share = item.split(/\s+/).length / totalWords;
    if (local >= cursor && local < cursor + scene.duration * share) { caption = item; break; }
    cursor += scene.duration * share;
  }
  const boxY = H - 142;
  rounded(ctx, 50, boxY, 1180, 92, 20, 'rgba(5,14,17,0.88)', 'rgba(103,183,167,0.35)', 2);
  wrapText(ctx, caption, 90, boxY + 46, 1100, 30, 38, C.white, 700);
  ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(0, H - 7, W, 7);
  ctx.fillStyle = C.teal; ctx.fillRect(0, H - 7, W * Math.min(1, absolute / total), 7);
  for (let i = 0; i < 18; i++) {
    const h = 5 + Math.abs(Math.sin(absolute * 4 + i * 0.7)) * 18;
    ctx.fillStyle = i % 3 ? C.teal2 : C.gold; ctx.fillRect(1030 + i * 10, H - 34 - h, 4, h);
  }
}
async function encode(workspace, scenes, narration, output, seconds) {
  const duration = Math.min(seconds ?? narration.total, narration.total);
  const frames = Math.ceil(duration * FPS);
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  const ff = spawn('ffmpeg', [
    '-y', '-v', 'error', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${W}x${H}`,
    '-framerate', String(FPS), '-i', 'pipe:0', '-i', narration.output,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
    '-threads', '8', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-shortest',
    '-movflags', '+faststart', output,
  ], {stdio: ['pipe', 'ignore', 'pipe']});
  let stderr = '';
  ff.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
  ff.stdin.on('error', () => {});
  const closed = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', code => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr}`)));
  });
  console.log(`[fast-render] ${mode} · ${duration.toFixed(1)} sn · ${frames} kare · ${W}x${H}@${FPS}`);
  try {
    for (let frame = 0; frame < frames; frame += 1) {
      const time = frame / FPS;
      const scene = scenes.find(item => time >= item.start && time < item.start + item.duration) || scenes[scenes.length - 1];
      const local = Math.max(0, Math.min(scene.duration, time - scene.start));
      drawScene(ctx, scene, local, time);
      drawOverlay(ctx, scene, local, time, narration.total);
      if (!ff.stdin.write(canvas.data())) await once(ff.stdin, 'drain');
      if (frame > 0 && frame % (FPS * 10) === 0) console.log(`[fast-render] ${Math.round(time)}/${duration.toFixed(0)} sn`);
    }
    ff.stdin.end();
    await closed;
  } catch (error) {
    ff.stdin.destroy();
    ff.kill('SIGKILL');
    await closed.catch(() => {});
    throw error;
  }
  return {duration, frames};
}
function writeProject(workspace, scenes, duration) {
  const file = path.join(workspace, 'film-project/project.json');
  const state = readJson(path.join(workspace, 'state.json'), {});
  const data = {
    version: 1, style: 'B4', engine: 'deterministic-fast', quality: 'fast',
    title: state.title || path.basename(workspace), duration, fps: FPS, width: W, height: H,
    scenes: scenes.map(scene => ({id: scene.id, start: scene.start, end: scene.start + scene.duration, type: scene.type, title: scene.title, narration: scene.text})),
    generated_at: new Date().toISOString(),
  };
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}
async function main() {
  const scenes = prepareScenes(workspace);
  const narration = mergeNarration(workspace, scenes);
  const out = path.join(workspace, 'film-project/output'); fs.mkdirSync(out, {recursive: true});
  const previewSeconds = secondsArg ?? 18;
  const duration = mode === 'full' ? narration.total : Math.min(previewSeconds, narration.total);
  writeProject(workspace, scenes, narration.total);
  const output = path.join(out, mode === 'full' ? 'film.mp4' : 'preview.mp4');
  const result = await encode(workspace, scenes, narration, output, duration);
  const report = {engine: 'deterministic-fast', mode, output, output_sha256: sha(output), duration: result.duration, frames: result.frames, width: W, height: H, fps: FPS, audio: 'supplied Speechify timeline', created_at: new Date().toISOString()};
  fs.writeFileSync(path.join(out, `${mode}-report.json`), JSON.stringify(report, null, 2));
  if (mode === 'full') {
    fs.writeFileSync(path.join(out, 'REVIEW.md'), `# Hızlı üretim teknik kaydı\n\n- Deterministik sahne şablonları ve programatik animasyon kullanıldı.\n- Süre: ${result.duration.toFixed(1)} saniye\n- Çözünürlük: ${W}x${H}, ${FPS} fps\n- Ses: Speechify timeline, yeniden seslendirilmedi.\n- Bu kayıt bağımsız estetik veya kullanıcı kabulü değildir.\n`);
  }
  console.log(`[fast-render] hazır: ${output}`);
}
main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

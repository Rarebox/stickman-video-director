import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { SKILL_ROOT } from './config.mjs';

const FONT = path.join(SKILL_ROOT, 'assets', 'fonts', 'ArchivoBlack.ttf');

function canvasLib() {
  try {
    const require = createRequire(path.join(SKILL_ROOT, 'package.json'));
    return require('@napi-rs/canvas');
  } catch { return null; }
}

/** Fallback cover: a real frame from the final film + the ready-to-publish title. */
export async function ensureThumbnail(workspace, title = '') {
  const pub = path.join(workspace, 'publishing');
  if (!fs.existsSync(pub)) return false;
  for (const name of ['thumbnail.png', 'thumbnail.jpg', 'thumbnail.jpeg', 'thumbnail.webp']) {
    const file = path.join(pub, name);
    if (fs.existsSync(file) && fs.statSync(file).size > 1000) return false;
  }
  const film = ['film/video.mp4', 'film-project/output/film.mp4']
    .map((p) => path.join(workspace, p))
    .find((p) => fs.existsSync(p) && fs.statSync(p).size > 1000);
  if (!film) return false;

  const lib = canvasLib();
  if (!lib) return false;
  const frame = path.join(pub, '.thumbnail-frame.png');
  let extracted = false;
  for (const ss of ['3', '0']) {
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', ss, '-i', film, '-frames:v', '1', frame], {
      cwd: workspace, encoding: 'utf8', timeout: 120_000,
    });
    if (r.status === 0 && fs.existsSync(frame)) { extracted = true; break; }
  }
  if (!extracted) return false;

  try {
    const { createCanvas, GlobalFonts, loadImage } = lib;
    GlobalFonts.registerFromPath(FONT, 'ArchivoBlack');
    const image = await loadImage(fs.readFileSync(frame));
    const canvas = createCanvas(1280, 720);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, 1280, 720);

    const label = String(title || 'Stickman Video').replace(/\s+/g, ' ').trim().slice(0, 70);
    let size = 64;
    ctx.font = `bold ${size}px ArchivoBlack`;
    while (ctx.measureText(label).width > 1120 && size > 28) {
      size -= 2;
      ctx.font = `bold ${size}px ArchivoBlack`;
    }
    const textY = 720 - 52;
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(0, textY - size - 26, 1280, size + 44);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 640, textY - 8);

    fs.writeFileSync(path.join(pub, 'thumbnail.png'), canvas.toBuffer('image/png'));
  } catch { return false; }
  finally { try { fs.unlinkSync(frame); } catch {} }

  const meta = path.join(pub, 'youtube.json');
  if (fs.existsSync(meta)) {
    try {
      const data = JSON.parse(fs.readFileSync(meta, 'utf8'));
      data.thumbnail = 'thumbnail.png';
      fs.writeFileSync(meta, JSON.stringify(data, null, 2));
    } catch { /* bozuk JSON'a dokunma */ }
  }
  return true;
}

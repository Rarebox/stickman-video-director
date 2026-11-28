import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const CONSOLE_ROOT = path.resolve(HERE, '..');
export const REPO_ROOT = path.resolve(CONSOLE_ROOT, '..');
export const SKILL_ROOT = path.join(REPO_ROOT, 'skills', 'directing-stickman-videos');
export const JOBS_ROOT = path.join(CONSOLE_ROOT, 'jobs');
export const PUBLIC_ROOT = path.join(CONSOLE_ROOT, 'public');

export const PORT = Number(process.env.DIRECTOR_PORT || 4310);
export const HOST = process.env.DIRECTOR_HOST || '127.0.0.1';

// Sıralı, terminalden de çalıştırılabilir kalite seçenekleri.
export const MODELS = [
  {
    id: 'opencode-go/glm-5.3-flash',
    label: 'GLM 5.3 Flash',
    note: 'Önerilen final modeli — daha güçlü kod ve görsel yönerge takibi.',
    tier: 'final',
  },
  {
    id: 'opencode-go/hy4-flash-free',
    label: 'Hy4 Flash Free',
    note: 'Ücretsiz / hızlı taslak. Teknik olarak tamam ama görseller sade kalabilir.',
    tier: 'draft',
  },
  {
    id: 'opencode-go/beam-free',
    label: 'Beam Free',
    note: 'Ücretsiz alternatif; uzun üretimlerde denemeye değer.',
    tier: 'draft',
  },
  {
    id: 'opencode-go/iceman-contributor-free',
    label: 'Iceman Contributor Free',
    note: 'Ücretsiz alternatif.',
    tier: 'draft',
  },
  {
    id: 'opencode-go/deepseek-v4.1-flash',
    label: 'DeepSeek V4.1 Flash',
    note: 'Hızlı ve ucuz; kod üretiminde iddialı.',
    tier: 'final',
  },
];

export const STYLES = [
  { id: 'classic-bw', label: 'A1 · Classic Black & White', group: 'A', engine: 'model' },
  { id: 'modern-pop', label: 'A2 · Modern Pop', group: 'A', engine: 'model' },
  { id: 'prehistoric-cave', label: 'A3 · Prehistoric Cave', group: 'A', engine: 'model' },
  { id: 'cozy-story', label: 'A4 · Cozy Storytelling', group: 'A', engine: 'model' },
  { id: 'historical-cartoon', label: 'A5 · Historical Cartoon', group: 'A', engine: 'model' },
  { id: 'amber-noir', label: 'A6 · Amber Noir', group: 'A', engine: 'model' },
  { id: 'rubber-hose', label: 'A7 · Rubber Hose', group: 'A', engine: 'model' },
  { id: 'ghibli', label: 'A8 · Studio Ghibli', group: 'A', engine: 'model' },
  { id: 'voxel-sandbox', label: 'A9 · Voxel Sandbox', group: 'A', engine: 'model' },
  { id: 'minimal-line', label: 'B1 · Minimal Line Art', group: 'B', engine: 'code' },
  { id: 'colorful-handdrawn', label: 'B2 · Colorful Hand-Drawn', group: 'B', engine: 'code' },
  { id: 'retro-tv', label: 'B3 · Retro TV', group: 'B', engine: 'code' },
  { id: 'survival-thriller', label: 'B4 · Survival Thriller', group: 'B', engine: 'code' },
  { id: 'avatar-explainer', label: 'B5 · Avatar Explainer', group: 'B', engine: 'code' },
  { id: 'dynamic-meme', label: 'B6 · Dynamic Meme', group: 'B', engine: 'code' },
  { id: 'pixel-theater', label: 'B7 · Pixel Theater', group: 'B', engine: 'code' },
  { id: 'greek-mythology', label: 'B8 · Greek Mythology', group: 'B', engine: 'code' },
];

export const STYLE_BY_ID = new Map(STYLES.map((s) => [s.id, s]));

export const QUALITY = {
  draft: {
    label: 'Taslak',
    note: 'Hızlı sonuç, 720p, kısa önizleme; final kalitesi garanti değil.',
    resolution: '1280x720',
    previewSeconds: 20,
  },
  fast: {
    label: 'Hızlı',
    note: 'Düşük süre: 720p, 3 saniyelik çekimler, tünel kesiti, sürümlü önizleme ve Survival Thriller’da modelden bağımsız deterministik render.',
    resolution: '1280x720',
    previewSeconds: 10,
  },
  final: {
    label: 'Final',
    note: 'Referanslar ve kalite kapılarıyla tam üretim; kare kare kontrol + onarım.',
    resolution: '1920x1080 (mümkünse)',
    previewSeconds: 30,
  },
};

export function isModelId(id) {
  return MODELS.some((m) => m.id === id);
}

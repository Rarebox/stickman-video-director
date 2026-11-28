import { keyList } from './env.mjs';

const BASE = () => process.env.SPEECHIFY_BASE_URL || 'https://api.speechify.ai';
const CHUNK = 1800;
const COOL_MS = 60_000;
const COOL_MS_CREDITS = 15 * 60_000;

const FALLBACK_VOICES = [
  { id: 'yusuf', label: 'Yusuf', locale: 'tr-TR', gender: 'male' },
  { id: 'elif', label: 'Elif', locale: 'tr-TR', gender: 'female' },
  { id: 'geffen_32', label: 'Geffen', locale: 'en-US', gender: 'female' },
  { id: 'george', label: 'George', locale: 'en-US', gender: 'male' },
  { id: 'henry', label: 'Henry', locale: 'en-US', gender: 'male' },
  { id: 'carly', label: 'Carly', locale: 'en-US', gender: 'female' },
  { id: 'wyatt_32', label: 'Wyatt', locale: 'en-US', gender: 'male' },
  { id: 'harper_32', label: 'Harper', locale: 'en-US', gender: 'female' },
  { id: 'isabelle-agent', label: 'Isabelle', locale: 'fr-FR', gender: 'female' },
  { id: 'romain-agent', label: 'Romain', locale: 'fr-FR', gender: 'male' },
  { id: 'henrik-agent', label: 'Henrik', locale: 'de-DE', gender: 'male' },
  { id: 'runa-agent', label: 'Runa', locale: 'de-DE', gender: 'female' },
];

const pool = new Map();

function keys() {
  return keyList('SPEECHIFY_API_KEYS').map((key) => {
    if (!pool.has(key)) pool.set(key, { key, coolUntil: 0 });
    return pool.get(key);
  });
}

export function speechifyStatus() {
  const all = keys();
  return {
    configured: all.length > 0,
    keys: all.length,
    available: all.filter((e) => e.coolUntil <= Date.now()).length,
    model: process.env.SPEECHIFY_TTS_MODEL || 'simba-3.5',
    defaultVoice: process.env.SPEECHIFY_DEFAULT_VOICE || 'yusuf',
  };
}

function isQuota(status, data) {
  if (status === 402 || status === 429) return true;
  return /quota|credit|balance|limit|insufficient|exhausted|rate.?limit|payment/i.test(JSON.stringify(data || {}));
}

function chunkText(text, max = CHUNK) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  if (raw.length <= max) return [raw];
  const parts = [];
  let rest = raw;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('. ', max);
    if (cut < max * 0.4) cut = rest.lastIndexOf(' ', max);
    if (cut < max * 0.4) cut = max;
    parts.push(rest.slice(0, cut + (rest[cut] === '.' ? 1 : 0)).trim());
    rest = rest.slice(cut + (rest[cut] === '.' ? 1 : 0)).trim();
  }
  if (rest) parts.push(rest);
  return parts.filter(Boolean);
}

async function postSpeech(text, { key, voice, model, language }) {
  const body = {
    input: text,
    voice_id: voice,
    model,
    output_format: 'mp3_24000_128',
    options: { loudness_normalization: true },
  };
  if (language) body.language = language;
  const res = await fetch(`${BASE()}/v1/audio/speech`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error?.message || data?.message || `Speechify HTTP ${res.status}`);
    err.status = res.status;
    if (isQuota(res.status, data)) err.coolMs = res.status === 402 ? COOL_MS_CREDITS : COOL_MS;
    throw err;
  }
  const b64 = data?.audio_data || data?.audioData;
  if (!b64) throw new Error('Speechify boş ses döndürdü.');
  const marks = (data?.speech_marks?.chunks || data?.speechMarks?.chunks || [])
    .filter((c) => (c.type || 'word') === 'word' && typeof c.start_time === 'number')
    .sort((a, b) => a.start_time - b.start_time);
  const measured = marks.length ? (marks[marks.length - 1].end_time ?? marks[marks.length - 1].start_time) / 1000 : 0;
  const estimated = text.split(/\S+/).filter(Boolean).length / 2.6 + 0.5;
  return { buf: Buffer.from(b64, 'base64'), seconds: measured > 0.2 ? measured + 0.4 : estimated };
}

/** One scene → one MP3 (chunks concatenated). Returns base64 + measured/estimated duration. */
export async function speakScene(text, { voice, model, language } = {}) {
  const available = keys().filter((e) => e.coolUntil <= Date.now());
  if (!available.length) throw new Error('Speechify anahtarı yok veya tüm anahtarlar şu an kotalı.');
  const voiceId = voice || process.env.SPEECHIFY_DEFAULT_VOICE || 'yusuf';
  const modelId = model || process.env.SPEECHIFY_TTS_MODEL || 'simba-3.5';
  const chunks = chunkText(text);
  if (!chunks.length) throw new Error('Sahne metni boş.');

  let last;
  for (const entry of available) {
    try {
      const buffers = [];
      let seconds = 0;
      for (const chunk of chunks) {
        const out = await postSpeech(chunk, { key: entry.key, voice: voiceId, model: modelId, language });
        buffers.push(out.buf);
        seconds += out.seconds;
      }
      return {
        data: Buffer.concat(buffers).toString('base64'),
        seconds: Math.round(seconds * 10) / 10,
        voice: voiceId,
        model: modelId,
      };
    } catch (err) {
      last = err;
      if (err.coolMs) {
        entry.coolUntil = Date.now() + err.coolMs;
        console.warn(`[director] Speechify anahtar kotalı, sıradakine geçiliyor (…${entry.key.slice(-4)})`);
      } else if (err.status && err.status < 500) {
        throw err;
      }
    }
  }
  throw last || new Error('Speechify üretimi başarısız.');
}

let voiceCache = null;
export async function listVoices() {
  if (voiceCache) return voiceCache;
  const key = keys()[0];
  if (!key) return FALLBACK_VOICES;
  try {
    const res = await fetch(`${BASE()}/v1/voices`, {
      headers: { Authorization: `Bearer ${key.key}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const list = (data?.voices || data?.data || []).map((v) => ({
      id: v.id || v.voice_id,
      label: v.name || v.label || v.id || v.voice_id,
      locale: v.locale || v.language || '',
      gender: v.gender || '',
    })).filter((v) => v.id);
    voiceCache = list.length ? list : FALLBACK_VOICES;
  } catch {
    voiceCache = FALLBACK_VOICES;
  }
  return voiceCache;
}

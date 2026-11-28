import fs from 'node:fs';
import path from 'node:path';
import { SKILL_ROOT, STYLE_BY_ID, QUALITY, MODELS } from './config.mjs';

const STYLE_REFS = {
  'classic-bw': ['a1-a5-direction.md', 'a1-prompt-structure.md'],
  'modern-pop': ['a1-a5-direction.md'],
  'prehistoric-cave': ['a1-a5-direction.md', 'prehistoric-dark-comedy.md'],
  'cozy-story': ['a1-a5-direction.md', 'cozy-storytelling.md'],
  'historical-cartoon': ['a1-a5-direction.md', 'historical-cartoon.md'],
  'amber-noir': ['amber-noir.md'],
  'rubber-hose': ['rubber-hose.md', 'a7-prompt-contract.md', 'a7-acceptance.md'],
  'ghibli': ['a8-production-guide.md', 'a8-summer-two-roles-prompts.md'],
  'voxel-sandbox': ['a9-voxel-sandbox.md'],
  'minimal-line': ['b1-minimal-handdrawn.md', 'b-style-installed-workflow.md'],
  'colorful-handdrawn': ['b2-colorful-handdrawn.md', 'b-style-installed-workflow.md'],
  'retro-tv': ['b3-television.md', 'b3-semantic-motion.md', 'b-style-installed-workflow.md'],
  'survival-thriller': [
    'b4-survival-storytelling.md', 'b4-asset-origin.md', 'b4-picture-animation.md',
    'b4-audio-direction.md', 'b4-opening-direction.md', 'b4-typography-acceptance.md',
    'b4-repeatability-check.md',
  ],
  'avatar-explainer': ['b5-character-explainer.md', 'b5-first-preview.md', 'b5-left-stage-motion.md'],
  'dynamic-meme': ['b6-dynamic-meme.md', 'b6-installed-production.md', 'b6-character-binding.md'],
  'pixel-theater': ['b7-pixel-theater.md', 'b7-review.md'],
  'greek-mythology': ['b8-greek-mythology.md', 'b8-approved-standard.md', 'b8-visual-quality-gates.md'],
};

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

export function styleReferences(style) {
  return (STYLE_REFS[style] || []).filter((f) => fs.existsSync(path.join(SKILL_ROOT, 'references', f)));
}

export function buildPrompt(job, workspace = '') {
  const style = STYLE_BY_ID.get(job.style) || { label: job.style, engine: job.mode };
  const quality = QUALITY[job.quality || 'draft'];
  const refs = styleReferences(job.style);
  const modeText = job.mode === 'model'
    ? 'MODE: A · Model Engine. Dış video üretimi ücretli olabilir: önce sahne promptlarını ve referans planını teslim et; kullanıcıdan açık bütçe/üretim onayı almadan Flow veya başka bir ücretli üretim başlatma. Onay gelirse onaylanan sahne aralığıyla üretime geç.'
    : 'MODE: B · Code Engine. Yerel kod + render ile üret. Görsel/video modeli kredisi harcama; görsel araç gerektiren stillerde yalnızca mevcut yetkili araçları kullan.';
  const minimumB4Shots = style.id === 'survival-thriller' ? Math.ceil((job.duration || 60) / 3) : null;

  const qualityText = job.quality === 'final'
    ? `FINAL PRODUCTION QUALITY (draft değil):
- ${style.label} için listelenen tüm referansları ve kalite kapılarını oku; stili sadece renk filtresi olarak uygulama.
- Önce short preview üret, GERÇEK MP4 karelerini ve sesi izle; bulduğun kusurları onar, sonra tam filmi render et.
- Hedef çözünürlük ${quality.resolution}; kaynak görseller bu çözünürlükte anlamlı kalmalı.
- Hikâyeye özel karakter/asset/sahne çiz; kopya galeri, slayt gösterisi veya hareketsiz görsel kabul edilmez.
- Karakter kimliği, kıyafet, oran ve çizgi kalınlığı tüm sahnelerde tutarlı kalsın.
- Altyazılar okunaklı, metinle senkron ve dil "${job.language}" olsun.
- Tam filmden en az 3 farklı zaman noktasında kare çıkarıp görsel olarak doğrula; REVIEW.md içinde gerçekten kontrol ettiğin şeyleri yaz.
- Teknik check (ffmpeg/probe) geçmek kalite kabulü değildir; iddia etmediğin şeyi onaylama.`
    : job.quality === 'fast'
      ? `FAST PRODUCTION QUALITY:
- ${quality.resolution}, yaklaşık ${quality.previewSeconds}s gerçek önizleme hedefle.
- ${minimumB4Shots ? `B4'ün 3 saniyelik sahne sınırı nedeniyle bu ${job.duration || 60} saniyelik video için en az ${minimumB4Shots} sahne gerekir. Gereksiz ek bölme yapma; minimum sahne sayısını hedefle.` : 'Gereksiz sahne bölme yapma; süre ve hikâye akışı için gerekli minimum sahne sayısını kullan.'}
- Tüm final asset'leri önizlemeden önce kusursuzlaştırma. İlk gerçek preview'i erken üret, ardından en fazla bir görsel iyileştirme turu yap.
- Yalnızca render'ı engelleyen teknik hataları düzelt; kozmetik çalışmaları önizleme sonrasına bırak.
- Karakter kimliği, ses, altyazı ve temel hareket tutarlılığını koru; gerçek kareleri izle ve kısa REVIEW.md yaz.`
      : `DRAFT QUALITY: hızlı ama tutarlı bir teknik üretim hedefle; ${quality.resolution}, yaklaşık ${quality.previewSeconds}s önizleme. Yine de gerçek kareleri izle ve REVIEW.md yaz.`;

  const voiceText = job.voiceFiles?.length
    ? `Use the supplied Speechify narration in input/voice/ (${job.voiceFiles.join(', ')}); preserve its original rate and order. Do NOT revoice with Kokoro, Brian or any other narrator. input/voice/timeline.json varsa buna göre hizala.`
    : 'No supplied narration: use an available native named TTS voice appropriate to the language; disclose the provider and never request a pasted API key.';

  return `You are the director for this Stickman Studio project. This is a real production, not a prompt-only exercise.

Read DIRECTOR.md, input/brief.json, input/script.md, input/storyboard.md, input/series.md (if present) and skill/SKILL.md.
Mode and style: ${modeText}
Selected visual style: ${style.id} (${style.label}). Read these installed references before planning: ${refs.length ? refs.map((r) => 'skill/references/' + r).join(', ') : 'the style section in skill/SKILL.md'}. Follow the actual quality gates of this style.

${qualityText}

Target duration: ${job.duration || 60} seconds. ${voiceText}
When input/voice/timeline.json exists, it defines the real narration runtime: build the picture/motion timeline around those actual clip durations instead of padding or cutting the narration to hit the target number.
Ratio: ${job.ratio || '16:9'}. Video language: ${job.language}. Genre: ${job.genre || 'story'}.

${workspace ? `PROJECT ROOT (absolute): ${workspace} — write every generated file under this path using absolute paths in Write tool calls; never write into the repository root.` : ''}
Technical execution rules:
- Mutlak dosya yolları kullan. Skill kökü ${workspace ? `${workspace}/skill` : 'skill/'}; "cd ../skill" gibi göreli zincirler kurma.
- B4 typography "times" değerleri video içindeki gerçek saniyedir; sahne içi göreli saniye değil.
- project.json içindeki ses/görsel yollarının dosyaları gerçekten işaret ettiğini kontrol et; preview öncesi validate komutunu çalıştır.
- B4 için storyboard_coverage oluştur: her Sxxx adımını shot_indices ile eşleştir; tabela, telefon, karakter, ortam ve eylem gibi somut zorunlu unsurları required_elements içinde label, layer_ids, visible_at, rendering, status:"pass" ve gerçek gözlem açıklamasıyla kaydet. Aksiyon/Karakter-Prop satırlarındaki tırnaklı görsel yazıları da text/signage öğesi olarak ekle. Eksik/başarısız unsur varsa preview üretme.
- Teknik araç hatalarını kullanıcıya sormadan düzelt. İlk gerçek preview'den önce tüm final görselleri yeniden üretme veya kozmetik iyileştirme yapma.
Workflow:
1. Build the project under film-project/ using the installed autopilot/style workflow (node scripts/autopilot.mjs ... inside skill/ when available). Preserve the repo pipeline; do not rewrite it.
2. Produce a preview first when the style workflow supports it; write film-project/output/preview.mp4.
3. Wait for explicit user approval through the Director Console before final render when a preview exists. Do not call a technical preview "approved".
4. After approval, render the full film to film-project/output/film.mp4 (and film/video.mp4 if the package layout expects it). Inspect real frames/motion/sound, repair issues, and write REVIEW.md with honest findings.
5. If a publishing kit is requested later, follow skill/references/thumbnail-publishing-kit.md and write outputs under publishing/ (thumbnail, high-CTR titles, description, chapters).

Deliver the best actual video you can; never claim acceptance you did not verify.`;
}

export function buildDirectorMd(job) {
  const style = STYLE_BY_ID.get(job.style) || { label: job.style };
  return `# Stickman Studio — Director Job

Bu paket stickman-video-director reponsunun gerçek üretim akışını kullanır.

- Mod: ${job.mode === 'model' ? 'A · Model Engine' : 'B · Code Engine'}
- Stil: ${style.label} (${job.style})
- Kalite: ${QUALITY[job.quality]?.label || job.quality}
- Tür: ${job.genre || 'story'}
- Dil: ${job.language}
- Oran: ${job.ratio || '16:9'}
- Model: ${job.model}
- Süre hedefi: ${job.duration || 60} sn
- Ses: ${job.voiceFiles?.length ? `Speechify (${job.voiceFiles.length} dosya, input/voice/)` : 'TTS (sağlayıcı serbest)'}

## Kurallar
- Repo pipeline'ına dokunma; skill/ içindeki kurulu iş akışını kullan.
- Önizleme varsa kullanıcı onayı olmadan tam render yapma.
- Ücretli Flow/video üretimi yalnızca açık kullanıcı onayıyla başlat.
- Speechify sesleri varsa Kokoro'ya geçme, sesi yeniden üretme.
- Çıktı: film-project/output/film.mp4, film/video.mp4 ve REVIEW.md.
`;
}

export function buildBrief(job) {
  return JSON.stringify({
    title: job.title || 'Untitled',
    mode: job.mode,
    style: job.style,
    quality: job.quality,
    genre: job.genre || '',
    language: job.language,
    ratio: job.ratio || '16:9',
    duration: Number(job.duration) || 60,
    scenes: job.scenes || null,
    voice: job.voiceFiles?.length ? 'Speechify (supplied files)' : 'TTS',
    model: job.model,
    created_at: job.createdAt,
  }, null, 2);
}

export function createWorkspace(job, workspace) {
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(path.join(workspace, 'input', 'voice'), { recursive: true });
  fs.mkdirSync(path.join(workspace, 'film-project'), { recursive: true });
  fs.mkdirSync(path.join(workspace, 'publishing'), { recursive: true });

  const skillLink = path.join(workspace, 'skill');
  if (!fs.existsSync(skillLink)) {
    try { fs.symlinkSync(SKILL_ROOT, skillLink, 'dir'); }
    catch { fs.writeFileSync(path.join(workspace, 'SKILL_PATH.txt'), SKILL_ROOT + '\n'); }
  }

  write(path.join(workspace, 'input', 'brief.json'), buildBrief(job));
  write(path.join(workspace, 'input', 'script.md'), job.script || '');
  write(path.join(workspace, 'input', 'storyboard.md'), job.storyboard || '');
  if (job.series) write(path.join(workspace, 'input', 'series.md'), job.series);
  if (job.voiceTimeline) write(path.join(workspace, 'input', 'voice', 'timeline.json'), job.voiceTimeline);
  write(path.join(workspace, 'MODEL.txt'), job.model + '\n');
  write(path.join(workspace, 'DIRECTOR.md'), buildDirectorMd(job));
  write(path.join(workspace, 'DIRECTOR_PROMPT.txt'), buildPrompt(job, workspace) + '\n');

  const launcher = `#!/bin/bash
cd "$(dirname "$0")"
MODEL=$(cat MODEL.txt 2>/dev/null || true)
[ -n "$MODEL" ] || MODEL=${MODELS[0].id}
if command -v opencode >/dev/null 2>&1; then
  opencode run --auto --model "$MODEL" "$(cat DIRECTOR_PROMPT.txt)"
else
  echo "OpenCode bulunamadı. Klasörü OpenCode/Cursor ile açıp DIRECTOR_PROMPT.txt içeriğini agenta verin."
fi
read -p "Bitti. Kapatmak için Enter'a basın…"
`;
  write(path.join(workspace, 'BASLAT.command'), launcher);
  fs.chmodSync(path.join(workspace, 'BASLAT.command'), 0o755);

  write(path.join(workspace, 'README.md'), `# ${job.title || 'Director Job'}

Director Console ile oluşturuldu. Aynı klasörde:

- \`DIRECTOR_PROMPT.txt\` — agent yönergesi
- \`input/\` — senaryo, storyboard, ses dosyaları
- \`film-project/\` — üretim projesi ve çıktılar (\`output/film.mp4\`)
- \`publishing/\` — thumbnail & publishing kit (isteğe bağlı)
- \`log.txt\` — üretim logu

Terminalden: \`./BASLAT.command\` veya \`opencode run --auto --model "$(cat MODEL.txt)" "$(cat DIRECTOR_PROMPT.txt)"\`
`);
}

import fs from 'node:fs';
import path from 'node:path';

export const APPROVAL_TEXT = `Kullanıcı Director Console'da önizlemeyi açıkça ONAYLADI. Tekrar onay isteme.
Şimdi:
1. Gerçek önizleme karelerini/sesini izleyerek kalan görsel, altyazı ve metin kontrollerini tamamla; bulduğun kusurları onar.
2. Tam filmi render et: film-project/output/film.mp4 ve gerekirse film/video.mp4. Süre, anlatım ve sahne akışı bozulmasın.
3. Gerçekten izlediğin kareler ve dinlediğin ses üzerinden REVIEW.md yaz; teknik check'i kabul olarak sunma.
4. Stilin gerektirdiği bağımsız review/approval kayıtlarını mevcut kanıtlarla tamamla; eksikse dürüstçe belirt.`;

export const PUBLISHING_TEXT = `Kullanıcı final videoyu onayladı ve High-CTR Thumbnail & Publishing Kit istedi.
Önce skill/references/thumbnail-publishing-kit.md dosyasını oku ve BEŞ kalemi de teslim et. Mevcut film-project/, brief, onaylanmış karakter/stil ve gerçek final kurguyu kullan; yeni bir şey uydurma.

Dosyaları proje kökündeki publishing/ klasörüne yaz (göreli değil, mutlak proje yolunu kullan):
1. publishing/thumbnail.png — 1280x720 (16:9), videonun onaylanmış karakter çizim dili, paleti ve sahne/kostümüyle eşleşen TEK kapak görseli. Güçlü görsel çelişki, net siluet, mobil boyutta okunur kısa başlık. Görsel üretim aracı varsa ve maliyet onayı varsa onu kullan; yoksa skill'in yerel canvas/render araçlarıyla çiz. Ücretli görsel aracı kullanıcı onayı olmadan çağırma. Bitmap'te okunabilirliği ve kırpmayı kontrol et; bozuk bir görseli "hazır" olarak sunma.
2. publishing/metadata.md — kitin 5 maddesini açık başlıklarla yaz: thumbnail durumu (üretildi/engellendi + neden), 5 başlık, açıklama+etiketler+zaman damgaları, pinned yorum, pre-publish kontrol listesi (checked/pending/N/A). İsteğe bağlı proje credit'i ayrı "Optional project credit" başlığında tut; açıklamanın kopyalanan kısmına karıştırma.
3. publishing/youtube.json — geçerli JSON: {"title": string, "titles": [5 string], "description": string, "tags": [string], "chapters": [{"time":"00:00","label":...}], "pinned_comment": string, "thumbnail": "thumbnail.png", "checklist": [{"item":..., "status":"checked|pending|n/a"}], "language": "...", "style": "...", "video": "..."}. Zaman damgaları yalnızca gerçek final kurgu/hizalanmış altyazı/doğrulanmış timeline varsa yaz; yoksa boş bırak veya "pending" olarak işaretle. Asla tahmin etme.
4. publishing/titles.md, publishing/description.txt, publishing/tags.txt, publishing/chapters.txt, publishing/pinned-comment.txt, publishing/checklist.md — her biri doğrudan kopyalanabilir düz metin.

Başlıklar: arama niyeti + merak boşluğu + geniş kitle; abartılı sayı/viral vaadi yok. Açıklama: konu özeti, etiketler, doğrulanmış bağlantılar; uydurma kanal URL'si yok. Pinned yorum: gerçek tartışma davet eden tek soru. Kontrol listesi: mobil güvenli alan/kontrast, başlık-kapak-içerik uyumu, zaman damgası doğruluğu, görsel/müzik/SFX lisansları; Content-ID ve parasallaşma garanti edilmez.
İş bitince gerçek durumu özetle: görsel üretildi mi, 5 başlık, açıklama/etiketler, pinned yorum, bekleyen kontroller. Video yüklemesi OTOMATIK YAPMA; dosyalar hazır bırakılır.`;

const TEXT_FILES = {
  metadata: 'metadata.md',
  titles: 'titles.md',
  description: 'description.txt',
  tags: 'tags.txt',
  chapters: 'chapters.txt',
  pinnedComment: 'pinned-comment.txt',
  checklist: 'checklist.md',
};
const IMAGE_FILES = ['thumbnail.png', 'thumbnail.jpg', 'thumbnail.jpeg', 'thumbnail.webp'];

export function readPublishing(workspace) {
  const dir = path.join(workspace, 'publishing');
  if (!fs.existsSync(dir)) return { exists: false, thumbnail: null, youtube: null, text: {}, files: [] };
  const files = [];
  const walk = (d, prefix = '') => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const rel = path.join(prefix, e.name);
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, rel);
      else if (fs.statSync(full).size) files.push({ path: path.join('publishing', rel), size: fs.statSync(full).size });
    }
  };
  walk(dir);

  const text = {};
  for (const [key, name] of Object.entries(TEXT_FILES)) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) text[key] = fs.readFileSync(file, 'utf8');
  }
  let youtube = null;
  try { youtube = JSON.parse(fs.readFileSync(path.join(dir, 'youtube.json'), 'utf8')); }
  catch { /* eksik veya bozuk — UI'da ham metin görünür */ }
  let thumbnail = null;
  for (const name of IMAGE_FILES) {
    const file = path.join(dir, name);
    if (fs.existsSync(file) && fs.statSync(file).size > 1000) {
      thumbnail = { path: path.join('publishing', name), size: fs.statSync(file).size };
      break;
    }
  }
  return { exists: files.length > 0, thumbnail, youtube, text, files };
}

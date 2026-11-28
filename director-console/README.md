# Director Console

`stickman-video-director` reponunun üretim pipeline'ını **bozmadan** üstüne eklenen yerel arayüz + job runner. Tüm stiller, referanslar, kalite kapıları ve autopilot komutları fork'ta kalır; konsol sadece iş açar, OpenCode'u çalıştırır ve çıktıyı tarayıcıda gösterir.

## Başlatma

```bash
node director-console/server.mjs
# http://127.0.0.1:4310
```

Port değiştirmek için: `DIRECTOR_PORT=4311 node director-console/server.mjs`.

### API anahtarları

- **OpenCode:** konsol CLI'yi kullanır; ayrı anahtar kutusu yoktur. `opencode auth list` çıktısında oturum `stored` ise bağlıdır. Yeni makinede `opencode auth login` yeterli. Başka provider kullanacaksanız `OPENCODE_API_KEY` ortam değişkenini verebilirsiniz.
- **Speechify:** `director-console/.env` dosyasına `SPEECHIFY_API_KEYS=...` yazın (`.env.example` Şablonu). Birden fazla anahtar virgülle ayrılabilir; kota dolan anahtar otomatik olarak devre dışı kalıp sıradakine geçilir. İsterseniz `DIRECTOR_ENV_FILE=../askumo-studio2/.env` ile Askumo'nun mevcut .env dosyasını doğrudan kullanabilirsiniz. `.env` asla git'e girmez ve tarayıcıya gönderilmez.

Gereksinimler: Node 20+, `opencode` CLI, `ffmpeg`/`ffprobe`, `zip`. Kurulum hazırlığı için:

```bash
cd skills/directing-stickman-videos && npm ci && node scripts/autopilot.mjs doctor
```

## Akış

1. Tarayıcıdan tek cümlelik fikir girilir. **Konu & senaryo üret** sadece metin taslağı üretir; **Tümünü üret** ise tek tıkla konu → senaryo → storyboard → Speechify sesleri → timeline → Director işi → önizleme → tam render → Publishing Kit zincirini başlatır. "Önizlemeyi otomatik onayla" kutusu açıksa (varsayılan) ara onay adımı da otomatik geçilir; kapalıysa önizleme sonrası tek tıkla onay gerekir. (Askumo/HypeStudio'ya gerek yok; istersen metni elle de yazabilir/yapıştırabilirsin.)
2. Başlık, stil, model, kalite (Taslak/Hızlı/Final), mod (Code/Model), dil, oran seçilir. Hızlı mod 720p, 3 saniyelik çekimler, erken önizleme ve sınırlı onarım hedefler. Survival Thriller için OpenCode yerine deterministik sahne şablonları kullanılır; model çağrısı olmadan programatik animasyon, kamera açıları, altyazı ve render üretilir. Süre 30 sn – 30 dk arası slider + hazır değerlerle ayarlanır. Dil ve tür dropdown'dan seçilir; "Diğer (özel)…" ile serbest giriş de mümkün.
3. Senaryo + storyboard + isteğe bağlı Speechify ses dosyaları yüklenir.
3. Konsol `director-console/jobs/<id>/` klasöründe paketi kurar:
   - `skill` → repo içindeki `skills/directing-stickman-videos` (sembolik bağlantı)
   - `input/` (brief, script, storyboard, voice), `DIRECTOR_PROMPT.txt`, `DIRECTOR.md`, `MODEL.txt`
4. `opencode run --auto --model <model> "$(cat DIRECTOR_PROMPT.txt)"` arka planda başlar; çıktı `log.txt`'e yazılır.
5. Önizleme çıkınca iş "Onay bekliyor" durumuna geçer. Tarayıcıdan **Önizlemeyi onayla · tam render** denir; aynı oturum `--continue` ile devam eder.
6. Tam film çıkınca video oynatıcıda izlenir, `REVIEW.md` ve tüm dosyalar indirilebilir. Formdaki **"Publishing Kit'i otomatik üret"** seçiliyse final render'ın ardından aynı oturuma kit talimatı gönderilir; değilse **Thumbnail & Publishing Kit** düğmesiyle elle başlatılır.
7. Her işin yazı içerikleri `content.json` dosyasına kaydedilir: başlık, senaryo, storyboard, seri notları, brief, ses zaman çizelgesi, YouTube başlıkları/açıklama/etiketler/bölümler/sabit yorum/kontrol listesi. Video dosyalarını indirip ayrı saklayabilirsiniz; metin kaydı iş klasöründe ve ZIP'te durur. `GET /api/jobs/:id/content` ile JSON olarak da okunabilir.
8. Kit çıktısı `publishing/` altında: `thumbnail.png` (1280×720), `youtube.json` (başlık, 5 başlık adayı, açıklama, etiketler, doğrulanmış bölümler, sabit yorum, kontrol listesi), `metadata.md` ve kopyalanabilir düz metin dosyaları. Konsol sağ panelde kapak görselini gösterir; başlık/açıklama/etiketler için kopyala düğmeleri ve dosya indirme bağlantıları sunar. YouTube'a otomatik yükleme yapılmaz; dosyalar yüklemeye hazır bırakılır.

## API

| Method | Route | Açıklama |
| --- | --- | --- |
| GET | `/api/config` | Stiller, modeller, kalite seçenekleri, doctor durumu |
| POST | `/api/compose` | Fikirden konu + senaryo + storyboard taslağı üret |
| GET | `/api/compose/:id` | Taslak durumu ve üretilen metinler |
| GET | `/api/tts/voices?language=tr&model=simba-3.5` | Speechify ses listesi (Creator Studio gibi dil filtreli, sayfalı) |
| POST | `/api/automate` | Tek fikirle tüm zinciri başlat (senaryo + ses + film) |
| GET | `/api/automate/:id` | Otomasyon ilerlemesi ve iş kimliği |
| GET | `/api/jobs` | İş listesi |
| POST | `/api/jobs` | Yeni iş (voice dosyaları base64) |
| GET | `/api/jobs/:id` | İş detayı + çıktı listesi |
| GET | `/api/jobs/:id/logs?tail=160` | Log satırları |
| GET | `/api/jobs/:id/file?path=...` | Dosya (Range/stream destekli) |
| GET | `/api/jobs/:id/zip` | Tüm paket ZIP |
| POST | `/api/jobs/:id/start` | Başlat / devam et |
| POST | `/api/jobs/:id/approve` | Önizleme onayı + tam render talimatı |
| POST | `/api/jobs/:id/publishing` | Thumbnail & Publishing Kit talimatı |
| POST | `/api/jobs/:id/instruction` | Serbest agent talimatı (`{text}`) |
| POST | `/api/jobs/:id/stop` | Üretimi durdur |
| POST | `/api/jobs/:id/delete` | İşi sil |
| POST | `/api/jobs/:id/reveal` | Klasörü Finder/Explorer'da aç |

## Docker / Coolify

Fork kökünde `Dockerfile`, `.dockerignore` ve `docker-compose.yml` var.

```bash
# .env dosyasında OPENCODE_API_KEY ve SPEECHIFY_API_KEYS tanımlı olsun
docker compose up -d --build
# http://sunucu:4310
```

- Görüntü Node 22 + ffmpeg/ffprobe + zip + fontlar + OpenCode CLI + skill'in `npm ci` çıktısını içerir.
- Coolify'da **Docker Compose** tipi uygulama seçip depoyu gösterin; `OPENCODE_API_KEY` ve `SPEECHIFY_API_KEYS` değerlerini Coolify ortam değişkenleri olarak girin (compose dosyasına anahtar yazmayın).
- İşler, taslaklar ve OpenCode oturumları isimli volume'larda saklanır; container yeniden başlasa da kaybolmaz.
- `--standalone` her iş için özel OpenCode sunucusu açtığından çalışma dizini doğru olur; API anahtarları bu sürece ortam değişkeni olarak geçer.

## Notlar

- Model Engine seçilirse ajan önce sahne promptlarını teslim eder; ücretli üretim için arayüzde ayrı onay kutusu vardır.
- Speechify sesleri varsa Kokoro'ya geçiş yönergesi pakete yazılmaz; ajan mevcut sesleri kullanır.
- Sunucu yeniden başlarsa yarım kalmış işler `interrupted` olarak işaretlenir; `--continue` ile kaldığı yerden devam edilebilir.
- Proje kurulumu varsayılan 15 dakikayı geçerse konsol mevcut dosyalarla önizleme odaklı kurtarma başlatır. `DIRECTOR_BUILDING_TIMEOUT_MS` ile değiştirilebilir; `0` devre dışı bırakır.
- `jobs/` klasörü çalışma verisidir; repoya eklenmez.

const $ = (sel) => document.querySelector(sel);
const state = {
  config: null,
  jobs: [],
  selectedId: null,
  quality: 'final',
  mode: 'code',
  voiceFiles: [],
  videoChoice: 'film',
  renderedId: null,
  videoSrc: '',
  pollTimer: null,
  duration: 120,
  voices: [],
  publishCache: null,
  getLanguage: () => 'tr',
  getGenre: () => 'survival-sim',
  syncSelects: () => {},
};

const STATUS = {
  queued: ['Hazır', 'badge-muted'],
  running: ['Üretiyor', 'badge-warn'],
  'awaiting-approval': ['Onay bekliyor', 'badge-warn'],
  done: ['Tamamlandı', 'badge-good'],
  error: ['Hata', 'badge-bad'],
  stopped: ['Durduruldu', 'badge-muted'],
  interrupted: ['Yarıda kaldı', 'badge-warn'],
};
const STAGES = ['new', 'building', 'preview', 'rendering', 'finished'];
const STAGE_LABEL = {
  new: 'Başlatılıyor', building: 'Proje kuruluyor', preview: 'Önizleme',
  rendering: 'Tam render', finished: 'Bitti',
};

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function fmtDuration(sec) {
  const n = Number(sec) || 0;
  return n < 60 ? `${n} sn` : `${Math.round((n / 60) * 10) / 10} dk`;
}
function fmtSize(bytes) {
  if (!bytes) return '0 B';
  return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}
function fmtTime(ms) {
  if (!ms) return '—';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} sn`;
  if (s < 3600) return `${Math.floor(s / 60)} dk ${s % 60} sn`;
  return `${Math.floor(s / 3600)} sa ${Math.floor((s % 3600) / 60)} dk`;
}
function badge(status) {
  const [label, cls] = STATUS[status] || [status, 'badge-muted'];
  return `<span class="badge ${cls}">${label}</span>`;
}
function fileUrl(jobId, rel) {
  return `/api/jobs/${jobId}/file?path=${encodeURIComponent(rel)}`;
}

function updateBadges(config) {
  const d = $('#doctorBadge');
  if (!d) return;
  d.textContent = config.doctor?.ok ? 'Kurulum hazır ✓' : 'Kurulum kontrolü başarısız';
  d.className = `badge ${config.doctor?.ok ? 'badge-good' : 'badge-bad'}`;
  d.title = config.doctor?.detail || '';
  const a = $('#authBadge');
  a.textContent = config.opencodeAuth?.connected ? 'OpenCode bağlı ✓' : 'OpenCode girişi yok';
  a.className = `badge ${config.opencodeAuth?.connected ? 'badge-good' : 'badge-bad'}`;
  a.title = config.opencodeAuth?.detail || '';
  const t = $('#ttsBadge');
  t.textContent = config.speechify?.configured ? `Speechify · ${config.speechify.keys} anahtar` : 'Speechify anahtarı yok';
  t.className = `badge ${config.speechify?.configured ? 'badge-good' : 'badge-warn'}`;
  t.title = config.speechify?.configured ? `Model: ${config.speechify.model}` : 'director-console/.env içine SPEECHIFY_API_KEYS yazın';
}

function populate() {
  const config = state.config;
  const { styles, models, defaultModel, doctor } = config;
  const groups = { A: 'A · Model Engine stilleri', B: 'B · Code Engine stilleri' };
  const byGroup = { A: [], B: [] };
  styles.forEach((s) => byGroup[s.group].push(s));
  const sel = $('#f-style');
  sel.innerHTML = Object.entries(groups).map(([g, label]) =>
    `<optgroup label="${label}">${byGroup[g].map((s) =>
      `<option value="${s.id}"${s.id === 'survival-thriller' ? ' selected' : ''}>${s.label}</option>`).join('')}</optgroup>`
  ).join('');

  $('#f-model').innerHTML = models.map((m) =>
    `<option value="${m.id}"${m.id === defaultModel ? ' selected' : ''} title="${escapeHtml(m.note)}">${m.label}${m.tier === 'draft' ? ' · ücretsiz' : ''}</option>`
  ).join('');

  updateBadges(config);
  const draftFirst = models.find((m) => m.tier === 'draft') || models[0];
  $('#f-composeModel').innerHTML = models.map((m) =>
    `<option value="${m.id}"${m.id === draftFirst.id ? ' selected' : ''} title="${escapeHtml(m.note)}">${m.label}</option>`
  ).join('');
  $('#f-ttsModel').value = config.speechify?.model || 'simba-3.5';
  renderVoices();

  $('#portLabel').textContent = location.port || '80';
}

function voiceLocale(locale) { return String(locale || '').toLowerCase().slice(0, 2); }

async function loadVoices() {
  const lang = state.getLanguage();
  const model = $('#f-ttsModel').value || 'simba-3.5';
  try {
    const res = await api(`/api/tts/voices?language=${encodeURIComponent(lang)}&model=${encodeURIComponent(model)}`);
    state.voices = res.voices || [];
  } catch { state.voices = []; }
  renderVoices();
}

function renderVoices() {
  const select = $('#f-voiceSelect');
  if (!select) return;
  const lang = String(state.getLanguage() || 'tr').toLowerCase().slice(0, 2);
  const matching = state.voices.filter((v) => !v.locale || voiceLocale(v.locale) === lang);
  const pool = matching.length ? matching : state.voices;
  const current = select.value;
  const preferred = state.config?.speechify?.defaultVoice || 'yusuf';
  const chosen = pool.some((v) => v.id === current) ? current
    : pool.some((v) => v.id === preferred) ? preferred : (pool[0]?.id || '');
  select.innerHTML = pool.map((v) =>
    `<option value="${escapeHtml(v.id)}">${escapeHtml(v.label || v.id)} · ${escapeHtml(v.locale || '—')}</option>`
  ).join('');
  if (chosen) select.value = chosen;
  const hint = $('#voiceHint');
  if (hint) hint.textContent = `${lang.toUpperCase()} için ${pool.length} ses — konuşma dilini değiştirince liste yenilenir.`;
}

async function previewVoice() {
  const btn = $('#voicePreviewBtn');
  const voice = $('#f-voiceSelect').value;
  if (!voice || btn.disabled) return;
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const res = await api('/api/tts/preview', {
      method: 'POST',
      body: JSON.stringify({
        voice,
        model: $('#f-ttsModel').value,
        language: state.getLanguage(),
        text: 'Merhaba, bu sesin kısa bir önizlemesidir. Birkaç saniye sonra devam edeceğiz.',
      }),
    });
    await new Audio(`data:audio/mpeg;base64,${res.audio}`).play();
  } catch (err) { alert(err.message); }
  finally { btn.disabled = false; btn.textContent = '▶ Dinle'; }
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const qualityLabel = (quality) => ({ final: 'Final', fast: 'Eski Hızlı', draft: 'Taslak' }[quality] || quality);

function bindCustomSelect(selectSel, inputSel, fallback) {
  const sel = $(selectSel);
  const input = $(inputSel);
  const sync = () => {
    const custom = sel.value === '__custom__';
    input.hidden = !custom;
    if (!custom) input.value = '';
  };
  sel.addEventListener('change', sync);
  sync();
  return () => (sel.value === '__custom__' ? input.value.trim() || fallback : sel.value);
}

function setupForm() {
  state.getLanguage = bindCustomSelect('#f-language', '#f-languageCustom', 'tr');
  state.getGenre = bindCustomSelect('#f-genre', '#f-genreCustom', 'story');
  state.syncSelects = () => {
    $('#f-language').dispatchEvent(new Event('change'));
    $('#f-genre').dispatchEvent(new Event('change'));
    loadVoices();
  };
  $('#f-language').addEventListener('change', loadVoices);
  $('#f-languageCustom').addEventListener('input', loadVoices);
  $('#f-ttsModel').addEventListener('change', loadVoices);
  $('#voicePreviewBtn').addEventListener('click', previewVoice);

  $('#qualityGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg');
    if (!btn) return;
    state.quality = btn.dataset.value;
    [...$('#qualityGroup').children].forEach((b) => b.classList.toggle('active', b === btn));
  });
  $('#modeGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg');
    if (!btn) return;
    state.mode = btn.dataset.value;
    [...$('#modeGroup').children].forEach((b) => b.classList.toggle('active', b === btn));
    $('#paidCheck').hidden = state.mode !== 'model';
    $('#modeHint').textContent = state.mode === 'model'
      ? 'Model modu ücretli olabilir: önce promptlar teslim edilir, üretim için ayrı onay gerekir.'
      : 'Kod modu: görsel/video modeli kredisi gerekmez.';
  });

  const dz = $('#dropzone');
  dz.addEventListener('click', () => $('#f-voice').click());
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault(); dz.classList.remove('drag');
    addVoices(e.dataTransfer.files);
  });
  $('#f-voice').addEventListener('change', (e) => addVoices(e.target.files));

  $('#jobForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#submitBtn');
    const msg = $('#formMsg');
    btn.disabled = true; msg.className = 'form-msg'; msg.textContent = 'Paket hazırlanıyor…';
    const fd = new FormData(e.target);
    const ideaBefore = $('#f-idea').value;
    const composeModelBefore = $('#f-composeModel').value;
    const voiceBefore = $('#f-voiceSelect').value;
    const ttsBefore = $('#f-ttsModel').value;
    const ratioBefore = fd.get('ratio');
    const payload = Object.fromEntries(fd.entries());
    payload.quality = state.quality;
    payload.mode = state.mode;
    payload.duration = state.duration;
    payload.language = state.getLanguage();
    payload.genre = state.getGenre();
    payload.voiceFiles = state.voiceFiles;
    payload.paidApproved = !!fd.get('paidApproved');
    payload.autoPublish = !!fd.get('autoPublish');
    try {
      const { job } = await api('/api/jobs', { method: 'POST', body: JSON.stringify(payload) });
      state.selectedId = job.id;
      state.videoChoice = 'film';
      state.videoSrc = '';
      msg.className = 'form-msg ok';
      msg.textContent = `${job.id} oluşturuldu, üretim başlatılıyor…`;
      e.target.reset();
      state.syncSelects();
      $('#f-idea').value = ideaBefore;
      $('#f-composeModel').value = composeModelBefore;
      $('#f-voiceSelect').value = voiceBefore;
      $('#f-ttsModel').value = ttsBefore;
      $('select[name=ratio]').value = ratioBefore;
      state.setDuration(state.duration);
      $('#composeMsg').style.color = '';
      state.voiceFiles = []; $('#voiceList').innerHTML = '';
      await api(`/api/jobs/${job.id}/start`, { method: 'POST', body: '{}' });
      await refresh();
    } catch (err) {
      msg.className = 'form-msg error';
      msg.textContent = err.message;
    } finally { btn.disabled = false; }
  });

  const range = $('#f-durationRange');
  const setDuration = (sec) => {
    state.duration = Math.min(1800, Math.max(30, Number(sec) || 120));
    range.value = state.duration;
    range.style.setProperty('--fill', `${((state.duration - 30) / 1770) * 100}%`);
    $('#durationLabel').textContent = fmtDuration(state.duration);
    [...$('#durPresets').children].forEach((b) => b.classList.toggle('on', Number(b.dataset.sec) === state.duration));
  };
  range.addEventListener('input', (e) => setDuration(e.target.value));
  $('#durPresets').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sec]');
    if (b) setDuration(b.dataset.sec);
  });
  state.setDuration = setDuration;
  setDuration(120);

  $('#composeBtn').addEventListener('click', composeScript);
  $('#automateBtn').addEventListener('click', automateAll);

  $('#refreshBtn').addEventListener('click', refresh);
  document.addEventListener('click', handleDetailClick);
}

async function composeScript() {
  const idea = $('#f-idea').value.trim();
  const msg = $('#composeMsg');
  const btn = $('#composeBtn');
  if (!idea) { msg.className = 'hint'; msg.textContent = 'Önce bir fikir yazın.'; return; }
  btn.disabled = true;
  msg.className = 'hint';
  msg.textContent = 'Model konu, senaryo ve storyboard yazıyor…';
  try {
    const fd = new FormData($('#jobForm'));
    const { compose } = await api('/api/compose', {
      method: 'POST',
      body: JSON.stringify({
        idea,
        language: state.getLanguage(),
        genre: state.getGenre(),
        duration: state.duration,
        ratio: fd.get('ratio') || '16:9',
        style: fd.get('style') || 'survival-thriller',
        model: $('#f-composeModel').value,
      }),
    });
    let elapsed = 0;
    while (true) {
      await delay(2000);
      elapsed += 2;
      const { compose: current } = await api(`/api/compose/${compose.id}`);
      if (current.status === 'done') {
        $('textarea[name=script]').value = current.script || '';
        $('textarea[name=storyboard]').value = current.storyboard || '';
        const title = (current.konu || '').split('\n').map((l) => l.trim()).find(Boolean) || idea.slice(0, 80);
        $('#f-title').value = title.replace(/^#+\s*/, '');
        msg.className = 'hint';
        msg.style.color = 'var(--green)';
        msg.textContent = `Hazır ✓ (${elapsed} sn) — alanları düzenleyip üretimi başlatabilirsiniz.`;
        return;
      }
      if (current.status === 'error') {
        msg.className = 'hint';
        msg.style.color = 'var(--red)';
        msg.textContent = `Üretilemedi: ${current.error || 'bilinmeyen hata'}`;
        return;
      }
      msg.textContent = `Yazılıyor… ${elapsed} sn`;
    }
  } catch (err) {
    msg.className = 'hint';
    msg.style.color = 'var(--red)';
    msg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

async function automateAll() {
  const idea = $('#f-idea').value.trim();
  const msg = $('#autoMsg');
  const btn = $('#automateBtn');
  if (!idea) { msg.textContent = 'Önce bir fikir yazın.'; return; }
  btn.disabled = true;
  msg.style.color = '';
  msg.textContent = 'Başlatılıyor…';
  const stepLabel = { compose: 'Konu ve senaryo yazılıyor', voice: 'Speechify sesleri üretiliyor', job: 'Director işi kuruluyor', 'awaiting-preview': 'Önizleme bekleniyor, otomatik onaylanacak', done: 'Tamamlandı' };
  try {
    const fd = new FormData($('#jobForm'));
    const { run } = await api('/api/automate', {
      method: 'POST',
      body: JSON.stringify({
        idea,
        language: state.getLanguage(),
        genre: state.getGenre(),
        duration: state.duration,
        ratio: fd.get('ratio') || '16:9',
        style: fd.get('style') || 'survival-thriller',
        mode: state.mode,
        quality: state.quality,
        autoPublish: !!fd.get('autoPublish'),
        autoApprove: !!fd.get('autoApprove'),
        model: $('#f-model').value,
        composeModel: $('#f-composeModel').value,
        voice: $('#f-voiceSelect').value,
        ttsModel: $('#f-ttsModel').value,
      }),
    });
    let ticks = 0;
    while (true) {
      await delay(2000);
      ticks += 2;
      const { run: current } = await api(`/api/automate/${run.id}`);
      msg.textContent = `${stepLabel[current.step] || current.step} · ${current.progress}% · ${ticks} sn`
        + (current.voiceCount ? ` · ${current.voiceCount} ses / ${fmtDuration(current.totalSeconds)}` : '');
      if (current.status === 'done') {
        msg.style.color = 'var(--green)';
        msg.textContent = `Tüm akış başlatıldı ✓ ${current.voiceCount} ses, ${fmtDuration(current.totalSeconds)}, iş: ${current.jobId}`;
        state.selectedId = current.jobId;
        state.videoSrc = '';
        state.videoChoice = 'film';
        await refresh();
        return;
      }
      if (current.status === 'error') {
        msg.style.color = 'var(--red)';
        msg.textContent = `Otomasyon hatası: ${current.error || 'bilinmeyen'}`;
        return;
      }
    }
  } catch (err) {
    msg.style.color = 'var(--red)';
    msg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

function addVoices(files) {
  [...files].forEach((f) => {
    const reader = new FileReader();
    reader.onload = () => {
      state.voiceFiles.push({ name: f.name, data: String(reader.result).split(',')[1] });
      renderVoiceFiles();
    };
    reader.readAsDataURL(f);
  });
}
function renderVoiceFiles() {
  $('#voiceList').innerHTML = state.voiceFiles.map((f) =>
    `<li>${f.name} · ${fmtSize(Math.round(f.data.length * 0.75))}</li>`).join('');
}

function renderJobs() {
  const list = $('#jobList');
  if (!state.jobs.length) { list.innerHTML = '<div class="empty">Henüz iş yok. Soldan bir üretim başlat.</div>'; return; }
  list.innerHTML = state.jobs.map((j) => `
    <div class="job-card${j.id === state.selectedId ? ' selected' : ''}" data-job="${j.id}">
      <div>
        <h3>${escapeHtml(j.title)}</h3>
        <div class="meta">${escapeHtml(j.style)} · ${qualityLabel(j.quality)} · ${j.model.split('/').pop()}</div>
      </div>
      <div class="right">${badge(j.status)}<div class="time">${STAGE_LABEL[j.stage] || j.stage}</div></div>
      <div class="time">${fmtTime(Date.now() - new Date(j.createdAt).getTime())}</div>
    </div>`).join('');
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function stepsHtml(stage) {
  const idx = Math.max(0, STAGES.indexOf(stage));
  return `<div class="steps">${STAGES.map((s, i) =>
    `<div class="step ${i < idx ? 'done' : i === idx ? 'on' : ''}" title="${STAGE_LABEL[s]}"></div>`).join('')}</div>`;
}

function videoRel(job) {
  const finals = ['film/video.mp4', 'film-project/output/film.mp4'];
  const previews = ['film-project/output/preview.mp4', 'film/video_preview.mp4'];
  const pool = state.videoChoice === 'preview' ? [...previews, ...finals] : [...finals, ...previews];
  return pool.find((p) => job.outputs.some((o) => o.path === p)) || null;
}

function renderDetail(job) {
  state.renderedId = job.id;
  $('#detailPanel').innerHTML = `
    <div class="detail">
      <div class="detail-head">
        <div>
          <h2>${escapeHtml(job.title)}</h2>
          <div class="chips" id="dChips"></div>
        </div>
        <div class="time" id="dTime"></div>
      </div>
      <div class="detail-body">
        <div style="min-width:0">
          <div id="dSteps"></div>
          <div class="video-box" id="dVideoBox">
            <video id="dVideo" controls playsinline preload="metadata"></video>
            <div class="video-bar" id="dVideoBar"></div>
          </div>
          <div class="stats" id="dStats"></div>
          <div class="actions" id="dActions"></div>
          <div class="instruction">
            <input id="dInstruction" placeholder="Agente ek talimat gönder (ör. sahneyi biraz daha karanlık yap)">
            <button data-act="instruction">Gönder</button>
          </div>
          <div class="section-title">Üretim logu</div>
          <pre class="log" id="dLogs"></pre>
        </div>
        <div>
          <div class="section-title">Çıktılar</div>
          <div class="out-list" id="dOutputs"></div>
          <div class="section-title">Paket</div>
          <div class="actions" style="margin-top:0">
            <a class="badge badge-warn" style="text-decoration:none" href="/api/jobs/${job.id}/zip">Tüm paketi ZIP indir</a>
            <button class="small" data-act="open">Klasörü aç</button>
          </div>
          <div id="dPublishing"></div>
        </div>
      </div>
    </div>`;
}

function updateDetail(job) {
  if (state.renderedId !== job.id) renderDetail(job);
  const chips = $('#dChips');
  chips.innerHTML = [
    badge(job.status),
    `<span class="badge">${escapeHtml(job.style)}</span>`,
    `<span class="badge">${qualityLabel(job.quality)}</span>`,
    `<span class="badge">${job.ratio}</span>`,
    `<span class="badge">${job.mode === 'code' ? 'Code Engine' : 'Model Engine'}</span>`,
    `<span class="badge">${escapeHtml(job.model.split('/').pop())}</span>`,
    job.running ? '<span class="badge badge-good">● canlı</span>' : '',
  ].join('');
  $('#dTime').textContent = `Başlangıç: ${new Date(job.createdAt).toLocaleString('tr-TR')}`;
  $('#dSteps').innerHTML = stepsHtml(job.stage);
  if (job.error) chips.innerHTML += `<span class="badge badge-bad">${escapeHtml(job.error)}</span>`;
  if (job.quality === 'fast') chips.innerHTML += '<span class="badge badge-bad">Hızlı mod kaldırıldı</span>';

  const rel = videoRel(job);
  const video = $('#dVideo');
  if (rel) {
    const src = `${fileUrl(job.id, rel)}&v=${encodeURIComponent(job.updatedAt || job.finishedAt || job.createdAt || '')}`;
    if (state.videoSrc !== src) {
      state.videoSrc = src;
      video.src = src;
      video.load();
    }
    $('#dVideoBox').style.display = '';
    const isFinal = rel.includes('film.mp4') && !rel.includes('preview');
    $('#dVideoBar').innerHTML = `<span>${isFinal ? 'Tam film' : 'Önizleme'} · ${escapeHtml(rel)}</span>
      <div class="actions" style="margin:0">
        <button class="small ${isFinal ? 'accent' : ''}" data-act="video" data-value="film">Tam film</button>
        <button class="small ${!isFinal ? 'accent' : ''}" data-act="video" data-value="preview">Önizleme</button>
      </div>`;
  } else {
    $('#dVideoBox').style.display = 'none';
    state.videoSrc = '';
  }

  $('#dStats').innerHTML = `
    <div class="stat"><b>${job.progress}%</b><small>${STAGE_LABEL[job.stage] || job.stage}</small></div>
    <div class="stat"><b>${fmtTime(Date.now() - new Date(job.createdAt).getTime())}</b><small>geçen süre</small></div>
    <div class="stat"><b>${job.outputs.length}</b><small>çıktı dosyası</small></div>`;

  const running = job.running;
  const legacyFast = job.quality === 'fast';
  $('#dActions').innerHTML = `
    <button class="accent" data-act="approve" ${running || legacyFast || job.stage !== 'preview' ? 'disabled' : ''}>Önizlemeyi onayla · tam render</button>
    <button data-act="publishing" ${running || legacyFast || job.status !== 'done' ? 'disabled' : ''}>Thumbnail & Publishing Kit</button>
    <button data-act="start" ${running || legacyFast ? 'disabled' : ''}>${job.lastInstruction ? 'Devam et' : 'Başlat'}</button>
    <button data-act="stop" class="danger" ${!running ? 'disabled' : ''}>Durdur</button>
    <button data-act="delete" class="danger" ${running ? 'disabled' : ''}>Sil</button>`;

  $('#dOutputs').innerHTML = job.outputs.length
    ? job.outputs.map((o) => `<div class="out"><span>${escapeHtml(o.path)}</span><span><span class="size">${fmtSize(o.size)}</span> <a href="${fileUrl(job.id, o.path)}" download>indir</a></span></div>`).join('')
    : '<div class="empty" style="padding:12px">Çıktı henüz yok.</div>';
  updatePublishing(job.id);
}

function titlesFromText(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.replace(/^\s*\d+[.)]\s*/, '').replace(/^[-*]\s*/, '').trim())
    .filter((l) => l.length > 8 && l.length < 160).slice(0, 5);
}

async function updatePublishing(id) {
  const el = $('#dPublishing');
  if (!el) return;
  let kit;
  try { kit = await api(`/api/jobs/${id}/publishing`); }
  catch { return; }
  const hash = JSON.stringify({ files: (kit.files || []).map((f) => f.path + f.size), youtube: kit.youtube });
  if (state.publishCache && state.publishCache.id === id && state.publishCache.hash === hash) return;
  state.publishCache = { id, hash };

  if (!kit.exists) {
    el.innerHTML = `<div class="section-title">Publishing Kit</div>
      <div class="empty" style="padding:14px">Henüz yok. Final video sonrası otomatik üretilecek veya sağdaki düğmeyle başlatılır.</div>`;
    return;
  }
  const y = kit.youtube || {};
  const titles = (y.titles && y.titles.length ? y.titles : titlesFromText(kit.text.titles));
  const description = y.description || kit.text.description || '';
  const tags = Array.isArray(y.tags) ? y.tags.join(', ') : (kit.text.tags || '');
  const chapters = Array.isArray(y.chapters)
    ? y.chapters.map((c) => `${c.time || ''} ${c.label || ''}`.trim()).join('\n')
    : (kit.text.chapters || '');
  const pinned = y.pinned_comment || kit.text.pinnedComment || '';
  const checklist = Array.isArray(y.checklist)
    ? y.checklist.map((c) => `${c.status === 'checked' ? '✓' : c.status === 'pending' ? '…' : '–'} ${c.item || ''}`).join('\n')
    : (kit.text.checklist || '');

  const kitFile = (name) => fileUrl(id, `publishing/${name}`);
  const row = (key, label, value, multiline = false) => value ? `
    <div class="kit-row">
      <div class="kit-label">${label} <button class="kit-copy" data-act="copy" data-key="${key}" title="Kopyala">⧉</button></div>
      <div class="kit-value" id="kit-${key}"${multiline ? ' data-multiline="1"' : ''}>${escapeHtml(value)}</div>
    </div>` : '';

  el.innerHTML = `<div class="section-title">Publishing Kit · YouTube'a hazır</div>
    <div class="kit">
      ${kit.thumbnail
        ? `<img class="kit-thumb" src="${fileUrl(id, kit.thumbnail.path)}" alt="High-CTR thumbnail">`
        : '<div class="kit-missing">Thumbnail üretilemedi/engellendi — metin paketi hazır.</div>'}
      ${row('title', 'Başlık', y.title || titles[0] || '')}
      ${titles.length > 1 ? `<div class="kit-row"><div class="kit-label">Diğer başlıklar</div><div class="kit-value" data-multiline="1">${titles.slice(1).map((t, i) => `${i + 2}. ${escapeHtml(t)}`).join('\n')}</div></div>` : ''}
      ${row('description', 'Açıklama', description, true)}
      ${row('tags', 'Etiketler', tags, true)}
      ${row('chapters', 'Bölümler', chapters, true)}
      ${row('pinned', 'Sabit yorum', pinned, true)}
      ${row('checklist', 'Yayın öncesi kontrol', checklist, true)}
      <div class="actions" style="margin-top:10px">
        ${kit.thumbnail ? `<a class="badge badge-good" style="text-decoration:none" href="${kitFile(kit.thumbnail.path.split('/').pop())}" download>Thumbnail indir</a>` : ''}
        <a class="badge" style="text-decoration:none" href="${kitFile('youtube.json')}" download>youtube.json</a>
        <a class="badge" style="text-decoration:none" href="${kitFile('metadata.md')}" download>metadata.md</a>
        <a class="badge" style="text-decoration:none" href="${fileUrl(id, 'content.json')}" download>content.json</a>
      </div>
    </div>`;
}

async function updateLogs(id) {
  const el = $('#dLogs');
  if (!el) return;
  const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 40;
  try {
    const { lines } = await api(`/api/jobs/${id}/logs?tail=160`);
    el.textContent = lines.join('\n') || '(log boş)';
    if (nearBottom) el.scrollTop = el.scrollHeight;
  } catch {}
}

async function handleDetailClick(e) {
  const card = e.target.closest('[data-job]');
  if (card) {
    state.selectedId = card.dataset.job;
    state.videoSrc = '';
    state.videoChoice = 'film';
    await refresh();
    return;
  }
  const btn = e.target.closest('[data-act]');
  if (!btn || !state.selectedId) return;
  const id = state.selectedId;
  const act = btn.dataset.act;
  try {
    if (act === 'copy') {
      const source = document.getElementById(`kit-${btn.dataset.key}`);
      if (source) {
        await navigator.clipboard.writeText(source.textContent.trim());
        btn.textContent = '✓';
        setTimeout(() => { btn.textContent = '⧉'; }, 1500);
      }
    } else if (act === 'video') {
      state.videoChoice = btn.dataset.value;
      state.videoSrc = '';
      const job = state.jobs.find((j) => j.id === id);
      if (job) updateDetail(job);
    } else if (act === 'open') {
      await api(`/api/jobs/${id}/reveal`, { method: 'POST', body: '{}' }).catch(() => {});
    } else {
      const body = act === 'instruction' ? { text: $('#dInstruction').value } : {};
      if (act === 'instruction' && !body.text.trim()) return;
      await api(`/api/jobs/${id}/${act}`, { method: 'POST', body: JSON.stringify(body) });
      await refresh();
    }
  } catch (err) { alert(err.message); }
}

async function refresh() {
  try {
    if (!state.lastBadgeRefresh || Date.now() - state.lastBadgeRefresh > 15_000) {
      state.lastBadgeRefresh = Date.now();
      api('/api/config').then(updateBadges).catch(() => {});
    }
    const { jobs } = await api('/api/jobs');
    state.jobs = jobs;
    if (!jobs.some((j) => j.id === state.selectedId)) state.selectedId = jobs[0]?.id || null;
    renderJobs();
    const job = jobs.find((j) => j.id === state.selectedId);
    if (job) { updateDetail(job); await updateLogs(job.id); }
    else $('#detailPanel').innerHTML = '<div class="empty detail-empty">Bir iş seçtiğinde üretim durumu, video ve loglar burada görünür.</div>';
  } catch (err) {
    console.error(err);
  }
}

(async function init() {
  try {
    state.config = await api('/api/config');
    populate();
    setupForm();
    await loadVoices();
    await refresh();
    state.pollTimer = setInterval(refresh, 3000);
  } catch (err) {
    document.body.innerHTML = `<div class="empty" style="padding:60px">Konsol başlatılamadı: ${escapeHtml(err.message)}</div>`;
  }
})();

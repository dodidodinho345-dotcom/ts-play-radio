/* ===== TS PLAY — App Logic ===== */

const API_SERVERS = [
  'https://de1.api.radio-browser.info',
  'https://nl1.api.radio-browser.info',
  'https://at1.api.radio-browser.info'
];

const USER_AGENT = 'TSPlay/1.0 (radio-app)';
const STORAGE_FAVS = 'tsplay_favorites';
const STORAGE_HISTORY = 'tsplay_history';
const MAX_HISTORY = 40;

let currentServer = API_SERVERS[0];
let currentStation = null;
let isPlaying = false;
let audioCtx = null;
let analyser = null;
let animFrame = null;

// Recording
let mediaRecorder = null;
let recordedChunks = [];
let isRecording = false;
let destNode = null; // MediaStreamDestination

// DOM
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const audio = $('#audio');
const playerEl = $('#player');
const playerCover = $('#playerCover');
const playerName = $('#playerName');
const playerExtra = $('#playerExtra');
const btnPlay = $('#btnPlay');
const btnFavorite = $('#btnFavorite');
const btnRecord = $('#btnRecord');
const volumeSlider = $('#volumeSlider');
const visualizer = $('#visualizer');
const searchInput = $('#searchInput');

// ===== Utils =====
function toast(msg, duration = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.add('hidden'), duration);
}

function getFavs() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_FAVS) || '[]');
  } catch {
    return [];
  }
}

function saveFavs(list) {
  localStorage.setItem(STORAGE_FAVS, JSON.stringify(list));
  updateFavBadge();
}

function getHistory() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_HISTORY) || '[]');
  } catch {
    return [];
  }
}

function saveHistory(list) {
  localStorage.setItem(STORAGE_HISTORY, JSON.stringify(list.slice(0, MAX_HISTORY)));
}

function isFavorite(uuid) {
  return getFavs().some(s => s.stationuuid === uuid);
}

function toggleFavorite(station) {
  let favs = getFavs();
  const idx = favs.findIndex(s => s.stationuuid === station.stationuuid);
  if (idx >= 0) {
    favs.splice(idx, 1);
    toast('Removido dos favoritos');
  } else {
    favs.unshift(station);
    toast('Adicionado aos favoritos ★');
  }
  saveFavs(favs);
  updateFavButton();
  if ($('#tab-favorites').classList.contains('active')) renderFavorites();
  // Update card stars
  document.querySelectorAll(`.btn-fav[data-uuid="${station.stationuuid}"]`).forEach(btn => {
    btn.classList.toggle('active', isFavorite(station.stationuuid));
  });
}

function addToHistory(station) {
  let hist = getHistory().filter(s => s.stationuuid !== station.stationuuid);
  hist.unshift({
    ...station,
    playedAt: Date.now()
  });
  saveHistory(hist);
}

function updateFavBadge() {
  const count = getFavs().length;
  const badge = $('#favCount');
  if (badge) badge.textContent = count;
}

function updateFavButton() {
  if (!currentStation) return;
  btnFavorite.classList.toggle('active', isFavorite(currentStation.stationuuid));
}

// ===== API =====
async function apiFetch(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const url = `${currentServer}/json${path}${qs ? '?' + qs : ''}`;
  
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json'
      }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    // Try next server
    const idx = API_SERVERS.indexOf(currentServer);
    if (idx < API_SERVERS.length - 1) {
      currentServer = API_SERVERS[idx + 1];
      return apiFetch(path, params);
    }
    throw err;
  }
}

async function registerClick(uuid) {
  try {
    await fetch(`${currentServer}/json/url/${uuid}`, {
      headers: { 'User-Agent': USER_AGENT }
    });
  } catch {}
}

// ===== Render Stations =====
function stationCardHTML(s) {
  const logo = s.favicon || '';
  const tags = (s.tags || '').split(',').filter(Boolean).slice(0, 2);
  const fav = isFavorite(s.stationuuid);
  const country = s.countrycode || s.country || '';
  const bitrate = s.bitrate ? `${s.bitrate}kbps` : '';

  return `
    <article class="station-card" data-uuid="${s.stationuuid}">
      <img class="station-logo" src="${logo}" alt="" loading="lazy"
           onerror="this.src='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Crect fill=%22%231a100a%22 width=%2264%22 height=%2264%22/%3E%3Ctext x=%2232%22 y=%2238%22 text-anchor=%22middle%22 fill=%22%23c9a227%22 font-size=%2224%22%3E📻%3C/text%3E%3C/svg%3E'" />
      <div class="station-info">
        <div class="station-name">${escapeHtml(s.name || 'Sem nome')}</div>
        <div class="station-meta">
          ${country ? `<span>${country}</span>` : ''}
          ${bitrate ? `<span>${bitrate}</span>` : ''}
          ${tags.map(t => `<span class="tag">${escapeHtml(t.trim())}</span>`).join('')}
        </div>
      </div>
      <div class="station-actions">
        <button class="btn-fav ${fav ? 'active' : ''}" data-uuid="${s.stationuuid}" title="Favoritar">★</button>
      </div>
    </article>
  `;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderStations(container, stations) {
  if (!stations || stations.length === 0) {
    container.innerHTML = '<div class="empty-state">Nenhuma estação encontrada.</div>';
    return;
  }
  container.innerHTML = stations.map(stationCardHTML).join('');
  
  // Bind clicks
  container.querySelectorAll('.station-card').forEach(card => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.btn-fav')) return;
      const uuid = card.dataset.uuid;
      const station = stations.find(s => s.stationuuid === uuid);
      if (station) playStation(station);
    });
  });
  
  container.querySelectorAll('.btn-fav').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const uuid = btn.dataset.uuid;
      const station = stations.find(s => s.stationuuid === uuid) || 
                     getFavs().find(s => s.stationuuid === uuid) ||
                     getHistory().find(s => s.stationuuid === uuid);
      if (station) toggleFavorite(station);
    });
  });
}

// ===== Player =====
function playStation(station) {
  if (!station) return;
  
  // Prefer resolved URL
  const streamUrl = station.url_resolved || station.url;
  if (!streamUrl) {
    toast('Esta estação não tem stream disponível');
    return;
  }

  currentStation = station;
  addToHistory(station);
  registerClick(station.stationuuid);

  // Update UI
  playerEl.classList.remove('hidden');
  playerName.textContent = station.name || 'Rádio';
  playerExtra.textContent = [
    station.countrycode || station.country,
    station.bitrate ? `${station.bitrate} kbps` : null,
    station.codec
  ].filter(Boolean).join(' · ');
  
  playerCover.src = station.favicon || '';
  playerCover.onerror = () => {
    playerCover.src = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Crect fill=%22%231a100a%22 width=%2264%22 height=%2264%22/%3E%3Ctext x=%2232%22 y=%2238%22 text-anchor=%22middle%22 fill=%22%23c9a227%22 font-size=%2224%22%3E📻%3C/text%3E%3C/svg%3E';
  };

  updateFavButton();
  highlightPlayingCard(station.stationuuid);

  // Play
  audio.src = streamUrl;
  audio.volume = volumeSlider.value;
  
  audio.play()
    .then(() => {
      isPlaying = true;
      updatePlayButton();
      startVisualizer();
      toast(`Tocando: ${station.name}`);
    })
    .catch(err => {
      console.error(err);
      toast('Não foi possível tocar esta estação. Tente outra.');
      isPlaying = false;
      updatePlayButton();
      // Mark as broken visually
      document.querySelectorAll(`.station-card[data-uuid="${station.stationuuid}"]`).forEach(c => {
        c.style.opacity = '0.5';
      });
    });
}

function togglePlay() {
  if (!currentStation) return;
  
  if (isPlaying) {
    audio.pause();
    isPlaying = false;
    stopVisualizer();
  } else {
    audio.play()
      .then(() => {
        isPlaying = true;
        startVisualizer();
      })
      .catch(() => toast('Erro ao retomar'));
  }
  updatePlayButton();
}

function updatePlayButton() {
  const playIcon = btnPlay.querySelector('.icon-play');
  const pauseIcon = btnPlay.querySelector('.icon-pause');
  if (isPlaying) {
    playIcon.classList.add('hidden');
    pauseIcon.classList.remove('hidden');
  } else {
    playIcon.classList.remove('hidden');
    pauseIcon.classList.add('hidden');
  }
}

function highlightPlayingCard(uuid) {
  document.querySelectorAll('.station-card').forEach(c => {
    c.classList.toggle('playing', c.dataset.uuid === uuid);
  });
}

// ===== Visualizer =====
function setupAudioContext() {
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const source = audioCtx.createMediaElementSource(audio);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 64;
  destNode = audioCtx.createMediaStreamDestination();
  source.connect(analyser);
  analyser.connect(audioCtx.destination);
  analyser.connect(destNode); // also send to recorder
}

function startVisualizer() {
  try {
    setupAudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    
    const ctx = visualizer.getContext('2d');
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    
    function draw() {
      animFrame = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(dataArray);
      
      ctx.clearRect(0, 0, visualizer.width, visualizer.height);
      
      const barWidth = (visualizer.width / bufferLength) * 1.4;
      let x = 0;
      
      for (let i = 0; i < bufferLength; i++) {
        const barHeight = (dataArray[i] / 255) * visualizer.height * 0.9;
        const gradient = ctx.createLinearGradient(0, visualizer.height, 0, visualizer.height - barHeight);
        gradient.addColorStop(0, '#8a6f1a');
        gradient.addColorStop(1, '#e0c05a');
        ctx.fillStyle = gradient;
        ctx.fillRect(x, visualizer.height - barHeight, barWidth - 1, barHeight);
        x += barWidth;
      }
    }
    draw();
  } catch (e) {
    console.warn('Visualizer not available', e);
  }
}

function stopVisualizer() {
  if (animFrame) cancelAnimationFrame(animFrame);
  const ctx = visualizer.getContext('2d');
  ctx.clearRect(0, 0, visualizer.width, visualizer.height);
}

// ===== Recording / Download =====
function updateRecordButton() {
  if (!btnRecord) return;
  const recIcon = btnRecord.querySelector('.icon-rec');
  const stopIcon = btnRecord.querySelector('.icon-stop');
  if (isRecording) {
    btnRecord.classList.add('recording');
    recIcon.classList.add('hidden');
    stopIcon.classList.remove('hidden');
    btnRecord.title = 'Parar gravação';
  } else {
    btnRecord.classList.remove('recording');
    recIcon.classList.remove('hidden');
    stopIcon.classList.add('hidden');
    btnRecord.title = 'Gravar / Baixar áudio';
  }
}

async function startRecording() {
  if (!currentStation || !isPlaying) {
    toast('Toque uma rádio primeiro');
    return;
  }

  try {
    setupAudioContext();
    if (audioCtx.state === 'suspended') await audioCtx.resume();

    if (!destNode) {
      toast('Não foi possível preparar a gravação');
      return;
    }

    recordedChunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/ogg';

    mediaRecorder = new MediaRecorder(destNode.stream, { mimeType });

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      if (recordedChunks.length === 0) {
        toast('Nenhum áudio gravado (limitação da estação)');
        isRecording = false;
        updateRecordButton();
        return;
      }
      const blob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = (currentStation.name || 'radio')
        .replace(/[^\w\s-]/g, '')
        .trim()
        .slice(0, 40) || 'radio';
      const date = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      a.href = url;
      a.download = `${safeName}_${date}.webm`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast('Áudio salvo no dispositivo ✓');
      isRecording = false;
      updateRecordButton();
    };

    mediaRecorder.onerror = () => {
      toast('Erro ao gravar. Esta estação bloqueia gravação.');
      isRecording = false;
      updateRecordButton();
    };

    mediaRecorder.start(1000); // collect data every second
    isRecording = true;
    updateRecordButton();
    toast('Gravando... Toque de novo para parar e baixar');
  } catch (err) {
    console.error(err);
    toast('Não foi possível gravar esta estação (CORS)');
    isRecording = false;
    updateRecordButton();
  }
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  } else {
    isRecording = false;
    updateRecordButton();
  }
}

function toggleRecord() {
  if (isRecording) {
    stopRecording();
  } else {
    startRecording();
  }
}

// ===== Data Loading =====
async function loadTopStations(order = 'votes') {
  const container = $('#homeStations');
  container.innerHTML = '<div class="loading">Sintonizando as ondas...</div>';
  
  try {
    const path = order === 'clickcount' 
      ? '/stations/topclick/40' 
      : '/stations/topvote/40';
    const stations = await apiFetch(path);
    // Filter broken / no url
    const valid = stations.filter(s => s.url || s.url_resolved);
    renderStations(container, valid);
  } catch (err) {
    console.error(err);
    container.innerHTML = '<div class="empty-state">Erro ao carregar estações.<br>Verifique sua conexão.</div>';
  }
}

async function loadCountries() {
  try {
    const countries = await apiFetch('/countries', { order: 'stationcount', reverse: true });
    const select = $('#countrySelect');
    // Prioritize Brazil
    const br = countries.find(c => c.iso_3166_1 === 'BR' || c.name === 'Brazil' || c.name === 'Brasil');
    const others = countries
      .filter(c => c.stationcount > 5)
      .sort((a, b) => b.stationcount - a.stationcount)
      .slice(0, 80);
    
    let html = '<option value="">Todos os países</option>';
    if (br) {
      html += `<option value="${br.name}">🇧🇷 ${br.name} (${br.stationcount})</option>`;
    }
    others.forEach(c => {
      if (c.name === (br && br.name)) return;
      html += `<option value="${c.name}">${c.name} (${c.stationcount})</option>`;
    });
    select.innerHTML = html;
  } catch (e) {
    console.warn('Countries load failed', e);
  }
}

async function loadTags() {
  try {
    const tags = await apiFetch('/tags', { order: 'stationcount', reverse: true, limit: 120 });
    const select = $('#tagSelect');
    let html = '<option value="">Todos os gêneros</option>';
    
    // Popular first
    const popular = ['pop', 'rock', 'jazz', 'classical', 'news', 'electronic', 'hiphop', 'metal', 'country', 'folk', 'blues', 'reggae', 'samba', 'mpb', 'sertanejo', 'pagode', 'funk', 'forro', 'gospel'];
    
    popular.forEach(p => {
      const found = tags.find(t => t.name.toLowerCase() === p);
      if (found) {
        html += `<option value="${found.name}">${found.name} (${found.stationcount})</option>`;
      }
    });
    
    tags
      .filter(t => t.stationcount > 20 && !popular.includes(t.name.toLowerCase()))
      .slice(0, 60)
      .forEach(t => {
        html += `<option value="${t.name}">${t.name} (${t.stationcount})</option>`;
      });
    
    select.innerHTML = html;
  } catch (e) {
    console.warn('Tags load failed', e);
  }
}

async function searchStations(query) {
  const container = $('#homeStations');
  // Switch to home tab
  switchTab('home');
  container.innerHTML = '<div class="loading">Buscando...</div>';
  
  try {
    const stations = await apiFetch('/stations/search', {
      name: query,
      limit: 50,
      hidebroken: true,
      order: 'votes',
      reverse: true
    });
    renderStations(container, stations);
  } catch (err) {
    container.innerHTML = '<div class="empty-state">Erro na busca.</div>';
  }
}

async function applyExploreFilters() {
  const country = $('#countrySelect').value;
  const tag = $('#tagSelect').value;
  const container = $('#exploreStations');
  
  if (!country && !tag) {
    container.innerHTML = '<div class="empty-state">Escolha um país ou gênero para explorar</div>';
    return;
  }
  
  container.innerHTML = '<div class="loading">Explorando as ondas...</div>';
  
  try {
    const params = {
      limit: 60,
      hidebroken: true,
      order: 'votes',
      reverse: true
    };
    if (country) params.country = country;
    if (tag) params.tag = tag;
    
    const stations = await apiFetch('/stations/search', params);
    renderStations(container, stations);
  } catch (err) {
    container.innerHTML = '<div class="empty-state">Erro ao carregar.</div>';
  }
}

function renderFavorites() {
  const favs = getFavs();
  const container = $('#favoritesList');
  if (favs.length === 0) {
    container.innerHTML = '<div class="empty-state">Nenhuma rádio favorita ainda.<br>Toque na estrela ★ para adicionar.</div>';
    return;
  }
  renderStations(container, favs);
}

function renderHistory() {
  const hist = getHistory();
  const container = $('#historyList');
  if (hist.length === 0) {
    container.innerHTML = '<div class="empty-state">Seu histórico de escuta aparecerá aqui.</div>';
    return;
  }
  renderStations(container, hist);
}

// ===== Tabs =====
function switchTab(name) {
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${name}`));
  
  if (name === 'favorites') renderFavorites();
  if (name === 'history') renderHistory();
}

// ===== Events =====
function initEvents() {
  // Tabs
  $$('.tab').forEach(tab => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });
  
  // Search
  $('#searchBtn').addEventListener('click', () => {
    const q = searchInput.value.trim();
    if (q) searchStations(q);
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = searchInput.value.trim();
      if (q) searchStations(q);
    }
  });
  
  // Home order chips
  $$('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      $$('.chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      loadTopStations(chip.dataset.order);
    });
  });
  
  // Explore
  $('#applyFilters').addEventListener('click', applyExploreFilters);
  
  // Player
  btnPlay.addEventListener('click', togglePlay);
  btnFavorite.addEventListener('click', () => {
    if (currentStation) toggleFavorite(currentStation);
  });
  if (btnRecord) {
    btnRecord.addEventListener('click', toggleRecord);
  }
  volumeSlider.addEventListener('input', () => {
    audio.volume = volumeSlider.value;
  });
  
  // Audio events
  audio.addEventListener('ended', () => {
    isPlaying = false;
    updatePlayButton();
    stopVisualizer();
  });
  audio.addEventListener('error', () => {
    toast('Erro no stream desta estação');
    isPlaying = false;
    updatePlayButton();
    stopVisualizer();
  });
  
  // Clear history
  $('#clearHistory').addEventListener('click', () => {
    if (confirm('Limpar todo o histórico?')) {
      saveHistory([]);
      renderHistory();
      toast('Histórico limpo');
    }
  });

  // Category chips
  $$('.category-chips .chip').forEach(chip => {
    chip.addEventListener('click', () => {
      $$('.category-chips .chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      const filter = chip.dataset.filter;
      
      // Clear other sections to focus on results
      $('#brazilStations').innerHTML = '';
      $('#newsStations').innerHTML = '';
      $('#prefStations').innerHTML = '';
      
      if (filter === 'all') {
        loadTopStations('votes');
        loadBrazilStations();
        loadNewsStations();
        renderPrefs();
      } else if (filter === 'br') {
        loadBrazilStations();
        $('#brazilStations').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (filter === 'news') {
        loadNewsStations();
        $('#newsStations').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (filter === 'romantic') {
        apiFetch('/stations/search', { tag: 'romantic', limit: 40, order: 'votes', hidebroken: true })
          .then(stations => renderStations($('#homeStations'), stations.filter(s => s.lastcheckok === 1)))
          .catch(() => toast('Erro ao filtrar'));
      } else if (filter === 'oldies') {
        apiFetch('/stations/search', { tag: 'oldies', limit: 40, order: 'votes', hidebroken: true })
          .then(stations => {
            renderStations($('#homeStations'), stations.filter(s => s.lastcheckok === 1));
            $('#homeStations').scrollIntoView({ behavior: 'smooth', block: 'start' });
          })
          .catch(() => toast('Erro ao filtrar'));
      } else {
        // genre search
        apiFetch('/stations/search', { tag: filter, limit: 40, order: 'votes', hidebroken: true })
          .then(stations => {
            renderStations($('#homeStations'), stations.filter(s => s.lastcheckok === 1));
            $('#homeStations').scrollIntoView({ behavior: 'smooth', block: 'start' });
          })
          .catch(() => toast('Erro ao filtrar'));
      }
    });
  });

  // Share button
  const btnShare = $('#btnShare');
  if (btnShare) {
    btnShare.addEventListener('click', async () => {
      const shareData = currentStation ? {
        title: `Ouça ${currentStation.name} no TS PLAY`,
        text: `Estou ouvindo ${currentStation.name} no TS PLAY — Rádio Online`,
        url: window.location.href
      } : {
        title: 'TS PLAY — Rádio Online',
        text: 'Ouça milhares de rádios do mundo todo no TS PLAY!',
        url: window.location.href
      };
      if (navigator.share) {
        try {
          await navigator.share(shareData);
        } catch (err) {
          if (err.name !== 'AbortError') toast('Erro ao compartilhar');
        }
      } else {
        await navigator.clipboard.writeText(window.location.href);
        toast('Link copiado!');
      }
    });
  }

  // Update button (reload stations)
  const btnUpdate = $('#btnUpdate');
  if (btnUpdate) {
    btnUpdate.addEventListener('click', () => {
      const activeOrder = document.querySelector('.chip.active')?.dataset.order || 'votes';
      loadTopStations(activeOrder);
      toast('Lista atualizada');
    });
  }

  // Theme color picker
  const themePicker = $('#themePicker');
  if (themePicker) {
    themePicker.querySelectorAll('.theme-dot').forEach(dot => {
      dot.addEventListener('click', () => {
        const theme = dot.dataset.theme;
        document.body.className = document.body.className.replace(/theme-\w+/g, '').trim();
        if (theme !== 'purple') document.body.classList.add('theme-' + theme);
        // Keep light mode if active
        if (localStorage.getItem('tsplay-theme-mode') === 'light') {
          document.body.classList.add('theme-light');
        }
        localStorage.setItem('tsplay-theme', theme);
        themePicker.querySelectorAll('.theme-dot').forEach(d => d.classList.remove('active'));
        dot.classList.add('active');
        toast('Tema alterado');
      });
    });
  }

  // EQ picker
  const eqPicker = $('#eqPicker');
  if (eqPicker) {
    eqPicker.querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', () => {
        const eq = btn.dataset.eq;
        localStorage.setItem('tsplay-eq', eq);
        toast('Equalizador: ' + eq);
      });
    });
  }

  // Dark / Light toggle
  const btnThemeToggle = $('#btnThemeToggle');
  if (btnThemeToggle) {
    btnThemeToggle.addEventListener('click', () => {
      const isLight = document.body.classList.toggle('theme-light');
      btnThemeToggle.textContent = isLight ? '☀️ Tema Claro' : '🌙 Tema Escuro';
      localStorage.setItem('tsplay-theme-mode', isLight ? 'light' : 'dark');
      toast(isLight ? 'Tema claro ativado' : 'Tema escuro ativado');
    });
    // Load saved
    if (localStorage.getItem('tsplay-theme-mode') === 'light') {
      document.body.classList.add('theme-light');
      btnThemeToggle.textContent = '☀️ Tema Claro';
    }
  }

  // Side Menu
  const btnMenu = $('#btnMenu');
  const sideMenu = $('#sideMenu');
  const btnCloseMenu = $('#btnCloseMenu');
  if (btnMenu && sideMenu) {
    btnMenu.addEventListener('click', () => sideMenu.classList.remove('hidden'));
  }
  if (btnCloseMenu && sideMenu) {
    btnCloseMenu.addEventListener('click', () => sideMenu.classList.add('hidden'));
  }

  // About & Privacy & others
  const btnAbout = $('#btnAbout');
  const btnPrivacy = $('#btnPrivacy');
  const btnHow = $('#btnHow');
  const btnContact = $('#btnContact');
  const btnTerms = $('#btnTerms');
  if (btnAbout) btnAbout.addEventListener('click', () => $('#aboutModal').classList.remove('hidden'));
  if (btnPrivacy) btnPrivacy.addEventListener('click', () => $('#privacyModal').classList.remove('hidden'));
  if (btnHow) btnHow.addEventListener('click', () => $('#howModal').classList.remove('hidden'));
  if (btnContact) btnContact.addEventListener('click', () => $('#contactModal').classList.remove('hidden'));
  if (btnTerms) btnTerms.addEventListener('click', () => $('#termsModal').classList.remove('hidden'));

  // Sleep Timer
  let sleepTimer = null;
  const btnSleep = $('#btnSleep');
  if (btnSleep) {
    btnSleep.addEventListener('click', () => {
      const mins = prompt('Timer de sono (minutos):\n15, 30, 60 ou 0 para cancelar', '30');
      const m = parseInt(mins);
      if (sleepTimer) clearTimeout(sleepTimer);
      if (m > 0) {
        sleepTimer = setTimeout(() => {
          audio.pause();
          isPlaying = false;
          updatePlayButton();
          toast('Timer de sono: rádio desligada');
        }, m * 60 * 1000);
        toast(`Timer definido para ${m} minutos`);
      } else {
        toast('Timer cancelado');
      }
    });
  }

  // Alarm (simple)
  const btnAlarm = $('#btnAlarm');
  if (btnAlarm) {
    btnAlarm.addEventListener('click', () => {
      const time = prompt('Horário do alarme (HH:MM)', '07:00');
      if (!time) return;
      const [h, m] = time.split(':').map(Number);
      const now = new Date();
      const alarm = new Date();
      alarm.setHours(h, m, 0, 0);
      if (alarm <= now) alarm.setDate(alarm.getDate() + 1);
      const ms = alarm - now;
      setTimeout(() => {
        if (currentStation) audio.play();
        toast('⏰ Alarme! Tocando rádio');
        if (Notification.permission === 'granted') {
          new Notification('TS PLAY', { body: 'Alarme tocando' });
        }
      }, ms);
      toast(`Alarme definido para ${time}`);
      if (Notification.permission !== 'granted') Notification.requestPermission();
    });
  }

  // Preferences grid
  const btnEditPrefs = $('#btnEditPrefs');
  if (btnEditPrefs) {
    btnEditPrefs.addEventListener('click', () => {
      const name = prompt('Nome da rádio para adicionar à sua grade:');
      if (!name) return;
      apiFetch('/stations/search', { name, limit: 1, hidebroken: true })
        .then(res => {
          if (res && res[0]) {
            const prefs = getPrefs();
            if (!prefs.find(p => p.stationuuid === res[0].stationuuid)) {
              prefs.unshift(res[0]);
              savePrefs(prefs);
              renderPrefs();
              toast('Adicionado à sua grade');
            } else toast('Já está na sua grade');
          } else toast('Rádio não encontrada');
        }).catch(() => toast('Erro ao buscar'));
    });
  }

  // Load saved theme
  const savedTheme = localStorage.getItem('tsplay-theme');
  if (savedTheme && savedTheme !== 'purple') {
    document.body.classList.add('theme-' + savedTheme);
  }

  // Install PWA
  let deferredPrompt;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    const btnInstall = $('#btnInstall');
    if (btnInstall) btnInstall.classList.remove('hidden');
  });
  const btnInstall = $('#btnInstall');
  if (btnInstall) {
    btnInstall.addEventListener('click', async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') toast('App instalado!');
        deferredPrompt = null;
        btnInstall.classList.add('hidden');
      }
    });
  }

  // Wake Lock (keep screen on)
  let wakeLock = null;
  async function requestWakeLock() {
    if ('wakeLock' in navigator && isPlaying) {
      try {
        wakeLock = await navigator.wakeLock.request('screen');
      } catch {}
    }
  }
  audio.addEventListener('play', requestWakeLock);
  audio.addEventListener('pause', () => {
    if (wakeLock) wakeLock.release().catch(() => {});
  });
  
  // Media Session (lock screen controls)
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => {
      if (!isPlaying) togglePlay();
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      if (isPlaying) togglePlay();
    });
  }
}

async function loadBrazilStations() {
  const container = $('#brazilStations');
  if (!container) return;
  try {
    const stations = await apiFetch('/stations/search', {
      countrycode: 'BR',
      order: 'votes',
      limit: 12,
      hidebroken: true
    });
    renderStations(container, stations);
  } catch (err) {
    container.innerHTML = '<div class="empty-state">Não foi possível carregar rádios brasileiras</div>';
  }
}

// ===== Init =====
async function init() {
  initEvents();
  updateFavBadge();
  
  // Parallel load
  loadTopStations('votes');
  loadBrazilStations();
  loadNewsStations();
  loadCountries();
  loadTags();
  renderPrefs();
  
  // Service worker
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js');
      
      // Check for updates
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            // New version available
            showUpdateBanner();
          }
        });
      });

      // Listen for controller change (after update)
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        window.location.reload();
      });

      // Update button in banner
      const btnApplyUpdate = $('#btnApplyUpdate');
      if (btnApplyUpdate) {
        btnApplyUpdate.addEventListener('click', () => {
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        });
      }
    } catch (e) {
      console.warn('SW registration failed', e);
    }
  }
}

async function loadNewsStations() {
  const container = $('#newsStations');
  if (!container) return;
  try {
    const stations = await apiFetch('/stations/search', {
      tag: 'news',
      order: 'votes',
      limit: 8,
      hidebroken: true
    });
    renderStations(container, stations);
  } catch {
    container.innerHTML = '<div class="empty-state">Não foi possível carregar notícias</div>';
  }
}

function showUpdateBanner() {
  const banner = $('#updateBanner');
  if (banner) banner.classList.remove('hidden');
}

document.addEventListener('DOMContentLoaded', init);

const STORAGE_PREFS = "tsplay_prefs";

function getPrefs() {
  try { return JSON.parse(localStorage.getItem(STORAGE_PREFS) || "[]"); }
  catch { return []; }
}
function savePrefs(list) {
  localStorage.setItem(STORAGE_PREFS, JSON.stringify(list));
}

function renderPrefs() {
  const container = $("#prefStations");
  if (!container) return;
  const prefs = getPrefs();
  if (prefs.length === 0) {
    container.innerHTML = "<div class=\"empty-state\">Toque em Editar para montar sua grade</div>";
    return;
  }
  renderStations(container, prefs);
}


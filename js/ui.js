// js/ui.js
// Telas e DOM. Nenhuma lógica de jogo/análise aqui — só render e eventos.
// Regras de segurança: nada de innerHTML com dados do usuário; nomes de arquivo
// e músicas entram apenas via textContent.

import { DIFFICULTIES, DIFFICULTY_ORDER } from './beatmap.js?v=3';

const SCREENS = ['menu', 'loading', 'difficulty', 'game', 'result'];

export const els = {
  screens: {},
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('file-input'),
  toastRoot: document.getElementById('toast-root'),

  progressFill: document.getElementById('progress-fill'),
  progressLabel: document.getElementById('progress-label'),
  loadingStatus: document.getElementById('loading-status'),
  loadingSong: document.getElementById('loading-song'),

  songTitle: document.getElementById('song-title'),
  songMeta: document.getElementById('song-meta'),
  bpmInput: document.getElementById('bpm-input'),
  bpmBadge: document.getElementById('bpm-badge'),
  bpmWarning: document.getElementById('bpm-warning'),
  difficultyGrid: document.getElementById('difficulty-grid'),
  notePreview: document.getElementById('note-preview'),
  speedRange: document.getElementById('speed-range'),
  speedValue: document.getElementById('speed-value'),
  volumeRange: document.getElementById('volume-range'),
  volumeValue: document.getElementById('volume-value'),

  canvas: document.getElementById('game-canvas'),
  pauseOverlay: document.getElementById('pause-overlay'),

  resultGrade: document.getElementById('result-grade'),
  resultSong: document.getElementById('result-song'),
  resultDifficulty: document.getElementById('result-difficulty'),
  resultScore: document.getElementById('result-score'),
  resultAccuracy: document.getElementById('result-accuracy'),
  resultCombo: document.getElementById('result-combo'),
  resultBpm: document.getElementById('result-bpm'),
  resultFc: document.getElementById('result-fc'),
  resultBreakdown: document.getElementById('result-breakdown'),

  historyList: document.getElementById('history-list'),
  historyEmpty: document.getElementById('history-empty')
};

for (const id of SCREENS) {
  els.screens[id] = document.getElementById('screen-' + id);
}

let lastAnalysis = null;

/* ── navegação de telas ── */
export function showScreen(name) {
  for (const id of SCREENS) {
    const el = els.screens[id];
    if (!el) continue;
    el.classList.toggle('is-active', id === name);
  }
  window.scrollTo(0, 0);
}

/* ── loading ── */
export function setProgress(p, message) {
  const pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
  if (els.progressFill) els.progressFill.style.width = pct + '%';
  if (els.progressLabel) els.progressLabel.textContent = pct + '%';
  if (message && els.loadingStatus) els.loadingStatus.textContent = message;
}

/* ── info da música / análise ── */
export function setSongInfo({ name, size, duration, sampleRate, channels }) {
  if (els.songTitle) els.songTitle.textContent = name;
  if (els.loadingSong) els.loadingSong.textContent = name;
  if (els.songMeta) {
    els.songMeta.textContent =
      `${fmtTime(duration)} · ${(size / 1048576).toFixed(1)} MB · ${sampleRate} Hz · ${channels === 1 ? 'mono' : channels + ' canais'}`;
  }
}

export function setAnalysisInfo(analysis) {
  lastAnalysis = analysis;
  if (els.bpmInput) els.bpmInput.value = String(analysis.bpm);
  if (els.bpmBadge) {
    els.bpmBadge.textContent = analysis.confidence >= 0.6 ? 'auto ✓' : 'auto ?';
    els.bpmBadge.classList.toggle('low', analysis.confidence < 0.6);
  }
  if (els.bpmWarning) els.bpmWarning.classList.toggle('hidden', analysis.confidence >= 0.6);
}

/* ── dificuldade ── */
export function buildDifficultyGrid(selectedId, onSelect) {
  const grid = els.difficultyGrid;
  if (!grid) return;
  grid.textContent = '';

  for (const id of DIFFICULTY_ORDER) {
    const d = DIFFICULTIES[id];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'diff-card' + (d.locked ? ' locked' : '') + (id === selectedId ? ' selected' : '');
    card.dataset.difficulty = id;
    if (d.locked) card.disabled = true;

    const name = document.createElement('span');
    name.className = 'diff-name';
    name.textContent = d.name;

    const desc = document.createElement('span');
    desc.className = 'diff-desc';
    desc.textContent = d.locked ? '🔒 ' + d.desc : d.desc;

    const phase = document.createElement('span');
    phase.className = 'diff-phase';
    phase.textContent = d.locked ? `fase ${d.phase}` : 'MVP';

    card.append(name, desc, phase);
    if (!d.locked) card.addEventListener('click', () => onSelect(id));
    grid.appendChild(card);
  }
}

export function setSelectedDifficulty(id) {
  if (!els.difficultyGrid) return;
  for (const card of els.difficultyGrid.querySelectorAll('.diff-card')) {
    card.classList.toggle('selected', card.dataset.difficulty === id);
  }
}

export function setNotePreview(count, subdivision) {
  if (!els.notePreview) return;
  els.notePreview.textContent = count > 0 ? String(count) : '—';
}

/* ── settings ── */
export function setSettingsUI({ speed, musicVolume }) {
  if (els.speedRange) els.speedRange.value = String(speed);
  if (els.volumeRange) els.volumeRange.value = String(musicVolume);
  if (els.speedValue) els.speedValue.textContent = Number(speed).toFixed(1) + '×';
  if (els.volumeValue) els.volumeValue.textContent = Math.round(musicVolume * 100) + '%';
}

export function readSettings() {
  let bpm = lastAnalysis ? lastAnalysis.bpm : 120;
  if (els.bpmInput) {
    const v = parseFloat(els.bpmInput.value);
    if (isFinite(v) && v >= 30 && v <= 300) bpm = v;
  }
  const speed = els.speedRange ? clamp(parseFloat(els.speedRange.value) || 1, 0.5, 2.5) : 1;
  const musicVolume = els.volumeRange ? clamp(parseFloat(els.volumeRange.value), 0, 1) : 0.9;
  return { bpm, speed, musicVolume };
}

/* ── pausa ── */
export function setPauseOverlay(visible) {
  if (els.pauseOverlay) els.pauseOverlay.classList.toggle('hidden', !visible);
}

/* ── resultado ── */
const BD_COLORS = { PERFECT: '#22d3ee', GREAT: '#a3e635', GOOD: '#fbbf24', MISS: '#ff4d6d' };

export function renderResult(result, songName) {
  if (els.resultGrade) els.resultGrade.textContent = result.grade || 'D';
  if (els.resultSong) els.resultSong.textContent = songName;
  if (els.resultDifficulty) {
    els.resultDifficulty.textContent =
      `${result.difficultyName || result.difficulty} · ${Math.round(result.bpm || 0)} BPM · ${result.noteCount || result.total || 0} notas`;
  }
  if (els.resultScore) els.resultScore.textContent = (result.score || 0).toLocaleString('pt-BR');
  if (els.resultAccuracy) els.resultAccuracy.textContent = ((result.accuracy || 0) * 100).toFixed(2) + '%';
  if (els.resultCombo) els.resultCombo.textContent = String(result.maxCombo || 0);
  if (els.resultBpm) els.resultBpm.textContent = String(Math.round(result.bpm || 0));
  if (els.resultFc) els.resultFc.classList.toggle('hidden', !result.fullCombo);

  const bd = els.resultBreakdown;
  if (bd) {
    bd.textContent = '';
    const counts = result.counts || {};
    const max = Math.max(1, counts.PERFECT || 0, counts.GREAT || 0, counts.GOOD || 0, counts.MISS || 0);
    for (const grade of ['PERFECT', 'GREAT', 'GOOD', 'MISS']) {
      const n = counts[grade] || 0;
      const row = document.createElement('div');
      row.className = 'bd-row';

      const name = document.createElement('span');
      name.className = 'bd-name';
      name.style.color = BD_COLORS[grade];
      name.textContent = grade;

      const bar = document.createElement('div');
      bar.className = 'bd-bar';
      const fill = document.createElement('i');
      fill.style.background = BD_COLORS[grade];
      bar.appendChild(fill);

      const count = document.createElement('span');
      count.className = 'bd-count';
      count.textContent = String(n);

      row.append(name, bar, count);
      bd.appendChild(row);
      // anima a barra no próximo frame (transition defined in CSS)
      requestAnimationFrame(() => { fill.style.width = Math.round((n / max) * 100) + '%'; });
    }
  }
}

/* ── histórico ── */
export function renderHistory(entries) {
  const list = els.historyList;
  if (!list) return;
  list.textContent = '';
  if (els.historyEmpty) els.historyEmpty.classList.toggle('hidden', entries.length > 0);

  for (const e of entries.slice(0, 10)) {
    const row = document.createElement('div');
    row.className = 'hist-row';

    const left = document.createElement('div');
    const song = document.createElement('div');
    song.className = 'hist-song';
    song.textContent = e.song;
    const meta = document.createElement('div');
    meta.className = 'hist-meta';
    meta.textContent =
      `${e.difficultyName || e.difficulty} · ${(Number(e.accuracy) * 100).toFixed(1)}% · combo ${e.maxCombo || 0} · ${fmtDate(e.date)}`;
    left.append(song, meta);

    const score = document.createElement('span');
    score.className = 'hist-score';
    score.textContent = (e.score || 0).toLocaleString('pt-BR');

    const grade = document.createElement('span');
    grade.className = 'hist-grade';
    grade.textContent = e.grade || '–';

    row.append(left, score, grade);
    list.appendChild(row);
  }
}

/* ── toast ── */
export function toast(message, kind = 'error', ms = 3800) {
  if (!els.toastRoot) return;
  const el = document.createElement('div');
  el.className = 'toast' + (kind === 'info' ? ' info' : '');
  el.setAttribute('role', 'status');
  el.textContent = String(message);
  els.toastRoot.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 350);
  }, ms);
}

/* ── binding de eventos (main.js passa os handlers) ── */
export function bindUI(handlers) {
  const h = handlers || {};

  const pickFile = () => els.fileInput && els.fileInput.click();
  if (els.dropzone) {
    els.dropzone.addEventListener('click', pickFile);
    els.dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickFile(); }
    });
    ['dragenter', 'dragover'].forEach((ev) =>
      els.dropzone.addEventListener(ev, (e) => { e.preventDefault(); els.dropzone.classList.add('is-drag'); }));
    ['dragleave', 'drop'].forEach((ev) =>
      els.dropzone.addEventListener(ev, (e) => { e.preventDefault(); els.dropzone.classList.remove('is-drag'); }));
    els.dropzone.addEventListener('drop', (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file && h.onFile) h.onFile(file);
    });
  }
  if (els.fileInput) {
    els.fileInput.addEventListener('change', () => {
      const file = els.fileInput.files && els.fileInput.files[0];
      if (file && h.onFile) h.onFile(file);
      els.fileInput.value = ''; // permite recarregar o mesmo arquivo
    });
  }

  // impede que soltar arquivo fora da dropzone navegue para ele
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  on('btn-start', 'click', h.onStart);
  on('btn-retry', 'click', h.onRestart);
  on('btn-resume', 'click', h.onResume);
  on('btn-restart', 'click', h.onRestart);
  on('btn-quit', 'click', h.onQuit);
  on('btn-back', 'click', h.onBackToMenu);
  on('btn-new-song', 'click', h.onBackToMenu);
  on('btn-change-difficulty', 'click', h.onChangeDifficulty);
  on('btn-clear-history', 'click', h.onClearHistory);

  [els.speedRange, els.volumeRange].forEach((r) => r && r.addEventListener('input', () => h.onSettingsChange && h.onSettingsChange()));
  if (els.bpmInput) els.bpmInput.addEventListener('change', () => h.onSettingsChange && h.onSettingsChange());
}

function on(id, event, fn) {
  const el = document.getElementById(id);
  if (el && fn) el.addEventListener(event, fn);
}

/* ── helpers ── */
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function fmtTime(s) {
  s = Math.max(0, Math.floor(s || 0));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

function fmtDate(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' +
           d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  } catch (_) {
    return '';
  }
}

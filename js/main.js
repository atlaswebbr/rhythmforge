// js/main.js
// Entry point: só orquestração. Nenhuma lógica de jogo mora aqui.

import { loadAudioFile, getAudioContext, resumeAudioContext } from './audio.js?v=3';
import { analyzeAudio, buildBeatmap, DIFFICULTIES } from './beatmap.js?v=3';
import { GameEngine } from './game.js?v=3';
import * as ui from './ui.js?v=3';
import { saveScore, getHistory, clearHistory, getConfig, saveConfig } from './storage.js?v=3';

const state = {
  file: null,
  audioBuffer: null,
  analysis: null,
  difficultyId: getConfig().difficulty in DIFFICULTIES ? getConfig().difficulty : 'NORMAL',
  beatmap: null,
  engine: null,
  lastResult: null
};

/* ── histórico ── */
function refreshHistory() { ui.renderHistory(getHistory()); }

/* ── carregamento de arquivo ── */
async function handleFile(file) {
  destroyEngine();
  ui.showScreen('loading');
  ui.setProgress(0, 'Preparando…');

  try {
    const audioBuffer = await loadAudioFile(file, {
      onProgress: (p, msg) => ui.setProgress(p * 0.35, msg)
    });

    state.file = file;
    state.audioBuffer = audioBuffer;

    const analysis = await analyzeAudio(audioBuffer, (p, msg) => ui.setProgress(0.35 + p * 0.65, msg));
    state.analysis = analysis;

    ui.setSongInfo({
      name: file.name.replace(/\.[^.]+$/, ''),
      size: file.size,
      duration: audioBuffer.duration,
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels
    });
    ui.setAnalysisInfo(analysis);
    ui.buildDifficultyGrid(state.difficultyId, selectDifficulty);
    ui.setSettingsUI({ speed: getConfig().speed, musicVolume: getConfig().musicVolume });
    updatePreview();
    refreshPreviewMeta();
    ui.showScreen('difficulty');

    if (analysis.confidence < 0.6) {
      ui.toast(`BPM detectado (${analysis.bpm}) com baixa confiança — confira antes de jogar.`, 'info', 5200);
    }
  } catch (err) {
    console.error(err);
    ui.toast(err && err.message ? err.message : 'Falha desconhecida ao carregar o áudio.');
    state.file = null; state.audioBuffer = null; state.analysis = null;
    ui.showScreen('menu');
  }
}

/* ── dificuldade / configurações ── */
function selectDifficulty(id) {
  if (!DIFFICULTIES[id] || DIFFICULTIES[id].locked) return;
  state.difficultyId = id;
  saveConfig({ difficulty: id });
  ui.setSelectedDifficulty(id);
  updatePreview();
}

function refreshPreviewMeta() {
  // nada além do preview por enquanto; mantido para simetria de fluxo
}

function currentBeatmap() {
  const settings = ui.readSettings();
  const beatmap = buildBeatmap(state.analysis, state.difficultyId, { bpm: settings.bpm });
  beatmap.title = (state.file ? state.file.name.replace(/\.[^.]+$/, '') : 'Música');
  return beatmap;
}

function updatePreview() {
  if (!state.analysis) return;
  try {
    const map = currentBeatmap();
    ui.setNotePreview(map.notes.length, map.subdivision);
  } catch (err) {
    console.error(err);
    ui.setNotePreview(0, 1);
  }
}

function onSettingsChange() {
  const s = ui.readSettings();
  ui.els.speedValue.textContent = s.speed.toFixed(1) + '×';
  ui.els.volumeValue.textContent = Math.round(s.musicVolume * 100) + '%';
  saveConfig({ speed: s.speed, musicVolume: s.musicVolume });
  if (state.engine && state.engine.gainNode) {
    try { state.engine.gainNode.gain.value = s.musicVolume; } catch (_) {}
  }
  updatePreview();
}

/* ── partida ── */
async function startGame() {
  if (!state.analysis || !state.audioBuffer) {
    ui.toast('Carregue uma música primeiro.');
    ui.showScreen('menu');
    return;
  }

  let beatmap;
  try {
    beatmap = currentBeatmap();
  } catch (err) {
    console.error(err);
    ui.toast('Erro ao gerar o beatmap: ' + (err.message || err));
    return;
  }
  if (!beatmap.notes.length) {
    ui.toast('Nenhuma nota gerada para esta música/BPM. Tente outra dificuldade ou ajuste o BPM.');
    return;
  }

  destroyEngine();
  state.beatmap = beatmap;
  ui.setPauseOverlay(false);
  ui.showScreen('game');

  try {
    const ctx = await resumeAudioContext();
    const settings = ui.readSettings();
    const engine = new GameEngine(ui.els.canvas, beatmap, state.audioBuffer, ctx, {
      speed: settings.speed,
      musicVolume: settings.musicVolume,
      sfxVolume: 0.45
    });

    engine.onState((s) => ui.setPauseOverlay(s === 'paused'));
    engine.onFinish((result) => onGameFinished(result));
    state.engine = engine;
    engine.start();
  } catch (err) {
    console.error(err);
    ui.toast('Não foi possível iniciar o áudio: ' + (err.message || err));
    ui.showScreen('difficulty');
  }
}

function onGameFinished(result) {
  destroyEngine();
  state.lastResult = result;

  const songName = state.file ? state.file.name.replace(/\.[^.]+$/, '') : 'Música';
  saveScore(songName, result.difficulty, result.score, result.accuracy, {
    maxCombo: result.maxCombo,
    grade: result.grade,
    bpm: result.bpm,
    difficultyName: result.difficultyName
  });
  refreshHistory();

  ui.renderResult(result, songName);
  ui.setPauseOverlay(false);
  ui.showScreen('result');
}

function destroyEngine() {
  if (state.engine) {
    try { state.engine.destroy(); } catch (err) { console.error(err); }
    state.engine = null;
  }
  ui.setPauseOverlay(false);
}

/* ── navegação ── */
function backToMenu() {
  destroyEngine();
  state.beatmap = null;
  refreshHistory();
  ui.showScreen('menu');
}

function changeDifficulty() {
  destroyEngine();
  if (!state.analysis) { backToMenu(); return; }
  updatePreview();
  ui.showScreen('difficulty');
}

/* ── boot ── */
function init() {
  // Rede de segurança: se qualquer módulo lançar na importação (ex.: JS antigo
  // cacheado pelo GitHub Pages), o usuário vê o motivo em vez de uma página morta.
  window.addEventListener('error', (e) => {
    try { ui.toast('Erro no script: ' + (e.message || 'desconhecido') + '. Faça um hard refresh (Ctrl+Shift+R).'); } catch (_) {}
  });

  const cfg = getConfig();
  ui.setSettingsUI({ speed: cfg.speed, musicVolume: cfg.musicVolume });
  ui.buildDifficultyGrid(state.difficultyId, selectDifficulty);
  refreshHistory();
  ui.showScreen('menu');

  ui.bindUI({
    onFile: handleFile,
    onStart: startGame,
    onRestart: startGame,
    onResume: () => state.engine && state.engine.resume(),
    onQuit: backToMenu,
    onBackToMenu: backToMenu,
    onChangeDifficulty: changeDifficulty,
    onSettingsChange,
    onClearHistory: () => { clearHistory(); refreshHistory(); ui.toast('Histórico apagado.', 'info', 2200); }
  });

  // evita que o jogo siga rodando invisível (e drift de áudio) ao trocar de aba
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.engine && !state.engine.finished) state.engine.pause();
  });

  window.addEventListener('beforeunload', () => destroyEngine());

  window.__debug = { state, getAudioContext, buildBeatmap, analyzeAudio };
}

init();

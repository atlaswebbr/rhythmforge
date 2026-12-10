import { judgeHit, ScoreKeeper, WINDOWS } from './judge.js?v=1';

const LANE_CODES = ['KeyA', 'KeyS', 'KeyD', 'KeyF'];
const LANE_KEYS_FALLBACK = ['a', 's', 'd', 'f'];
const LANE_LABELS = ['A', 'S', 'D', 'F'];
const LANE_COLORS = ['#ff4d6d', '#22d3ee', '#a78bfa', '#fbbf24'];
const LANE_GLOW = ['rgba(255,77,109,', 'rgba(34,211,238,', 'rgba(167,139,250,', 'rgba(251,191,36,'];

const LEAD_IN = 2.4;
const RECEPTOR_BOTTOM = 150;
const NOTE_H = 20;
const BASE_SPEED = 430;
const EFFECT_LIFE = 0.55;
const FINISH_DELAY = 900;

export class GameEngine {
  constructor(canvas, beatmap, audioBuffer, audioContext, options = {}) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.beatmap = beatmap;
    this.audioBuffer = audioBuffer;
    this.audio = audioContext;
    this.options = Object.assign({ speed: 1, musicVolume: 0.9, sfxVolume: 0.45 }, options);

    this.speed = BASE_SPEED * clampNum(this.options.speed, 0.5, 2.5);
    this.score = new ScoreKeeper();
    this.notes = beatmap.notes.map((n) => ({ time: n.time, lane: n.lane, type: n.type, judged: false, grade: null }));

    this._cb = { hit: [], finish: [], state: [] };
    this.pressed = [false, false, false, false];
    this.effects = [];
    this.popups = [];
    this.running = false;
    this.paused = false;
    this.finished = false;
    this.rafId = 0;
    this.source = null;
    this.gainNode = null;
    this.sfxGain = null;
    this.startCtxTime = 0;
    this.cursor = 0;
    this.visCursor = 0;
    this.displayScore = 0;
    this.lastFrameMs = 0;
    this.fps = 0;
    this.comboPulse = 0;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onBlur = this._onBlur.bind(this);
    this._onResize = this._onResize.bind(this);
    this._onPointer = this._onPointer.bind(this);
    this._loop = this._loop.bind(this);

    this._resize();
  }

  onHit(cb) { this._cb.hit.push(cb); return this; }
  onFinish(cb) { this._cb.finish.push(cb); return this; }
  onState(cb) { this._cb.state.push(cb); return this; }
  _emit(list, arg) { for (const cb of list) { try { cb(arg); } catch (e) { console.error(e); } } }

  start() {
    if (this.running) return;
    this.running = true;
    this._resize();

    const ac = this.audio;
    this.gainNode = ac.createGain();
    this.gainNode.gain.value = this.options.musicVolume;
    this.gainNode.connect(ac.destination);

    this.sfxGain = ac.createGain();
    this.sfxGain.gain.value = this.options.sfxVolume;
    this.sfxGain.connect(ac.destination);

    this.source = ac.createBufferSource();
    this.source.buffer = this.audioBuffer;
    this.source.connect(this.gainNode);

    this.startCtxTime = ac.currentTime + LEAD_IN;
    try { this.source.start(this.startCtxTime); } catch (e) { this.startCtxTime = ac.currentTime; this.source.start(); }
    this.source.onended = () => { if (!this.finished && this.running) setTimeout(() => this._finish(), FINISH_DELAY); };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    window.addEventListener('resize', this._onResize);
    this.canvas.addEventListener('pointerdown', this._onPointer);

    this._emit(this._cb.state, 'running');
    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame(this._loop);
  }

  pause() {
    if (!this.running || this.paused || this.finished) return;
    this.paused = true;
    cancelAnimationFrame(this.rafId);
    if (this.audio.state === 'running') this.audio.suspend().catch(() => {});
    this._emit(this._cb.state, 'paused');
  }

  resume() {
    if (!this.running || !this.paused || this.finished) return;
    this.paused = false;
    this._emit(this._cb.state, 'running');
    Promise.resolve(this.audio.resume()).catch(() => {}).then(() => {
      this.lastFrameMs = performance.now();
      this.rafId = requestAnimationFrame(this._loop);
    });
  }

  togglePause() { this.paused ? this.resume() : this.pause(); }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('resize', this._onResize);
    this.canvas.removeEventListener('pointerdown', this._onPointer);
    try { if (this.source) { this.source.onended = null; this.source.stop(); } } catch (_) { }
    try { this.source && this.source.disconnect(); } catch (_) {}
    try { this.gainNode && this.gainNode.disconnect(); } catch (_) {}
    try { this.sfxGain && this.sfxGain.disconnect(); } catch (_) {}
    if (this.audio.state === 'suspended') this.audio.resume().catch(() => {});
    this.source = null;
  }

  songTime() {
    const lat = this.audio.outputLatency || this.audio.baseLatency || 0;
    return this.audio.currentTime - this.startCtxTime - lat;
  }

  _onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Escape' || e.code === 'KeyP') { e.preventDefault(); this.togglePause(); return; }
    if (this.paused || this.finished) return;
    let lane = LANE_CODES.indexOf(e.code);
    if (lane < 0) lane = LANE_KEYS_FALLBACK.indexOf((e.key || '').toLowerCase());
    if (lane >= 0 && lane < 4) {
      e.preventDefault();
      if (!e.repeat) { this.pressed[lane] = true; this._press(lane); }
    }
  }

  _onKeyUp(e) {
    let lane = LANE_CODES.indexOf(e.code);
    if (lane < 0) lane = LANE_KEYS_FALLBACK.indexOf((e.key || '').toLowerCase());
    if (lane >= 0 && lane < 4) this.pressed[lane] = false;
  }

  _onBlur() { this.pressed = [false, false, false, false]; this.pause(); }

  _onPointer(e) {
    if (this.paused || this.finished) return;
    const lane = Math.floor((e.clientX - this.fieldX) / this.laneW);
    if (lane < 0 || lane > 3) return;
    e.preventDefault();
    this._press(lane);
    this.pressed[lane] = true;
    setTimeout(() => { this.pressed[lane] = false; }, 95);
  }

  _press(lane) {
    const t = this.songTime();
    if (t < -0.2) return;

    let bestIdx = -1, bestAbs = Infinity;
    for (let i = this.cursor; i < this.notes.length; i++) {
      const n = this.notes[i];
      const delta = n.time - t;
      if (delta > WINDOWS.GOOD + 0.03) break;
      if (n.judged || n.lane !== lane) continue;
      const abs = Math.abs(delta);
      if (abs < bestAbs) { bestAbs = abs; bestIdx = i; }
    }

    if (bestIdx < 0) { this._ghost(lane, t); return; }

    const note = this.notes[bestIdx];
    const { grade, offset } = judgeHit(note.time, t);
    note.judged = true;
    note.grade = grade;
    this.score.add(grade, offset);
    this._spawnHit(lane, grade, t);
    this._sfx(grade);
    this._emit(this._cb.hit, { grade, offset, lane, noteTime: note.time, combo: this.score.combo, score: this.score.score });
  }

  _ghost(lane, t) {
    this.score.ghosts++;
    this.effects.push({ kind: 'ghost', lane, born: t });
    this._sfx('ghost');
  }

  _update(t) {
    while (this.cursor < this.notes.length) {
      const n = this.notes[this.cursor];
      if (!n.judged && t > n.time + WINDOWS.GOOD) {
        n.judged = true;
        n.grade = 'MISS';
        this.score.add('MISS');
        this.popups.push({ text: 'MISS', color: '#ff4d6d', born: t, x: 0 });
        this._sfx('MISS');
        this._emit(this._cb.hit, { grade: 'MISS', offset: 0, lane: n.lane, noteTime: n.time, combo: 0, score: this.score.score });
      }
      if (n.judged) this.cursor++;
      else break;
    }

    while (this.visCursor < this.notes.length && t > this.notes[this.visCursor].time + 0.6) this.visCursor++;

    if (this.effects.length) this.effects = this.effects.filter((e) => t - e.born < EFFECT_LIFE);
    if (this.popups.length) this.popups = this.popups.filter((p) => t - p.born < 0.8);

    if (this.cursor >= this.notes.length && t > this.beatmap.duration - 0.15) this._finish();
  }

  _finish() {
    if (this.finished) return;
    this.finished = true;
    for (const n of this.notes) {
      if (!n.judged) { n.judged = true; n.grade = 'MISS'; this.score.add('MISS'); }
    }
    cancelAnimationFrame(this.rafId);
    try { if (this.source) { this.source.onended = null; this.source.stop(); } } catch (_) {}

    const result = this.score.result({
      bpm: this.beatmap.bpm,
      duration: this.beatmap.duration,
      difficulty: this.beatmap.difficulty,
      difficultyName: this.beatmap.difficultyName,
      noteCount: this.notes.length
    });
    this._emit(this._cb.state, 'finished');
    this._emit(this._cb.finish, result);
  }

  _spawnHit(lane, grade, t) {
    this.effects.push({ kind: 'ring', lane, grade, born: t });
    const count = grade === 'PERFECT' ? 14 : grade === 'GREAT' ? 9 : 5;
    for (let i = 0; i < count; i++) {
      const ang = (-Math.PI / 2) + (Math.random() - 0.5) * 2.1;
      const sp = 90 + Math.random() * 240;
      this.effects.push({ kind: 'spark', lane, grade, born: t, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp });
    }
    this.popups.push({ text: grade, color: gradeColor(grade), born: t, x: (Math.random() - 0.5) * 40 });
    this.comboPulse = 1;
  }

  _sfx(kind) {
    if (!this.sfxGain) return;
    const ac = this.audio;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.connect(g); g.connect(this.sfxGain);

    if (kind === 'MISS') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(60, now + 0.18);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.16, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      osc.start(now); osc.stop(now + 0.22);
    } else if (kind === 'ghost') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(300, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.035, now + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
      osc.start(now); osc.stop(now + 0.06);
    } else {
      const freq = kind === 'PERFECT' ? 1320 : kind === 'GREAT' ? 1040 : 820;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.07);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.1, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
      osc.start(now); osc.stop(now + 0.09);
    }
  }

  _resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.W = w; this.H = h;
    this.fieldW = Math.min(520, Math.max(280, w * 0.86));
    this.fieldX = (w - this.fieldW) / 2;
    this.laneW = this.fieldW / 4;
    this.hitY = Math.max(140, h - RECEPTOR_BOTTOM);
  }

  _onResize() { this._resize(); }

  _loop(nowMs) {
    if (!this.running || this.paused) return;
    const dt = Math.min(0.05, (nowMs - this.lastFrameMs) / 1000) || 0.016;
    this.lastFrameMs = nowMs;
    this.fps = this.fps ? this.fps * 0.9 + (1 / dt) * 0.1 : 1 / dt;

    const t = this.songTime();
    this._update(t);
    this._draw(t, dt);

    if (this.running && !this.paused && !this.finished) this.rafId = requestAnimationFrame(this._loop);
  }

  _draw(t, dt) {
    const g = this.g, W = this.W, H = this.H;
    const { fieldX, fieldW, laneW, hitY } = this;
    const beatDur = 60 / this.beatmap.bpm;
    const beatPhase = t >= this.beatmap.offset ? ((t - this.beatmap.offset) / beatDur) % 1 : 0;
    const pulse = Math.pow(1 - beatPhase, 3);

    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#080814');
    bg.addColorStop(0.55, '#0a0a1c');
    bg.addColorStop(1, '#05050c');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);

    g.save();
    g.globalAlpha = 0.16;
    g.strokeStyle = '#6f7bd6';
    g.lineWidth = 1;
    const spacing = this.speed * beatDur;
    const scroll = (t * this.speed) % spacing;
    for (let y = hitY + scroll; y > -spacing; y -= spacing) {
      g.beginPath(); g.moveTo(fieldX, y); g.lineTo(fieldX + fieldW, y); g.stroke();
    }
    g.restore();

    g.save();
    g.globalAlpha = 0.1 + pulse * 0.22;
    const pg = g.createRadialGradient(fieldX + fieldW / 2, hitY, 10, fieldX + fieldW / 2, hitY, fieldW * 0.9);
    pg.addColorStop(0, 'rgba(120,150,255,.55)');
    pg.addColorStop(1, 'rgba(120,150,255,0)');
    g.fillStyle = pg;
    g.fillRect(0, 0, W, H);
    g.restore();

    for (let i = 0; i < 4; i++) {
      const x = fieldX + i * laneW;
      g.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,.028)' : 'rgba(255,255,255,.05)';
      g.fillRect(x, 0, laneW, H);
      if (this.pressed[i]) {
        const lg = g.createLinearGradient(0, hitY - 260, 0, hitY + 40);
        lg.addColorStop(0, LANE_GLOW[i] + '0)');
        lg.addColorStop(1, LANE_GLOW[i] + '.30)');
        g.fillStyle = lg;
        g.fillRect(x, 0, laneW, H);
      }
    }

    g.strokeStyle = 'rgba(255,255,255,.16)';
    g.lineWidth = 2;
    g.strokeRect(fieldX - 1, 0, fieldW + 2, H);
    for (let i = 1; i < 4; i++) {
      g.strokeStyle = 'rgba(255,255,255,.07)';
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(fieldX + i * laneW, 0); g.lineTo(fieldX + i * laneW, H); g.stroke();
    }

    g.save();
    g.shadowBlur = 18; g.shadowColor = 'rgba(34,211,238,.8)';
    g.strokeStyle = 'rgba(220,240,255,.85)';
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(fieldX, hitY); g.lineTo(fieldX + fieldW, hitY); g.stroke();
    g.restore();

    for (let i = 0; i < 4; i++) {
      const x = fieldX + i * laneW + 5;
      const w = laneW - 10;
      const down = this.pressed[i];
      g.save();
      g.shadowBlur = down ? 26 : 10;
      g.shadowColor = LANE_COLORS[i];
      g.strokeStyle = LANE_COLORS[i];
      g.globalAlpha = down ? 1 : 0.55;
      g.lineWidth = down ? 3 : 2;
      roundRect(g, x, hitY - 14, w, 28, 7);
      g.fillStyle = down ? LANE_GLOW[i] + '.30)' : 'rgba(255,255,255,.05)';
      g.fill();
      g.stroke();
      g.restore();

      g.fillStyle = down ? '#fff' : 'rgba(255,255,255,.42)';
      g.font = '700 13px Orbitron, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(LANE_LABELS[i], x + w / 2, hitY + 40);
    }

    const leadTime = (hitY + NOTE_H * 2) / this.speed;
    for (let i = this.visCursor; i < this.notes.length; i++) {
      const n = this.notes[i];
      const dtNote = n.time - t;
      if (dtNote > leadTime) break;
      if (n.judged) continue;
      const y = hitY - dtNote * this.speed;
      if (y < -NOTE_H || y > H + NOTE_H) continue;
      this._drawNote(n.lane, y, dtNote);
    }

    this._drawEffects(t, dt);
    this._drawHUD(t);
    if (t < 0) this._drawCountdown(t);

    this.comboPulse = Math.max(0, this.comboPulse - dt * 4);
    this.displayScore += (this.score.score - this.displayScore) * Math.min(1, dt * 9);
  }

  _drawNote(lane, y, dtNote) {
    const g = this.g;
    const x = this.fieldX + lane * this.laneW + 6;
    const w = this.laneW - 12;
    const near = clampNum(1 - Math.abs(dtNote) / 0.35, 0, 1);

    g.save();
    g.shadowBlur = 12 + near * 22;
    g.shadowColor = LANE_COLORS[lane];
    const grad = g.createLinearGradient(x, y - NOTE_H, x + w, y + NOTE_H);
    grad.addColorStop(0, shade(LANE_COLORS[lane], 45));
    grad.addColorStop(1, LANE_COLORS[lane]);
    g.fillStyle = grad;
    roundRect(g, x, y - NOTE_H / 2, w, NOTE_H, 6);
    g.fill();
    g.globalAlpha = 0.9;
    g.fillStyle = 'rgba(255,255,255,.55)';
    roundRect(g, x + 3, y - NOTE_H / 2 + 2.5, w - 6, 4, 2);
    g.fill();
    g.restore();
  }

  _drawEffects(t) {
    const g = this.g;
    for (const e of this.effects) {
      const age = t - e.born;
      if (age < 0) continue;
      const k = age / EFFECT_LIFE;
      if (k > 1) continue;
      const cx = this.fieldX + e.lane * this.laneW + this.laneW / 2;

      if (e.kind === 'ring') {
        g.save();
        g.globalAlpha = (1 - k) * 0.9;
        g.strokeStyle = gradeColor(e.grade);
        g.lineWidth = 3;
        g.beginPath();
        g.arc(cx, this.hitY, 10 + k * 42, 0, Math.PI * 2);
        g.stroke();
        g.restore();
      } else if (e.kind === 'spark') {
        g.save();
        g.globalAlpha = (1 - k) * 0.9;
        g.fillStyle = gradeColor(e.grade);
        const px = cx + e.vx * age;
        const py = this.hitY + e.vy * age + 180 * age * age;
        g.beginPath();
        g.arc(px, py, Math.max(0.5, 3 * (1 - k)), 0, Math.PI * 2);
        g.fill();
        g.restore();
      } else if (e.kind === 'ghost') {
        g.save();
        g.globalAlpha = (1 - k) * 0.55;
        g.fillStyle = LANE_GLOW[e.lane] + '0.6)';
        const gx = this.fieldX + e.lane * this.laneW + 4;
        g.fillRect(gx, this.hitY - 14, this.laneW - 8, 28);
        g.restore();
      }
    }
  }

  _drawHUD(t) {
    const g = this.g;
    const W = this.W;
    const H = this.H;
    if (this.popups.length > 100) {
      this.popups = this.popups.filter((p) => t - p.born <= 0.7);
    }
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'middle';

    g.fillStyle = 'rgba(255,255,255,.92)';
    g.font = '900 32px Orbitron, sans-serif';
    g.shadowBlur = 10;
    g.shadowColor = 'rgba(34,211,238,.5)';
    g.fillText(Math.round(this.displayScore).toLocaleString('pt-BR'), W / 2, 42);

    g.shadowBlur = 0;
    g.fillStyle = 'rgba(220,240,255,.55)';
    g.font = '600 13px Inter, sans-serif';
    g.fillText('ACC ' + (this.score.accuracy * 100).toFixed(1) + '%', W / 2, 72);

    if (this.score.combo >= 2) {
      const pulse = 1 + this.comboPulse * 0.18;
      g.save();
      g.translate(W / 2, 108);
      g.scale(pulse, pulse);
      g.fillStyle = '#22d3ee';
      g.font = '900 26px Orbitron, sans-serif';
      g.shadowBlur = 14;
      g.shadowColor = 'rgba(34,211,238,.8)';
      g.fillText(this.score.combo + 'x', 0, 0);
      g.restore();
    }

    g.shadowBlur = 0;
    g.textAlign = 'right';
    g.fillStyle = 'rgba(220,240,255,.35)';
    g.font = '600 11px Inter, sans-serif';
    g.fillText(Math.round(this.fps) + ' FPS', W - 10, 16);

    for (const p of this.popups) {
      const age = t - p.born;
      if (age < 0 || age > 0.7) continue;
      const a = 1 - age / 0.7;
      const yy = 150 - age * 70;
      g.save();
      g.globalAlpha = a;
      g.fillStyle = p.color;
      g.font = '900 22px Orbitron, sans-serif';
      g.textAlign = 'center';
      g.shadowBlur = 12;
      g.shadowColor = p.color;
      g.fillText(p.text, W / 2 + p.x, yy);
      g.restore();
    }

    g.restore();
  }

  _drawCountdown(t) {
    if (t > 0) return;
    const remaining = -t;
    const num = Math.ceil(remaining);
    if (num < 1 || num > 3) return;
    const frac = remaining - (num - 1);
    const scale = 0.5 + frac * 0.5;
    const alpha = Math.min(1, (1 - frac) * 2 + 0.3);
    const g = this.g;
    g.save();
    g.globalAlpha = alpha;
    g.translate(this.W / 2, this.H / 2);
    g.scale(scale, scale);
    g.fillStyle = '#22d3ee';
    g.font = '900 120px Orbitron, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowBlur = 40;
    g.shadowColor = '#22d3ee';
    g.fillText(String(num), 0, 0);
    g.restore();
  }
}

function clampNum(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

function shade(hex, amount) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 0xff) + amount));
  const gg = Math.max(0, Math.min(255, ((n >> 8) & 0xff) + amount));
  const b = Math.max(0, Math.min(255, (n & 0xff) + amount));
  return 'rgb(' + r + ',' + gg + ',' + b + ')';
}

function roundRect(g, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.lineTo(x + w - rr, y);
  g.quadraticCurveTo(x + w, y, x + w, y + rr);
  g.lineTo(x + w, y + h - rr);
  g.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  g.lineTo(x + rr, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - rr);
  g.lineTo(x, y + rr);
  g.quadraticCurveTo(x, y, x + rr, y);
  g.closePath();
}

function gradeColor(grade) {
  if (grade === 'PERFECT') return '#22d3ee';
  if (grade === 'GREAT') return '#a78bfa';
  if (grade === 'GOOD') return '#fbbf24';
  return '#ff4d6d';
}

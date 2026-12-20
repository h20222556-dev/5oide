/**
 * audio.js — 오디오 관리자 (HTMLAudioElement 기반)
 * - BGM: assets/bgm/{id}.mp3
 *   · 곡 변경 시 순차 페이드 아웃(1.5초) -> 페이드 인(1.5초), 완만한 제곱 곡선(quadratic) 적용
 *   · DAY 전환 검은 화면 시에는 기존 220ms 짧은 정지(DAY_STOP_FADE_MS) 유지
 *   · 브라우저 자동재생 정책으로 차단 시 첫 사용자 입력에서 페이드 인으로 자동 재개
 * - SFX: assets/sfx/{id}.mp3 (짧은 쿨다운으로 중복 재생 방지, BGM 페이드와 독립)
 * - 설정 화면 실시간 음량 미리듣기(BGM/SFX) 및 닫기 시 원래 상태 복구 지원
 */

'use strict';

// BGM 페이드 설정 상수 (시간이나 곡선을 변경할 때 이 객체만 수정하면 됨)
const BGM_FADE_CONFIG = {
  FADE_OUT_MS: 1500,     // 다른 곡으로 전환하거나 BGM 없는 장면으로 이동 시 페이드 아웃 시간 (ms)
  FADE_IN_MS: 1500,      // 새 곡 시작 시 페이드 인 시간 (ms)
  DAY_STOP_FADE_MS: 220, // DAY 전환 검은 화면 시작 시 즉시 정지용 짧은 페이드 시간 (ms)
  STEP_MS: 35,           // HTMLAudioElement volume 갱신 주기 (ms)
  CURVE: 'quadratic',    // 제곱 곡선: 페이드 아웃 (1 - p)^2, 페이드 인 p^2
};

class AudioManager {
  constructor() {
    /** @type {number} */
    this.bgmVolume = 0.5;
    /** @type {number} */
    this.sfxVolume = 0.7;
    /** @type {HTMLAudioElement|null} */
    this.currentBgm = null;
    /** @type {string|null} */
    this.bgmId = null;
    /** @type {string|null} */
    this._targetBgmId = null;
    /** @type {string|null} */
    this._pendingBgmId = null;
    /** @type {boolean} */
    this._unlockBound = false;
    /** @type {Map<string, number>} */
    this._lastSfxPlayedAt = new Map();
    /** @type {boolean} */
    this._isPreviewBgm = false;
    /** @type {string|null} */
    this._previewBgmPrevId = null;
    /** @type {HTMLAudioElement|null} */
    this._previewSfxAudio = null;
    /** @type {string|null} */
    this._previewSfxId = null;
    /** @type {number} */
    this._lastPreviewSfxAt = 0;

    // BGM 페이드 상태 (항상 단일 타이머만 활성화되어 소리 겹침 방지)
    /** @type {number|null} */
    this._fadeTimer = null;
    /** @type {'out'|'in'|null} */
    this._fadeMode = null;
    /** @type {HTMLAudioElement|null} */
    this._fadeAudio = null;
    /** @type {number} */
    this._fadeGain = 1;
    /** @type {number} */
    this._transitionToken = 0;

    // DAY 전환용 짧은 정지 분리 참조 (기존 코드/테스트 호환 유지)
    /** @type {HTMLAudioElement|null} */
    this._fadingBgmAudio = null;
    /** @type {number|null} */
    this._fadingBgmTimer = null;

    // Web Audio API 기반 SFX 믹서 (모바일 iOS/Android에서 효과음 재생이 BGM <audio>를 중단/재시작시키지 않도록 분리)
    /** @type {AudioContext|null} */
    this._sfxCtx = null;
    /** @type {Map<string, AudioBuffer>} */
    this._sfxBuffers = new Map();
    /** @type {Map<string, ArrayBuffer>} */
    this._sfxRawBuffers = new Map();
    /** @type {Map<string, Promise<AudioBuffer|null>>} */
    this._sfxLoadPromises = new Map();
    /** @type {AudioBufferSourceNode|null} */
    this._previewSfxNode = null;
    /** @type {boolean} */
    this._sfxGestureBound = false;

    this._boundUnlock = this._handleUserUnlock.bind(this);
    this._boundSfxGesture = this._handleSfxGestureUnlock.bind(this);
    this._initSfxPreload();
  }

  _initSfxPreload() {
    if (typeof window === 'undefined') return;
    if (!this._sfxGestureBound) {
      this._sfxGestureBound = true;
      window.addEventListener('pointerdown', this._boundSfxGesture, { capture: true, passive: true });
      window.addEventListener('touchstart', this._boundSfxGesture, { capture: true, passive: true });
      window.addEventListener('keydown', this._boundSfxGesture, { capture: true });
    }
    // 자주 쓰이는 호감도 효과음을 미리 받아두어 첫 선택지에서도 지연 없이 Web Audio로 재생
    if (typeof fetch === 'function' && window.location && window.location.protocol !== 'file:') {
      ['sfx_affinity_up', 'sfx_affinity_down'].forEach((id) => {
        this._prefetchSfxRaw(id);
      });
    }
  }

  _prefetchSfxRaw(id) {
    if (!id || this._sfxRawBuffers.has(id) || typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(`assets/sfx/${id}.mp3`)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((ab) => {
        if (ab) this._sfxRawBuffers.set(id, ab);
        return ab;
      })
      .catch(() => null);
  }

  _handleSfxGestureUnlock() {
    const ctx = this._ensureSfxContext();
    if (ctx) {
      ['sfx_affinity_up', 'sfx_affinity_down'].forEach((id) => {
        if (!this._sfxBuffers.has(id)) {
          this._loadSfxBuffer(id);
        }
      });
    }
    if (this._sfxGestureBound && typeof window !== 'undefined' && ctx && ctx.state === 'running') {
      this._sfxGestureBound = false;
      window.removeEventListener('pointerdown', this._boundSfxGesture, { capture: true });
      window.removeEventListener('touchstart', this._boundSfxGesture, { capture: true });
      window.removeEventListener('keydown', this._boundSfxGesture, { capture: true });
    }
  }

  _ensureSfxContext() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this._sfxCtx) {
      try {
        this._sfxCtx = new AudioCtx();
      } catch (_) {
        return null;
      }
    }
    if (this._sfxCtx.state === 'suspended' && typeof this._sfxCtx.resume === 'function') {
      this._sfxCtx.resume().catch(() => {});
    }
    return this._sfxCtx;
  }

  _loadSfxBuffer(id) {
    if (!id) return Promise.resolve(null);
    if (this._sfxBuffers.has(id)) return Promise.resolve(this._sfxBuffers.get(id));
    if (this._sfxLoadPromises.has(id)) return this._sfxLoadPromises.get(id);

    const ctx = this._ensureSfxContext();
    if (!ctx || typeof fetch !== 'function') return Promise.resolve(null);

    const promise = (async () => {
      try {
        let raw = this._sfxRawBuffers.get(id);
        if (!raw) {
          raw = await this._prefetchSfxRaw(id);
        }
        if (!raw) return null;
        // decodeAudioData는 ArrayBuffer를 detach하므로 복사본 전달
        const decoded = await ctx.decodeAudioData(raw.slice(0));
        if (decoded) {
          this._sfxBuffers.set(id, decoded);
        }
        return decoded || null;
      } catch (_) {
        return null;
      } finally {
        this._sfxLoadPromises.delete(id);
      }
    })();

    this._sfxLoadPromises.set(id, promise);
    return promise;
  }

  _playSfxBufferNode(buffer, volume, isPreview = false) {
    const ctx = this._ensureSfxContext();
    if (!ctx || !buffer) return false;
    try {
      if (isPreview) {
        this.stopPreviewSFX();
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gainNode = ctx.createGain();
      gainNode.gain.value = this._clampVolume(volume, 0);
      source.connect(gainNode);
      gainNode.connect(ctx.destination);
      if (isPreview) {
        this._previewSfxNode = source;
        source.onended = () => {
          if (this._previewSfxNode === source) this._previewSfxNode = null;
        };
      }
      source.start(0);
      return true;
    } catch (_) {
      return false;
    }
  }

  _playSfxFallbackHtmlAudio(id, volume) {
    const bgmRef = this.currentBgm;
    const bgmShouldKeepPlaying = !!(bgmRef && !bgmRef.paused && !this._isPreviewBgm && this._fadeMode !== 'out');
    const audio = new Audio(`assets/sfx/${id}.mp3`);
    audio.volume = this._clampVolume(volume, 0);

    const restoreBgmIfInterrupted = () => {
      if (!bgmShouldKeepPlaying || !bgmRef || this.currentBgm !== bgmRef || this._fadeMode === 'out') return;
      if (bgmRef.paused && !bgmRef.ended) {
        const p = bgmRef.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    };

    audio.addEventListener('ended', restoreBgmIfInterrupted, { once: true });
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(err => {
        console.warn(`[AudioManager] SFX 재생 실패 (${id}):`, err);
        restoreBgmIfInterrupted();
      });
    }
  }

  _clampVolume(v, fallback = 0.5) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(1, n));
  }

  _curveIn(p) {
    const t = Math.max(0, Math.min(1, p));
    return BGM_FADE_CONFIG.CURVE === 'quadratic' ? t * t : t;
  }

  _curveOut(p) {
    const t = Math.max(0, Math.min(1, p));
    const rem = 1 - t;
    return BGM_FADE_CONFIG.CURVE === 'quadratic' ? rem * rem : rem;
  }

  /**
   * 현재 재생 중이거나 전환 목표인 BGM ID를 반환합니다.
   * @returns {string|null}
   */
  getActiveBgmId() {
    return this._targetBgmId || this.bgmId || null;
  }

  /**
   * BGM / SFX 볼륨을 설정합니다.
   * @param {number} bgm  0.0 ~ 1.0
   * @param {number} sfx  0.0 ~ 1.0
   */
  setVolumes(bgm, sfx) {
    this.setBgmVolume(bgm);
    this.setSfxVolume(sfx);
  }

  setBgmVolume(bgm) {
    this.bgmVolume = this._clampVolume(bgm, 0.5);
    if (this.currentBgm) {
      if (this._fadeMode === 'in' && this._fadeAudio === this.currentBgm) {
        // 페이드 인 도중 설정 음량이 바뀌면 즉시 비례 반영 + 최종 목표 음량도 자동 추적
        this.currentBgm.volume = this._clampVolume(this.bgmVolume * this._fadeGain, 0);
      } else if (this._fadeMode === 'out' && this._fadeAudio === this.currentBgm) {
        // 페이드 아웃 도중 설정 음량을 낮추면 그보다 커지지 않도록 상한 적용
        this.currentBgm.volume = this._clampVolume(Math.min(this.currentBgm.volume, this.bgmVolume), 0);
      } else {
        this.currentBgm.volume = this.bgmVolume;
      }
    }
  }

  setSfxVolume(sfx) {
    this.sfxVolume = this._clampVolume(sfx, 0.7);
  }

  isBgmPlaying() {
    return !!(this.currentBgm && !this.currentBgm.paused);
  }

  _bindAutoplayUnlock() {
    if (this._unlockBound || typeof window === 'undefined') return;
    this._unlockBound = true;
    window.addEventListener('pointerdown', this._boundUnlock, { capture: true, passive: true });
    window.addEventListener('keydown', this._boundUnlock, { capture: true });
  }

  _unbindAutoplayUnlock() {
    if (!this._unlockBound || typeof window === 'undefined') return;
    this._unlockBound = false;
    window.removeEventListener('pointerdown', this._boundUnlock, { capture: true });
    window.removeEventListener('keydown', this._boundUnlock, { capture: true });
  }

  _handleUserUnlock() {
    const pendingId = this._pendingBgmId;
    if (!pendingId) {
      this._unbindAutoplayUnlock();
      return;
    }
    this._pendingBgmId = null;
    this._unbindAutoplayUnlock();

    const token = ++this._transitionToken;
    this._startTrackWithFadeIn(pendingId, token, BGM_FADE_CONFIG.FADE_IN_MS);
  }

  _clearActiveFadeTimer() {
    if (this._fadeTimer !== null) {
      clearInterval(this._fadeTimer);
      this._fadeTimer = null;
    }
    this._fadeMode = null;
    this._fadeAudio = null;
    this._fadeGain = 1;
  }

  _stopAudioElement(audio) {
    if (!audio) return;
    try {
      audio.pause();
      audio.currentTime = 0;
    } catch (_) {}
  }

  /**
   * 현재 audio를 현재 음량에서 0까지 완만한 곡선으로 페이드 아웃한 뒤 정지합니다.
   */
  _fadeOutCurrent(audio, durationMs, token, onDone) {
    this._clearActiveFadeTimer();

    if (!audio || audio.paused) {
      this._stopAudioElement(audio);
      if (this.currentBgm === audio) {
        this.currentBgm = null;
        this.bgmId = null;
      }
      if (token === this._transitionToken && typeof onDone === 'function') onDone();
      return;
    }

    const startVol = this._clampVolume(audio.volume, this.bgmVolume);
    // 이미 페이드 도중(낮은 음량)에서 재전환된 경우 남은 음량 비율에 맞춰 자연스럽게 마무리
    const baseVol = Math.max(this.bgmVolume, startVol, 0.01);
    const scaledDur = startVol < baseVol
      ? Math.max(80, Math.round(durationMs * (startVol / baseVol)))
      : durationMs;
    const dur = Math.max(0, Number(scaledDur) || 0);

    if (dur <= 0 || startVol <= 0) {
      this._stopAudioElement(audio);
      if (this.currentBgm === audio) {
        this.currentBgm = null;
        this.bgmId = null;
      }
      if (token === this._transitionToken && typeof onDone === 'function') onDone();
      return;
    }

    this._fadeMode = 'out';
    this._fadeAudio = audio;
    this._fadeGain = 1;
    const startTime = Date.now();
    const stepMs = Math.max(16, Number(BGM_FADE_CONFIG.STEP_MS) || 35);

    this._fadeTimer = setInterval(() => {
      if (token !== this._transitionToken || this._fadeAudio !== audio) {
        this._clearActiveFadeTimer();
        return;
      }
      const elapsed = Date.now() - startTime;
      const p = Math.min(1, elapsed / dur);
      const gain = this._curveOut(p);
      this._fadeGain = gain;
      const capVol = Math.min(startVol, this.bgmVolume);
      try {
        audio.volume = this._clampVolume(capVol * gain, 0);
      } catch (_) {}

      if (elapsed >= dur) {
        this._clearActiveFadeTimer();
        this._stopAudioElement(audio);
        if (this.currentBgm === audio) {
          this.currentBgm = null;
          this.bgmId = null;
        }
        if (token === this._transitionToken && typeof onDone === 'function') {
          onDone();
        }
      }
    }, stepMs);
  }

  /**
   * 현재 audio를 현재 음량(기본 0)에서 this.bgmVolume까지 완만한 곡선으로 페이드 인합니다.
   */
  _fadeInAudio(audio, durationMs, token, fromVol = 0) {
    this._clearActiveFadeTimer();
    if (!audio || token !== this._transitionToken || this.currentBgm !== audio) return;

    const dur = Math.max(0, Number(durationMs) || 0);
    const startVol = this._clampVolume(fromVol, 0);

    if (dur <= 0) {
      try {
        audio.volume = this.bgmVolume;
      } catch (_) {}
      return;
    }

    const initialGain = this.bgmVolume > 0 ? Math.min(1, startVol / this.bgmVolume) : 0;
    this._fadeMode = 'in';
    this._fadeAudio = audio;
    this._fadeGain = initialGain;
    try {
      audio.volume = this._clampVolume(this.bgmVolume * initialGain, 0);
    } catch (_) {}

    const startTime = Date.now();
    const stepMs = Math.max(16, Number(BGM_FADE_CONFIG.STEP_MS) || 35);

    this._fadeTimer = setInterval(() => {
      if (token !== this._transitionToken || this.currentBgm !== audio) {
        this._clearActiveFadeTimer();
        return;
      }
      const elapsed = Date.now() - startTime;
      const p = Math.min(1, elapsed / dur);
      const curveGain = this._curveIn(p);
      const gain = initialGain + (1 - initialGain) * curveGain;
      this._fadeGain = gain;
      try {
        audio.volume = this._clampVolume(this.bgmVolume * gain, 0);
      } catch (_) {}

      if (elapsed >= dur) {
        this._clearActiveFadeTimer();
        try {
          audio.volume = this.bgmVolume;
        } catch (_) {}
      }
    }, stepMs);
  }

  /**
   * 새 트랙을 0 볼륨으로 시작하고 페이드 인합니다.
   */
  _startTrackWithFadeIn(id, token, fadeInMs) {
    if (!id || token !== this._transitionToken) return;
    this._cancelFadingBgm();

    // 혹시 남아있는 기존 오디오가 있으면 즉시 정지 (중복 재생 원천 차단)
    if (this.currentBgm) {
      this._stopAudioElement(this.currentBgm);
      this.currentBgm = null;
      this.bgmId = null;
    }

    const audio = new Audio(`assets/bgm/${id}.mp3`);
    audio.loop = true;
    audio.volume = 0;

    this.currentBgm = audio;
    this.bgmId = id;
    this._targetBgmId = id;
    this._isPreviewBgm = false;

    const beginFade = () => {
      if (token !== this._transitionToken || this.currentBgm !== audio) {
        this._stopAudioElement(audio);
        return;
      }
      this._fadeInAudio(audio, fadeInMs, token, 0);
    };

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise.then(() => {
        if (token !== this._transitionToken || this.currentBgm !== audio) {
          this._stopAudioElement(audio);
          return;
        }
        // 이미 페이드 인이 돌고 있지 않다면 시작
        if (this._fadeMode !== 'in' || this._fadeAudio !== audio) {
          beginFade();
        }
      }).catch(err => {
        if (token !== this._transitionToken || this.currentBgm !== audio) return;
        this._clearActiveFadeTimer();
        if (err && err.name === 'AbortError') return;
        if (err && err.name === 'NotAllowedError') {
          this._stopAudioElement(audio);
          this.currentBgm = null;
          this.bgmId = null;
          this._pendingBgmId = id;
          this._bindAutoplayUnlock();
          return;
        }
        console.warn(`[AudioManager] BGM 재생 실패 (${id}):`, err);
      });
    }

    // 동기 환경/즉시 재생 가능한 브라우저에서는 지체 없이 페이드 인 시작
    if (!audio.paused) {
      beginFade();
    }
  }

  /**
   * BGM을 재생합니다.
   * - 같은 곡이 이미 재생 중(또는 페이드 인 중)이면 그대로 이어서 재생합니다.
   * - 다른 곡이 재생 중이면 페이드 아웃(기본 1.5초) 완료 후 새 곡을 페이드 인(기본 1.5초)합니다.
   * - 이전 곡이 없으면 새 곡을 0에서부터 페이드 인합니다.
   * @param {string} id  assets/bgm/{id}.mp3
   * @param {{ fadeOutMs?: number, fadeInMs?: number }} [opts]
   */
  playBGM(id, opts = {}) {
    if (!id) {
      this.fadeOutAndStopBGM(opts.fadeOutMs ?? BGM_FADE_CONFIG.FADE_OUT_MS);
      return;
    }

    const fadeOutMs = opts.fadeOutMs ?? BGM_FADE_CONFIG.FADE_OUT_MS;
    const fadeInMs = opts.fadeInMs ?? BGM_FADE_CONFIG.FADE_IN_MS;

    // 1) 이미 같은 곡이 정상 재생 중(또는 페이드 인 중)이면 전환 없이 유지
    //    (모바일 OS 인터럽트 등으로 일시정지된 상태라도 처음부터 재시작하지 않고 현재 위치에서 이어서 재생)
    if (
      this.bgmId === id &&
      this._targetBgmId === id &&
      this.currentBgm &&
      !this._isPreviewBgm &&
      this._fadeMode !== 'out'
    ) {
      if (this.currentBgm.paused && !this.currentBgm.ended) {
        const resumePromise = this.currentBgm.play();
        if (resumePromise && typeof resumePromise.catch === 'function') {
          resumePromise.catch(() => {});
        }
      }
      return;
    }

    // 2) 이미 같은 곡이 페이드 아웃 완료 대기 중이라면 그대로 목표 유지
    if (this._targetBgmId === id && this._fadeMode === 'out' && this.currentBgm && !this.currentBgm.paused) {
      return;
    }

    // 3) 같은 곡이 페이드 아웃되던 도중 다시 같은 곡이 요청되면 현재 음량에서 부드럽게 복귀
    if (
      this.bgmId === id &&
      this.currentBgm &&
      !this.currentBgm.paused &&
      !this._isPreviewBgm &&
      this._fadeMode === 'out'
    ) {
      const token = ++this._transitionToken;
      this._targetBgmId = id;
      this._pendingBgmId = null;
      this._unbindAutoplayUnlock();
      const curVol = this._clampVolume(this.currentBgm.volume, 0);
      this._fadeInAudio(this.currentBgm, fadeInMs, token, curVol);
      return;
    }

    // 4) 이전 대기/미리듣기 상태 정리 및 새 전환 토큰 발급
    const token = ++this._transitionToken;
    this._targetBgmId = id;
    this._pendingBgmId = null;
    this._unbindAutoplayUnlock();
    this._cancelFadingBgm();

    // 설정 미리듣기 BGM 중이었다면 즉시 정리 후 새 곡 페이드 인
    if (this._isPreviewBgm) {
      this._isPreviewBgm = false;
      this._previewBgmPrevId = null;
      this._clearActiveFadeTimer();
      this._stopAudioElement(this.currentBgm);
      this.currentBgm = null;
      this.bgmId = null;
    }

    // 5) 현재 재생 중인 다른 곡이 있으면 페이드 아웃 완료 후 새 곡 페이드 인 (두 곡 겹침 없음)
    if (this.currentBgm && !this.currentBgm.paused) {
      const prevAudio = this.currentBgm;
      this._fadeOutCurrent(prevAudio, fadeOutMs, token, () => {
        this._startTrackWithFadeIn(id, token, fadeInMs);
      });
      return;
    }

    // 6) 이전 곡이 없으면 바로 새 곡 페이드 인
    this._startTrackWithFadeIn(id, token, fadeInMs);
  }

  /**
   * 설정 화면에서 현재 BGM이 재생 중이 아닐 때 타이틀 BGM으로 음량 미리듣기 시작
   * (사용자 슬라이더 조작 이벤트 안에서 직접 호출하여 모바일 자동재생 정책 대응)
   * @param {string} [id='bgm_title']
   * @returns {boolean} 미리듣기를 새로 시작했으면 true
   */
  startPreviewBGM(id = 'bgm_title') {
    if (this.isBgmPlaying()) return false;
    const prevId = this.bgmId;
    this.stopBGM();

    const audio = new Audio(`assets/bgm/${id}.mp3`);
    audio.loop = true;
    audio.volume = this.bgmVolume;

    this.currentBgm = audio;
    this.bgmId = id;
    this._targetBgmId = id;
    this._isPreviewBgm = true;
    this._previewBgmPrevId = prevId || null;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(err => {
        console.warn(`[AudioManager] 미리듣기 BGM 재생 실패 (${id}):`, err);
      });
    }
    return true;
  }

  /**
   * 설정 화면 미리듣기 BGM 종료 및 이전 비재생 상태 복구
   */
  stopPreviewBGM() {
    if (!this._isPreviewBgm) return;
    const prevId = this._previewBgmPrevId;
    this._isPreviewBgm = false;
    this._previewBgmPrevId = null;
    this.stopBGM();
    void prevId;
  }

  _cancelFadingBgm() {
    if (this._fadingBgmTimer !== null) {
      clearInterval(this._fadingBgmTimer);
      this._fadingBgmTimer = null;
    }
    if (this._fadingBgmAudio) {
      this._stopAudioElement(this._fadingBgmAudio);
      this._fadingBgmAudio = null;
    }
  }

  /**
   * 현재 BGM을 지정한 시간(기본 FADE_OUT_MS=1500ms, DAY 전환 시 DAY_STOP_FADE_MS=220ms) 동안
   * 완만한 제곱 곡선으로 페이드 아웃한 뒤 정지합니다.
   * - 호출 즉시 currentBgm / bgmId / _targetBgmId를 비워 다음 씬이 같은 곡이더라도 처음부터 재생되게 합니다.
   * - 사용자 설정 음량(this.bgmVolume)은 절대 변경하지 않습니다.
   * @param {number} [durationMs=BGM_FADE_CONFIG.FADE_OUT_MS]
   */
  fadeOutAndStopBGM(durationMs = BGM_FADE_CONFIG.FADE_OUT_MS) {
    this._transitionToken++;
    this._clearActiveFadeTimer();
    this._cancelFadingBgm();
    this._pendingBgmId = null;
    this._unbindAutoplayUnlock();
    this._isPreviewBgm = false;
    this._previewBgmPrevId = null;
    this._targetBgmId = null;

    const audio = this.currentBgm;
    this.currentBgm = null;
    this.bgmId = null;

    if (!audio) return;

    const startVol = Number.isFinite(audio.volume) ? audio.volume : this.bgmVolume;
    const dur = Math.max(0, Number(durationMs) || 0);
    if (dur <= 0 || startVol <= 0 || audio.paused) {
      this._stopAudioElement(audio);
      return;
    }

    this._fadingBgmAudio = audio;
    const startTime = Date.now();
    const stepMs = dur <= 300 ? 20 : Math.max(16, Number(BGM_FADE_CONFIG.STEP_MS) || 35);

    this._fadingBgmTimer = setInterval(() => {
      if (this._fadingBgmAudio !== audio) {
        this._cancelFadingBgm();
        return;
      }
      const elapsed = Date.now() - startTime;
      const p = Math.min(1, elapsed / dur);
      const gain = this._curveOut(p);
      try {
        audio.volume = this._clampVolume(startVol * gain, 0);
      } catch (_) {}

      if (elapsed >= dur) {
        this._cancelFadingBgm();
      }
    }, stepMs);
  }

  /**
   * 현재 BGM을 즉시 정지하고 초기화합니다.
   */
  stopBGM() {
    this._transitionToken++;
    this._clearActiveFadeTimer();
    this._cancelFadingBgm();
    this._pendingBgmId = null;
    this._unbindAutoplayUnlock();
    this._isPreviewBgm = false;
    this._previewBgmPrevId = null;
    this._targetBgmId = null;
    if (this.currentBgm) {
      this._stopAudioElement(this.currentBgm);
      this.currentBgm = null;
      this.bgmId = null;
    }
  }

  /**
   * SFX를 1회 재생합니다. (Web Audio API 우선 재생으로 모바일에서도 BGM과 완전히 독립)
   * @param {string} id  assets/sfx/{id}.mp3
   */
  playSFX(id) {
    if (!id) return;
    if (this.sfxVolume <= 0) return;

    const now = Date.now();
    const last = this._lastSfxPlayedAt.get(id) || 0;
    if (now - last < 80) return;
    this._lastSfxPlayedAt.set(id, now);

    const vol = this.sfxVolume;
    const cached = this._sfxBuffers.get(id);
    if (cached && this._playSfxBufferNode(cached, vol, false)) {
      return;
    }

    const ctx = this._ensureSfxContext();
    if (ctx && typeof fetch === 'function' && (!window.location || window.location.protocol !== 'file:')) {
      this._loadSfxBuffer(id).then((buf) => {
        if (buf && this._playSfxBufferNode(buf, this.sfxVolume, false)) {
          return;
        }
        this._playSfxFallbackHtmlAudio(id, this.sfxVolume);
      });
      return;
    }

    this._playSfxFallbackHtmlAudio(id, vol);
  }

  /**
   * 설정 화면 효과음 슬라이더 미리듣기 재생
   * - 드래그(input) 중에는 intervalMs(기본 200ms) 간격으로 스로틀
   * - 놓는 순간(change, force=true)에는 즉시 1회 확실히 재생
   * - Web Audio API 우선 재생으로 모바일에서도 재생 중인 BGM을 끊지 않음
   * - 음량이 0이면 무음(즉시 정지 후 미재생), 지정한 volume 값만 단독 적용
   * @param {string} [id='sfx_affinity_up']
   * @param {number} [volume]
   * @param {{ force?: boolean, intervalMs?: number }} [opts]
   * @returns {boolean} 실제로 재생을 트리거했으면 true
   */
  playPreviewSFX(id = 'sfx_affinity_up', volume = this.sfxVolume, opts = {}) {
    const vol = this._clampVolume(volume, 0);
    if (vol <= 0) {
      this.stopPreviewSFX();
      return false;
    }

    const force = !!opts.force;
    const intervalMs = Number(opts.intervalMs) || 200;
    const now = Date.now();

    if (!force && now - this._lastPreviewSfxAt < intervalMs) {
      return false;
    }
    this._lastPreviewSfxAt = now;

    const cached = this._sfxBuffers.get(id);
    if (cached && this._playSfxBufferNode(cached, vol, true)) {
      return true;
    }

    const ctx = this._ensureSfxContext();
    if (ctx && typeof fetch === 'function' && (!window.location || window.location.protocol !== 'file:')) {
      this._loadSfxBuffer(id).then((buf) => {
        if (buf && this._playSfxBufferNode(buf, vol, true)) {
          return;
        }
        this._playSfxFallbackHtmlAudio(id, vol);
      });
      return true;
    }

    if (!this._previewSfxAudio || this._previewSfxId !== id) {
      this.stopPreviewSFX();
      this._previewSfxAudio = new Audio(`assets/sfx/${id}.mp3`);
      this._previewSfxId = id;
    } else {
      try {
        this._previewSfxAudio.pause();
        this._previewSfxAudio.currentTime = 0;
      } catch (_) {}
    }

    this._previewSfxAudio.volume = vol;
    const playPromise = this._previewSfxAudio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(err => {
        console.warn(`[AudioManager] 미리듣기 SFX 재생 실패 (${id}):`, err);
      });
    }
    return true;
  }

  stopPreviewSFX() {
    if (this._previewSfxNode) {
      try {
        this._previewSfxNode.stop();
      } catch (_) {}
      this._previewSfxNode = null;
    }
    if (this._previewSfxAudio) {
      try {
        this._previewSfxAudio.pause();
        this._previewSfxAudio.currentTime = 0;
      } catch (_) {}
    }
  }
}

AudioManager.FADE_CONFIG = BGM_FADE_CONFIG;
AudioManager.BGM_IDS = ['bgm_title', 'bgm_morning', 'bgm_main', 'bgm_cafe', 'bgm_ending'];

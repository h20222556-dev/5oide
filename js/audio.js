/**
 * audio.js — 오디오 관리자
 * - BGM: assets/bgm/{id}.mp3 (브라우저 자동재생 정책으로 차단 시 첫 사용자 입력에서 자동 재개)
 * - SFX: assets/sfx/{id}.mp3 (짧은 쿨다운으로 중복 재생 방지)
 * - 설정 화면 실시간 음량 미리듣기(BGM/SFX) 및 닫기 시 원래 상태 복구 지원
 */

'use strict';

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
    /** @type {HTMLAudioElement|null} */
    this._fadingBgmAudio = null;
    /** @type {number|null} */
    this._fadingBgmTimer = null;
    this._boundUnlock = this._handleUserUnlock.bind(this);
  }

  _clampVolume(v, fallback = 0.5) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(1, n));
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
      this.currentBgm.volume = this.bgmVolume;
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

    if (this.currentBgm && this.bgmId === pendingId) {
      this.currentBgm.volume = this.bgmVolume;
      this.currentBgm.play().catch(err => {
        console.warn(`[AudioManager] BGM 재개 실패 (${pendingId}):`, err);
      });
    } else {
      this.playBGM(pendingId);
    }
  }

  /**
   * BGM을 재생합니다. 이미 같은 ID가 재생 중이면 무시합니다.
   * @param {string} id  assets/bgm/{id}.mp3
   */
  playBGM(id) {
    if (!id) return;
    if (this.bgmId === id && this.currentBgm && !this.currentBgm.paused && !this._isPreviewBgm) return;

    // 기존 BGM 정지
    this.stopBGM();

    const audio = new Audio(`assets/bgm/${id}.mp3`);
    audio.loop = true;
    audio.volume = this.bgmVolume;

    this.currentBgm = audio;
    this.bgmId = id;
    this._isPreviewBgm = false;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise.then(() => {
        // 빠른 씬 전환/스킵으로 이미 다른 BGM으로 바뀐 뒤 비동기 재생이 완료되면 즉시 정지 (중복 재생 방지)
        if (this.currentBgm !== audio) {
          try {
            audio.pause();
            audio.currentTime = 0;
          } catch (_) {}
        }
      }).catch(err => {
        if (this.currentBgm !== audio) return;
        if (err && err.name === 'AbortError') return;
        if (err && err.name === 'NotAllowedError') {
          this._pendingBgmId = id;
          this._bindAutoplayUnlock();
          return;
        }
        console.warn(`[AudioManager] BGM 재생 실패 (${id}):`, err);
      });
    }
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
    // 원래 재생 중이 아니었으므로 정지 상태를 그대로 유지 (bgmId 메타만 필요 시 비움)
    void prevId;
  }

  _cancelFadingBgm() {
    if (this._fadingBgmTimer !== null) {
      clearInterval(this._fadingBgmTimer);
      this._fadingBgmTimer = null;
    }
    if (this._fadingBgmAudio) {
      try {
        this._fadingBgmAudio.pause();
        this._fadingBgmAudio.currentTime = 0;
      } catch (_) {}
      this._fadingBgmAudio = null;
    }
  }

  /**
   * 현재 BGM을 아주 짧은 페이드 아웃(기본 220ms)으로 클릭 잡음 없이 정지합니다.
   * - 호출 즉시 currentBgm / bgmId를 비워 다음 씬이 같은 곡이더라도 처음부터 재생되게 합니다.
   * - 사용자 설정 음량(this.bgmVolume)은 절대 변경하지 않습니다.
   * @param {number} [durationMs=220]
   */
  fadeOutAndStopBGM(durationMs = 220) {
    this._cancelFadingBgm();
    this._pendingBgmId = null;
    this._unbindAutoplayUnlock();
    this._isPreviewBgm = false;
    this._previewBgmPrevId = null;

    const audio = this.currentBgm;
    this.currentBgm = null;
    this.bgmId = null;

    if (!audio) return;

    const startVol = Number.isFinite(audio.volume) ? audio.volume : this.bgmVolume;
    const dur = Math.max(0, Number(durationMs) || 0);
    if (dur <= 0 || startVol <= 0 || audio.paused) {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch (_) {}
      return;
    }

    this._fadingBgmAudio = audio;
    const startTime = Date.now();
    const stepMs = 20;

    this._fadingBgmTimer = setInterval(() => {
      if (this._fadingBgmAudio !== audio) {
        this._cancelFadingBgm();
        return;
      }
      const elapsed = Date.now() - startTime;
      const ratio = Math.max(0, 1 - elapsed / dur);
      try {
        audio.volume = startVol * ratio;
      } catch (_) {}

      if (elapsed >= dur) {
        this._cancelFadingBgm();
      }
    }, stepMs);
  }

  /**
   * 현재 BGM을 정지하고 초기화합니다.
   */
  stopBGM() {
    this._cancelFadingBgm();
    this._pendingBgmId = null;
    this._unbindAutoplayUnlock();
    this._isPreviewBgm = false;
    this._previewBgmPrevId = null;
    if (this.currentBgm) {
      try {
        this.currentBgm.pause();
        this.currentBgm.currentTime = 0;
      } catch (err) {
        console.warn('[AudioManager] BGM 정지 실패:', err);
      }
      this.currentBgm = null;
      this.bgmId = null;
    }
  }

  /**
   * SFX를 1회 재생합니다.
   * @param {string} id  assets/sfx/{id}.mp3
   */
  playSFX(id) {
    if (!id) return;
    if (this.sfxVolume <= 0) return;

    const now = Date.now();
    const last = this._lastSfxPlayedAt.get(id) || 0;
    if (now - last < 80) return;
    this._lastSfxPlayedAt.set(id, now);

    const audio = new Audio(`assets/sfx/${id}.mp3`);
    audio.volume = this.sfxVolume;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(err => {
        console.warn(`[AudioManager] SFX 재생 실패 (${id}):`, err);
      });
    }
  }

  /**
   * 설정 화면 효과음 슬라이더 미리듣기 재생
   * - 드래그(input) 중에는 intervalMs(기본 200ms) 간격으로 스로틀
   * - 놓는 순간(change, force=true)에는 즉시 1회 확실히 재생
   * - 같은 Audio 인스턴스를 재사용하여 소리가 겹치지 않도록 처음부터 재생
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
    if (this._previewSfxAudio) {
      try {
        this._previewSfxAudio.pause();
        this._previewSfxAudio.currentTime = 0;
      } catch (_) {}
    }
  }
}

AudioManager.BGM_IDS = ['bgm_title', 'bgm_morning', 'bgm_main', 'bgm_cafe', 'bgm_ending'];

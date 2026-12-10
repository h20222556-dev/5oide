/**
 * audio.js — 오디오 관리자
 * - BGM: assets/bgm/{id}.mp3 (브라우저 자동재생 정책으로 차단 시 첫 사용자 입력에서 자동 재개)
 * - SFX: assets/sfx/{id}.mp3 (짧은 쿨다운으로 중복 재생 방지)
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
    this._boundUnlock = this._handleUserUnlock.bind(this);
  }

  /**
   * BGM / SFX 볼륨을 설정합니다.
   * @param {number} bgm  0.0 ~ 1.0
   * @param {number} sfx  0.0 ~ 1.0
   */
  setVolumes(bgm, sfx) {
    this.bgmVolume = bgm;
    this.sfxVolume = sfx;
    if (this.currentBgm) {
      this.currentBgm.volume = this.bgmVolume;
    }
  }

  setBgmVolume(bgm) {
    this.bgmVolume = bgm;
    if (this.currentBgm) {
      this.currentBgm.volume = this.bgmVolume;
    }
  }

  setSfxVolume(sfx) {
    this.sfxVolume = sfx;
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
    if (this.bgmId === id && this.currentBgm && !this.currentBgm.paused) return;

    // 기존 BGM 정지
    this.stopBGM();

    const audio = new Audio(`assets/bgm/${id}.mp3`);
    audio.loop = true;
    audio.volume = this.bgmVolume;

    this.currentBgm = audio;
    this.bgmId = id;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(err => {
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
   * 현재 BGM을 정지하고 초기화합니다.
   */
  stopBGM() {
    this._pendingBgmId = null;
    this._unbindAutoplayUnlock();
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
}

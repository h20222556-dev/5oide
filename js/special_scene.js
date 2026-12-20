/**
 * special_scene.js — QR/숫자 코드 특별 장면(외전 Interlude) 재생기
 * - 본편 진행 상태(sceneId, dialogueIndex, affinity, choices, save slots)를 일절 건드리지 않고
 *   화면 전체를 덮는 별도 레이어에서 배경·스프라이트·특별 컷 씬·페이드 연출·대사를 재생한 뒤 원복합니다.
 * - URL 변경, 새 탭 열기, history 추가가 전혀 발생하지 않습니다.
 */

(function (global) {
  'use strict';

  const SEEN_STORAGE_KEY = 'specialScenesSeen';

  // 특별 컷 씬 이미지 경로 중앙 관리 (config/cutscenes.json 로드 실패 시 동일 기본값 사용)
  const DEFAULT_CUTSCENES = {
    skywalk: {
      male: 'assets/cutscenes/cutscene_skywalk_m.png',
      female: 'assets/cutscenes/cutscene_skywalk_f.png',
    },
    myeongdong: {
      male: 'assets/cutscenes/cutscene_myeongdong_m.png',
      female: 'assets/cutscenes/cutscene_myeongdong_f.png',
    },
    legoland: {
      male: 'assets/cutscenes/cutscene_legoland_m.png',
      female: 'assets/cutscenes/cutscene_legoland_f.png',
    },
    cafe: {
      male: 'assets/cutscenes/cutscene_cafe_m.png',
      female: 'assets/cutscenes/cutscene_cafe_f.png',
    },
  };

  const CHAR_ALIAS_MAP = {
    dakgogi: 'dakgalbi',
    dakgalbi: 'dakgalbi',
    '닭고기': 'dakgalbi',
    '닭갈비': 'dakgalbi',
    yangnyeom: 'yangnyeom',
    '양념': 'yangnyeom',
    goguma: 'goguma',
    '고구마': 'goguma',
    bokkeumbap: 'bokkeumbap',
    '볶음밥': 'bokkeumbap',
  };

  const DEFAULT_CHAR_COLORS = {
    dakgalbi: '#FFA94D',
    yangnyeom: '#FF6B6B',
    goguma: '#B197FC',
    bokkeumbap: '#FFE066',
    player: '#FF9ECD',
  };

  function recordSceneSeen(sceneId) {
    if (!sceneId) return;
    try {
      const raw = window.localStorage.getItem(SEEN_STORAGE_KEY);
      const map = raw ? JSON.parse(raw) : {};
      const next = (map && typeof map === 'object' && !Array.isArray(map)) ? map : {};
      if (!Object.prototype.hasOwnProperty.call(next, sceneId)) {
        next[sceneId] = new Date().toISOString();
        window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(next));
      }
    } catch (_) {
      // localStorage 차단 환경에서도 재생 정상 유지
    }
  }

  class SpecialScenePlayer {
    constructor(options) {
      const opts = options || {};
      this.engine = opts.engine || null;
      this.ui = opts.ui || null;
      this.qrTrigger = opts.qrTrigger || null;

      this._isPlaying = false;
      this._isClosing = false;
      this._isTransitioning = false;
      this._scene = null;
      this._lineIdx = 0;
      this._typingTimer = null;
      this._transitionTimers = [];
      this._isTyping = false;
      this._fullLineText = '';
      this._snapshot = null;
      this._lastTouchTime = 0;

      this._currentBg = null;
      this._currentOverlay = null;
      this._currentCutsceneKey = null;
      this._cutsceneActive = false;
      this._cutsceneRequestId = 0;
      this._cutsceneConfig = Object.assign({}, DEFAULT_CUTSCENES);
      this._cutsceneConfigLoaded = false;

      this._boundKeydown = this._handleKeydown.bind(this);
      this._boundResize = this._syncStageSize.bind(this);
      this._buildDom();
    }

    isPlaying() {
      return this._isPlaying;
    }

    _prefersReducedMotion() {
      return (
        (typeof document !== 'undefined' && document.body && document.body.classList.contains('reduced-motion')) ||
        (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      );
    }

    _buildDom() {
      let el = document.getElementById('special-scene-overlay');
      if (el) {
        this.overlay = el;
        this._cacheDom();
        return;
      }

      el = document.createElement('div');
      el.id = 'special-scene-overlay';
      el.className = 'special-scene-overlay hidden';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', '특별 장면');
      el.tabIndex = -1;

      el.innerHTML = `
        <div class="special-stage" id="special-stage">
          <div class="special-cg-stage" id="special-cg-stage">
            <div class="special-cg-blur-bg" id="special-cg-blur-bg" aria-hidden="true"></div>
            <img class="special-cg-img" id="special-cg-img" alt="" draggable="false" />
            <div class="special-cg-tint" id="special-cg-tint" aria-hidden="true"></div>
            <div class="special-cg-fallback hidden" id="special-cg-fallback">
              <span>특별 장면 이미지를 불러오지 못했어요.</span>
            </div>
          </div>

          <div class="characters-layer special-sprites-layer" id="special-sprites-layer" aria-hidden="true">
            <div class="char-slot left" id="special-slot-left"></div>
            <div class="char-slot center" id="special-slot-center"></div>
            <div class="char-slot right" id="special-slot-right"></div>
          </div>

          <div class="special-cutscene-layer hidden" id="special-cutscene-layer" aria-hidden="true">
            <div class="special-cutscene-blur" id="special-cutscene-blur"></div>
            <img class="special-cutscene-img" id="special-cutscene-img" alt="" draggable="false" />
          </div>

          <div class="special-transition-veil hidden" id="special-transition-veil" aria-hidden="true"></div>

          <button type="button" class="special-skip-btn" id="btn-special-skip" aria-label="특별 장면 건너뛰기">
            <span>건너뛰기</span>
          </button>

          <div class="special-dialogue-box" id="special-dialogue-box" aria-live="polite">
            <div class="special-speaker-name hidden" id="special-speaker-name">
              <span class="special-speaker-dot" id="special-speaker-dot" aria-hidden="true"></span>
              <span class="special-speaker-label" id="special-speaker-label"></span>
            </div>
            <div class="special-dialogue-text" id="special-dialogue-text"></div>
            <div class="special-dialogue-arrow hidden" id="special-dialogue-arrow" aria-hidden="true">▼</div>
          </div>
        </div>
      `;

      document.body.appendChild(el);
      this.overlay = el;
      this._cacheDom();
      this._bindEvents();
    }

    _cacheDom() {
      const q = (id) => document.getElementById(id);
      this.stageEl = q('special-stage');
      this.cgStageEl = q('special-cg-stage');
      this.blurBgEl = q('special-cg-blur-bg');
      this.cgImgEl = q('special-cg-img');
      this.cgTintEl = q('special-cg-tint');
      this.cgFallbackEl = q('special-cg-fallback');
      this.spritesLayer = q('special-sprites-layer');
      this.spriteSlots = {
        left: q('special-slot-left'),
        center: q('special-slot-center'),
        right: q('special-slot-right'),
      };
      this.cutsceneLayer = q('special-cutscene-layer');
      this.cutsceneBlurEl = q('special-cutscene-blur');
      this.cutsceneImgEl = q('special-cutscene-img');
      this.transitionVeil = q('special-transition-veil');
      this.skipBtn = q('btn-special-skip');
      this.dialogueBox = q('special-dialogue-box');
      this.speakerEl = q('special-speaker-name');
      this.speakerDotEl = q('special-speaker-dot');
      this.speakerLabelEl = q('special-speaker-label');
      this.textEl = q('special-dialogue-text');
      this.arrowEl = q('special-dialogue-arrow');
    }

    _bindEvents() {
      this.skipBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.finish();
      });

      this.overlay.addEventListener('touchstart', (e) => {
        if (e.target && e.target.closest('#btn-special-skip')) return;
        this._lastTouchTime = Date.now();
        this.advance();
      }, { passive: true });

      this.overlay.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target && e.target.closest('#btn-special-skip')) return;
        if (Date.now() - this._lastTouchTime < 350) return;
        this.advance();
      });

      this.cgImgEl.addEventListener('error', () => {
        this.cgImgEl.classList.add('hidden');
        this.blurBgEl.style.backgroundImage = '';
        this.cgFallbackEl.classList.remove('hidden');
      });
    }

    async _ensureCutsceneConfig() {
      if (this._cutsceneConfigLoaded) return this._cutsceneConfig;
      this._cutsceneConfigLoaded = true;
      try {
        const res = await fetch('config/cutscenes.json');
        if (res.ok) {
          const loaded = await res.json();
          if (loaded && typeof loaded === 'object') {
            this._cutsceneConfig = Object.assign({}, DEFAULT_CUTSCENES, loaded);
          }
        }
      } catch (err) {
        console.warn('[SpecialScenePlayer] config/cutscenes.json 로드 실패, 기본 경로 사용:', err);
      }
      return this._cutsceneConfig;
    }

    resolveCutsceneUrl(cutsceneKey) {
      if (!cutsceneKey) return null;
      const entry = this._cutsceneConfig[cutsceneKey] || DEFAULT_CUTSCENES[cutsceneKey];
      if (!entry) return null;
      const gender = this._getCurrentGender();
      return entry[gender] || entry.female || entry.male || null;
    }

    _getCurrentGender() {
      const g = this.engine?.state?.gender;
      return g === 'male' ? 'male' : 'female';
    }

    async loadScene(sceneId) {
      const safeId = String(sceneId || '').trim();
      if (!safeId || !/^[a-z0-9_-]+$/i.test(safeId)) {
        throw new Error('유효하지 않은 장면 ID입니다.');
      }
      await this._ensureCutsceneConfig();
      const res = await fetch(`data/special_scenes/${safeId}.json`);
      if (!res.ok) {
        throw new Error(`장면 파일 로드 실패 (HTTP ${res.status})`);
      }
      const data = await res.json();
      if (!data || !Array.isArray(data.lines) || data.lines.length === 0) {
        const emptyErr = new Error('장면 대사 데이터가 비어 있습니다.');
        emptyErr.code = 'EMPTY_SCENE';
        throw emptyErr;
      }
      return data;
    }

    /**
     * 특별 장면 재생 시작 (스냅샷 저장 -> 페이드 인 -> 대사 재생)
     * @returns {Promise<boolean>} 성공 여부
     */
    async play(sceneId) {
      if (this._isPlaying || this._isClosing) return false;
      let sceneData = null;
      try {
        sceneData = await this.loadScene(sceneId);
      } catch (err) {
        console.warn('[SpecialScenePlayer] 장면 로드 실패:', err);
        return false;
      }
      return this.playData(sceneData);
    }

    _preloadSceneAssets(sceneData) {
      const urls = new Set();
      if (sceneData.image) urls.add(sceneData.image);
      (sceneData.lines || []).forEach((line) => {
        if (line && line.background) urls.add(line.background);
      });
      urls.forEach((url) => {
        const img = new Image();
        img.src = url;
      });
    }

    playData(sceneData) {
      if (this._isPlaying || this._isClosing || !sceneData) return false;
      if (!Array.isArray(sceneData.lines) || sceneData.lines.length === 0) return false;

      this._isPlaying = true;
      this._isTransitioning = false;
      this._scene = sceneData;
      this._lineIdx = 0;
      this._currentBg = null;
      this._currentOverlay = null;
      this._currentCutsceneKey = null;
      this._cutsceneActive = false;
      this._clearTransitionTimers();
      this._resetTransitionVeil();
      this._hideCutsceneImmediate();

      // 1. 본편 게임 상태 스냅샷 및 일시 정지 (본편 진행 포인터/점수/선택지는 전혀 건드리지 않음)
      this._captureSnapshotAndPause();

      // 1-b. 외전 전용 BGM이 지정된 경우 재생 (종료 시 원래 BGM으로 복원)
      if (sceneData.bgm && this.engine?.audioManager && typeof this.engine.audioManager.playBGM === 'function') {
        this.engine.audioManager.playBGM(sceneData.bgm);
      }

      // 2. 배경 사전 로드 및 초기 화면 세팅
      this._preloadSceneAssets(sceneData);
      const firstLine = sceneData.lines[0] || {};
      this._renderImage(firstLine.background || sceneData.image, sceneData.title, firstLine.overlay || sceneData.overlay || null);
      this._clearAllSpriteSlots();

      // 3. 시청 기록 저장 (specialScenesSeen + 기록실 QR 외전 해금 연동)
      recordSceneSeen(sceneData.id);
      if (this.engine?.saveManager && typeof this.engine.saveManager.addQrSideSceneToGallery === 'function') {
        this.engine.saveManager.addQrSideSceneToGallery(sceneData.id);
      }

      // 4. 오버레이 표시 및 본편 #game-wrapper와 동일한 스테이지 비율 동기화 + 페이드 인 (0.4s)
      document.body.classList.add('is-special-scene-playing');
      this._syncStageSize();
      window.addEventListener('resize', this._boundResize);
      window.addEventListener('orientationchange', this._boundResize);
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', this._boundResize);
      }
      this.overlay.classList.remove('hidden', 'is-visible');
      void this.overlay.offsetWidth;
      this.overlay.classList.add('is-visible');

      document.addEventListener('keydown', this._boundKeydown, true);

      // 5. 첫 줄 대사 시작 및 포커스 이동
      this._renderLine(0);
      requestAnimationFrame(() => {
        if (this._isPlaying) {
          this.overlay.focus();
        }
      });

      return true;
    }

    _captureSnapshotAndPause() {
      const engine = this.engine;
      const renderer = engine ? engine.renderer : null;

      this._snapshot = {
        prevFocusEl: document.activeElement instanceof HTMLElement ? document.activeElement : null,
        isAuto: engine ? !!engine.state.isAuto : false,
        isSkip: engine ? !!engine.state.isSkip : false,
        wasSuppressed: this.qrTrigger ? !!this.qrTrigger.isSuppressed : false,
        prevBgmId: (typeof engine?.audioManager?.getActiveBgmId === 'function'
          ? engine.audioManager.getActiveBgmId()
          : engine?.audioManager?.bgmId) || null,
        hadSceneBgm: !!(this._scene && this._scene.bgm),
      };

      if (this.ui) {
        this.ui._specialSceneOpen = true;
      }
      if (this.qrTrigger) {
        this.qrTrigger.setSuppressed(true);
      }
      if (engine && typeof engine.pauseForModal === 'function') {
        engine.pauseForModal();
      }
      // 글자가 타이핑 중이던 본편 대사는 즉시 완성된 상태로 고정하여 복원 시 깔끔하게 이어짐
      if (renderer && typeof renderer.isTyping === 'function' && renderer.isTyping()) {
        if (typeof renderer.completeTyping === 'function') {
          renderer.completeTyping();
        }
      }
      // 진행 중이던 호감도 게이지 연출은 즉시 완료(정리)
      if (renderer && typeof renderer.clearLikeFeedback === 'function') {
        renderer.clearLikeFeedback();
      }
    }

    _restoreSnapshot() {
      const snap = this._snapshot;
      this._snapshot = null;

      document.body.classList.remove('is-special-scene-playing');

      if (this.ui) {
        this.ui._specialSceneOpen = false;
      }
      if (this.qrTrigger && snap) {
        this.qrTrigger.setSuppressed(snap.wasSuppressed);
      }
      if (this.engine && snap) {
        this.engine.state.isAuto = snap.isAuto;
        this.engine.state.isSkip = snap.isSkip;
        if (this.engine.audioManager) {
          if (snap.prevBgmId) {
            if (typeof this.engine.audioManager.playBGM === 'function') {
              this.engine.audioManager.playBGM(snap.prevBgmId);
            }
          } else if (snap.hadSceneBgm) {
            if (typeof this.engine.audioManager.fadeOutAndStopBGM === 'function') {
              this.engine.audioManager.fadeOutAndStopBGM();
            } else if (typeof this.engine.audioManager.stopBGM === 'function') {
              this.engine.audioManager.stopBGM();
            }
          }
        }
        if (typeof this.engine.resumeFromModal === 'function') {
          this.engine.resumeFromModal();
        }
      }
      if (snap && snap.prevFocusEl && typeof snap.prevFocusEl.focus === 'function') {
        try {
          snap.prevFocusEl.focus();
        } catch (_) {}
      }
    }

    _scheduleTransitionTimer(fn, delay) {
      const id = setTimeout(() => {
        this._transitionTimers = this._transitionTimers.filter((t) => t !== id);
        fn();
      }, delay);
      this._transitionTimers.push(id);
      return id;
    }

    _clearTransitionTimers() {
      this._transitionTimers.forEach((id) => clearTimeout(id));
      this._transitionTimers = [];
    }

    _resetTransitionVeil() {
      if (!this.transitionVeil) return;
      this.transitionVeil.classList.add('hidden');
      this.transitionVeil.classList.remove('is-visible', 'is-white', 'is-black', 'is-long', 'is-short');
    }

    _runTransition(kind, onMidpoint, onComplete) {
      this._clearTransitionTimers();
      const reduce = this._prefersReducedMotion();

      if (!this.transitionVeil || !kind) {
        if (typeof onMidpoint === 'function') onMidpoint();
        if (typeof onComplete === 'function') onComplete();
        return;
      }

      this._isTransitioning = true;
      const veil = this.transitionVeil;
      veil.classList.remove('hidden', 'is-visible', 'is-white', 'is-black', 'is-long', 'is-short');

      if (kind === 'long_white_fade') {
        veil.classList.add('is-white', 'is-long');
        const fadeOutMs = reduce ? 120 : 750;
        const holdMs = reduce ? 80 : 420;
        const fadeInMs = reduce ? 120 : 750;
        void veil.offsetWidth;
        veil.classList.add('is-visible');

        this._scheduleTransitionTimer(() => {
          if (!this._isPlaying || this._isClosing) return;
          if (typeof onMidpoint === 'function') onMidpoint();
          this._scheduleTransitionTimer(() => {
            if (!this._isPlaying || this._isClosing) return;
            veil.classList.remove('is-visible');
            this._scheduleTransitionTimer(() => {
              veil.classList.add('hidden');
              this._isTransitioning = false;
              if (this._isPlaying && !this._isClosing && typeof onComplete === 'function') {
                onComplete();
              }
            }, fadeInMs);
          }, holdMs);
        }, fadeOutMs);
        return;
      }

      if (kind === 'blackout') {
        veil.classList.add('is-black', 'is-long');
        const fadeOutMs = reduce ? 120 : 700;
        const holdMs = reduce ? 60 : 320;
        void veil.offsetWidth;
        veil.classList.add('is-visible');
        this._scheduleTransitionTimer(() => {
          if (typeof onMidpoint === 'function') onMidpoint();
          this._scheduleTransitionTimer(() => {
            this._isTransitioning = false;
            if (typeof onComplete === 'function') onComplete();
          }, holdMs);
        }, fadeOutMs);
        return;
      }

      // short_fade 또는 scene_change
      const isShort = kind === 'short_fade';
      veil.classList.add('is-black', 'is-short');
      const inMs = reduce ? 80 : (isShort ? 260 : 210);
      const holdMs = reduce ? 40 : (isShort ? 130 : 80);
      const outMs = reduce ? 80 : (isShort ? 260 : 210);
      void veil.offsetWidth;
      veil.classList.add('is-visible');

      this._scheduleTransitionTimer(() => {
        if (!this._isPlaying || this._isClosing) return;
        if (typeof onMidpoint === 'function') onMidpoint();
        this._scheduleTransitionTimer(() => {
          if (!this._isPlaying || this._isClosing) return;
          veil.classList.remove('is-visible');
          this._scheduleTransitionTimer(() => {
            veil.classList.add('hidden');
            this._isTransitioning = false;
            if (this._isPlaying && !this._isClosing && typeof onComplete === 'function') {
              onComplete();
            }
          }, outMs);
        }, holdMs);
      }, inMs);
    }

    _renderImage(imagePath, title, overlay) {
      if (this.cgTintEl) {
        this.cgTintEl.classList.remove('overlay-sunset', 'overlay-night');
        if (overlay === 'sunset') this.cgTintEl.classList.add('overlay-sunset');
        else if (overlay === 'night') this.cgTintEl.classList.add('overlay-night');
      }
      this._currentOverlay = overlay || null;

      if (imagePath && this._currentBg === imagePath && !this.cgImgEl.classList.contains('hidden')) {
        return;
      }
      this._currentBg = imagePath || null;

      if (imagePath) {
        this.cgFallbackEl.classList.add('hidden');
        this.cgImgEl.classList.remove('hidden');
        this.cgImgEl.src = imagePath;
        this.cgImgEl.alt = title || '특별 장면 이미지';
        this.blurBgEl.style.backgroundImage = `url('${imagePath}')`;
        if (this.stageEl) this.stageEl.style.setProperty('--special-bg-image', `url('${imagePath}')`);
      } else {
        this.cgImgEl.removeAttribute('src');
        this.cgImgEl.classList.add('hidden');
        this.blurBgEl.style.backgroundImage = '';
        if (this.stageEl) this.stageEl.style.removeProperty('--special-bg-image');
        this.cgFallbackEl.classList.remove('hidden');
      }
    }

    _hideCutsceneImmediate() {
      this._cutsceneRequestId++;
      this._cutsceneActive = false;
      this._currentCutsceneKey = null;
      if (this.cutsceneLayer) {
        this.cutsceneLayer.classList.add('hidden');
        this.cutsceneLayer.classList.remove('is-visible');
      }
      if (this.cutsceneImgEl) {
        this.cutsceneImgEl.removeAttribute('src');
      }
      if (this.cutsceneBlurEl) {
        this.cutsceneBlurEl.style.backgroundImage = '';
      }
      if (this.overlay) {
        this.overlay.classList.remove('is-cutscene-active');
      }
    }

    _applyCutscene(cutsceneKey, title) {
      if (!cutsceneKey) {
        if (this._cutsceneActive || this._currentCutsceneKey) {
          this._hideCutsceneImmediate();
        }
        return;
      }
      if (this._currentCutsceneKey === cutsceneKey && this._cutsceneActive) {
        return;
      }

      this._currentCutsceneKey = cutsceneKey;
      const url = this.resolveCutsceneUrl(cutsceneKey);
      if (!url) {
        console.warn(`[SpecialScenePlayer] 특별 컷 씬 경로를 찾을 수 없음 (key=${cutsceneKey}) — 기존 배경/캐릭터 유지`);
        this._cutsceneActive = false;
        this.overlay.classList.remove('is-cutscene-active');
        this.cutsceneLayer.classList.add('hidden');
        return;
      }

      const reqId = ++this._cutsceneRequestId;
      const probe = new Image();
      probe.onload = () => {
        if (!this._isPlaying || this._isClosing || reqId !== this._cutsceneRequestId) return;
        this._cutsceneActive = true;
        this.cutsceneImgEl.src = url;
        this.cutsceneImgEl.alt = title || '특별 컷 씬';
        this.cutsceneBlurEl.style.backgroundImage = `url('${url}')`;
        this.overlay.classList.add('is-cutscene-active');
        this.cutsceneLayer.classList.remove('hidden', 'is-visible');
        void this.cutsceneLayer.offsetWidth;
        this.cutsceneLayer.classList.add('is-visible');
      };
      probe.onerror = () => {
        if (reqId !== this._cutsceneRequestId) return;
        console.warn(`[SpecialScenePlayer] 특별 컷 씬 이미지 파일 없음 (${url}) — 기존 배경과 캐릭터를 유지합니다.`);
        this._cutsceneActive = false;
        this.overlay.classList.remove('is-cutscene-active');
        this.cutsceneLayer.classList.add('hidden');
        this.cutsceneLayer.classList.remove('is-visible');
      };
      probe.src = url;
    }

    _resolveSpriteUrl(charKey, expression, forcedGender) {
      const canonical = CHAR_ALIAS_MAP[charKey] || charKey;
      const gender = forcedGender === 'male' || forcedGender === 'female'
        ? forcedGender
        : this._getCurrentGender();
      const manifest = this.engine?.assetManifest || this.engine?.renderer?.assetManifest || null;
      const exprMap = manifest?.expressionMap?.[canonical] || {};
      const mappedExpr = exprMap[expression] || expression || 'default';
      const charTable = manifest?.characters?.[gender]?.[canonical] || null;
      if (charTable) {
        return charTable[mappedExpr] || charTable.default || null;
      }
      return null;
    }

    /**
     * 본편 #game-wrapper(ui.resizeGame)와 동일한 PC 16:9 / 모바일 세로 풀스크린 비율 적용
     */
    _syncStageSize() {
      if (!this.stageEl) return;
      const mode = typeof syncDeviceBodyClasses === 'function'
        ? syncDeviceBodyClasses()
        : {
            winW: window.innerWidth || 1280,
            winH: (window.visualViewport && window.visualViewport.height) || window.innerHeight || 720,
            isMobilePortrait: (window.innerWidth || 1280) <= 768 && (window.innerHeight || 720) > (window.innerWidth || 1280),
          };
      const { winW, winH, isMobilePortrait } = mode;

      if (isMobilePortrait) {
        this.stageEl.style.width = '100%';
        this.stageEl.style.height = `${Math.round(winH)}px`;
        this.stageEl.style.aspectRatio = 'unset';
      } else {
        const targetRatio = 16 / 9;
        let w = winW;
        let h = winW / targetRatio;
        if (h > winH) {
          h = winH;
          w = winH * targetRatio;
        }
        this.stageEl.style.width = `${Math.floor(w)}px`;
        this.stageEl.style.height = `${Math.floor(h)}px`;
        this.stageEl.style.aspectRatio = '16 / 9';
      }
    }

    _clearAllSpriteSlots() {
      const renderer = this.engine?.renderer;
      if (renderer && typeof renderer._clearCharacterSlots === 'function') {
        renderer._clearCharacterSlots(this.spriteSlots);
        return;
      }
      Object.values(this.spriteSlots).forEach((slot) => {
        if (!slot) return;
        slot.innerHTML = '';
        delete slot.dataset.charKey;
        delete slot.dataset.charId;
        delete slot.dataset.charExpr;
        slot.classList.remove('visible', 'is-speaking', 'is-dimmed', 'is-fading-out');
      });
    }

    _renderSprites(sprites, lineExpression, speakingCharId) {
      const list = Array.isArray(sprites) ? sprites.filter((sp) => sp && sp.character) : [];
      if (list.length === 0) {
        this._clearAllSpriteSlots();
        return;
      }

      const defaultPositions = list.length === 1
        ? ['center']
        : (list.length === 2 ? ['left', 'right'] : ['left', 'center', 'right']);

      const normalizedList = list.map((sp, i) => ({
        id: CHAR_ALIAS_MAP[sp.character] || sp.character,
        position: sp.position || defaultPositions[i] || 'center',
        expression: lineExpression || sp.expression || 'default',
      }));

      const gender = this._getCurrentGender();
      const speakingCanonical = speakingCharId ? (CHAR_ALIAS_MAP[speakingCharId] || speakingCharId) : null;
      const renderer = this.engine?.renderer;

      // 본편 렌더러의 공통 캐릭터 배치 컴포넌트(renderCharactersToSlots) 직접 재사용
      if (renderer && typeof renderer.renderCharactersToSlots === 'function') {
        renderer.renderCharactersToSlots(
          this.spriteSlots,
          normalizedList,
          speakingCanonical,
          gender,
          this.engine?.currentCharacters || null
        );
        return;
      }

      // 렌더러가 주입되지 않은 경량 테스트 환경 폴백 (본편과 동일한 .char-wrapper > img 구조)
      const usedPos = new Set(normalizedList.map((c) => c.position));
      Object.entries(this.spriteSlots).forEach(([pos, slot]) => {
        if (slot && !usedPos.has(pos)) {
          slot.innerHTML = '';
          delete slot.dataset.charKey;
          delete slot.dataset.charId;
          delete slot.dataset.charExpr;
          slot.classList.remove('visible', 'is-speaking', 'is-dimmed', 'is-fading-out');
        }
      });

      normalizedList.forEach((c) => {
        const slot = this.spriteSlots[c.position];
        if (!slot) return;
        const url = this._resolveSpriteUrl(c.id, c.expression);
        const charKey = `${c.id}|${url || 'placeholder'}|${c.expression}`;
        slot.classList.add('visible');

        if (slot.dataset.charKey !== charKey) {
          if (slot.dataset.charId === c.id && url) {
            const existingImg = slot.querySelector('.char-wrapper img');
            if (existingImg) {
              existingImg.src = url;
              slot.dataset.charKey = charKey;
              slot.dataset.charExpr = c.expression;
            } else {
              this._mountSpriteIntoSlot(slot, c.id, url, charKey, gender);
            }
          } else {
            this._mountSpriteIntoSlot(slot, c.id, url, charKey, gender);
          }
        }

        slot.classList.remove('is-speaking', 'is-dimmed', 'is-fading-out');
        if (speakingCanonical && speakingCanonical !== 'player' && normalizedList.length > 0) {
          slot.classList.add(c.id === speakingCanonical ? 'is-speaking' : 'is-dimmed');
        }
      });
    }

    _mountSpriteIntoSlot(slot, canonical, url, charKey, gender) {
      slot.innerHTML = '';
      slot.dataset.charKey = charKey;
      slot.dataset.charId = canonical;

      const wrap = document.createElement('div');
      wrap.className = 'char-wrapper';
      wrap.style.cssText = 'position:relative;width:100%;height:100%;display:flex;align-items:flex-end;justify-content:center;';

      if (url) {
        const img = document.createElement('img');
        img.src = url;
        img.alt = '';
        img.draggable = false;
        img.style.cssText = 'max-height:90%;max-width:100%;object-fit:contain;';
        img.onerror = () => {
          const box = document.createElement('div');
          box.className = 'special-sprite-placeholder';
          box.textContent = typeof getDisplayName === 'function'
            ? getDisplayName(canonical, gender)
            : canonical;
          img.replaceWith(box);
        };
        wrap.appendChild(img);
      } else {
        const box = document.createElement('div');
        box.className = 'special-sprite-placeholder';
        box.textContent = typeof getDisplayName === 'function'
          ? getDisplayName(canonical, gender)
          : canonical;
        wrap.appendChild(box);
      }
      slot.appendChild(wrap);
    }

    _getSpeakerColor(speakerId) {
      if (!speakerId) return null;
      const canonical = CHAR_ALIAS_MAP[speakerId] || speakerId;
      const charMeta = this.engine?.currentCharacters?.[canonical];
      if (charMeta && charMeta.color) return charMeta.color;
      return DEFAULT_CHAR_COLORS[canonical] || null;
    }

    _buildVariables() {
      const eng = this.engine;
      const gender = this._getCurrentGender();
      const chars = eng?.currentCharacters || {};
      return {
        player: eng?.state?.playerName || '주인공',
        dakgalbi: chars.dakgalbi?.name || (gender === 'male' ? '다고길' : '다곡희'),
        양념: chars.yangnyeom?.name || (gender === 'male' ? '양연우' : '양연미'),
        yangnyeom: chars.yangnyeom?.name || (gender === 'male' ? '양연우' : '양연미'),
        고구마: chars.goguma?.name || (gender === 'male' ? '고구민' : '고규미'),
        goguma: chars.goguma?.name || (gender === 'male' ? '고구민' : '고규미'),
        볶음밥: chars.bokkeumbap?.name || (gender === 'male' ? '박복검' : '박복은'),
        bokkeumbap: chars.bokkeumbap?.name || (gender === 'male' ? '박복검' : '박복은'),
      };
    }

    _resolveVars(text) {
      if (text == null) return '';
      const str = String(text);
      if (!str) return '';
      if (typeof resolveTextVariables === 'function') {
        return resolveTextVariables(str, this._buildVariables());
      }
      return str;
    }

    _applyLineVisuals(line) {
      const targetBg = line.background || this._scene?.image || null;
      const targetOverlay = Object.prototype.hasOwnProperty.call(line, 'overlay')
        ? line.overlay
        : (this._scene?.overlay || null);
      this._renderImage(targetBg, this._scene?.title, targetOverlay);

      const lineSprites = Array.isArray(line.sprites) ? line.sprites : (this._scene?.sprites || []);
      this._renderSprites(lineSprites, line.expression || null, line.speakerId || null);

      const targetCutscene = Object.prototype.hasOwnProperty.call(line, 'cutscene') ? line.cutscene : null;
      this._applyCutscene(targetCutscene, this._scene?.title);
    }

    _renderLine(idx) {
      this._clearTypingTimer();
      const lines = this._scene?.lines || [];
      const line = lines[idx];
      if (!line) {
        this._finishWithEndTransition();
        return;
      }

      if (line.transition) {
        // 전환 연출 중에는 대화창 내용을 잠시 비우고 클릭 차단
        this.textEl.textContent = '';
        this.arrowEl.classList.add('hidden');
        this.speakerEl.classList.add('hidden');
        this._runTransition(
          line.transition,
          () => {
            this._applyLineVisuals(line);
          },
          () => {
            this._startLineDialogue(line);
          }
        );
        return;
      }

      this._applyLineVisuals(line);
      this._startLineDialogue(line);
    }

    _startLineDialogue(line) {
      const speakerType = line.speakerType || (line.speaker ? 'normal' : 'narration');
      if (line.sfx) {
        if (this.engine?.audioManager && typeof this.engine.audioManager.playSFX === 'function') {
          this.engine.audioManager.playSFX(line.sfx);
        } else {
          console.warn(`[SpecialScenePlayer] 효과음 미재생 (${line.sfx}): 효과음 파일/오디오 매니저 없음`);
        }
      }

      const speakerText = speakerType === 'narration' ? '' : this._resolveVars(line.speaker || '').trim();
      const speakerColor = this._getSpeakerColor(line.speakerId);

      if (speakerText) {
        if (this.speakerLabelEl) {
          this.speakerLabelEl.textContent = speakerText;
        } else {
          this.speakerEl.textContent = speakerText;
        }
        if (this.speakerDotEl) {
          if (speakerColor) {
            this.speakerDotEl.style.backgroundColor = speakerColor;
            this.speakerDotEl.classList.remove('hidden');
          } else {
            this.speakerDotEl.classList.add('hidden');
          }
        }
        this.speakerEl.classList.remove('hidden');
      } else {
        if (this.speakerLabelEl) this.speakerLabelEl.textContent = '';
        this.speakerEl.classList.add('hidden');
      }

      this.textEl.classList.remove('special-text-vo', 'special-text-narration', 'special-text-large');
      if (speakerType === 'vo') {
        this.textEl.classList.add('special-text-vo');
      } else if (speakerType === 'narration') {
        this.textEl.classList.add('special-text-narration');
      }
      if (line.textLarge) {
        this.textEl.classList.add('special-text-large');
      }

      // 빈 문자열("") 대사도 오류 없이 표시하고 다음 입력을 기다림
      const rawText = typeof line.text === 'string' ? line.text : '';
      const resolvedText = this._resolveVars(rawText);
      this._fullLineText = resolvedText;

      const speed = Number(this.engine?.settings?.textSpeed) || 40;
      const reduceMotion = this._prefersReducedMotion();

      if (!resolvedText || reduceMotion || speed <= 0) {
        this.textEl.textContent = resolvedText;
        this._isTyping = false;
        this.arrowEl.classList.remove('hidden');
        return;
      }

      this.textEl.textContent = '';
      this.arrowEl.classList.add('hidden');
      this._isTyping = true;
      let pos = 0;

      this._typingTimer = setInterval(() => {
        pos++;
        this.textEl.textContent = resolvedText.slice(0, pos);
        if (pos >= resolvedText.length) {
          this._completeTyping();
        }
      }, speed);
    }

    _clearTypingTimer() {
      if (this._typingTimer !== null) {
        clearInterval(this._typingTimer);
        this._typingTimer = null;
      }
    }

    _completeTyping() {
      this._clearTypingTimer();
      this._isTyping = false;
      this.textEl.textContent = this._fullLineText;
      this.arrowEl.classList.remove('hidden');
    }

    advance() {
      if (!this._isPlaying || this._isClosing || this._isTransitioning) return;
      if (this._isTyping) {
        this._completeTyping();
        return;
      }
      const nextIdx = this._lineIdx + 1;
      if (nextIdx >= (this._scene?.lines?.length || 0)) {
        this._finishWithEndTransition();
      } else {
        this._lineIdx = nextIdx;
        this._renderLine(nextIdx);
      }
    }

    _finishWithEndTransition() {
      if (!this._isPlaying || this._isClosing) return;
      if (this._scene && this._scene.endTransition === 'blackout') {
        this.textEl.textContent = '';
        this.arrowEl.classList.add('hidden');
        this.speakerEl.classList.add('hidden');
        this._runTransition('blackout', null, () => {
          this.finish();
        });
        return;
      }
      this.finish();
    }

    _handleKeydown(e) {
      if (!this._isPlaying) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.finish();
        return;
      }
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (document.activeElement === this.skipBtn) {
          this.finish();
        } else {
          this.advance();
        }
        return;
      }
      if (e.key === 'Tab') {
        // 포커스를 오버레이 내부(건너뛰기 버튼)로 유지
        e.preventDefault();
        this.skipBtn.focus();
      }
    }

    finish() {
      if (!this._isPlaying || this._isClosing) return;
      this._isClosing = true;
      this._isTransitioning = false;
      this._clearTypingTimer();
      this._clearTransitionTimers();
      this._isTyping = false;

      document.removeEventListener('keydown', this._boundKeydown, true);
      window.removeEventListener('resize', this._boundResize);
      window.removeEventListener('orientationchange', this._boundResize);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', this._boundResize);
      }

      const reduceMotion = this._prefersReducedMotion();
      const done = () => {
        this.overlay.classList.add('hidden');
        this.overlay.classList.remove('is-visible', 'is-cutscene-active');
        this._clearAllSpriteSlots();
        this._hideCutsceneImmediate();
        this._resetTransitionVeil();
        this._scene = null;
        this._currentBg = null;
        this._currentOverlay = null;
        this._isPlaying = false;
        this._isClosing = false;
        this._restoreSnapshot();
      };

      if (reduceMotion) {
        done();
      } else {
        this.overlay.classList.remove('is-visible');
        setTimeout(done, 410);
      }
    }
  }

  SpecialScenePlayer.DEFAULT_CUTSCENES = DEFAULT_CUTSCENES;
  global.SpecialScenePlayer = SpecialScenePlayer;
})(typeof window !== 'undefined' ? window : globalThis);

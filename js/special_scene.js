/**
 * special_scene.js — QR/숫자 코드 특별 장면(Interlude) 재생기
 * - 본편 진행 상태(sceneId, dialogueIndex, affinity, choices, save slots)를 일절 건드리지 않고
 *   화면 전체를 덮는 별도 레이어에서 이미지·스프라이트·대사를 재생한 뒤 정확히 원복합니다.
 * - URL 변경, 새 탭 열기, history 추가가 전혀 발생하지 않습니다.
 */

(function (global) {
  'use strict';

  const SEEN_STORAGE_KEY = 'specialScenesSeen';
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
      this._scene = null;
      this._lineIdx = 0;
      this._typingTimer = null;
      this._isTyping = false;
      this._fullLineText = '';
      this._snapshot = null;
      this._lastTouchTime = 0;

      this._boundKeydown = this._handleKeydown.bind(this);
      this._buildDom();
    }

    isPlaying() {
      return this._isPlaying;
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
        <div class="special-cg-stage" id="special-cg-stage">
          <div class="special-cg-blur-bg" id="special-cg-blur-bg" aria-hidden="true"></div>
          <img class="special-cg-img" id="special-cg-img" alt="" draggable="false" />
          <div class="special-cg-fallback hidden" id="special-cg-fallback">
            <span>특별 장면 이미지를 불러오지 못했어요.</span>
          </div>
        </div>

        <div class="special-sprites-layer" id="special-sprites-layer" aria-hidden="true"></div>

        <button type="button" class="special-skip-btn" id="btn-special-skip" aria-label="특별 장면 건너뛰기">
          <span>건너뛰기</span>
        </button>

        <div class="special-dialogue-box" id="special-dialogue-box" aria-live="polite">
          <div class="special-speaker-name hidden" id="special-speaker-name"></div>
          <div class="special-dialogue-text" id="special-dialogue-text"></div>
          <div class="special-dialogue-arrow hidden" id="special-dialogue-arrow" aria-hidden="true">▼</div>
        </div>
      `;

      document.body.appendChild(el);
      this.overlay = el;
      this._cacheDom();
      this._bindEvents();
    }

    _cacheDom() {
      const q = (id) => document.getElementById(id);
      this.blurBgEl = q('special-cg-blur-bg');
      this.cgImgEl = q('special-cg-img');
      this.cgFallbackEl = q('special-cg-fallback');
      this.spritesLayer = q('special-sprites-layer');
      this.skipBtn = q('btn-special-skip');
      this.dialogueBox = q('special-dialogue-box');
      this.speakerEl = q('special-speaker-name');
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

    async loadScene(sceneId) {
      const safeId = String(sceneId || '').trim();
      if (!safeId || !/^[a-z0-9_-]+$/i.test(safeId)) {
        throw new Error('유효하지 않은 장면 ID입니다.');
      }
      const res = await fetch(`data/special_scenes/${safeId}.json`);
      if (!res.ok) {
        throw new Error(`장면 파일 로드 실패 (HTTP ${res.status})`);
      }
      const data = await res.json();
      if (!data || !Array.isArray(data.lines) || data.lines.length === 0) {
        throw new Error('장면 대사 데이터가 비어 있습니다.');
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

    playData(sceneData) {
      if (this._isPlaying || this._isClosing || !sceneData) return false;
      this._isPlaying = true;
      this._scene = sceneData;
      this._lineIdx = 0;

      // 1. 본편 게임 상태 스냅샷 및 일시 정지 (본편 진행 포인터/점수/선택지는 전혀 건드리지 않음)
      this._captureSnapshotAndPause();

      // 2. 배경 이미지 및 스프라이트 세팅
      this._renderImage(sceneData.image, sceneData.title);
      this._renderSprites(sceneData.sprites || []);

      // 3. 시청 기록 저장 (specialScenesSeen)
      recordSceneSeen(sceneData.id);

      // 4. 오버레이 표시 및 페이드 인 (0.4s)
      document.body.classList.add('is-special-scene-playing');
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

    _renderImage(imagePath, title) {
      if (imagePath) {
        this.cgFallbackEl.classList.add('hidden');
        this.cgImgEl.classList.remove('hidden');
        this.cgImgEl.src = imagePath;
        this.cgImgEl.alt = title || '특별 장면 이미지';
        this.blurBgEl.style.backgroundImage = `url('${imagePath}')`;
      } else {
        this.cgImgEl.removeAttribute('src');
        this.cgImgEl.classList.add('hidden');
        this.blurBgEl.style.backgroundImage = '';
        this.cgFallbackEl.classList.remove('hidden');
      }
    }

    _resolveSpriteUrl(charKey, expression, forcedGender) {
      const canonical = CHAR_ALIAS_MAP[charKey] || charKey;
      const gender = forcedGender === 'male' || forcedGender === 'female'
        ? forcedGender
        : (this.engine?.state?.gender || 'female');
      const manifest = this.engine?.assetManifest || this.engine?.renderer?.assetManifest || null;
      const charTable = manifest?.characters?.[gender]?.[canonical] || null;
      if (charTable) {
        return charTable[expression] || charTable.default || null;
      }
      return null;
    }

    _renderSprites(sprites, lineExpression) {
      this.spritesLayer.innerHTML = '';
      if (!Array.isArray(sprites) || sprites.length === 0) return;

      sprites.forEach((sp) => {
        if (!sp || !sp.character) return;
        const expr = lineExpression || sp.expression || 'default';
        const url = this._resolveSpriteUrl(sp.character, expr, sp.gender);

        if (url) {
          const img = document.createElement('img');
          img.className = 'special-sprite-img';
          img.src = url;
          img.alt = '';
          img.draggable = false;
          img.onerror = () => {
            const box = document.createElement('div');
            box.className = 'special-sprite-placeholder';
            box.textContent = typeof getDisplayName === 'function'
              ? getDisplayName(sp.character, sp.gender || this.engine?.state?.gender || 'female')
              : sp.character;
            img.replaceWith(box);
          };
          this.spritesLayer.appendChild(img);
        } else {
          const box = document.createElement('div');
          box.className = 'special-sprite-placeholder';
          box.textContent = typeof getDisplayName === 'function'
            ? getDisplayName(sp.character, sp.gender || this.engine?.state?.gender || 'female')
            : sp.character;
          this.spritesLayer.appendChild(box);
        }
      });
    }

    _buildVariables() {
      const eng = this.engine;
      const gender = eng?.state?.gender || 'female';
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

    _renderLine(idx) {
      this._clearTypingTimer();
      const lines = this._scene?.lines || [];
      const line = lines[idx];
      if (!line) {
        this.finish();
        return;
      }

      // 줄에 expression이 명시되어 있으면 스프라이트 표정 갱신
      if (line.expression && Array.isArray(this._scene.sprites) && this._scene.sprites.length > 0) {
        this._renderSprites(this._scene.sprites, line.expression);
      }

      const speakerText = this._resolveVars(line.speaker || '').trim();
      if (speakerText) {
        this.speakerEl.textContent = speakerText;
        this.speakerEl.classList.remove('hidden');
      } else {
        this.speakerEl.textContent = '';
        this.speakerEl.classList.add('hidden');
      }

      // 빈 문자열("") 대사도 오류 없이 표시하고 다음 입력을 기다림
      const rawText = typeof line.text === 'string' ? line.text : '';
      const resolvedText = this._resolveVars(rawText);
      this._fullLineText = resolvedText;

      const speed = Number(this.engine?.settings?.textSpeed) || 40;
      const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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
      if (!this._isPlaying || this._isClosing) return;
      if (this._isTyping) {
        this._completeTyping();
        return;
      }
      const nextIdx = this._lineIdx + 1;
      if (nextIdx >= (this._scene?.lines?.length || 0)) {
        this.finish();
      } else {
        this._lineIdx = nextIdx;
        this._renderLine(nextIdx);
      }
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
      this._clearTypingTimer();
      this._isTyping = false;

      document.removeEventListener('keydown', this._boundKeydown, true);

      const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const done = () => {
        this.overlay.classList.add('hidden');
        this.overlay.classList.remove('is-visible');
        this.spritesLayer.innerHTML = '';
        this._scene = null;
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

  global.SpecialScenePlayer = SpecialScenePlayer;
})(typeof window !== 'undefined' ? window : globalThis);

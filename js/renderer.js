/**
 * renderer.js — DOM 조작, 텍스트 타이핑, 홍조/자막/휴대폰 연출, 선택지 및 모달 렌더러
 */

'use strict';

class Renderer {
  constructor() {
    // ─── DOM 요소 캐시 ────────────────────────────────────────────────────────
    this.screenTitle = document.getElementById('screen-title');
    this.screenGame = document.getElementById('screen-game');
    this.gameWrapper = document.getElementById('game-wrapper');

    this.bgLayer = document.getElementById('game-background');
    this.bgPlaceholder = document.getElementById('bg-placeholder-text');
    this.charactersLayer = document.getElementById('characters-layer');
    this.timeLabel = document.getElementById('time-label');
    this.affinityBar = document.getElementById('affinity-bar');

    this.dialogueBox = document.getElementById('dialogue-box');
    this.speakerName = document.getElementById('speaker-name');
    this.dialogueText = document.getElementById('dialogue-text');
    this.dialogueArrow = document.getElementById('dialogue-arrow');
    this.centerNarrationBox = document.getElementById('center-narration-box');
    this.centerNarrationSpeaker = document.getElementById('center-narration-speaker');
    this.centerNarrationText = document.getElementById('center-narration-text');
    this.centerNarrationArrow = document.getElementById('center-narration-arrow');
    this.choicesDimOverlay = document.getElementById('choices-dim-overlay');
    this.choicesContainer = document.getElementById('choices-container');
    this.placeTitleCard = document.getElementById('place-title-card');
    this.placeTitleText = document.getElementById('place-title-text');

    this.chapterOverlay = document.getElementById('chapter-title-overlay');
    this.chapterTitleText = document.getElementById('chapter-title-text');
    this.subtitleOverlay = document.getElementById('subtitle-overlay');
    this.subtitleText = document.getElementById('subtitle-text');

    this.phoneOverlay = document.getElementById('phone-message-overlay');
    this.phonePartnerName = document.getElementById('phone-partner-name');
    this.phoneMessagesList = document.getElementById('phone-messages-list');
    this.btnClosePhone = document.getElementById('btn-close-phone');
    this.chatListOverlay = document.getElementById('chat-list-overlay');
    this.promoBillboard = document.getElementById('promo-billboard-overlay');
    this.sceneFadeOverlay = document.getElementById('scene-fade-overlay');
    this.saveToast = document.getElementById('save-toast');
    this._toastTimer = null;
    this._toastHideTimer = null;
    this._billboardActive = false;
    this._preloadedUrls = new Set();
    this._loadedUrls = new Set();
    this._currentCgKey = null;
    this.transitionMode = 'cut';
    this.showChoiceImages = false;
    this.showLikeFeedbackEnabled = true;
    this.likeGauge = typeof LikeGauge === 'function'
      ? new LikeGauge(() => this.gameWrapper || document.body)
      : null;

    // 모달들
    this.genderModal = document.getElementById('modal-gender');
    this.nameModal = document.getElementById('modal-name');
    this.saveModal = document.getElementById('modal-save');
    this.settingsModal = document.getElementById('modal-settings');
    this.galleryModal = document.getElementById('modal-gallery');
    this.debugPanel = document.getElementById('debug-panel');
    this.debugStats = document.getElementById('debug-stats');
    this.debugSceneSelect = document.getElementById('debug-scene-select');

    this.autoBtn = document.getElementById('btn-auto');
    this.skipBtn = document.getElementById('btn-skip');

    // 타이핑 타이머 및 연출 상태
    this._typingTimer = null;
    this._typingText = '';
    this._typingPlain = '';
    this._typingTokens = [];
    this._typingIdx = 0;
    this._typingCallback = null;
    this._isCenterMode = false;
    this._lastBoxMode = null;
    this._choiceSelectPending = false;
    this._placeCardTimers = [];
    this._placeCardDone = null;
    this.reducedMotion = false;
    this.assetManifest = null;
    this.backgroundsConfig = null;
  }

  setAssetManifest(manifest) {
    this.assetManifest = manifest || null;
    if (this.likeGauge) this.likeGauge.setAssetManifest(this.assetManifest);
  }

  setBackgroundsConfig(bgConfig) {
    this.backgroundsConfig = bgConfig || null;
  }

  /**
   * 배경 ID와 성별을 받아 실제 이미지 경로와 초점(background-position)을 반환합니다.
   * - config/backgrounds.json 우선 조회 (성별별 객체 또는 단일 경로 지원)
   * - 성별별 항목에서 요청 성별이 누락되면 반대 성별로 대체하지 않고 null 반환
   */
  resolveBackground(bgId, gender = 'female') {
    if (!bgId || bgId === 'bg_black') return { url: null, focus: '50% 50%' };

    const entry = this.backgroundsConfig && Object.prototype.hasOwnProperty.call(this.backgroundsConfig, bgId)
      ? this.backgroundsConfig[bgId]
      : null;

    if (entry !== null && entry !== undefined) {
      if (typeof entry === 'string') {
        return { url: entry, focus: '50% 50%' };
      }
      if (typeof entry === 'object') {
        const focus = entry.focus || '50% 50%';
        const isGendered = Object.prototype.hasOwnProperty.call(entry, 'female')
          || Object.prototype.hasOwnProperty.call(entry, 'male');
        if (isGendered) {
          const gKey = gender === 'male' ? 'male' : 'female';
          if (entry[gKey]) {
            return { url: entry[gKey], focus };
          }
          console.warn(`[Renderer] 성별(${gKey})에 해당하는 배경 경로가 없습니다: ${bgId}`);
          return { url: null, focus };
        }
        if (entry.src) {
          return { url: entry.src, focus };
        }
      }
    }

    const manifestPath = this.assetManifest?.backgrounds?.[bgId] || null;
    return { url: manifestPath, focus: '50% 50%' };
  }

  setLikeFeedbackEnabled(enabled) {
    this.showLikeFeedbackEnabled = enabled !== false;
    if (this.likeGauge) this.likeGauge.setEnabled(this.showLikeFeedbackEnabled);
  }

  clearLikeFeedback() {
    if (this.likeGauge) this.likeGauge.clear();
  }

  // ─── 화면 전환 ─────────────────────────────────────────────────────────────

  showScreen(screenId) {
    if (this.screenTitle) this.screenTitle.classList.toggle('active', screenId === 'title');
    if (this.screenGame) this.screenGame.classList.toggle('active', screenId === 'game');
    if (typeof this.onScreenChange === 'function') {
      this.onScreenChange(screenId);
    }
  }

  setTitleBackground(gender = 'female') {
    const titleBg = document.getElementById('title-bg');
    if (!titleBg) return;
    const key = gender === 'male' ? 'bg_title_m' : 'bg_title_f';
    const url = this.assetManifest?.backgrounds?.[key] || `assets/backgrounds/${key}.png`;
    titleBg.style.backgroundImage = `url('${url}')`;
    const heroImg = document.getElementById('title-mobile-hero-img');
    if (heroImg) {
      heroImg.src = url;
    }
  }

  showTitleWithFade() {
    this.showScreen('title');
    if (!this.screenTitle) return;
    this.screenTitle.classList.remove('title-fade-in');
    void this.screenTitle.offsetWidth;
    this.screenTitle.classList.add('title-fade-in');
    setTimeout(() => {
      if (this.screenTitle) this.screenTitle.classList.remove('title-fade-in');
    }, 600);
  }

  preloadImage(url) {
    if (!url || this._preloadedUrls.has(url)) return;
    this._preloadedUrls.add(url);
    const img = new Image();
    img.onload = () => { this._loadedUrls.add(url); };
    img.src = url;
    if (img.complete && img.naturalWidth > 0) this._loadedUrls.add(url);
  }

  preloadBackground(bgId, overlay = null, gender = 'female') {
    if (!bgId || bgId === 'bg_black') return;
    let resolvedId = bgId;
    if (bgId === 'bg_hotel') resolvedId = overlay === 'night' ? 'bg_hotel_night' : 'bg_hotel_morning';
    else if (bgId === 'bg_promo_video') resolvedId = gender === 'male' ? 'bg_day3_billboard_m' : 'bg_day3_billboard_f';
    const { url } = this.resolveBackground(resolvedId, gender);
    if (url) this.preloadImage(url);
  }

  preloadCharacterSprites(gender = 'female') {
    const table = this.assetManifest?.characters?.[gender];
    if (!table) return;
    for (const exprs of Object.values(table)) {
      for (const url of Object.values(exprs || {})) {
        this.preloadImage(url);
      }
    }
  }

  // ─── 배경 렌더링 ───────────────────────────────────────────────────────────

  setBackground(bgId, overlay = null, gender = 'female') {
    if (!this.bgLayer) return;

    // #9 Day 3 전광판 홍보 장면: 제작한 남/여 전광판 배경 이미지를 전체 배경으로 표시 (중복 스탠딩 숨김)
    if (bgId === 'bg_promo_video') {
      this.hidePromoBillboard();
      this._billboardActive = true;
      this._clearAllCharacterSlots();
      const billboardKey = gender === 'male' ? 'bg_day3_billboard_m' : 'bg_day3_billboard_f';
      this._renderBackgroundImage(billboardKey, null);
      return;
    }

    this.hidePromoBillboard();

    // 숙소 내부: 아침/밤 전용 이미지 사용 (밤 이미지에 이중 어두움 오버레이 미적용)
    let resolvedId = bgId;
    let effectiveOverlay = overlay;
    if (bgId === 'bg_hotel') {
      if (overlay === 'night') {
        resolvedId = 'bg_hotel_night';
        effectiveOverlay = null;
      } else {
        resolvedId = 'bg_hotel_morning';
        effectiveOverlay = null;
      }
    }

    this._renderBackgroundImage(resolvedId, effectiveOverlay, gender);
  }

  _renderBackgroundImage(resolvedId, overlay = null, gender = 'female') {
    if (!this.bgLayer) return;

    this.bgLayer.classList.remove('overlay-sunset', 'overlay-night', 'overlay-blur');
    if (overlay === 'sunset') this.bgLayer.classList.add('overlay-sunset');
    else if (overlay === 'night') this.bgLayer.classList.add('overlay-night');
    else if (overlay === 'blur') {
      const cfg = this.assetManifest?.brochureEffect || { blurPx: 8, dim: 0.25 };
      this.bgLayer.style.setProperty('--brochure-blur', `${cfg.blurPx ?? 8}px`);
      this.bgLayer.style.setProperty('--brochure-dim', `${cfg.dim ?? 0.25}`);
      this.bgLayer.classList.add('overlay-blur');
    }

    if (!resolvedId || resolvedId === 'bg_black') {
      this.bgLayer.style.backgroundImage = '';
      this.bgLayer.style.backgroundPosition = '50% 50%';
      this.bgLayer.style.backgroundColor = '#000';
      if (this.gameWrapper) this.gameWrapper.style.removeProperty('--game-bg-image');
      if (this.bgPlaceholder) this.bgPlaceholder.style.display = 'none';
      return;
    }

    const { url: manifestPath, focus } = this.resolveBackground(resolvedId, gender);
    const label = this.assetManifest?.backgroundLabels?.[resolvedId] || resolvedId;

    const showPlaceholder = () => {
      console.warn(`[Renderer] 배경 이미지 로드 실패 또는 미등록 (${resolvedId}, gender=${gender}): ${manifestPath || '없음'}`);
      this.bgLayer.style.backgroundImage = '';
      this.bgLayer.style.backgroundPosition = '50% 50%';
      this.bgLayer.style.backgroundColor = '#1e2438';
      if (this.gameWrapper) this.gameWrapper.style.removeProperty('--game-bg-image');
      if (this.bgPlaceholder) {
        this.bgPlaceholder.textContent = `[배경 임시 이미지: ${label}]`;
        this.bgPlaceholder.style.display = 'block';
      }
    };

    if (!manifestPath) {
      showPlaceholder();
      return;
    }

    if (this.bgLayer.dataset.bgUrl === manifestPath && this.bgLayer.style.backgroundImage) {
      this.bgLayer.style.backgroundPosition = focus || '50% 50%';
      if (this.gameWrapper) this.gameWrapper.style.setProperty('--game-bg-image', `url('${manifestPath}')`);
      if (this.bgPlaceholder) this.bgPlaceholder.style.display = 'none';
      return;
    }

    const applyBgNow = () => {
      this.bgLayer.dataset.bgUrl = manifestPath;
      this.bgLayer.style.backgroundImage = `url('${manifestPath}')`;
      this.bgLayer.style.backgroundPosition = focus || '50% 50%';
      this.bgLayer.style.backgroundColor = '';
      if (this.gameWrapper) this.gameWrapper.style.setProperty('--game-bg-image', `url('${manifestPath}')`);
      if (this.bgPlaceholder) this.bgPlaceholder.style.display = 'none';
    };

    const doSwap = () => {
      // 프리로드 완료된 이미지는 같은 프레임에서 즉시 동기 교체 (깜빡임 없음)
      if (this._loadedUrls.has(manifestPath)) {
        applyBgNow();
        return;
      }
      const img = new Image();
      img.onload = () => {
        this._loadedUrls.add(manifestPath);
        applyBgNow();
      };
      img.onerror = showPlaceholder;
      img.src = manifestPath;
      if (img.complete && img.naturalWidth > 0) {
        this._loadedUrls.add(manifestPath);
        applyBgNow();
      }
    };

    if (!this._fastSkipMode && this.transitionMode === 'fade' && this.sceneFadeOverlay && this.bgLayer.dataset.bgUrl) {
      const ov = this.sceneFadeOverlay;
      ov.classList.remove('hidden');
      void ov.offsetWidth;
      ov.classList.add('visible');
      setTimeout(() => {
        doSwap();
        ov.classList.remove('visible');
        setTimeout(() => ov.classList.add('hidden'), 190);
      }, 180);
    } else {
      doSwap();
    }
  }

  showPromoBillboard(gender = 'female') {
    if (!this.promoBillboard) return;
    this._billboardActive = true;
    // 전광판이 보이는 동안에는 다른 캐릭터 스프라이트를 표시하지 않음
    this._clearAllCharacterSlots();

    const key = gender === 'male' ? 'bg_promo_video_m' : 'bg_promo_video_f';
    const imgPath = this.assetManifest?.backgrounds?.[key] || null;
    const dakName = typeof getDisplayName === 'function' ? getDisplayName('dakgalbi', gender) : '닭고기';

    const screenContent = imgPath
      ? `<img src="${imgPath}" alt="${dakName} 홍보 영상">`
      : `<div class="billboard-placeholder">
           <div class="billboard-placeholder-name">${dakName} 홍보 영상</div>
           <div class="billboard-placeholder-sub">여성 버전 이미지 준비 중</div>
         </div>`;

    this.promoBillboard.innerHTML = `
      <div class="billboard-structure">
        <div class="billboard-frame">
          <div class="billboard-screen">
            ${screenContent}
            <div class="billboard-subtitle">춘천 → 남이섬 직행 수상버스 약 40분</div>
          </div>
        </div>
        <div class="billboard-poles">
          <div class="billboard-pole"></div>
          <div class="billboard-pole"></div>
        </div>
      </div>
    `;

    const imgEl = this.promoBillboard.querySelector('.billboard-screen img');
    if (imgEl) {
      imgEl.onerror = () => {
        const screen = this.promoBillboard.querySelector('.billboard-screen');
        if (screen) {
          screen.innerHTML = `
            <div class="billboard-placeholder">
              <div class="billboard-placeholder-name">${dakName} 홍보 영상</div>
              <div class="billboard-placeholder-sub">${gender === 'female' ? '여성 버전 이미지 준비 중' : '이미지 준비 중'}</div>
            </div>
            <div class="billboard-subtitle">춘천 → 남이섬 직행 수상버스 약 40분</div>
          `;
        }
      };
    }

    this.promoBillboard.classList.remove('hidden');
  }

  hidePromoBillboard() {
    this._billboardActive = false;
    if (this.promoBillboard) {
      this.promoBillboard.classList.add('hidden');
      this.promoBillboard.innerHTML = '';
    }
  }

  _clearCharacterSlots(slots) {
    const slotList = Object.values(slots || {});
    const layer = slotList.find(Boolean)?.parentElement || null;
    if (layer) layer.dataset.charCount = '0';
    slotList.forEach(s => {
      if (s) {
        s.innerHTML = '';
        delete s.dataset.charKey;
        delete s.dataset.charId;
        delete s.dataset.charExpr;
        s.classList.remove('visible', 'is-speaking', 'is-dimmed', 'is-fading-out');
      }
    });
  }

  _clearAllCharacterSlots() {
    this._clearCharacterSlots({
      left: document.getElementById('char-slot-left'),
      center: document.getElementById('char-slot-center'),
      right: document.getElementById('char-slot-right'),
    });
  }

  setTime(timeStr) {
    if (!this.timeLabel) return;
    if (this._hudVisible === false) {
      this.timeLabel.style.display = 'none';
      return;
    }
    this.timeLabel.textContent = timeStr || '';
    this.timeLabel.style.display = timeStr ? 'block' : 'none';
  }

  // ─── 캐릭터 렌더링 (밝기 일정 + 표정 전환 깜빡임 방지 + 여성 임시 박스) ──

  setCharacters(characterList, speakingId, gender = 'female', charactersMap = null) {
    // 전광판 홍보 영상이 표시 중이면 별도 캐릭터 스프라이트를 올리지 않음
    if (this._billboardActive) {
      this._clearAllCharacterSlots();
      return;
    }

    const slots = {
      left: document.getElementById('char-slot-left'),
      center: document.getElementById('char-slot-center'),
      right: document.getElementById('char-slot-right'),
    };
    this.renderCharactersToSlots(slots, characterList, speakingId, gender, charactersMap);
  }

  /**
   * 본편과 QR 외전이 공통으로 사용하는 캐릭터 슬롯 렌더러
   * @param {{left?: HTMLElement, center?: HTMLElement, right?: HTMLElement}} slots
   */
  renderCharactersToSlots(slots, characterList, speakingId, gender = 'female', charactersMap = null) {
    if (!slots) return;

    const list = Array.isArray(characterList) ? characterList : [];
    const layer = Object.values(slots).find(Boolean)?.parentElement || null;
    if (layer) layer.dataset.charCount = String(list.length);
    const usedPositions = new Set(list.map(c => c.position || 'center'));

    // 더 이상 사용하지 않는 슬롯만 비움 (유지되는 캐릭터는 깜빡임 없이 보존)
    for (const [pos, s] of Object.entries(slots)) {
      if (s && !usedPositions.has(pos)) {
        s.innerHTML = '';
        delete s.dataset.charKey;
        delete s.dataset.charId;
        delete s.dataset.charExpr;
        s.classList.remove('visible', 'is-speaking', 'is-dimmed', 'is-fading-out');
      }
    }

    if (list.length === 0) return;

    list.forEach(c => {
      const pos = c.position || 'center';
      const slot = slots[pos];
      if (!slot) return;
      slot.classList.add('visible');

      const rawExpr = c.expression || '기본';
      const displayName = (charactersMap && charactersMap[c.id]?.name)
        || (typeof getDisplayName === 'function' ? getDisplayName(c.id, gender) : c.id);

      const exprMap = this.assetManifest?.expressionMap?.[c.id] || {};
      const genderTable = this.assetManifest?.characters?.[gender]?.[c.id] || {};
      const mappedKey = c.id === 'bokkeumbap'
        ? 'default'
        : (exprMap[rawExpr] || (genderTable[rawExpr] ? rawExpr : 'default'));
      const imgPath = genderTable[mappedKey] || genderTable['default'] || null;

      const charKey = `${c.id}|${imgPath || 'placeholder'}|${rawExpr}|${displayName}`;
      // 같은 캐릭터·같은 표정이면 아무것도 다시 그리지 않음
      if (slot.dataset.charKey === charKey) return;

      // 같은 캐릭터의 표정만 바뀌는 경우: 기존 <img>의 src만 즉시 교체하여 깜빡임 방지
      if (slot.dataset.charId === c.id && imgPath) {
        const existingImg = slot.querySelector('.char-wrapper img');
        if (existingImg) {
          existingImg.alt = `${displayName} (${rawExpr})`;
          existingImg.src = imgPath;
          slot.dataset.charKey = charKey;
          slot.dataset.charExpr = rawExpr;
          return;
        }
      }

      slot.innerHTML = '';
      slot.dataset.charKey = charKey;
      slot.dataset.charId = c.id;
      slot.dataset.charExpr = rawExpr;

      const wrap = document.createElement('div');
      wrap.className = 'char-wrapper';
      wrap.style.cssText = 'position:relative;width:100%;height:100%;display:flex;align-items:flex-end;justify-content:center;';

      if (!imgPath) {
        wrap.innerHTML = this._makePlaceholderBox(c.id, displayName, rawExpr);
        slot.appendChild(wrap);
        return;
      }

      const img = document.createElement('img');
      img.className = 'char-sprite-img';
      img.alt = `${displayName} (${rawExpr})`;
      img.draggable = false;

      img.onerror = () => {
        wrap.innerHTML = this._makePlaceholderBox(c.id, displayName, rawExpr);
      };
      img.src = imgPath;
      wrap.appendChild(img);
      slot.appendChild(wrap);
    });

    // 작업 2: 말하는 캐릭터만 밝게, 나머지 캐릭터는 살짝 어둡게
    const spkStr = String(speakingId || '');
    const speakingIds = new Set();
    if (spkStr && !spkStr.includes('주인공') && !spkStr.includes('안내방송') && !spkStr.includes('관광객')) {
      const checks = [
        ['dakgalbi', ['닭갈비', '닭고기', '다고길', '다곡희', 'dakgalbi', 'dakgogi']],
        ['yangnyeom', ['양념', '양연우', '양연미', 'yangnyeom']],
        ['goguma', ['고구마', '고구민', '고규미', 'goguma']],
        ['bokkeumbap', ['볶음밥', '박복검', '박복은', 'bokkeumbap']],
      ];
      for (const [cid, aliases] of checks) {
        if (aliases.some(a => spkStr.includes(a))) speakingIds.add(cid);
      }
      // 1명만 서 있고 화자가 '???'인 경우 해당 캐릭터가 말하고 있음
      if (speakingIds.size === 0 && spkStr.includes('???') && list.length === 1) {
        speakingIds.add(list[0].id);
      }
    }

    Object.values(slots).forEach(slot => {
      if (!slot) return;
      slot.classList.remove('is-speaking', 'is-dimmed', 'is-fading-out');
      const cid = slot.dataset.charId;
      if (!cid || !slot.classList.contains('visible')) return;
      if (speakingIds.size > 0) {
        slot.classList.add(speakingIds.has(cid) ? 'is-speaking' : 'is-dimmed');
      }
    });
  }

  // 항목 3: 캐릭터 스프라이트 0.5초 페이드아웃 후 정리
  fadeOutCharacters(duration = 500, onDone = null) {
    const slots = [
      document.getElementById('char-slot-left'),
      document.getElementById('char-slot-center'),
      document.getElementById('char-slot-right'),
    ].filter(s => s && s.classList.contains('visible'));

    if (slots.length === 0 || duration <= 0) {
      this._clearAllCharacterSlots();
      if (typeof onDone === 'function') onDone();
      return;
    }

    slots.forEach(s => s.classList.add('is-fading-out'));
    setTimeout(() => {
      slots.forEach(s => s.classList.remove('is-fading-out'));
      this._clearAllCharacterSlots();
      if (typeof onDone === 'function') onDone();
    }, duration);
  }

  _makePlaceholderBox(charId, displayName, expression) {
    const colorMap = {
      dakgalbi: '#FFA94D',
      yangnyeom: '#FF6B6B',
      goguma: '#B197FC',
      bokkeumbap: '#FFE066',
    };
    const accent = colorMap[charId] || '#a4b0be';
    return `
      <div class="char-placeholder-box" style="border-color:${accent};">
        <div class="char-placeholder-name" style="color:${accent};">${displayName}</div>
        <div class="char-placeholder-expr">(${expression})</div>
      </div>
    `;
  }

  // ─── 대사창 & 스타일 (V.O., O.S., 나레이션) ───────────────────────────────

  setSpeaker(displayName, color, speakerType = 'normal') {
    if (!this.speakerName) return;

    if (!displayName || speakerType === 'narration' || speakerType === 'subtitle' || displayName.includes('나레이션') || displayName.includes('내레이션')) {
      this.speakerName.textContent = '';
      this.speakerName.style.display = 'none';
      return;
    }

    // (속마음), [화면 밖], (나레이션) 등 괄호 수식어 완전 제거
    let cleanName = displayName
      .replace(/\(속마음\)|\[속마음\]|\(화면\s*밖\)|\[화면\s*밖\]|\(나레이션\)|\(내레이션\)|\(V\.O\.\)|\(O\.S\.\)/g, '')
      .trim();

    if (!cleanName || cleanName.includes('나레이션') || cleanName.includes('내레이션')) {
      this.speakerName.textContent = '';
      this.speakerName.style.display = 'none';
      return;
    }

    this.speakerName.textContent = cleanName;
    this.speakerName.style.display = 'inline-block';
    this.speakerName.style.color = 'var(--plum)';
  }


  setDialogueStyle(speakerType = 'normal', textLarge = false) {
    if (!this.dialogueText) return;

    this.dialogueText.classList.remove('dialogue-vo', 'dialogue-os', 'dialogue-narration', 'dialogue-large');
    if (speakerType === 'vo') {
      this.dialogueText.classList.add('dialogue-vo');
    } else if (speakerType === 'os') {
      this.dialogueText.classList.add('dialogue-os');
    } else if (speakerType === 'narration') {
      this.dialogueText.classList.add('dialogue-narration');
    }
    if (textLarge) {
      this.dialogueText.classList.add('dialogue-large');
    }
  }

  setNarrationMode(isCenter, opts = {}) {
    const variant = opts.variant || 'default';
    const genderKey = opts.gender === 'male' ? 'male' : 'female';
    const mode = isCenter ? `center:${variant}${variant === 'billboard' ? `:${genderKey}` : ''}` : 'bottom';
    const modeChanged = this._lastBoxMode !== mode || !!opts.forceEnter;
    this._isCenterMode = !!isCenter;
    this._lastBoxMode = mode;

    if (this.centerNarrationBox) {
      this.centerNarrationBox.classList.toggle('hidden', !isCenter);
      this.centerNarrationBox.classList.remove(
        'narration-flashback-ex',
        'narration-flashback-player',
        'narration-billboard',
        'billboard-female',
        'billboard-male'
      );
      if (isCenter) {
        if (variant === 'flashback-ex') this.centerNarrationBox.classList.add('narration-flashback-ex');
        else if (variant === 'flashback-player') this.centerNarrationBox.classList.add('narration-flashback-player');
        else if (variant === 'billboard') {
          this.centerNarrationBox.classList.add('narration-billboard', genderKey === 'male' ? 'billboard-male' : 'billboard-female');
        }
      }
    }
    if (this.centerNarrationSpeaker) {
      const cSpk = isCenter && opts.centerSpeaker ? String(opts.centerSpeaker) : '';
      this.centerNarrationSpeaker.textContent = cSpk;
      this.centerNarrationSpeaker.classList.toggle('hidden', !cSpk);
    }
    if (this.dialogueBox) {
      this.dialogueBox.classList.toggle('hidden', !!isCenter);
    }

    if (modeChanged && !opts.fastMode) {
      if (isCenter && this.centerNarrationBox) {
        this.centerNarrationBox.classList.remove('narration-enter');
        void this.centerNarrationBox.offsetWidth;
        this.centerNarrationBox.classList.add('narration-enter');
      } else if (!isCenter && this.dialogueBox) {
        this.dialogueBox.classList.remove('dialogue-enter');
        void this.dialogueBox.offsetWidth;
        this.dialogueBox.classList.add('dialogue-enter');
      }
    }
    return modeChanged;
  }

  isTyping() {
    return this._typingTimer !== null;
  }

  _getActiveTextEl() {
    return this._isCenterMode && this.centerNarrationText
      ? this.centerNarrationText
      : this.dialogueText;
  }

  startTyping(text, textSpeed, onComplete, opts = {}) {
    this.completeTyping();

    const parsed = typeof parseInlineTags === 'function'
      ? parseInlineTags(text || '')
      : { plainText: text || '', tokens: Array.from(text || '').map(ch => ({ type: 'char', char: ch, slow: false, shake: false })) };

    this._typingText = text || '';
    this._typingPlain = parsed.plainText;
    this._typingTokens = parsed.tokens;
    this._typingIdx = 0;
    this._typingCallback = onComplete;

    const targetEl = this._getActiveTextEl();
    if (targetEl) targetEl.textContent = '';

    this.setArrow(false);

    const fastMode = !!opts.fastMode;
    if (textSpeed <= 0 || opts.instant) {
      if (targetEl) targetEl.textContent = this._typingPlain;
      this.setArrow(true);
      if (typeof onComplete === 'function') onComplete();
      return;
    }

    const allowShake = !this.reducedMotion && !fastMode;
    const step = () => {
      this._typingTimer = null;
      if (this._typingIdx >= this._typingTokens.length) {
        this.setArrow(true);
        if (typeof this._typingCallback === 'function') {
          const cb = this._typingCallback;
          this._typingCallback = null;
          cb();
        }
        return;
      }

      const tok = this._typingTokens[this._typingIdx++];
      if (tok.type === 'pause') {
        const delay = fastMode ? 0 : tok.ms;
        this._typingTimer = setTimeout(step, delay);
        return;
      }

      if (targetEl) {
        if (tok.shake && allowShake && typeof document !== 'undefined') {
          const sp = document.createElement('span');
          sp.className = 'inline-shake';
          sp.textContent = tok.char;
          targetEl.appendChild(sp);
        } else {
          targetEl.appendChild(document.createTextNode(tok.char));
        }
      }

      const nextDelay = (tok.slow && !fastMode) ? Math.round(textSpeed * 2.4) : textSpeed;
      this._typingTimer = setTimeout(step, nextDelay);
    };

    this._typingTimer = setTimeout(step, textSpeed);
  }

  completeTyping() {
    if (this._typingTimer !== null) {
      clearTimeout(this._typingTimer);
      this._typingTimer = null;
      const targetEl = this._getActiveTextEl();
      if (targetEl) {
        targetEl.textContent = this._typingPlain;
      }
      this.setArrow(true);
      if (typeof this._typingCallback === 'function') {
        const cb = this._typingCallback;
        this._typingCallback = null;
        cb();
      }
    }
  }

  setArrow(show) {
    if (this.dialogueArrow) {
      this.dialogueArrow.style.visibility = (!this._isCenterMode && show) ? 'visible' : 'hidden';
    }
    if (this.centerNarrationArrow) {
      this.centerNarrationArrow.style.visibility = (this._isCenterMode && show) ? 'visible' : 'hidden';
    }
  }

  // ─── 자막 표시 ─────────────────────────────────────────────────────────────

  showSubtitle(text, duration = 3000) {
    if (!this.subtitleOverlay || !this.subtitleText) return;
    this.subtitleText.textContent = text;
    this.subtitleOverlay.classList.remove('hidden');

    setTimeout(() => {
      this.subtitleOverlay.classList.add('hidden');
    }, duration);
  }

  // ─── 휴대폰 메시지 말풍선 UI (말풍선 순차 표시) ──────────────────────────

  showPhoneMessages(partnerName, messageList, onClose) {
    this.startPhoneMessageSequence(partnerName, messageList, onClose);
  }

  startPhoneMessageSequence(partnerName, messageList, onClose, partnerColor = null) {
    if (!this.phoneOverlay || !this.phoneMessagesList) {
      if (typeof onClose === 'function') onClose();
      return;
    }

    if (this.phonePartnerName) {
      this.phonePartnerName.textContent = partnerName;
      this.phonePartnerName.style.color = partnerColor || '#ffffff';
    }
    this.phoneMessagesList.innerHTML = '';
    this.phoneOverlay.classList.remove('hidden');

    let currentMsgIdx = 0;
    let isFinished = false;

    const appendNextBubble = () => {
      if (currentMsgIdx < messageList.length) {
        const m = messageList[currentMsgIdx];
        const bubble = document.createElement('div');
        const isMe = m.sender === 'player' || m.sender === '주인공';
        bubble.className = `phone-bubble ${isMe ? 'bubble-me' : 'bubble-other'}`;
        const senderLabel = isMe ? (m.senderName || '나') : (m.senderName || partnerName);
        bubble.innerHTML = `
          <div class="bubble-sender">${senderLabel}</div>
          <div class="bubble-text">${m.text}</div>
        `;
        this.phoneMessagesList.appendChild(bubble);
        this.phoneMessagesList.scrollTop = this.phoneMessagesList.scrollHeight;
        currentMsgIdx++;
      } else {
        // 모든 말풍선 출력 후 다음 입력 시 닫기
        cleanupAndClose();
      }
    };

    const cleanupAndClose = () => {
      if (isFinished) return;
      isFinished = true;
      this.hidePhoneMessages();
      this.phoneOverlay.removeEventListener('click', handleOverlayClick);
      window.removeEventListener('keydown', handleKeyDown);
      if (typeof onClose === 'function') onClose();
    };

    const handleOverlayClick = (e) => {
      if (e.target === this.btnClosePhone || this.btnClosePhone?.contains(e.target)) {
        return;
      }
      e.stopPropagation();
      appendNextBubble();
    };

    const handleKeyDown = (e) => {
      if (['Space', 'Enter'].includes(e.code)) {
        e.preventDefault();
        e.stopPropagation();
        appendNextBubble();
      } else if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanupAndClose();
      }
    };

    this.phoneOverlay.addEventListener('click', handleOverlayClick);
    window.addEventListener('keydown', handleKeyDown);

    if (this.btnClosePhone) {
      this.btnClosePhone.onclick = (e) => {
        e.stopPropagation();
        cleanupAndClose();
      };
    }

    // 첫 말풍선 1개 바로 표시
    appendNextBubble();
  }

  hidePhoneMessages() {
    if (this.phoneOverlay) this.phoneOverlay.classList.add('hidden');
  }

  // ─── 채팅 목록 UI (코드 제작 — #6 Day 1 밤, #7 Day 2 아침, #8 Day 2 밤) ────

  showChatList(mode, { gender = 'female', day1Visited = [], charactersMap = {}, vars = {} } = {}) {
    if (!this.chatListOverlay) return;
    if (this._lastChatListMode === mode && !this.chatListOverlay.classList.contains('hidden')) return;
    this._lastChatListMode = mode;

    const placeToChar = { lego: 'dakgalbi', skywalk: 'goguma', myeongdong: 'yangnyeom' };
    const colorMap = { dakgalbi: '#FFA94D', yangnyeom: '#FF6B6B', goguma: '#B197FC' };
    const resolveTxt = (t) => (typeof resolveTextVariables === 'function' ? resolveTextVariables(t, vars) : t);

    let rows = [];
    let headerTime = '오후 9:30';

    if (mode === 'day1') {
      const visitedChars = (day1Visited || []).map(p => placeToChar[p]).filter(Boolean);
      const baseOrder = visitedChars.length === 3
        ? visitedChars.slice().reverse()
        : ['dakgalbi', 'goguma', 'yangnyeom'];
      const day1Msgs = {
        dakgalbi: '다음에 또 만나면 그때는 더 재미있는 곳 소개해 드릴게요~!',
        goguma: '언제든 환영이에요. {player}씨를 위해 따뜻한 음료를 준비해 둬야겠어요~',
        yangnyeom: '궁금하시면 연락하세요.',
      };
      const times = ['오후 7:15', '오후 4:40', '오후 1:25'];
      rows = baseOrder.map((cid, idx) => ({
        id: cid,
        msg: resolveTxt(day1Msgs[cid] || ''),
        time: times[idx] || '오후 1:00',
        unread: 0,
      }));
      headerTime = '오후 9:30';
    } else if (mode && mode.startsWith('day2_step')) {
      const stepNum = parseInt(mode.replace('day2_step', ''), 10) || 3;
      const day2All = [
        { id: 'dakgalbi', msg: '내일 친구들이랑 남이섬 가기로 했는데 혹시...', time: '오후 10:02', unread: 1 },
        { id: 'yangnyeom', msg: '내일 남이섬 안 갈래요?', time: '오후 10:02', unread: 1 },
        { id: 'goguma', msg: '내일 남이섬에 가려고 하는데, 함께 가면 좋을 것 같...', time: '오후 10:03', unread: 1 },
      ];
      rows = day2All.slice(0, stepNum);
      headerTime = '오후 10:03';
    }

    const renderRow = (r, idx) => {
      const name = charactersMap?.[r.id]?.name || (typeof getDisplayName === 'function' ? getDisplayName(r.id, gender) : r.id);
      const spritePath = this.assetManifest?.characters?.[gender]?.[r.id]?.default || null;
      const bgCol = colorMap[r.id] || '#7f8c8d';
      const avatarHtml = spritePath
        ? `<div class="chat-avatar"><img src="${spritePath}" alt="${name}"></div>`
        : `<div class="chat-avatar chat-avatar-fallback" style="background:${bgCol};">${name.charAt(0)}</div>`;
      const badgeHtml = r.unread > 0 ? `<span class="chat-unread-badge">${r.unread}</span>` : '';
      return `
        <div class="chat-row ${r.unread > 0 ? 'chat-row-arrive' : ''}" data-char="${r.id}" style="animation-delay:${idx * 60}ms">
          ${avatarHtml}
          <div class="chat-row-body">
            <div class="chat-row-top">
              <span class="chat-row-name">${name}</span>
              <span class="chat-row-time">${r.time}</span>
            </div>
            <div class="chat-row-bottom">
              <span class="chat-row-msg">${r.msg}</span>
              ${badgeHtml}
            </div>
          </div>
        </div>
      `;
    };

    this.chatListOverlay.innerHTML = `
      <div class="chat-phone-frame">
        <div class="chat-phone-status">
          <span>${headerTime}</span>
          <span>5G · 87%</span>
        </div>
        <div class="chat-phone-header">채팅</div>
        <div class="chat-list-body">
          ${rows.map(renderRow).join('')}
        </div>
      </div>
    `;
    this.chatListOverlay.classList.remove('hidden');
  }

  hideChatList() {
    this._lastChatListMode = null;
    if (this.chatListOverlay) {
      this.chatListOverlay.classList.add('hidden');
      this.chatListOverlay.innerHTML = '';
    }
  }

  // ─── 선택지 ────────────────────────────────────────────────────────────────

  showChoices(question, options, onSelect, opts = {}) {
    if (!this.choicesContainer) return;
    this.setArrow(false);
    this._choiceSelectPending = false;
    this.choicesContainer.innerHTML = '';
    this.choicesContainer.classList.remove('hidden', 'choices-left-aligned');

    // 작업 4: 선택지 배경 딤 오버레이 표시
    if (this.choicesDimOverlay) {
      this.choicesDimOverlay.classList.remove('hidden');
      void this.choicesDimOverlay.offsetWidth;
      this.choicesDimOverlay.classList.add('visible');
    }

    if (question) {
      const qEl = document.createElement('div');
      if (opts && opts.isEndingTitle) qEl.className = 'choice-question ending-title-heading';
      else if (opts && opts.isNarration) qEl.className = 'choice-question narration-prompt';
      else qEl.className = 'choice-question';
      qEl.textContent = question;
      this.choicesContainer.appendChild(qEl);
    }

    const buttons = [];
    options.forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isCompleted = !!opt.completed;
      const isLocked = !!opt.disabled && !isCompleted;
      btn.className = [
        'choice-btn',
        'choice-enter',
        isLocked ? 'disabled-choice locked-choice' : '',
        isCompleted ? 'completed-choice' : '',
      ].filter(Boolean).join(' ');
      btn.style.setProperty('--choice-idx', String(idx));

      const cleanText = (opt.text || '')
        .replace(/\s*—\s*효과\s*:.*$/, '')
        .replace(/\s*\(효과\s*:.*?\)/, '')
        .replace(/\s*\(각 보기에[^)]*\)/g, '')
        .trim();

      if (isCompleted) {
        btn.innerHTML = `
          <span class="choice-completed-badge" aria-hidden="true">✓ 완료</span>
          <span class="choice-completed-text">${cleanText}</span>
        `;
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
      } else if (isLocked) {
        btn.innerHTML = `
          <span class="choice-locked-main"><span class="lock-icon" aria-hidden="true">🔒</span> ${cleanText}</span>
          <span class="locked-reason">${opt.lockedReason || '잠김'}</span>
        `;
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
      } else {
        const imgUrl = (this.showChoiceImages && opt.imageKey)
          ? this.assetManifest?.backgrounds?.[opt.imageKey]
          : null;
        if (cleanText.includes('—')) {
          const [placeName, placeDesc] = cleanText.split('—').map(s => s.trim());
          btn.classList.add('choice-btn-card');
          btn.innerHTML = `
            ${imgUrl ? `<img class="choice-card-thumb" src="${imgUrl}" alt="${placeName}">` : ''}
            <span class="choice-card-title">${placeName}</span>
            ${placeDesc ? `<span class="choice-card-desc">${placeDesc}</span>` : ''}
          `;
        } else {
          btn.textContent = cleanText;
        }
        btn.addEventListener('click', () => {
          if (this._choiceSelectPending) return;
          this._choiceSelectPending = true;

          // 선택한 버튼 0.3초 반짝임 + 나머지 페이드아웃
          const duration = opts.instant ? 0 : (this.reducedMotion ? 180 : 300);
          buttons.forEach((b, bIdx) => {
            if (bIdx === idx) b.classList.add('is-selected-flash');
            else b.classList.add('is-other-fadeout');
          });
          if (this.choicesDimOverlay) this.choicesDimOverlay.classList.remove('visible');

          if (duration <= 0) {
            this.hideChoices();
            if (typeof onSelect === 'function') onSelect(idx);
          } else {
            setTimeout(() => {
              this.hideChoices();
              if (typeof onSelect === 'function') onSelect(idx);
            }, duration);
          }
        });
      }

      buttons.push(btn);
      this.choicesContainer.appendChild(btn);
    });
  }

  hideChoices() {
    this._choiceSelectPending = false;
    if (this.choicesDimOverlay) {
      this.choicesDimOverlay.classList.remove('visible');
      this.choicesDimOverlay.classList.add('hidden');
    }
    if (this.choicesContainer) {
      this.choicesContainer.innerHTML = '';
      this.choicesContainer.classList.add('hidden');
    }
  }

  // ─── 작업 5: 장소 도착 타이틀 카드 (페이드인 0.4s -> 유지 1.2s -> 페이드아웃 0.4s, 터치 스킵) ───

  showPlaceTitleCard(placeName, onComplete) {
    this.clearPlaceTitleCard();
    if (!this.placeTitleCard || !this.placeTitleText || !placeName) {
      if (typeof onComplete === 'function') onComplete();
      return;
    }

    if (this.dialogueBox) this.dialogueBox.classList.add('hidden');
    if (this.centerNarrationBox) this.centerNarrationBox.classList.add('hidden');
    this._lastBoxMode = null;

    this.placeTitleText.textContent = placeName;
    this.placeTitleCard.classList.remove('hidden', 'visible');
    void this.placeTitleCard.offsetWidth;
    this.placeTitleCard.classList.add('visible');

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      this.clearPlaceTitleCard();
      if (typeof onComplete === 'function') onComplete();
    };
    this._placeCardDone = finish;

    this.placeTitleCard.onclick = (e) => {
      if (e) e.stopPropagation();
      finish();
    };

    const holdEnd = setTimeout(() => {
      if (this.placeTitleCard) this.placeTitleCard.classList.remove('visible');
    }, 1600);
    const fadeEnd = setTimeout(finish, 2050);
    this._placeCardTimers.push(holdEnd, fadeEnd);
  }

  clearPlaceTitleCard() {
    if (this._placeCardTimers && this._placeCardTimers.length) {
      this._placeCardTimers.forEach(t => clearTimeout(t));
      this._placeCardTimers = [];
    }
    this._placeCardDone = null;
    if (this.placeTitleCard) {
      this.placeTitleCard.onclick = null;
      this.placeTitleCard.classList.remove('visible');
      this.placeTitleCard.classList.add('hidden');
    }
  }

  // ─── 호감도 게이지 & 팝업 ───────────────────────────────────────────────────

  _formatAffinityNum(val) {
    const n = Math.round((Number(val) || 0) * 10) / 10;
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  }

  updateAffinityBar(affinity, charactersMap, showAffinity) {
    if (!this.affinityBar) return;

    if (this._hudVisible === false || !showAffinity) {
      this.affinityBar.style.display = 'none';
      return;
    }
    this.affinityBar.style.display = 'flex';

    const targetChars = ['dakgalbi', 'yangnyeom', 'goguma'];
    this.affinityBar.innerHTML = '';

    targetChars.forEach(cid => {
      const cMeta = charactersMap ? charactersMap[cid] : null;
      const name = cMeta ? cMeta.name : (typeof getDisplayName === 'function' ? getDisplayName(cid, this.gender || 'female') : cid);
      const val = affinity?.[cid] ?? 0;
      const pct = Math.max(0, Math.min(100, Math.round((val / 12) * 100)));

      const item = document.createElement('div');
      item.className = 'affinity-item';
      item.dataset.char = cid;
      const nameColor = cMeta?.color || '#f0f0f0';
      item.innerHTML = `
        <span class="affinity-char-name" style="color: ${nameColor};">${name}</span>
        <div class="affinity-gauge">
          <div class="affinity-fill" style="width: ${pct}%"></div>
        </div>
        <span class="affinity-heart">♥</span>
        <span class="affinity-val">${this._formatAffinityNum(val)}</span>
      `;
      this.affinityBar.appendChild(item);
    });
  }

  showAffinityPopup(characterId, delta, charName) {
    if (characterId === 'bokkeumbap' || !delta) return;

    const name = charName || characterId;
    const isPositive = delta > 0;
    const text = `${name} 호감도 ${isPositive ? '+' : '-'}${this._formatAffinityNum(Math.abs(delta))}`;

    const popup = document.createElement('div');
    popup.className = `affinity-popup ${isPositive ? 'positive' : 'negative'}`;
    popup.textContent = text;
    popup.style.cssText = `
      position: absolute;
      top: 35%;
      left: 50%;
      transform: translate(-50%, -50%);
      padding: 10px 22px;
      border-radius: 20px;
      font-size: 1.15rem;
      font-weight: bold;
      pointer-events: none;
      z-index: 500;
      box-shadow: 0 4px 15px rgba(0,0,0,0.5);
      animation: popupFloat 1.2s ease-out forwards;
      background: ${isPositive ? 'rgba(255, 107, 107, 0.95)' : 'rgba(74, 105, 189, 0.95)'};
      color: #fff;
    `;

    const wrapper = this.gameWrapper || document.body;
    wrapper.appendChild(popup);

    setTimeout(() => {
      if (popup.parentNode) popup.remove();
    }, 1200);
  }

  // ─── 디버그 패널 ───────────────────────────────────────────────────────────

  updateDebugPanel(state, sceneList) {
    if (!this.debugPanel) return;

    if (!state.debugMode) {
      this.debugPanel.classList.remove('visible');
      return;
    }
    this.debugPanel.classList.add('visible');

    if (this.debugStats) {
      this.debugStats.innerHTML = `
        <div style="margin-top:4px;">플레이어: <b>${state.playerName || '-'}</b> (${state.gender === 'male' ? '남성판' : '여성판'})</div>
        <div>장면 ID: <b style="color:#00d2d3;">${state.sceneId || '-'}</b> (대사 ${state.dialogueIndex})</div>
        <div style="margin-top:4px;border-top:1px dashed #555;padding-top:4px;">호감도:</div>
        <div>- 닭갈비: <b>${this._formatAffinityNum(state.affinity?.dakgalbi ?? 0)}</b></div>
        <div>- 양념: <b>${this._formatAffinityNum(state.affinity?.yangnyeom ?? 0)}</b></div>
        <div>- 고구마: <b>${this._formatAffinityNum(state.affinity?.goguma ?? 0)}</b></div>
        <div style="color:#ff7675;font-weight:bold;margin-top:4px;">좌석 선택(bus_choice): ${state.busChoice || '-'}</div>
        <div>히든 루트(세 명 모두 &lt; 8): <b>${state.hiddenRoute ? '활성(볶음밥 등장)' : '비활성'}</b></div>
        ${state.choiceActive && state.activeChoiceOrder ? `
          <div style="margin-top:4px;border-top:1px dashed #555;padding-top:4px;">
            <div>선택지(${state.activeChoiceOrder.choiceId}): <b>${state.activeChoiceOrder.shuffled ? '셔플 ON' : '고정'}</b></div>
            <div>원래 순서: <code>${(state.activeChoiceOrder.originalIds || []).join(', ')}</code></div>
            <div>화면 순서: <code style="color:#55efc4;">${(state.activeChoiceOrder.optionIds || []).join(', ')}</code></div>
          </div>
        ` : ''}
      `;
    }

    // 장면 점프 옵션 채우기 (처음 한 번만)
    if (this.debugSceneSelect && sceneList && this.debugSceneSelect.children.length === 0) {
      sceneList.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = `${s.id}: ${s.title}`;
        this.debugSceneSelect.appendChild(opt);
      });
    }
    if (this.debugSceneSelect && state.sceneId) {
      this.debugSceneSelect.value = state.sceneId;
    }
  }

  // ─── 메뉴바 상태 ───────────────────────────────────────────────────────────

  updateMenuBar(isAuto, isSkip) {
    if (this.autoBtn) {
      this.autoBtn.classList.toggle('active', !!isAuto);
      this.autoBtn.setAttribute('aria-pressed', isAuto ? 'true' : 'false');
      this.autoBtn.setAttribute('aria-checked', isAuto ? 'true' : 'false');
    }
    if (this.skipBtn) {
      this.skipBtn.classList.toggle('active', !!isSkip);
      this.skipBtn.setAttribute('aria-pressed', isSkip ? 'true' : 'false');
      this.skipBtn.setAttribute('aria-checked', isSkip ? 'true' : 'false');
    }

    const toggleBtn = document.getElementById('btn-menu-toggle');
    if (toggleBtn) {
      toggleBtn.classList.toggle('has-active-mode', !!(isAuto || isSkip));
    }

    const indicator = document.getElementById('menu-active-indicator');
    if (indicator) {
      indicator.classList.remove('mode-auto', 'mode-skip');
      if (isSkip) {
        indicator.textContent = '스킵 ON';
        indicator.classList.add('mode-skip');
        indicator.classList.remove('hidden');
      } else if (isAuto) {
        indicator.textContent = '자동 ON';
        indicator.classList.add('mode-auto');
        indicator.classList.remove('hidden');
      } else {
        indicator.textContent = '';
        indicator.classList.add('hidden');
      }
    }
  }

  // ─── 성별 / 이름 모달 ──────────────────────────────────────────────────────

  showGenderModal(onSelect, onBack, opts = {}) {
    if (!this.genderModal) return;
    const isInitial = !!opts.initial;
    this.genderModal.classList.remove('is-fading-out');
    this.genderModal.classList.toggle('initial-black-bg', isInitial);
    this.genderModal.classList.remove('hidden');

    const btnFemale = document.getElementById('btn-gender-female');
    const btnMale = document.getElementById('btn-gender-male');
    const btnBack = document.getElementById('btn-gender-back');

    if (btnBack) {
      btnBack.classList.toggle('hidden', isInitial);
    }

    let handled = false;
    const finishSelect = (gender) => {
      if (handled) return;
      handled = true;
      const reducedMotion = typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (isInitial && !reducedMotion) {
        this.genderModal.classList.add('is-fading-out');
        setTimeout(() => {
          this.genderModal.classList.add('hidden');
          this.genderModal.classList.remove('initial-black-bg', 'is-fading-out');
          if (typeof onSelect === 'function') onSelect(gender);
        }, 450);
      } else {
        this.genderModal.classList.add('hidden');
        this.genderModal.classList.remove('initial-black-bg', 'is-fading-out');
        if (typeof onSelect === 'function') onSelect(gender);
      }
    };

    if (btnFemale) btnFemale.onclick = () => finishSelect('female');
    if (btnMale) btnMale.onclick = () => finishSelect('male');
    if (btnBack) {
      btnBack.onclick = (e) => {
        e.stopPropagation();
        if (isInitial) return;
        this.genderModal.classList.add('hidden');
        this.genderModal.classList.remove('initial-black-bg', 'is-fading-out');
        if (typeof onBack === 'function') onBack();
      };
    }
  }

  showNameModal(onConfirm, onBack, initialName = '') {
    if (!this.nameModal) return;
    const input = document.getElementById('input-player-name');
    const errorMsg = document.getElementById('name-error-msg');
    const confirmBtn = document.getElementById('btn-name-confirm');
    const backBtn = document.getElementById('btn-name-back');

    if (input) input.value = initialName || '';
    if (errorMsg) errorMsg.classList.add('hidden');
    this.nameModal.classList.remove('hidden');

    const handleConfirm = () => {
      const val = (input ? input.value : '').trim();
      if (!val || val.length > 8) {
        if (errorMsg) errorMsg.classList.remove('hidden');
        return;
      }
      this.nameModal.classList.add('hidden');
      if (typeof onConfirm === 'function') onConfirm(val);
    };

    if (confirmBtn) confirmBtn.onclick = handleConfirm;
    if (backBtn) {
      backBtn.onclick = (e) => {
        e.stopPropagation();
        this.nameModal.classList.add('hidden');
        if (typeof onBack === 'function') onBack(input ? input.value : '');
      };
    }
    if (input) {
      input.onkeydown = (e) => {
        if (e.key === 'Enter') handleConfirm();
      };
      input.focus();
    }
  }

  // ─── 세이브 / 로드 모달 ────────────────────────────────────────────────────

  showSaveModal(mode, slots, onSave, onLoad) {
    if (!this.saveModal) return;
    const titleEl = document.getElementById('modal-save-title');
    if (titleEl) titleEl.textContent = mode === 'save' ? '게임 저장하기' : '게임 불러오기';

    const slotsContainer = document.getElementById('save-slots');
    if (slotsContainer) {
      slotsContainer.innerHTML = '';
      slots.forEach((s, idx) => {
        const slotEl = document.createElement('div');
        slotEl.className = 'save-slot';

        const isEmpty = !s;
        slotEl.innerHTML = `
          <div class="slot-thumbnail">
            <span class="slot-empty-text">${isEmpty ? '빈 슬롯' : s.sceneId}</span>
          </div>
          <div class="slot-info">
            <span class="slot-player">${isEmpty ? '-' : `${s.playerName} (${s.gender === 'male' ? '남' : '여'})`}</span>
            <span class="slot-date">${isEmpty ? '-' : s.date}</span>
          </div>
          <button class="slot-action-btn" data-slot="${idx}">
            ${mode === 'save' ? `슬롯 ${idx + 1} 저장` : `슬롯 ${idx + 1} 불러오기`}
          </button>
        `;

        const btn = slotEl.querySelector('.slot-action-btn');
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (mode === 'save') {
            if (typeof onSave === 'function') onSave(idx + 1);
            this.hideSaveModal();
          } else {
            if (!isEmpty && typeof onLoad === 'function') {
              onLoad(idx + 1);
              this.hideSaveModal();
            }
          }
        });

        slotsContainer.appendChild(slotEl);
      });
    }

    this.saveModal.classList.remove('hidden');
  }

  hideSaveModal() {
    if (this.saveModal) this.saveModal.classList.add('hidden');
  }

  // ─── 저장 완료/실패 토스트 팝업 (1.5초 표시 후 페이드, 연속 호출 시 교체) ──

  showToast(message) {
    if (!this.saveToast) return;
    if (this._toastTimer) { clearTimeout(this._toastTimer); this._toastTimer = null; }
    if (this._toastHideTimer) { clearTimeout(this._toastHideTimer); this._toastHideTimer = null; }

    this.saveToast.textContent = message;
    this.saveToast.classList.remove('hidden', 'visible');
    void this.saveToast.offsetWidth;
    this.saveToast.classList.add('visible');

    this._toastTimer = setTimeout(() => {
      this._toastTimer = null;
      this.saveToast.classList.remove('visible');
      this._toastHideTimer = setTimeout(() => {
        this._toastHideTimer = null;
        this.saveToast.classList.add('hidden');
      }, 260);
    }, 1500);
  }

  // ─── 설정 모달 ─────────────────────────────────────────────────────────────

  showSettingsModal(settings, onSave, opts = {}) {
    if (!this.settingsModal) return;

    const sliderSpeed = document.getElementById('slider-text-speed');
    const labelSpeed = document.getElementById('label-text-speed');
    const sliderBgm = document.getElementById('slider-bgm');
    const labelBgm = document.getElementById('label-bgm');
    const sliderSfx = document.getElementById('slider-sfx');
    const labelSfx = document.getElementById('label-sfx');
    const toggleAffinity = document.getElementById('toggle-affinity');
    const toggleReducedMotion = document.getElementById('toggle-reduced-motion');

    if (sliderSpeed) {
      sliderSpeed.value = settings.textSpeed ?? 40;
      if (labelSpeed) labelSpeed.textContent = `${sliderSpeed.value}ms`;
      sliderSpeed.oninput = () => { if (labelSpeed) labelSpeed.textContent = `${sliderSpeed.value}ms`; };
    }
    if (sliderBgm) {
      sliderBgm.value = settings.bgmVolume ?? 0.5;
      if (labelBgm) labelBgm.textContent = `${Math.round(sliderBgm.value * 100)}%`;
      sliderBgm.oninput = () => {
        const vol = Number(sliderBgm.value);
        if (labelBgm) labelBgm.textContent = `${Math.round(vol * 100)}%`;
        if (typeof opts.onBgmInput === 'function') opts.onBgmInput(vol);
      };
    }
    if (sliderSfx) {
      sliderSfx.value = settings.sfxVolume ?? 0.7;
      if (labelSfx) labelSfx.textContent = `${Math.round(sliderSfx.value * 100)}%`;
      sliderSfx.oninput = () => {
        const vol = Number(sliderSfx.value);
        if (labelSfx) labelSfx.textContent = `${Math.round(vol * 100)}%`;
        if (typeof opts.onSfxInput === 'function') opts.onSfxInput(vol);
      };
      sliderSfx.onchange = () => {
        const vol = Number(sliderSfx.value);
        if (labelSfx) labelSfx.textContent = `${Math.round(vol * 100)}%`;
        if (typeof opts.onSfxChange === 'function') opts.onSfxChange(vol);
      };
    }
    if (toggleAffinity) {
      toggleAffinity.checked = settings.showAffinity !== false;
    }
    if (toggleReducedMotion) {
      toggleReducedMotion.checked = !!settings.reducedMotion;
    }

    const saveBtn = document.getElementById('btn-settings-save');
    const cancelBtn = document.getElementById('btn-settings-cancel');

    if (saveBtn) {
      saveBtn.onclick = () => {
        const newSettings = {
          textSpeed: Number(sliderSpeed ? sliderSpeed.value : 40),
          bgmVolume: Number(sliderBgm ? sliderBgm.value : 0.5),
          sfxVolume: Number(sliderSfx ? sliderSfx.value : 0.7),
          showAffinity: toggleAffinity ? toggleAffinity.checked : true,
          reducedMotion: toggleReducedMotion ? toggleReducedMotion.checked : false,
        };
        if (typeof onSave === 'function') onSave(newSettings);
        this.hideSettingsModal();
      };
    }
    if (cancelBtn) {
      cancelBtn.onclick = () => {
        if (typeof opts.onCancel === 'function') {
          opts.onCancel();
        } else {
          this.hideSettingsModal();
        }
      };
    }

    // TODO: 테스트용 버튼 (배포/제출 전 제거)
    const unlockAllBtn = document.getElementById('btn-settings-unlock-all-endings');
    if (unlockAllBtn) {
      unlockAllBtn.onclick = () => {
        if (typeof opts.onUnlockAllEndings === 'function') {
          opts.onUnlockAllEndings();
        }
      };
    }
    // TODO: 테스트용 버튼 끝 (배포/제출 전 제거)

    this.settingsModal.classList.remove('hidden');
  }

  hideSettingsModal() {
    if (this.settingsModal) this.settingsModal.classList.add('hidden');
  }

  // ─── 기록실 모달 (엔딩 특별 씬 3D 앨범 갤러리 + 확대 보기) ────────────────

  showGalleryModal(allEndings, achievedEndings, opts = {}) {
    if (!this.galleryModal) return;

    const list = Array.isArray(allEndings) ? allEndings : [];
    const achievedSet = achievedEndings instanceof Set ? achievedEndings : new Set(achievedEndings || []);
    const newSet = opts.newEndings instanceof Set ? opts.newEndings : new Set(opts.newEndings || []);
    const activeTab = opts.activeTab === 'qr' ? 'qr' : 'endings';
    const lockedDescText = opts.lockedDesc || '아직 도달하지 못한 엔딩입니다';
    const lockedAriaText = opts.lockedAriaLabel || `미달성 항목. ${lockedDescText}.`;

    // 상단 좌측 탭(엔딩 / QR 외전) 활성화 동기화 및 클릭 이벤트 연결
    const tabButtons = this.galleryModal.querySelectorAll('.gallery-tab-btn[data-gallery-tab]');
    tabButtons.forEach(btn => {
      const tabKey = btn.dataset.galleryTab;
      const isActive = tabKey === activeTab;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      btn.onclick = (e) => {
        e.stopPropagation();
        if (!isActive && typeof opts.onTabChange === 'function') {
          opts.onTabChange(tabKey);
        }
      };
    });

    const progressEl = document.getElementById('gallery-progress');
    const achievedCount = list.filter(ed => achievedSet.has(ed.id)).length;
    if (progressEl) {
      progressEl.textContent = `달성 ${achievedCount} / 전체 ${list.length}`;
    }

    // 개발 환경 전용 테스트 바 (배포 환경에서는 표시하지 않음)
    const devBar = document.getElementById('gallery-dev-bar');
    if (devBar) {
      devBar.innerHTML = '';
      if (opts.devMode && typeof opts.onDevAction === 'function') {
        devBar.classList.remove('hidden');
        const label = document.createElement('span');
        label.textContent = '[DEV]';
        label.style.fontWeight = '800';
        devBar.appendChild(label);

        list.forEach(ed => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'gallery-dev-btn';
          const isUnlocked = achievedSet.has(ed.id);
          btn.textContent = `${isUnlocked ? '✓ ' : '+ '}${ed.id.replace(/^(ending_|side_)/, '')}`;
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            opts.onDevAction('toggle', ed.id);
          });
          devBar.appendChild(btn);
        });

        const btnAll = document.createElement('button');
        btnAll.type = 'button';
        btnAll.className = 'gallery-dev-btn';
        btnAll.textContent = '전체 해금';
        btnAll.addEventListener('click', (e) => {
          e.stopPropagation();
          opts.onDevAction('unlockAll');
        });
        devBar.appendChild(btnAll);

        const btnReset = document.createElement('button');
        btnReset.type = 'button';
        btnReset.className = 'gallery-dev-btn';
        btnReset.textContent = '초기화';
        btnReset.addEventListener('click', (e) => {
          e.stopPropagation();
          opts.onDevAction('reset');
        });
        devBar.appendChild(btnReset);
      } else {
        devBar.classList.add('hidden');
      }
    }

    const grid = document.getElementById('gallery-grid');
    if (grid) {
      grid.innerHTML = '';
      list.forEach(ed => {
        const achieved = achievedSet.has(ed.id);
        const card = document.createElement('div');
        card.className = `gallery-album-card ${achieved ? 'is-unlocked' : 'is-locked'}`;
        card.dataset.endingId = ed.id;
        card.tabIndex = 0;

        if (!achieved) {
          // 미달성 상태: 제목·캐릭터·이미지 힌트 일절 비노출
          card.setAttribute('aria-label', lockedAriaText);
          card.innerHTML = `
            <div class="gallery-card-inner">
              <div class="gallery-card-face gallery-card-front">
                <div class="gallery-locked-frame" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="5" y="11" width="14" height="10" rx="2"/>
                    <path d="M8 11V7a4 4 0 0 1 8 0v4"/>
                  </svg>
                </div>
                <h3 class="gallery-locked-title">???</h3>
                <p class="gallery-locked-desc">${lockedDescText}</p>
              </div>
            </div>
          `;
          const triggerShake = () => {
            if (this.reducedMotion) return;
            card.classList.remove('is-locked-shake');
            void card.offsetWidth;
            card.classList.add('is-locked-shake');
          };
          card.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerShake();
          });
          card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              triggerShake();
            }
          });
        } else {
          // 달성 상태: 폴라로이드 앞면(썸네일 + NEW + 확대 버튼) <-> 0.6s 3D 뒤집기 뒷면(제목·캐릭터·요약)
          const isNew = newSet.has(ed.id);
          card.setAttribute('role', 'button');
          card.setAttribute('aria-pressed', 'false');
          card.setAttribute('aria-label', `${ed.title} 카드. 클릭하면 뒤집힙니다.`);

          const inner = document.createElement('div');
          inner.className = 'gallery-card-inner';

          // 앞면
          const front = document.createElement('div');
          front.className = 'gallery-card-face gallery-card-front';

          const thumbWrap = document.createElement('div');
          thumbWrap.className = 'gallery-thumb-wrap';

          if (isNew) {
            const badge = document.createElement('span');
            badge.className = 'gallery-new-badge';
            badge.textContent = 'NEW';
            thumbWrap.appendChild(badge);
          }

          const renderPlaceholder = (container) => {
            container.innerHTML = `
              <div class="gallery-thumb-placeholder">
                특별 씬 이미지 자리표시자
                <small>${ed.sceneImage || ''}</small>
              </div>
            `;
          };

          if (ed.sceneImage) {
            const img = document.createElement('img');
            img.className = 'gallery-thumb-img';
            img.src = ed.sceneImage;
            img.alt = ed.title || '엔딩 특별 씬';
            img.draggable = false;
            img.onerror = () => {
              img.remove();
              const ph = document.createElement('div');
              renderPlaceholder(ph);
              thumbWrap.appendChild(ph);
            };
            thumbWrap.appendChild(img);
          } else {
            const ph = document.createElement('div');
            renderPlaceholder(ph);
            thumbWrap.appendChild(ph);
          }

          const frontBar = document.createElement('div');
          frontBar.className = 'gallery-front-bar';

          const hint = document.createElement('span');
          hint.className = 'gallery-flip-hint';
          hint.textContent = '클릭해 뒤집기';

          const zoomBtn = document.createElement('button');
          zoomBtn.type = 'button';
          zoomBtn.className = 'gallery-zoom-btn';
          zoomBtn.setAttribute('aria-label', `${ed.title} 이미지 확대 보기`);
          zoomBtn.innerHTML = `
            <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <circle cx="9" cy="9" r="5.5"/>
              <path d="M13.5 13.5L17 17" stroke-linecap="round"/>
            </svg>
            <span>확대</span>
          `;
          zoomBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!card.classList.contains('is-flipped')) {
              this.openGalleryLightbox(ed);
            }
          });

          frontBar.appendChild(hint);
          frontBar.appendChild(zoomBtn);
          front.appendChild(thumbWrap);
          front.appendChild(frontBar);

          // 뒷면
          const back = document.createElement('div');
          back.className = 'gallery-card-face gallery-card-back';

          if (ed.character) {
            const charEl = document.createElement('span');
            charEl.className = 'gallery-back-char';
            charEl.textContent = ed.character;
            back.appendChild(charEl);
          }

          const titleEl = document.createElement('h3');
          titleEl.className = 'gallery-back-title';
          titleEl.textContent = ed.title || '';
          back.appendChild(titleEl);

          if (ed.summary) {
            const sumEl = document.createElement('p');
            sumEl.className = 'gallery-back-summary';
            sumEl.textContent = ed.summary;
            back.appendChild(sumEl);
          }

          if (typeof opts.onReplayScene === 'function') {
            const replayBtn = document.createElement('button');
            replayBtn.type = 'button';
            replayBtn.className = 'gallery-replay-btn';
            replayBtn.setAttribute('aria-label', `${ed.title} 다시 보기`);
            replayBtn.innerHTML = `
              <svg viewBox="0 0 20 20" width="13" height="13" fill="currentColor" aria-hidden="true">
                <polygon points="6,4 16,10 6,16"/>
              </svg>
              <span>다시 보기</span>
            `;
            replayBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              opts.onReplayScene(ed.id);
            });
            back.appendChild(replayBtn);
          }

          const backHint = document.createElement('span');
          backHint.className = 'gallery-back-hint';
          backHint.textContent = '다시 클릭하면 앞면으로';
          back.appendChild(backHint);

          inner.appendChild(front);
          inner.appendChild(back);
          card.appendChild(inner);

          const toggleFlip = () => {
            const flipped = card.classList.toggle('is-flipped');
            card.setAttribute('aria-pressed', flipped ? 'true' : 'false');
          };

          // 터치 길게 누르기(450ms)로 앞면 확대 보기 지원
          let longPressTimer = null;
          let longPressed = false;
          card.addEventListener('touchstart', (e) => {
            if (e.target && e.target.closest('.gallery-zoom-btn')) return;
            if (card.classList.contains('is-flipped')) return;
            longPressed = false;
            longPressTimer = setTimeout(() => {
              longPressed = true;
              this.openGalleryLightbox(ed);
            }, 450);
          }, { passive: true });
          const cancelLongPress = () => {
            if (longPressTimer) {
              clearTimeout(longPressTimer);
              longPressTimer = null;
            }
          };
          card.addEventListener('touchend', cancelLongPress, { passive: true });
          card.addEventListener('touchmove', cancelLongPress, { passive: true });

          card.addEventListener('click', (e) => {
            e.stopPropagation();
            if (longPressed) {
              longPressed = false;
              return;
            }
            toggleFlip();
          });
          card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleFlip();
            }
          });
        }

        grid.appendChild(card);
      });
    }

    this.galleryModal.classList.remove('hidden');
  }

  openGalleryLightbox(ending) {
    const lb = document.getElementById('gallery-lightbox');
    const media = document.getElementById('gallery-lightbox-media');
    const titleEl = document.getElementById('gallery-lightbox-title');
    const charEl = document.getElementById('gallery-lightbox-char');
    const closeBtn = document.getElementById('btn-close-lightbox');
    if (!lb || !media || !ending) return;

    media.innerHTML = '';
    const renderFallback = () => {
      media.innerHTML = `
        <div class="gallery-thumb-placeholder" style="padding:32px;font-size:15px;">
          특별 씬 이미지 자리표시자
          <small style="margin-top:8px;font-size:13px;">${ending.sceneImage || ''}</small>
        </div>
      `;
    };
    if (ending.sceneImage) {
      const img = document.createElement('img');
      img.src = ending.sceneImage;
      img.alt = ending.title || '특별 씬 확대 이미지';
      img.draggable = false;
      img.onerror = renderFallback;
      media.appendChild(img);
    } else {
      renderFallback();
    }

    if (titleEl) titleEl.textContent = ending.title || '';
    if (charEl) charEl.textContent = ending.character || '';

    lb.onclick = (e) => {
      if (e.target === lb) this.closeGalleryLightbox();
    };
    if (closeBtn) {
      closeBtn.onclick = (e) => {
        e.stopPropagation();
        this.closeGalleryLightbox();
      };
    }

    lb.classList.remove('hidden');
    if (closeBtn) closeBtn.focus();
  }

  isGalleryLightboxOpen() {
    const lb = document.getElementById('gallery-lightbox');
    return !!(lb && !lb.classList.contains('hidden'));
  }

  closeGalleryLightbox() {
    const lb = document.getElementById('gallery-lightbox');
    if (lb) lb.classList.add('hidden');
  }

  hideGalleryModal() {
    this.closeGalleryLightbox();
    if (this.galleryModal) this.galleryModal.classList.add('hidden');
  }

  // ─── DAY 전환 타이틀 연출 ──────────────────────────────────────────────────

  playDayTransition(dayNum, subtitle, onComplete, onSwitch) {
    const cfg = Object.assign({ fadeOutMs: 1500, holdMs: 3500, fadeInMs: 1500 }, this.dayTransitionConfig || {});
    if (!this.chapterOverlay) {
      if (typeof onSwitch === 'function') onSwitch();
      if (typeof onComplete === 'function') onComplete();
      return;
    }

    this.clearDayTransition();
    const overlay = this.chapterOverlay;

    overlay.innerHTML = `
      <div class="day-title-badge" style="opacity:0;transition:opacity 600ms ease">DAY ${dayNum}</div>
      <div class="day-title-subtitle" style="opacity:0;transition:opacity 600ms ease">${subtitle}</div>
    `;
    // 연출 중에는 클릭/터치를 오버레이가 흡수하고 건너뛰기 없음
    overlay.onclick = (e) => { e.stopPropagation(); e.preventDefault(); };
    overlay.style.transition = `opacity ${cfg.fadeOutMs}ms ease`;
    overlay.classList.remove('hidden');
    void overlay.offsetWidth;
    overlay.classList.add('visible');

    this._dayTimers = [];
    let completed = false;
    const later = (fn, ms) => { this._dayTimers.push(setTimeout(fn, ms)); };

    const finish = () => {
      if (completed) return;
      completed = true;
      this.clearDayTransition();
      if (typeof onComplete === 'function') onComplete();
    };

    // 1) 페이드 아웃 완료 -> 타이틀 표시
    later(() => {
      overlay.querySelectorAll('.day-title-badge, .day-title-subtitle').forEach(el => { el.style.opacity = '1'; });
    }, cfg.fadeOutMs);

    // 2) 유지 시간 종료 -> 새 하루의 첫 장면을 검은 화면 뒤에서 준비 후 페이드 인
    later(() => {
      if (typeof onSwitch === 'function') onSwitch();
      overlay.style.transition = `opacity ${cfg.fadeInMs}ms ease`;
      overlay.classList.remove('visible');
    }, cfg.fadeOutMs + cfg.holdMs);

    // 3) 페이드 인 완료
    later(finish, cfg.fadeOutMs + cfg.holdMs + cfg.fadeInMs);

    // 안전장치: 어떤 경우에도 입력 잠금이 풀리도록 강제 종료
    later(finish, cfg.fadeOutMs + cfg.holdMs + cfg.fadeInMs + 1500);
  }

  clearDayTransition() {
    if (this._dayTimers) {
      this._dayTimers.forEach(t => clearTimeout(t));
      this._dayTimers = [];
    }
    if (this.chapterOverlay) {
      this.chapterOverlay.onclick = null;
      this.chapterOverlay.style.transition = '';
      this.chapterOverlay.classList.remove('visible');
      this.chapterOverlay.classList.add('hidden');
    }
  }

  // ─── Day 3 전용: 호감도 HUD 표시 제어 / 막대 바 피드백(숫자 미표시) / 엔딩 CG 플레이스홀더 ───

  setHudVisible(visible) {
    this._hudVisible = !!visible;
    if (this.timeLabel) {
      this.timeLabel.style.display = this._hudVisible && this.timeLabel.textContent ? 'block' : 'none';
    }
    if (this.affinityBar) {
      this.affinityBar.style.display = this._hudVisible ? 'flex' : 'none';
    }
  }

  setAffinityVisible(visible) {
    if (!this.affinityBar) return;
    if (this._hudVisible === false) {
      this.affinityBar.style.display = 'none';
      return;
    }
    this.affinityBar.style.display = visible ? 'flex' : 'none';
  }

  showLikeFeedback(charId, charName, delta, prevVal, nextVal, compact = false, labelMode = null, gender = null) {
    if (!this.showLikeFeedbackEnabled) return;
    if (!delta || delta === 0) return;

    if (this.likeGauge) {
      if (this.assetManifest) this.likeGauge.setAssetManifest(this.assetManifest);
      this.likeGauge.show({
        charId,
        charName,
        delta,
        prevVal,
        nextVal,
        compact,
        labelMode,
        gender: gender || this.gender || 'female',
      });
    }
  }

  preloadImageUrl(url) {
    if (!url || this._preloadedUrls.has(url)) return;
    this._preloadedUrls.add(url);
    const img = new Image();
    img.onload = () => { this._loadedUrls.add(url); };
    img.src = url;
    if (img.complete && img.naturalWidth > 0) {
      this._loadedUrls.add(url);
    }
  }

  showCG(cgObj) {
    const container = this.screenGame || this.gameWrapper || document.body;
    const existing = container.querySelector('.cg-display-layer');

    if (!cgObj) {
      if (existing) existing.remove();
      this._currentCgKey = null;
      return;
    }

    const imgPath = cgObj.src || (cgObj.id ? `assets/cg/${cgObj.id}.png` : '');
    if (!imgPath) {
      if (existing) existing.remove();
      this._currentCgKey = null;
      return;
    }

    const isFullscreen = !!cgObj.fullscreen;
    const cgKey = `${isFullscreen ? 'fs' : 'card'}::${imgPath}`;
    if (existing && this._currentCgKey === cgKey) {
      return;
    }

    if (existing) existing.remove();
    this._currentCgKey = cgKey;

    const layer = document.createElement('div');
    layer.className = 'cg-display-layer' + (isFullscreen ? ' cg-fullscreen' : '');
    if (!cgObj.fastMode && !this.reducedMotion) {
      layer.classList.add('cg-enter');
    }

    const caption = cgObj.caption || '엔딩 CG';
    const renderLoaded = () => {
      if (this._currentCgKey !== cgKey) return;
      layer.innerHTML = '';
      if (isFullscreen) {
        const backdrop = document.createElement('img');
        backdrop.className = 'cg-backdrop';
        backdrop.src = imgPath;
        backdrop.alt = '';
        backdrop.setAttribute('aria-hidden', 'true');
        backdrop.draggable = false;
        layer.appendChild(backdrop);
      }
      const imgEl = document.createElement('img');
      imgEl.className = 'cg-image';
      imgEl.src = imgPath;
      imgEl.alt = caption;
      imgEl.draggable = false;
      layer.appendChild(imgEl);
      layer.classList.add('is-loaded');
    };

    if (this._loadedUrls.has(imgPath)) {
      renderLoaded();
    } else {
      const img = new Image();
      img.onload = () => {
        this._loadedUrls.add(imgPath);
        renderLoaded();
      };
      img.onerror = () => {
        if (this._currentCgKey !== cgKey) return;
        if (isFullscreen) {
          layer.remove();
          this._currentCgKey = null;
          return;
        }
        layer.innerHTML = `
          <div class="cg-placeholder-box">
            <div class="cg-placeholder-tag">엔딩 CG (${cgObj.id || imgPath})</div>
            <div class="cg-placeholder-caption">${caption}</div>
          </div>
        `;
      };
      img.src = imgPath;
      if (img.complete && img.naturalWidth > 0) {
        this._loadedUrls.add(imgPath);
        renderLoaded();
      }
    }

    const dialogueBox = this.dialogueBox;
    if (dialogueBox && dialogueBox.parentNode === container) {
      container.insertBefore(layer, dialogueBox);
    } else {
      container.appendChild(layer);
    }
  }
}

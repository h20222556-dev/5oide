/**
 * engine.js — 게임 핵심 상태 머신, 이름/조사 변환, 엔딩/히든 판정 및 장면 처리기
 */

'use strict';

class GameEngine {
  constructor() {
    // ─── 게임 상태 ────────────────────────────────────────────────────────────
    this.state = {
      gender: 'female',            // 'female' 또는 'male'
      playerName: '주인공',
      sceneId: null,
      dialogueIndex: 0,
      chapter: 1,

      affinity: { dakgalbi: 0, yangnyeom: 0, goguma: 0 },

      hiddenRoute: false,          // #12 판정 결과 (세 명 모두 < 8일 때 true)
      revealedSpeakers: new Set(), // 실제 이름이 밝혀진 캐릭터 목록

      day1Visited: [],             // Day 1 방문한 장소 목록 ['lego', 'skywalk', ...]
      day2Visited: [],             // Day 2 만난 캐릭터 목록 ['dakgalbi', 'goguma', ...]
      day2Target: null,            // Day 2 선택한 캐릭터
      busChoice: null,             // #10에서 고른 좌석 ('dakgalbi' | 'yangnyeom' | 'goguma')

      seenDialogues: new Set(),
      isAuto: false,
      isSkip: false,
      isTyping: false,
      choiceActive: false,
      debugMode: false,
    };

    // ─── 데이터 저장소 ─────────────────────────────────────────────────────────
    this.scenes = new Map();
    this.charactersAll = null;    // { female: {...}, male: {...} }
    this.config = null;
    this.scoreScale = null;
    this.assetManifest = null;
    this.backgroundsConfig = null;

    this.settings = {
      textSpeed: 40,
      autoSpeed: 2000,
      skipSpeed: 25,
      bgmVolume: 0.5,
      sfxVolume: 0.7,
      showAffinity: true,
    };

    // ─── 의존 객체 ───────────────────────────────────────────────────────────
    this.renderer = null;
    this.ui = null;
    this.saveManager = null;
    this.audioManager = null;

    this._autoTimer = null;
    this._currentBgKey = null;
    this._currentSprites = [];
    this.choiceShuffleConfig = { enabled: true, seed: null, excludeChoiceIds: [], excludeKinds: [] };
    this.dialogueTagsConfig = { rules: [] };
    this.endingsCatalog = [];
    this.cutscenesConfig = {};
    this._pendingRestoredChoiceOrder = null;
    this._isFastSkipping = false;
    this._shuffleRng = null;
    this._shuffleSeedUsed = null;
    this.state.activeChoiceOrder = null;
  }

  get isAuto() { return this.state.isAuto; }
  get isSkip() { return this.state.isSkip; }

  // 현재 성별에 따른 캐릭터 정보 맵 반환
  get currentCharacters() {
    if (!this.charactersAll) return {};
    return this.charactersAll[this.state.gender] || this.charactersAll['female'];
  }

  // ════════════════════════════════════════════════════════════════════════════
  // 초기화 및 의존성 주입
  // ════════════════════════════════════════════════════════════════════════════

  setRenderer(renderer) {
    this.renderer = renderer;
    if (this.renderer) {
      if (this.assetManifest && typeof this.renderer.setAssetManifest === 'function') {
        this.renderer.setAssetManifest(this.assetManifest);
      }
      if (this.backgroundsConfig && typeof this.renderer.setBackgroundsConfig === 'function') {
        this.renderer.setBackgroundsConfig(this.backgroundsConfig);
      }
      if (this.config?.dayTransition) this.renderer.dayTransitionConfig = this.config.dayTransition;
      if (this.config?.TRANSITION_MODE) this.renderer.transitionMode = this.config.TRANSITION_MODE;
      if (this.config) this.renderer.showChoiceImages = this.config.SHOW_CHOICE_IMAGES === true;
      if (this.config && typeof this.renderer.setLikeFeedbackEnabled === 'function') {
        this.renderer.setLikeFeedbackEnabled(this.config.SHOW_LIKE_FEEDBACK !== false);
      }
      if (this.config && typeof this.renderer.setHudVisible === 'function') {
        this.renderer.setHudVisible(this.config.SHOW_HUD === true);
      }
    }
  }
  setUI(ui) { this.ui = ui; }
  setSaveManager(save) { this.saveManager = save; }
  setAudioManager(audio) { this.audioManager = audio; }
  setAchievedEndings() {}

  async init() {
    // 1. config 및 에셋 매니페스트, 배경 설정, 선택지 셔플 설정, 대사 인라인 태그, 엔딩·컷씬 목록 병렬 로드
    const [cfg, scale, chars, manifest, bgConfig, shuffleConfig, tagsConfig, endingsConfig, cutscenesConfig] = await Promise.all([
      loadJSON('config/game_config.json'),
      loadJSON('config/score_scale.json'),
      loadJSON('config/characters.json'),
      loadJSON('config/assets_manifest.json').catch(err => {
        console.warn('[GameEngine] assets_manifest.json 로드 실패:', err);
        return null;
      }),
      loadJSON('config/backgrounds.json').catch(err => {
        console.warn('[GameEngine] backgrounds.json 로드 실패:', err);
        return null;
      }),
      loadJSON('config/choice_shuffle.json').catch(err => {
        console.warn('[GameEngine] choice_shuffle.json 로드 실패, 기본값 사용:', err);
        return null;
      }),
      loadJSON('config/dialogue_tags.json').catch(err => {
        console.warn('[GameEngine] dialogue_tags.json 로드 실패:', err);
        return null;
      }),
      loadJSON('config/endings.json').catch(err => {
        console.warn('[GameEngine] endings.json 로드 실패:', err);
        return null;
      }),
      loadJSON('config/cutscenes.json').catch(err => {
        console.warn('[GameEngine] cutscenes.json 로드 실패:', err);
        return null;
      }),
    ]);
    this.config = cfg;
    this.scoreScale = scale;
    this.charactersAll = chars;
    this.assetManifest = manifest;
    this.backgroundsConfig = bgConfig;
    if (shuffleConfig && typeof shuffleConfig === 'object') {
      this.choiceShuffleConfig = Object.assign(
        { enabled: true, seed: null, excludeChoiceIds: [], excludeKinds: [] },
        shuffleConfig
      );
    }
    if (tagsConfig && Array.isArray(tagsConfig.rules)) {
      this.dialogueTagsConfig = tagsConfig;
    }
    if (Array.isArray(endingsConfig)) {
      this.endingsCatalog = endingsConfig;
    }
    if (cutscenesConfig && typeof cutscenesConfig === 'object') {
      this.cutscenesConfig = cutscenesConfig;
    }
    this._resetShuffleRng();

    if (this.renderer) {
      if (this.assetManifest && typeof this.renderer.setAssetManifest === 'function') {
        this.renderer.setAssetManifest(this.assetManifest);
      }
      if (this.backgroundsConfig && typeof this.renderer.setBackgroundsConfig === 'function') {
        this.renderer.setBackgroundsConfig(this.backgroundsConfig);
      }
      if (this.backgroundsConfig && typeof this.renderer.setBackgroundsConfig === 'function') {
        this.renderer.setBackgroundsConfig(this.backgroundsConfig);
      }
      if (this.config.dayTransition) this.renderer.dayTransitionConfig = this.config.dayTransition;
      if (this.config.TRANSITION_MODE) this.renderer.transitionMode = this.config.TRANSITION_MODE;
      this.renderer.showChoiceImages = this.config.SHOW_CHOICE_IMAGES === true;
      if (typeof this.renderer.setLikeFeedbackEnabled === 'function') {
        this.renderer.setLikeFeedbackEnabled(this.config.SHOW_LIKE_FEEDBACK !== false);
      }
      if (typeof document !== 'undefined' && document.documentElement) {
        if (this.config.PHONE_ASPECT_WIDTH) document.documentElement.style.setProperty('--phone-aspect-w', String(this.config.PHONE_ASPECT_WIDTH));
        if (this.config.PHONE_ASPECT_HEIGHT) document.documentElement.style.setProperty('--phone-aspect-h', String(this.config.PHONE_ASPECT_HEIGHT));
      }
      if (typeof this.renderer.setHudVisible === 'function') {
        this.renderer.setHudVisible(this.config.SHOW_HUD === true);
      }
    }

    // 2. 모든 씬 파일 병렬 로드 (초기 접속 시 시작 버튼 대기 시간 최소화)
    const sceneFiles = this.config.sceneFiles || [];
    const loadedScenes = await Promise.all(
      sceneFiles.map(file =>
        loadJSON(`data/scenes/${file}`).catch(err => {
          console.warn(`[GameEngine] 씬 로드 실패 (${file}):`, err);
          return null;
        })
      )
    );
    for (const scene of loadedScenes) {
      if (scene && scene.id) {
        this.scenes.set(scene.id, scene);
      }
    }

    // 3. 설정값 반영
    this.settings.textSpeed = this.config.textSpeed ?? 40;
    this.settings.autoSpeed = this.config.autoSpeed ?? 2000;
    this.settings.skipSpeed = this.config.skipSpeed ?? 25;
    this.settings.bgmVolume = this.config.bgmVolume ?? 0.5;
    this.settings.sfxVolume = this.config.sfxVolume ?? 0.7;
    this.settings.showAffinity = this.config.showAffinity !== false;

    // 4. 프롤로그 및 초반 장면 배경 백그라운드 프리로드 (성별별 홍보 영상 + 춘천역 포함)
    if (this.renderer && typeof this.renderer.preloadBackground === 'function') {
      ['bg_train_window', 'bg_phone_screen', 'bg_chuncheon_station', 'bg_brochure', 'bg_legoland', 'bg_skywalk', 'bg_dakgalbi_alley'].forEach(bg => {
        this.renderer.preloadBackground(bg, null, this.state.gender);
      });
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  // 게임 시작 흐름 (성별 선택 -> 이름 입력 -> 프롤로그)
  // ════════════════════════════════════════════════════════════════════════════

  startNewGameFlow() {
    if (!this.renderer) return;

    const selectedGender = this.state.gender || 'female';
    const typedName = this.state.playerName && this.state.playerName !== '주인공' ? this.state.playerName : '';

    this.renderer.showNameModal(
      (enteredName) => {
        this.state.playerName = enteredName.trim() || '주인공';
        this.state.gender = selectedGender;
        this._initNewGameState();
        this.renderer.showScreen('game');
        this._runDayTransition(1, "춘천에서의 첫 만남", 's01_prologue');
      },
      () => {
        // 이름 입력 단계에서 "뒤로" -> 타이틀 화면으로 복귀
        this.renderer.showScreen('title');
      },
      typedName
    );
  }

  _initNewGameState() {
    this.state.affinity = { dakgalbi: 0, yangnyeom: 0, goguma: 0 };
    this.state.hiddenRoute = false;
    this.state.revealedSpeakers = new Set();
    this.state.day1Visited = [];
    this.state.day2Visited = [];
    this.state.day2Target = null;
    this.state.busChoice = null;

    this.state.dialogueIndex = 0;
    this.state.isAuto = false;
    this.state.isSkip = false;
    this.state.isTyping = false;
    this.state.choiceActive = false;
    this._isFastSkipping = false;
    this._stopAutoTimer();
    this._syncFastModeClass();

    if (this.renderer) {
      this.renderer.updateMenuBar(false, false);
      this.renderer.updateAffinityBar(this.state.affinity, this.currentCharacters, this.settings.showAffinity);
      this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
    }
  }

  goToTitle() {
    this._stopAutoTimer();
    this._clearDayTransitionFallback();
    this.state.isAuto = false;
    this.state.isSkip = false;
    this.state.isTyping = false;
    this.state.choiceActive = false;
    this.state.isTransitioning = false;
    this._isFastSkipping = false;
    this._syncFastModeClass();
    if (this.renderer) {
      if (typeof this.renderer.clearDayTransition === 'function') this.renderer.clearDayTransition();
      this.renderer.updateMenuBar(false, false);
    }

    if (this.ui && this.ui.qrTrigger) {
      this.ui.qrTrigger.setSuppressed(false);
    }
    if (this.audioManager) this.audioManager.playBGM('bgm_title');
    if (this.renderer) {
      if (typeof this.renderer.clearPlaceTitleCard === 'function') this.renderer.clearPlaceTitleCard();
      this.renderer.hideChoices();
      this.renderer.hidePhoneMessages();
      if (typeof this.renderer.hideChatList === 'function') this.renderer.hideChatList();
      if (typeof this.renderer.hidePromoBillboard === 'function') this.renderer.hidePromoBillboard();
      if (typeof this.renderer.showCG === 'function') this.renderer.showCG(null);
      if (typeof this.renderer.clearLikeFeedback === 'function') this.renderer.clearLikeFeedback();
      if (typeof this.renderer.setTitleBackground === 'function') this.renderer.setTitleBackground(this.state.gender);
      this.renderer.showScreen('title');
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  // 세이브 / 로드 연동 상태 관리
  // ════════════════════════════════════════════════════════════════════════════

  _resolveBgKey(bgId, overlay = null) {
    if (!bgId) return null;
    if (bgId === 'bg_hotel') return overlay === 'night' ? 'bg_hotel_night' : 'bg_hotel_morning';
    if (bgId === 'bg_promo_video') return this.state.gender === 'male' ? 'bg_day3_billboard_m' : 'bg_day3_billboard_f';
    return bgId;
  }

  getState() {
    const effectiveSceneId = this.state.sceneId === '__followup__'
      ? (this._followOrigId || 's01_prologue')
      : this.state.sceneId;
    const bgKey = this._currentBgKey || null;
    const chapterLabel = typeof SaveManager === 'function'
      ? SaveManager.resolveChapterLabel(effectiveSceneId, bgKey)
      : '플레이 중';

    return {
      storyVersion: this.config?.storyVersion || 'v2_full_spec',
      gender: this.state.gender,
      playerName: this.state.playerName,
      chapter: this.state.chapter,
      chapterLabel,
      bgKey,
      spriteKeys: Array.isArray(this._currentSprites) ? this._currentSprites.map(s => ({ ...s })) : [],
      sceneId: effectiveSceneId,
      dialogueIndex: this.state.sceneId === '__followup__' ? 0 : this.state.dialogueIndex,
      affinity: { ...this.state.affinity },
      hiddenRoute: this.state.hiddenRoute,
      revealedSpeakers: Array.from(this.state.revealedSpeakers),
      day1Visited: [...this.state.day1Visited],
      day2Visited: [...this.state.day2Visited],
      day2Target: this.state.day2Target,
      busChoice: this.state.busChoice,
      activeChoiceOrder: (this.state.choiceActive && this.state.activeChoiceOrder)
        ? {
            choiceId: this.state.activeChoiceOrder.choiceId,
            optionIds: [...this.state.activeChoiceOrder.optionIds],
          }
        : null,
      seenDialogues: [...this.state.seenDialogues],
      settings: { ...this.settings },
    };
  }

  loadState(saved) {
    if (!saved) return false;
    const expectedVer = this.config?.storyVersion || 'v2_full_spec';
    if (saved.storyVersion !== expectedVer) {
      if (typeof alert === 'function') {
        alert('이전 스토리 버전의 저장 데이터라 불러올 수 없습니다. 새로 시작해 주세요.');
      }
      return false;
    }
    this._stopAutoTimer();

    this.state.gender = saved.gender || 'female';
    this.state.playerName = saved.playerName || '주인공';
    this.state.chapter = saved.chapter || 1;
    this.state.affinity = { ...(saved.affinity || { dakgalbi: 0, yangnyeom: 0, goguma: 0 }) };
    this.state.hiddenRoute = !!saved.hiddenRoute;
    this.state.revealedSpeakers = new Set(saved.revealedSpeakers || []);
    this.state.day1Visited = [...(saved.day1Visited || [])];
    this.state.day2Visited = [...(saved.day2Visited || [])];
    this.state.day2Target = saved.day2Target || null;
    this.state.busChoice = saved.busChoice || null;

    this.state.seenDialogues = new Set(saved.seenDialogues || []);
    this.state.dialogueIndex = saved.dialogueIndex || 0;
    this.state.isAuto = false;
    this.state.isSkip = false;
    this.state.isTyping = false;
    this.state.choiceActive = false;
    this._isFastSkipping = false;
    this._stopAutoTimer();
    this._syncFastModeClass();
    this.state.activeChoiceOrder = null;
    this._pendingRestoredChoiceOrder = (saved.activeChoiceOrder && typeof saved.activeChoiceOrder === 'object' && Array.isArray(saved.activeChoiceOrder.optionIds))
      ? {
          choiceId: saved.activeChoiceOrder.choiceId,
          optionIds: [...saved.activeChoiceOrder.optionIds],
        }
      : null;
    this.state.isTransitioning = false;
    this._clearDayTransitionFallback();

    if (this.renderer && typeof this.renderer.clearDayTransition === 'function') {
      this.renderer.clearDayTransition();
    }

    if (saved.settings) {
      this.applySettings(saved.settings);
    }

    if (this.renderer) {
      this.renderer.showScreen('game');
      this.renderer.updateMenuBar(false, false);
      this.renderer.updateAffinityBar(this.state.affinity, this.currentCharacters, this.settings.showAffinity);
      this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
    }

    // 불러오기로 진입 시 이전 BGM 잔여 상태를 정리해 로드된 장면의 첫 BGM이 페이드 인으로만 깔끔히 시작되게 함
    if (this.audioManager && typeof this.audioManager.stopBGM === 'function') {
      this.audioManager.stopBGM();
    }

    this.goToScene(saved.sceneId || 's01_prologue', this.state.dialogueIndex);
  }

  getSettings() { return { ...this.settings }; }

  applySettings(newSettings) {
    if (!newSettings) return;
    this.settings = { ...this.settings, ...newSettings };
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('reduced-motion', !!this.settings.reducedMotion);
    }
    if (this.renderer) {
      this.renderer.reducedMotion = !!this.settings.reducedMotion;
    }
    if (this.audioManager) {
      if (this.settings.bgmVolume !== undefined) this.audioManager.setBgmVolume(this.settings.bgmVolume);
      if (this.settings.sfxVolume !== undefined) this.audioManager.setSfxVolume(this.settings.sfxVolume);
    }
    if (this.renderer) {
      const curScene = this.scenes.get(this.state.sceneId);
      const allowHud = !(curScene && curScene.day === 3) && this.settings.showAffinity;
      this.renderer.updateAffinityBar(this.state.affinity, this.currentCharacters, allowHud);
    }
  }

  _syncFastModeClass() {
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('is-fast-mode', !!(this.state.isSkip || this.state.isAuto));
    }
  }

  // 항목 1 & 3: 화면에 글자로 출력하지 않고 연출로만 실행 후 자동 진행할 줄 판별
  _getStageDirectionKind(d) {
    if (!d || typeof d.text !== 'string') return null;
    const t = d.text.trim();
    if (!t) return null;
    if (/^회상\.?$/.test(t)) return 'flashback_bg';
    if (/^(닭고기|닭갈비|고구마|양념|볶음밥|\{닭갈비\}|\{고구마\}|\{양념\}|\{볶음밥\})(이|가)\s*사라진다\.?$/.test(t)) return 'char_vanish';
    if (/^휴대폰\s*알림음\.?$/.test(t)) return 'sfx_only';
    if (/^(연출|배경|효과음)\s*:/.test(t)) return 'meta_direction';
    if (/^\[(메모|시스템)\]/.test(t)) return 'meta_system';
    return null;
  }

  // 작업 1 & 항목 2 & 항목 5: 중앙 대사창 표시 대상 및 스타일(회상 전 연인/주인공, 전광판) 판별
  _getCenterNarrationInfo(d, sceneId) {
    if (!d) return { isCenter: false, variant: 'default', centerSpeaker: null };
    const spk = d.speaker ? String(d.speaker) : '';

    // 항목 5: 선착장 전광판 영상 속 대사 -> 중앙창 + "전광판 속 {이름}" + 전광판 스타일
    if (spk.startsWith('영상 속')) {
      const dakName = this.currentCharacters.dakgalbi?.name
        || (typeof getDisplayName === 'function' ? getDisplayName('dakgalbi', this.state.gender) : '닭고기');
      return { isCenter: true, variant: 'billboard', centerSpeaker: `전광판 속 ${dakName}` };
    }

    // 항목 2: 프롤로그·Day 2 검정 화면 회상 V.O. -> 전 연인(왼쪽·연분홍·'???') / 주인공(오른쪽·연하늘)
    if ((sceneId === 's01_prologue' || sceneId === 's08_day2_end') && (d.speakerType === 'vo' || spk === '???')) {
      let effBg = this._currentBgKey;
      const sc = this.scenes.get(sceneId);
      if (sc && Array.isArray(sc.dialogues)) {
        for (let i = Math.min(this.state.dialogueIndex, sc.dialogues.length - 1); i >= 0; i--) {
          if (sc.dialogues[i]?.background) {
            effBg = sc.dialogues[i].background;
            break;
          }
        }
      }
      if (effBg === 'bg_black') {
        if (spk === '???') {
          return { isCenter: true, variant: 'flashback-ex', centerSpeaker: '???' };
        }
        return { isCenter: true, variant: 'flashback-player', centerSpeaker: null };
      }
    }

    // (A) 화자 없는 나레이션·자막·안내방송
    if (!spk || d.speakerType === 'narration' || d.speakerType === 'subtitle') {
      return { isCenter: true, variant: 'default', centerSpeaker: null };
    }
    if (spk === '안내방송' || spk.includes('나레이션') || spk.includes('내레이션')) {
      return { isCenter: true, variant: 'default', centerSpeaker: null };
    }

    return { isCenter: false, variant: 'default', centerSpeaker: null };
  }

  _isCenterNarration(d, sceneId) {
    return this._getCenterNarrationInfo(d, sceneId).isCenter;
  }

  // 작업 3: 대사 원문은 1글자도 바꾸지 않고 config/dialogue_tags.json의 인라인 태그만 적용
  _applyDialogueTags(sceneId, rawText) {
    if (!rawText || typeof rawText !== 'string') return rawText;
    const rules = this.dialogueTagsConfig?.rules;
    if (!Array.isArray(rules) || rules.length === 0) return rawText;
    const effectiveSceneId = sceneId === '__followup__' ? (this._followOrigId || sceneId) : sceneId;
    const rule = rules.find(r => r && r.sceneId === effectiveSceneId && r.match === rawText);
    if (!rule || typeof rule.tagged !== 'string') return rawText;
    // 안전장치: 태그 제거 결과가 원문과 100% 일치할 때만 적용
    if (typeof stripInlineTags === 'function' && stripInlineTags(rule.tagged) !== rawText) {
      return rawText;
    }
    return rule.tagged;
  }

  // ════════════════════════════════════════════════════════════════════════════
  // 씬 및 대사 렌더링
  // ════════════════════════════════════════════════════════════════════════════

  goToScene(sceneId, startDialogueIndex = 0) {
    if (sceneId === '__TITLE__') {
      this.goToTitle();
      return;
    }

    const scene = this.scenes.get(sceneId);
    if (!scene) {
      console.warn(`[GameEngine] 존재하지 않는 씬 ID: ${sceneId}`);
      return;
    }

    this.state.sceneId = sceneId;
    this.state.dialogueIndex = startDialogueIndex;
    this.state.choiceActive = false;
    this.state.activeChoiceOrder = null;
    if (
      sceneId === 's12_hidden_bokkeumbap' ||
      sceneId === 'ending_bokkeumbap_intro' ||
      sceneId === 'ending_bokkeumbap_reunion' ||
      sceneId === 'ending_bokkeumbap_normal'
    ) {
      if (this.saveManager && typeof this.saveManager.unlockBokkeumbapRoute === 'function') {
        this.saveManager.unlockBokkeumbapRoute();
      }
    }
    if (sceneId !== '__followup__') this._inlineChoice = null;
    this._stopAutoTimer();
    this._currentBgKey = this._resolveBgKey(scene.background, scene.overlay || null);
    this._currentSprites = [];

    if (this.ui) {
      this.ui.setChoicesActive(false);
      if (this.ui.qrTrigger) this.ui.qrTrigger.setSuppressed(scene.type === 'ending');
    }
    if (this.renderer) {
      if (typeof this.renderer.clearPlaceTitleCard === 'function') this.renderer.clearPlaceTitleCard();
      this.renderer.hideChoices();
      this.renderer.hidePhoneMessages();
      if (typeof this.renderer.hideChatList === 'function') this.renderer.hideChatList();
      if (typeof this.renderer.hidePromoBillboard === 'function') this.renderer.hidePromoBillboard();
      this.renderer.setBackground(scene.background, scene.overlay || null, this.state.gender);
      this.renderer.setTime(scene.time);
      this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
      if (typeof this.renderer.showCG === 'function') this.renderer.showCG(null);
      // 엔딩 씬 진입(또는 볶음밥 인트로) 시 해당 성별 엔딩 CG 사전 로드
      if (typeof this.renderer.preloadImageUrl === 'function') {
        const preloadIds = sceneId === 'ending_bokkeumbap_intro'
          ? ['ending_bokkeumbap_reunion', 'ending_bokkeumbap_normal']
          : [sceneId];
        preloadIds.forEach(pid => {
          const edEntry = this._resolveEndingCatalogEntry(pid);
          if (edEntry && !edEntry.isPlaceholderImage) {
            const cgSrc = this._resolveEndingCgSrc(edEntry, this.state.gender);
            if (cgSrc) this.renderer.preloadImageUrl(cgSrc);
          }
        });
        // 씬 내 특별 컷씬(고백 이미지 등) 사전 로드
        (scene.dialogues || []).forEach(dl => {
          if (dl && dl.cutscene) {
            const cutCg = this._resolveCutsceneCg(dl.cutscene);
            if (cutCg && cutCg.src) this.renderer.preloadImageUrl(cutCg.src);
          }
        });
      }
      if (typeof this.renderer.setAffinityVisible === 'function') {
        this.renderer.setAffinityVisible(this.config?.SHOW_HUD === true && this.settings.showAffinity !== false);
      }
      // 현재 씬 및 다음 씬의 배경·캐릭터 스프라이트 프리로드 (전환/표정 교체 깜빡임 방지)
      if (typeof this.renderer.preloadCharacterSprites === 'function') {
        this.renderer.preloadCharacterSprites(this.state.gender);
      }
      if (typeof this.renderer.preloadBackground === 'function') {
        const preloadSceneBgs = (sc) => {
          if (!sc) return;
          this.renderer.preloadBackground(sc.background, sc.overlay || null, this.state.gender);
          (sc.dialogues || []).forEach(d => {
            if (d && d.background) this.renderer.preloadBackground(d.background, d.overlay || null, this.state.gender);
          });
        };
        preloadSceneBgs(scene);
        if (scene.next) preloadSceneBgs(this.scenes.get(scene.next));
      }
    }

    if (this.audioManager && !scene._preserveBgm) {
      if (scene.bgm) {
        this.audioManager.playBGM(scene.bgm);
      } else if (typeof this.audioManager.fadeOutAndStopBGM === 'function') {
        this.audioManager.fadeOutAndStopBGM();
      } else if (typeof this.audioManager.stopBGM === 'function') {
        this.audioManager.stopBGM();
      }
    }

    // 특수 씬 진입 처리 (Day 1 방문 기록 — 중복 방지)
    if (sceneId === 's03_lego' && !this.state.day1Visited.includes('lego')) this.state.day1Visited.push('lego');
    else if (sceneId === 's03_skywalk' && !this.state.day1Visited.includes('skywalk')) this.state.day1Visited.push('skywalk');
    else if (sceneId === 's03_myeongdong' && !this.state.day1Visited.includes('myeongdong')) this.state.day1Visited.push('myeongdong');

    // 작업 5: Day 1 3개 장소 첫 도착 시 장소 타이틀 카드 표시 후 기존 장소 소개 나레이션 이어감
    const PLACE_TITLE_MAP = {
      s03_lego: '레고랜드',
      s03_skywalk: '스카이워크',
      s03_myeongdong: '명동 닭갈비 골목',
    };
    const placeTitle = PLACE_TITLE_MAP[sceneId];
    if (
      placeTitle &&
      startDialogueIndex === 0 &&
      !this.state.isSkip &&
      this.renderer &&
      typeof this.renderer.showPlaceTitleCard === 'function'
    ) {
      this.state.isTransitioning = true;
      this.renderer.showPlaceTitleCard(placeTitle, () => {
        this.state.isTransitioning = false;
        if (this.state.sceneId === sceneId) {
          this._renderCurrentDialogue();
        }
      });
      return;
    }

    this._renderCurrentDialogue();
  }

  _renderCurrentDialogue() {
    const scene = this.scenes.get(this.state.sceneId);
    if (!scene) return;

    // 휴대폰 메시지 장면 (phone_message 타입) 특수 처리
    if (scene.type === 'phone_message') {
      this._renderPhoneMessageScene(scene);
      return;
    }

    const dialogues = scene.dialogues || [];

    // 조건부 대사 (볶음밥 등장 상태에서만 나오는 대사)
    while (this.state.dialogueIndex < dialogues.length && dialogues[this.state.dialogueIndex].onlyIf === 'hidden' && !this.state.hiddenUnlocked) {
      this.state.dialogueIndex++;
    }

    // 대사 목록 끝 도달
    if (this.state.dialogueIndex >= dialogues.length) {
      this._onDialoguesFinished(scene);
      return;
    }

    const d = dialogues[this.state.dialogueIndex];
    // 인라인 선택지 (대사 흐름 중간에 표시 -> 고른 응답만 재생 -> 합류/공통 대사로 계속)
    if (d && d.type === 'choice') {
      const prevLine = this.state.dialogueIndex > 0 ? dialogues[this.state.dialogueIndex - 1] : null;
      if (prevLine && prevLine.cutscene && this.renderer && typeof this.renderer.showCG === 'function') {
        const prevCutCg = this._resolveCutsceneCg(prevLine.cutscene, true);
        if (prevCutCg) {
          this.renderer.showCG(prevCutCg);
          if (prevCutCg.fullscreen && typeof this.renderer.setCharacters === 'function') {
            this.renderer.setCharacters([], null, this.state.gender, this.currentCharacters);
          }
        }
      }
      this._inlineChoice = { sceneId: this.state.sceneId, nextIndex: this.state.dialogueIndex + 1 };
      this._presentChoices(d.question, d.options, {
        choiceId: d.id || `${this.state.sceneId}::inline_${this.state.dialogueIndex}`,
        choiceKind: 'reactive',
      });
      return;
    }

    // 항목 1 & 3 & 4: "회상", "○○가 사라진다", "연출:/배경:/효과음:", "[메모]/[시스템]" 등은 화면 글자 출력 없이 연출만 실행 후 자동 진행
    const dirKind = this._getStageDirectionKind(d);
    if (dirKind) {
      if (d.background) {
        this._currentBgKey = this._resolveBgKey(d.background, d.overlay || null);
        if (this.renderer) this.renderer.setBackground(d.background, d.overlay || null, this.state.gender);
      }
      const hadSprites = Array.isArray(this._currentSprites) && this._currentSprites.length > 0;
      this._currentSprites = Array.isArray(d.characters)
        ? d.characters.map(c => ({ id: c.id, expression: c.expression || '기본', position: c.position || 'center' }))
        : [];
      const curSceneId = this.state.sceneId;
      this.state.dialogueIndex++;

      if (dirKind === 'char_vanish' && hadSprites && !this.state.isSkip && this.renderer && typeof this.renderer.fadeOutCharacters === 'function') {
        this.state.isTransitioning = true;
        this.renderer.fadeOutCharacters(500, () => {
          this.state.isTransitioning = false;
          if (this.state.sceneId === curSceneId) {
            this._renderCurrentDialogue();
          }
        });
        return;
      }

      if (dirKind === 'char_vanish' && this.renderer) {
        this.renderer.setCharacters([], null, this.state.gender, this.currentCharacters);
      }
      this._renderCurrentDialogue();
      return;
    }

    const dKey = `${this.state.sceneId}__${this.state.dialogueIndex}`;
    const alreadySeen = this.state.seenDialogues.has(dKey);
    this.state.seenDialogues.add(dKey);
    if (d.reveal) this.state.revealedSpeakers.add(d.reveal);

    // 텍스트 변수 및 조사 치환 (현재 성별에 맞는 캐릭터 이름 전달)
    const vars = {
      player: this.state.playerName,
      dakgalbi: this.currentCharacters.dakgalbi?.name || (this.state.gender === 'male' ? '다고길' : '다곡희'),
      양념: this.currentCharacters.yangnyeom?.name || (this.state.gender === 'male' ? '양연우' : '양연미'),
      yangnyeom: this.currentCharacters.yangnyeom?.name || (this.state.gender === 'male' ? '양연우' : '양연미'),
      고구마: this.currentCharacters.goguma?.name || (this.state.gender === 'male' ? '고구민' : '고규미'),
      goguma: this.currentCharacters.goguma?.name || (this.state.gender === 'male' ? '고구민' : '고규미'),
      볶음밥: this.currentCharacters.bokkeumbap?.name || (this.state.gender === 'male' ? '박복검' : '박복은'),
      bokkeumbap: this.currentCharacters.bokkeumbap?.name || (this.state.gender === 'male' ? '박복검' : '박복은'),
    };

    const taggedRaw = this._applyDialogueTags(this.state.sceneId, d.text);
    let processedText = resolveTextVariables(taggedRaw, vars);

    // 실제 이름 공개 여부 판별 (← 이 대사부터 화자 이름이 ???에서 실제 이름으로 바뀜)
    // (a) 안내 지문이 있거나 자기소개 대사 감지
    const hasRevealNotice = d.text.includes('실제 이름으로 바뀜') || (d.text.includes('제 이름은') && d.speaker?.includes('고구마'));
    if (hasRevealNotice) {
      if (d.speaker?.includes('닭갈비')) this.state.revealedSpeakers.add('dakgalbi');
      if (d.speaker?.includes('고구마')) this.state.revealedSpeakers.add('goguma');
      if (d.speaker?.includes('양념')) this.state.revealedSpeakers.add('yangnyeom');
    }

    // (b) 화자 라벨이 실제 이름(또는 역할)으로 지정되어 있고 "???"가 아닌 경우 (speakerId로 명시 제어되는 화자 제외)
    if (!d.speakerId) {
      for (const [cid, cData] of Object.entries(this.currentCharacters)) {
        if (d.speaker && (d.speaker.includes(cData.role) || d.speaker.includes(cData.name)) && !d.speaker.includes('???')) {
          if (!['s03_lego', 's03_skywalk', 's03_myeongdong'].includes(this.state.sceneId)) {
            this.state.revealedSpeakers.add(cid);
          } else if (hasRevealNotice || d.text.includes('제 이름은') || d.text.includes('입니다') || d.text.includes('이요')) {
            this.state.revealedSpeakers.add(cid);
          }
        }
      }
    }

    // 안내 지문 제거
    if (processedText.includes('실제 이름으로 바뀜')) {
      processedText = processedText.replace(/\(←\s*이 대사부터[^\)]+\)/g, '').trim();
    }

    // 화자 이름 및 고유 이름 색 결정 (모든 화자 서로 구분, 주인공 기준색 #FF9ECD 유지)
    const EXTRA_SPEAKER_COLORS = {
      '주인공': '#FF9ECD',
      '안내방송': '#74C0FC',
      '관광객': '#8CE99A',
      '???': '#CED4DA',
    };
    let speakerDisplayName = d.speaker;
    let speakerColor = null;

    if (d.speaker === '???') {
      speakerDisplayName = '???';
      speakerColor = EXTRA_SPEAKER_COLORS['???'];
    } else if (d.speaker) {
      if (d.speaker.includes('나레이션') || d.speaker.includes('내레이션') || d.speakerType === 'narration') {
        speakerDisplayName = null;
      } else if (d.speaker.includes('{')) {
        speakerDisplayName = resolveTextVariables(d.speaker, vars);
        speakerColor = EXTRA_SPEAKER_COLORS['???'];
      } else {
        let cleanSpeaker = d.speaker.replace(/\(V\.O\.\)|\(O\.S\.\)|\(속마음\)|\(화면\s*밖\)|\[화면\s*밖\]/g, '').trim();
        let matched = false;
        for (const [cid, cData] of Object.entries(this.currentCharacters)) {
          if (cleanSpeaker.includes(cData.role) || cleanSpeaker.includes(cid) || cleanSpeaker.includes(cData.name)) {
            matched = true;
            speakerDisplayName = cData.name || (typeof getDisplayName === 'function' ? getDisplayName(cid, this.state.gender) : cData.role);
            speakerColor = cData.color;
            if (cleanSpeaker.startsWith('영상 속')) speakerDisplayName = '영상 속 ' + speakerDisplayName;
            break;
          }
        }
        if (!matched) {
          if (cleanSpeaker === '주인공') {
            speakerDisplayName = this.state.playerName;
            speakerColor = EXTRA_SPEAKER_COLORS['주인공'];
          } else if (cleanSpeaker.includes('안내방송')) {
            speakerColor = EXTRA_SPEAKER_COLORS['안내방송'];
          } else if (cleanSpeaker.includes('관광객')) {
            speakerColor = EXTRA_SPEAKER_COLORS['관광객'];
          }
        }
      }
    }

    if (d.background) {
      this._currentBgKey = this._resolveBgKey(d.background, d.overlay || null);
    }
    this._currentSprites = Array.isArray(d.characters)
      ? d.characters.map(c => ({ id: c.id, expression: c.expression || '기본', position: c.position || 'center' }))
      : [];

    const centerInfo = this._getCenterNarrationInfo(d, this.state.sceneId);
    const isCenter = centerInfo.isCenter;
    const isFastMode = !!(this.state.isSkip || this.state.isAuto);

    if (this.renderer) {
      if (d.background) {
        this.renderer.setBackground(d.background, d.overlay || null, this.state.gender);
      }
      if (typeof this.renderer.showChatList === 'function') {
        if (d.chatList) {
          this.renderer.showChatList(d.chatList, {
            gender: this.state.gender,
            playerName: this.state.playerName,
            day1Visited: this.state.day1Visited,
            charactersMap: this.currentCharacters,
            vars,
          });
        } else {
          this.renderer.hideChatList();
        }
      }
      if (typeof this.renderer.setNarrationMode === 'function') {
        this.renderer.setNarrationMode(isCenter, {
          fastMode: isFastMode,
          forceEnter: this.state.dialogueIndex === 0,
          variant: centerInfo.variant,
          centerSpeaker: centerInfo.centerSpeaker,
          gender: this.state.gender,
        });
      }
      this.renderer.setSpeaker(isCenter ? null : speakerDisplayName, speakerColor, d.speakerType);
      const activeCg = d.cg
        || this._resolveCutsceneCg(d.cutscene, isFastMode)
        || this._resolveEndingCg(scene, this.state.dialogueIndex, isFastMode);
      if (typeof this.renderer.showCG === 'function') this.renderer.showCG(activeCg);
      this.renderer.setDialogueStyle(d.speakerType, !!d.textLarge);
      const charsForRender = (activeCg && activeCg.fullscreen) ? [] : d.characters;
      this.renderer.setCharacters(charsForRender, d.speaker, this.state.gender, this.currentCharacters);
      this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
    }

    // 스킵 실행 중에는 타이핑 애니메이션 없이 현재 대사를 즉시 완성 표시 (직전 대사·배경·캐릭터 유지)
    if (this._isFastSkipping) {
      this.state.isTyping = false;
      if (this.renderer) {
        this.renderer.startTyping(processedText, 0, null, { fastMode: true, instant: true });
      }
      return;
    }

    // 일반 타이핑
    this.state.isTyping = true;
    const speed = this.settings.textSpeed ?? 40;

    if (this.renderer) {
      this.renderer.startTyping(processedText, speed, () => {
        this.state.isTyping = false;
        if (this.state.isAuto) {
          this._scheduleNext(this.settings.autoSpeed || 2000);
        }
      }, { fastMode: isFastMode });
    }
  }

  // ─── 휴대폰 메시지 전용 렌더링 (V.O. 2줄 -> 말풍선 팝업 -> V.O. 1줄 -> 다음 씬) ───
  _renderPhoneMessageScene(scene) {
    // 스킵 실행 중에는 말풍선 팝업을 열지 않고 해당 씬의 다음 분기로 즉시 진행
    if (this._isFastSkipping) {
      this._stopAutoTimer();
      this.state.isTyping = false;
      for (let i = 0; i <= 3; i++) {
        this.state.seenDialogues.add(`${scene.id}::${i}`);
      }
      if (this.renderer && typeof this.renderer.hidePhoneMessages === 'function') {
        this.renderer.hidePhoneMessages();
      }
      if (this.state.day1Visited.length >= 3) {
        this.goToScene('s06_day1_end');
      } else {
        this.goToScene(scene.next || 's03_2_day1_messages');
      }
      return;
    }

    const vars = {
      player: this.state.playerName,
      dakgalbi: this.currentCharacters.dakgalbi?.name || (this.state.gender === 'male' ? '다고길' : '다곡희'),
      양념: this.currentCharacters.yangnyeom?.name || (this.state.gender === 'male' ? '양연우' : '양연미'),
      yangnyeom: this.currentCharacters.yangnyeom?.name || (this.state.gender === 'male' ? '양연우' : '양연미'),
      고구마: this.currentCharacters.goguma?.name || (this.state.gender === 'male' ? '고구민' : '고규미'),
      goguma: this.currentCharacters.goguma?.name || (this.state.gender === 'male' ? '고구민' : '고규미'),
      볶음밥: this.currentCharacters.bokkeumbap?.name || (this.state.gender === 'male' ? '박복검' : '박복은'),
      bokkeumbap: this.currentCharacters.bokkeumbap?.name || (this.state.gender === 'male' ? '박복검' : '박복은'),
    };

    const idx = this.state.dialogueIndex;
    if (idx === 0 || idx === 1) {
      // V.O. 2줄 ("생각보다 정말 재미있는 곳이었어.", "그리고 예상하지 못한 만남까지...")
      const defaultIntros = ["생각보다 정말 재미있는 곳이었어.", "그리고 예상하지 못한 만남까지..."];
      const rawText = scene.intro_vo && scene.intro_vo[idx] ? scene.intro_vo[idx] : defaultIntros[idx];
      const text = resolveTextVariables(rawText, vars);
      if (this.renderer) {
        if (typeof this.renderer.setNarrationMode === 'function') this.renderer.setNarrationMode(false, { fastMode: !!(this.state.isSkip || this.state.isAuto) });
        this.renderer.setSpeaker(this.state.playerName, null, 'vo');
        this.renderer.setDialogueStyle('vo');
        this.renderer.setCharacters([], null, this.state.gender);
        this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
        this.state.isTyping = true;
        this.renderer.startTyping(text, this.settings.textSpeed ?? 40, () => {
          this.state.isTyping = false;
          if (this.state.isAuto) this._scheduleNext(this.settings.autoSpeed || 2000);
        });
      }
    } else if (idx === 2) {
      // 휴대폰 말풍선 화면 열기
      this._stopAutoTimer();
      const partnerData = this.currentCharacters[scene.partner];
      const partnerName = partnerData ? partnerData.name : '연락처';
      const partnerColor = partnerData?.color || '#FF9ECD';

      const resolvedMsgs = (scene.messages || []).map(m => ({
        sender: m.sender,
        senderName: m.sender === 'player' ? this.state.playerName : partnerName,
        senderColor: m.sender === 'player' ? '#FF9ECD' : partnerColor,
        text: resolveTextVariables(m.text, vars)
      }));

      if (this.renderer) {
        this.renderer.startPhoneMessageSequence(partnerName, resolvedMsgs, () => {
          // 말풍선 완료 후 outro VO 대사로 진행
          this.state.dialogueIndex = 3;
          this._renderCurrentDialogue();
        }, partnerColor);
      } else {
        this.state.dialogueIndex = 3;
        this._renderCurrentDialogue();
      }
    } else if (idx === 3) {
      // 그 세트의 마지막 V.O. 한 줄 ("답장이 정말 빠르네!" 등)
      const rawText = scene.outro_vo || "답장이 정말 빠르네!";
      const text = resolveTextVariables(rawText, vars);
      if (this.renderer) {
        if (typeof this.renderer.setNarrationMode === 'function') this.renderer.setNarrationMode(false, { fastMode: !!(this.state.isSkip || this.state.isAuto) });
        this.renderer.setSpeaker(this.state.playerName, null, 'vo');
        this.renderer.setDialogueStyle('vo');
        this.renderer.setCharacters([], null, this.state.gender);
        this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
        this.state.isTyping = true;
        this.renderer.startTyping(text, this.settings.textSpeed ?? 40, () => {
          this.state.isTyping = false;
          if (this.state.isAuto) this._scheduleNext(this.settings.autoSpeed || 2000);
        });
      }
    } else {
      // 세 번째(마지막) 장소 방문 완료 시 "다음 장소로 이동해 볼까?"(s03_2)를 건너뛰고 바로 Day 1 마무리로 이동
      if (this.state.day1Visited.length >= 3) {
        this.goToScene('s06_day1_end');
      } else {
        this.goToScene(scene.next || 's03_2_day1_messages');
      }
    }
  }

  nextDialogue() {
    if (this.state.choiceActive || this.state.isTransitioning) return;

    // 스킵 모드가 ON이면 타이핑 중이라도 멈추지 않고 다음 선택지/엔딩/종료 지점까지 한 번에 스킵
    if (this.state.isSkip && !this._isFastSkipping) {
      this.skipToNextStop();
      return;
    }

    const scene = this.scenes.get(this.state.sceneId);
    if (scene && scene.type === 'phone_message') {
      if (this.state.isTyping) {
        this.state.isTyping = false;
        if (this.renderer) this.renderer.completeTyping();
        if (this.state.isAuto) this._scheduleNext(this.settings.autoSpeed || 2000);
        return;
      }
      this._stopAutoTimer();
      this.state.dialogueIndex++;
      this._renderCurrentDialogue();
      return;
    }

    if (this.state.isTyping) {
      // 1) 타이핑 중이면 즉시 전체 표시만 수행 (다음 대사로 안 넘어감)
      this.state.isTyping = false;
      if (this.renderer) this.renderer.completeTyping();
      if (this.state.isAuto) this._scheduleNext(this.settings.autoSpeed || 2000);
      return;
    }

    // 2) 타이핑이 완료된 상태면 다음 대사로 진행
    this._stopAutoTimer();
    this.state.dialogueIndex++;
    this._renderCurrentDialogue();
  }

  // ─── 다음 선택지 / 엔딩 / 스크립트 종료 지점까지 일괄 스킵 ─────────────────
  skipToNextStop() {
    if (this._isFastSkipping || this.state.choiceActive || this.state.isTransitioning) return;

    const MAX_SKIP_STEPS = 1000;
    this._stopAutoTimer();
    this.state.isAuto = false;
    this._isFastSkipping = true;

    const prevRendererFastSkip = this.renderer ? !!this.renderer._fastSkipMode : false;
    if (this.renderer) {
      this.renderer._fastSkipMode = true;
      if (this.state.isTyping) {
        this.state.isTyping = false;
        this.renderer.completeTyping();
      }
    } else {
      this.state.isTyping = false;
    }

    try {
      let steps = 0;
      while (steps++ < MAX_SKIP_STEPS) {
        if (this.state.choiceActive || this.state.isTransitioning) break;
        const curSceneId = this.state.sceneId;
        if (!curSceneId || !this.scenes.has(curSceneId)) break;

        const curScene = this.scenes.get(curSceneId);
        const beforeKey = `${curSceneId}::${this.state.dialogueIndex}::${this.state.choiceActive}`;

        if (curScene.type === 'phone_message') {
          this._renderPhoneMessageScene(curScene);
        } else {
          this.state.dialogueIndex++;
          this._renderCurrentDialogue();
        }

        const afterKey = `${this.state.sceneId}::${this.state.dialogueIndex}::${this.state.choiceActive}`;
        if (afterKey === beforeKey) {
          // 더 이상 진행할 대사/다음 씬이 없는 스크립트 종료 지점
          break;
        }
      }
    } finally {
      this._isFastSkipping = false;
      if (this.renderer) {
        this.renderer._fastSkipMode = prevRendererFastSkip;
      }
      // 선택지·엔딩·스크립트 종료·안전 한도 도달 시 스킵 모드 자동 OFF 및 UI 동기화
      this.setSkipMode(false);
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  // 대사 완료 후 분기 및 특수 장면 처리
  // ════════════════════════════════════════════════════════════════════════════

  _onDialoguesFinished(scene) {
    this._stopAutoTimer();

    // 선택지 반응 대사 종료 후 원래 흐름 복귀
    if (scene._onDone) {
      const done = scene._onDone;
      this.scenes.delete(scene.id);
      done();
      return;
    }

    // Day 3 동적 장면 처리
    if (scene.type === 'bus_to_island') {
      const target = this.state.busChoice || 'dakgalbi';
      this.goToScene(`s11_${target}`);
      return;
    }
    if (scene.type === 'judge') { this._handlePierSunsetJudgement(); return; }
    if (scene.type === 'final') { this._presentFinalChoice(); return; }

    // 1. Day 1 다음 장소 선택 씬 (s03_2_day1_messages)
    if (scene.id === 's03_2_day1_messages') {
      this._handleDay1RepeatBranch();
      return;
    }

    // 2. Day 2 시작 인트로 종료 -> 인물 선택
    if (scene.id === 's07_day2') {
      this._presentDay2RemainingChoices();
      return;
    }

    // 3. Day 2 개별 인물 만남 종료 -> 남은 인물 진행 또는 #8 마무리
    if (scene.id === 's07_dakgalbi' || scene.id === 's07_yangnyeom' || scene.id === 's07_goguma') {
      const cid = scene.id.replace('s07_', '');
      if (!this.state.day2Visited.includes(cid)) {
        this.state.day2Visited.push(cid);
      }
      if (this.state.day2Visited.length >= 3) {
        this.goToScene('s08_day2_end');
      } else {
        this._presentDay2RemainingChoices();
      }
      return;
    }

    // 4. 엔딩 씬 대사 종료 후 -> 엔딩 달성 저장(완료 시점) + 해금 팝업 + 타이틀 복귀 버튼
    if (scene.type === 'ending') {
      const endCg = this._resolveEndingCg(scene, (scene.dialogues || []).length, false);
      if (endCg && this.renderer) {
        if (typeof this.renderer.showCG === 'function') this.renderer.showCG(endCg);
        if (endCg.fullscreen && typeof this.renderer.setCharacters === 'function') {
          this.renderer.setCharacters([], null, this.state.gender, this.currentCharacters);
        }
      }
      let newlyUnlocked = false;
      if (this.saveManager && typeof this.saveManager.addEndingToGallery === 'function') {
        newlyUnlocked = !!this.saveManager.addEndingToGallery(scene.id);
      }
      const endLabel = scene.endingTitle ? `엔딩: ${scene.endingTitle}` : '이야기가 마무리되었습니다.';
      this._presentChoices(endLabel, [
        { text: '타이틀 화면으로 돌아가기', next: '__TITLE__' }
      ], { isEndingTitle: true, choiceId: 'ending_return_title', choiceKind: 'ending_action' });

      if (newlyUnlocked) {
        if (this.ui && this.ui.confirmPopup && typeof this.ui.confirmPopup.show === 'function') {
          this.ui.confirmPopup.show({
            message: '새로운 추억이 해금되었습니다!',
            confirmLabel: '확인',
            alertOnly: true,
          });
        } else if (this.renderer && typeof this.renderer.showToast === 'function') {
          this.renderer.showToast('새로운 추억이 해금되었습니다!');
        }
      }
      return;
    }

    // 5. 일반 씬의 선택지가 있는 경우
    if (scene.choices && scene.choices.options?.length > 0) {
      let opts = scene.choices.options;
      if (scene.id === 's02_place_select' && scene.choices.id === 'place_1') {
        const placeImgMap = { lego: 'bg_legoland', skywalk: 'bg_skywalk', myeongdong: 'bg_dakgalbi_alley' };
        opts = opts.map(o => ({ ...o, imageKey: placeImgMap[o.placeKey] || null }));
      }
      const cid = scene.choices.id || `${scene.id}::scene_choices`;
      const cKind = cid === 'place_1'
        ? 'place_select'
        : (cid === 'bus_seat' ? 'seat_select' : (cid === 'bokkeumbap_final' ? 'final_choice' : 'reactive'));
      this._presentChoices(scene.choices.question, opts, { choiceId: cid, choiceKind: cKind });
      return;
    }

    // 6. DAY 전환 연출 (s06_day1_end -> DAY 2, s08_day2_end -> DAY 3)
    if (scene.id === 's06_day1_end') {
      this._runDayTransition(2, '조금씩 가까워지는 사이', 's07_day2');
      return;
    }

    if (scene.id === 's08_day2_end') {
      this._runDayTransition(3, '남이섬으로 향하는 배', 's09_pier');
      return;
    }

    // 7. 다음 씬 이동
    if (scene.next) {
      this.goToScene(scene.next);
      return;
    }

    // 8. 다음 씬이 없는 스크립트 종료 시 스킵/자동 안전 OFF
    this.state.isAuto = false;
    this.setSkipMode(false);
  }

  // ─── Day 1 & Day 2 순차 선택 핸들러 ─────────────────────────────────────────

  _handleDay1RepeatBranch() {
    // 3개 장소를 모두 방문했으면 Day 1 마무리(s06_day1_end)로 이동
    if (this.state.day1Visited.length >= 3) {
      this.goToScene('s06_day1_end');
      return;
    }

    const msgScene = this.scenes.get('s03_2_day1_messages');
    const postLine = msgScene?.postChoiceLine
      ? [msgScene.postChoiceLine]
      : [{ speaker: '주인공', speakerType: 'vo', text: '다음은 여기다!', characters: [] }];

    const allPlaces = [
      { key: 'lego', text: '레고랜드 — 다양한 놀이기구와 볼거리가 있는 테마파크', next: 's03_lego', followUp: postLine },
      { key: 'skywalk', text: '스카이워크 — 탁 트인 강 풍경을 감상할 수 있는 명소', next: 's03_skywalk', followUp: postLine },
      { key: 'myeongdong', text: '명동 닭갈비 골목 — 춘천의 대표 먹거리를 즐길 수 있는 거리', next: 's03_myeongdong', followUp: postLine },
    ];

    const available = allPlaces.filter(p => !this.state.day1Visited.includes(p.key));

    // 마지막 하나는 선택 화면 없이 자동 진행 ("다음은 여기다!" 후 이동)
    if (available.length === 1) {
      this.selectChoice(available, 0);
      return;
    }

    this._presentChoices('다음 장소 선택', available, { choiceId: 'day1_remaining_place', choiceKind: 'place_select' });
  }

  _presentDay1PlaceChoices(choiceObj) {
    const allPlaces = [
      { key: 'lego', text: 'A: 레고랜드 — "다양한 놀이기구와 볼거리가 있는 테마파크"', next: 's03_lego' },
      { key: 'skywalk', text: 'B: 스카이워크 — "탁 트인 강 풍경을 감상할 수 있는 명소"', next: 's03_skywalk' },
      { key: 'myeongdong', text: 'C: 명동 닭갈비 골목 — "춘천의 대표 먹거리를 즐길 수 있는 거리"', next: 's03_myeongdong' },
    ];

    const available = allPlaces.filter(p => !this.state.day1Visited.includes(p.key));
    this._presentChoices(choiceObj?.question || "다음은! 여기다.", available, { choiceId: 'day1_remaining_place', choiceKind: 'place_select' });
  }

  _clearDayTransitionFallback() {
    if (this._dayTransitionFallbackTimer) {
      clearTimeout(this._dayTransitionFallbackTimer);
      this._dayTransitionFallbackTimer = null;
    }
  }

  // ─── DAY 전환 연출 (입력 잠금은 연출 중에만, 종료/안전장치로 반드시 해제) ───
  _runDayTransition(dayNum, subtitle, nextSceneId) {
    this._stopAutoTimer();
    this._clearDayTransitionFallback();
    // 스킵 실행 중에는 DAY 전환 대기 애니메이션을 건너뛰고 즉시 다음 DAY 씬으로 이동
    if (this._isFastSkipping) {
      this.goToScene(nextSceneId);
      return;
    }
    this.state.isAuto = false;
    this.setSkipMode(false);
    this.state.isTransitioning = true;

    // DAY 전환 검은 화면 시작 순간 현재 BGM 즉시 정지 (클릭 잡음 방지를 위한 220ms 짧은 페이드 유지)
    if (this.audioManager) {
      const dayStopMs = (typeof AudioManager !== 'undefined' && AudioManager.FADE_CONFIG)
        ? AudioManager.FADE_CONFIG.DAY_STOP_FADE_MS
        : 220;
      if (typeof this.audioManager.fadeOutAndStopBGM === 'function') {
        this.audioManager.fadeOutAndStopBGM(dayStopMs);
      } else if (typeof this.audioManager.stopBGM === 'function') {
        this.audioManager.stopBGM();
      }
    }

    let switched = false;
    const doSwitch = () => {
      if (switched) return;
      switched = true;
      this.goToScene(nextSceneId);
    };
    const unlock = () => {
      this._clearDayTransitionFallback();
      doSwitch();
      this.state.isTransitioning = false;
    };
    if (this.renderer && typeof this.renderer.playDayTransition === 'function') {
      this.renderer.playDayTransition(dayNum, subtitle, unlock, doSwitch);
    } else {
      unlock();
    }
    // 최종 안전장치 (타이머가 끝나면 무조건 잠금 해제)
    const c = Object.assign({ fadeOutMs: 1500, holdMs: 3500, fadeInMs: 1500 }, this.config?.dayTransition || {});
    this._dayTransitionFallbackTimer = setTimeout(() => {
      this._dayTransitionFallbackTimer = null;
      if (this.state.isTransitioning) unlock();
    }, c.fadeOutMs + c.holdMs + c.fadeInMs + 3000);
  }

  // ─── Day 3: #10-2 수상버스 좌석 선택 (세 자리를 모두 방문, 본 자리는 선택지에서 사라짐) ───
  _presentDay3SeatChoices() {
    this.state.sceneId = 's10_2_seat';
    const seatScene = this.scenes.get('s10_2_seat');
    const src = seatScene?.choices?.options || [];
    const visited = this.state.day3SeatVisited || [];
    const remain = src.filter(o => !visited.includes(o.charId));
    if (remain.length === 0) { this.goToScene('s11_1_arrive'); return; }
    const prompts = seatScene?.seatPrompts || {};
    const promptText = visited.length === 0 ? (prompts.first || '') : (prompts.revisit || '');
    this._presentChoices(promptText, remain, { isNarration: true, choiceId: 'bus_seat', choiceKind: 'seat_select' });
  }

  // ─── Day 3: #11-2 남이섬 장소 선택 (본 이벤트 사라짐, 마지막 하나는 자동 진행) ───
  _prepPlaceSelect(scene) {
    const order = this.state.day3Order || [];
    const remain = scene.places.filter(p => !order.includes(p.id));
    if (remain.length === 1 && order.length > 0) {
      scene.dialogues = [{ speaker: null, speakerType: 'narration', text: scene.lastCall, characters: [] }];
    } else {
      scene.dialogues = remain.map(p => {
        if (order.length === 0) return p.proposal;
        const t = p.proposal.text.replace(/^(저는\s*|…\s*)/, '');
        return { ...p.proposal, text: `그럼 저는… ${t}` };
      });
    }
  }

  _presentPlaceSelect(scene) {
    const order = this.state.day3Order || [];
    const remain = scene.places.filter(p => !order.includes(p.id));
    if (remain.length === 0) { this.goToScene('s13_sunset'); return; }
    if (remain.length === 1) { this.goToScene(remain[0].next); return; }
    this._presentChoices('', remain.map((p, i) => ({
      key: String.fromCharCode(65 + i),
      charId: p.id,
      text: p.optionText,
      next: p.next,
      effectDesc: '',
      effects: null,
      followUp: [],
    })), { choiceId: 'day3_place_select', choiceKind: 'place_select' });
  }

  // ─── Day 3: #13 노을 (호감도 1위 캐릭터 한 줄, 동점이면 마지막으로 본 이벤트 캐릭터) ───
  _prepSunset(scene) {
    if (!scene._base) scene._base = scene.dialogues.slice();
    const aff = this.state.affinity || {};
    const ids = ['dakgalbi', 'yangnyeom', 'goguma'];
    const max = Math.max(...ids.map(i => aff[i] || 0));
    const tops = ids.filter(i => (aff[i] || 0) === max);
    let top = tops[0];
    if (tops.length > 1) {
      const order = this.state.day3Order || [];
      top = tops.slice().sort((x, y) => order.indexOf(y) - order.indexOf(x))[0];
    }
    const line = scene.topLines && scene.topLines[top];
    scene.dialogues = scene._base.concat(line ? [line] : []);
  }

  // ─── 호감도 반영 (내부 affinity 사용, 음수·소수 -0.5 허용, 화면에는 하트 게이지 연출 표시) ───
  _applyLikeEffects(effects) {
    const charName = (id) => this.currentCharacters[id]?.name || id;
    const isCompact = !!effects.compact;
    const labelMode = effects.labelMode || null;
    const showFeedback = this.config?.SHOW_LIKE_FEEDBACK !== false;
    const map = effects.affection || effects.like || {};
    let hasPositive = false;
    let hasNegative = false;
    for (const [id, delta] of Object.entries(map)) {
      if (!delta) continue;
      if (delta > 0) hasPositive = true;
      else if (delta < 0) hasNegative = true;
      const prev = Number(this.state.affinity[id]) || 0;
      const rawNext = Math.round((prev + delta) * 10) / 10;
      const next = delta < 0 ? rawNext : Math.min(10, rawNext);
      this.state.affinity[id] = next;
      if (showFeedback && this.renderer && typeof this.renderer.showLikeFeedback === 'function') {
        this.renderer.showLikeFeedback(id, charName(id), delta, prev, next, isCompact, labelMode, this.state.gender);
      }
    }
    if (!this._isFastSkipping && this.audioManager && typeof this.audioManager.playSFX === 'function') {
      if (hasPositive) this.audioManager.playSFX('sfx_affinity_up');
      else if (hasNegative) this.audioManager.playSFX('sfx_affinity_down');
    }
    if (this.renderer) {
      this.renderer.updateAffinityBar(this.state.affinity, this.currentCharacters, this.settings.showAffinity);
      this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
    }
  }

  _followUpToDialogue(f) {
    if (f && f.characters !== undefined) return f;
    const m = (f.speaker || '').match(/^([^\[]+)(?:\[([^\]]+)\])?$/);
    let name = (m ? m[1] : f.speaker || '').trim();
    let expr = m && m[2] ? m[2].trim() : '기본';
    let speakerType = 'normal';
    if (name.includes('(V.O.)') || name.includes('(속마음)')) {
      speakerType = 'vo';
      name = name.replace(/\(V\.O\.\)|\(속마음\)/g, '').trim();
    } else if (name.includes('(O.S.)') || name.includes('(화면 밖)') || name.includes('[화면 밖]')) {
      speakerType = 'os';
      name = name.replace(/\(O\.S\.\)|\(화면 밖\)|\[화면 밖\]/g, '').trim();
    }
    let blush = false;
    if (expr.includes('+홍조')) { blush = true; expr = expr.replace('+홍조', '').trim(); }
    let id = null;
    if (name === '???' && expr.includes('|')) {
      const parts = expr.split('|');
      const cName = parts[0].trim();
      expr = parts[1] ? parts[1].trim() : '기본';
      if (cName.includes('닭갈비') || cName.includes('닭고기')) id = 'dakgalbi';
      else if (cName.includes('양념')) id = 'yangnyeom';
      else if (cName.includes('고구마')) id = 'goguma';
      else if (cName.includes('볶음밥')) id = 'bokkeumbap';
    } else {
      if (name.includes('닭갈비') || name.includes('닭고기')) id = 'dakgalbi';
      else if (name.includes('양념')) id = 'yangnyeom';
      else if (name.includes('고구마')) id = 'goguma';
      else if (name.includes('볶음밥')) id = 'bokkeumbap';
    }
    return {
      speaker: name,
      speakerType,
      text: f.text,
      characters: id ? [{ id, position: 'center', expression: expr, blush }] : [],
    };
  }

  _presentDay2RemainingChoices() {
    this.state.sceneId = 's07_day2';

    if (this.state.day2Visited.length >= 3) {
      this.goToScene('s08_day2_end');
      return;
    }

    const allChars = [
      { id: 'dakgalbi', role: '닭갈비', next: 's07_dakgalbi' },
      { id: 'yangnyeom', role: '양념', next: 's07_yangnyeom' },
      { id: 'goguma', role: '고구마', next: 's07_goguma' },
    ];

    const remaining = allChars.filter(c => !this.state.day2Visited.includes(c.id));

    // 마지막 한 명은 선택 없이 자동 진행
    if (remaining.length === 1) {
      this.state.day2Target = remaining[0].id;
      this.goToScene(remaining[0].next);
      return;
    }

    const options = remaining.map((c, idx) => {
      const charName = this.currentCharacters[c.id]?.name || (typeof getDisplayName === 'function' ? getDisplayName(c.id, this.state.gender) : c.role);
      return {
        key: String.fromCharCode(65 + idx),
        charId: c.id,
        text: charName,
        next: c.next,
      };
    });

    const question = this.state.day2Visited.length === 0
      ? '누구에게 먼저 연락해볼까?'
      : '';

    this._presentChoices(question, options, { choiceId: 'day2_contact_select', choiceKind: 'contact_select' });
  }

  // ─── #12 춘천 선착장 해질녘 판정 (기준치 8점, 세 명 모두 미달일 때만 볶음밥 등장) ───

  _handlePierSunsetJudgement() {
    const baseTh = this.config?.LIKE_THRESHOLD ?? 8;
    const th = this.config?.endingThresholds || { dakgalbi: baseTh, yangnyeom: baseTh, goguma: baseTh };
    const aff = this.state.affinity || {};
    const isHidden = (
      (aff.dakgalbi || 0) < (th.dakgalbi ?? baseTh) &&
      (aff.yangnyeom || 0) < (th.yangnyeom ?? baseTh) &&
      (aff.goguma || 0) < (th.goguma ?? baseTh)
    );

    this.state.hiddenRoute = isHidden;

    if (isHidden) {
      if (this.saveManager && typeof this.saveManager.unlockBokkeumbapRoute === 'function') {
        this.saveManager.unlockBokkeumbapRoute();
      }
      this.goToScene('s12_hidden_bokkeumbap');
    } else {
      this.goToScene('s12_final_choice');
    }
  }

  // ─── #12 최종 선택 화면 (버튼 잠김 / 히든 노출) ─────────────────────────────

  _presentFinalChoice() {
    const baseTh = this.config?.LIKE_THRESHOLD ?? 8;
    const th = this.config?.endingThresholds || { dakgalbi: baseTh, yangnyeom: baseTh, goguma: baseTh };
    const options = [];

    // 1. 닭고기
    const dakgalbiName = this.currentCharacters.dakgalbi.name;
    const dakgalbiOk = (this.state.affinity.dakgalbi || 0) >= (th.dakgalbi ?? baseTh);
    options.push({
      text: `${dakgalbiName}에게 마음을 전한다`,
      disabled: !dakgalbiOk,
      lockedReason: '아직은 좋은 친구 사이',
      next: 'ending_dakgalbi',
    });

    // 2. 양념
    const yangnyeomName = this.currentCharacters.yangnyeom.name;
    const yangnyeomOk = (this.state.affinity.yangnyeom || 0) >= (th.yangnyeom ?? baseTh);
    options.push({
      text: `${yangnyeomName}에게 마음을 전한다`,
      disabled: !yangnyeomOk,
      lockedReason: '아직은 서로를 알아가는 중',
      next: 'ending_yangnyeom',
    });

    // 3. 고구마
    const gogumaName = this.currentCharacters.goguma.name;
    const gogumaOk = (this.state.affinity.goguma || 0) >= (th.goguma ?? baseTh);
    options.push({
      text: `${gogumaName}에게 마음을 전한다`,
      disabled: !gogumaOk,
      lockedReason: '아직은 편한 친구 사이',
      next: 'ending_goguma',
    });

    // 4. 볶음밥 (hidden_route일 때만 표시)
    if (this.state.hiddenRoute) {
      const bokkeumbapName = this.currentCharacters.bokkeumbap.name;
      options.push({
        text: `${bokkeumbapName}에게 다가간다`,
        disabled: false,
        next: 'ending_bokkeumbap_intro',
      });
    }

    // 5. 혼자 돌아간다 (항상 활성)
    options.push({
      text: '혼자 돌아간다',
      disabled: false,
      next: 'ending_alone',
    });

    this._presentChoices('당신의 마지막 마음을 전할 상대를 선택하세요.', options, { choiceId: 'final_choice', choiceKind: 'final_choice' });
  }

  // ─── 선택지 셔플(Fisher–Yates) 및 순서 관리 ────────────────────────────────

  _resetShuffleRng() {
    const seed = this.choiceShuffleConfig ? this.choiceShuffleConfig.seed : null;
    this._shuffleSeedUsed = seed;
    if (seed === null || seed === undefined || seed === '') {
      this._shuffleRng = null;
      return;
    }
    // 문자열 또는 숫자 시드를 32비트 정수 시드로 변환 (Mulberry32)
    let h = 2166136261 >>> 0;
    const str = String(seed);
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    let state = h >>> 0;
    this._shuffleRng = () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  _nextShuffleRandom() {
    const curSeed = this.choiceShuffleConfig ? this.choiceShuffleConfig.seed : null;
    if (curSeed !== this._shuffleSeedUsed) {
      this._resetShuffleRng();
    }
    return this._shuffleRng ? this._shuffleRng() : Math.random();
  }

  _fisherYatesShuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this._nextShuffleRandom() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  _shouldShuffleChoice(choiceId, choiceKind, options) {
    if (!Array.isArray(options) || options.length < 2) return false;
    const cfg = this.choiceShuffleConfig || {};
    if (cfg.enabled === false) return false;
    const exIds = Array.isArray(cfg.excludeChoiceIds) ? cfg.excludeChoiceIds : [];
    const exKinds = Array.isArray(cfg.excludeKinds) ? cfg.excludeKinds : [];
    if (choiceId && exIds.includes(choiceId)) return false;
    if (choiceKind && exKinds.includes(choiceKind)) return false;
    return true;
  }

  _resolveChoiceOrder(choiceId, choiceKind, normalizedOptions) {
    const pending = this._pendingRestoredChoiceOrder;
    this._pendingRestoredChoiceOrder = null;

    if (
      pending &&
      pending.choiceId === choiceId &&
      Array.isArray(pending.optionIds) &&
      pending.optionIds.length === normalizedOptions.length
    ) {
      const byId = new Map(normalizedOptions.map(o => [o._optId, o]));
      const restored = [];
      const seen = new Set();
      for (const id of pending.optionIds) {
        if (byId.has(id) && !seen.has(id)) {
          restored.push(byId.get(id));
          seen.add(id);
        }
      }
      if (restored.length === normalizedOptions.length) {
        return restored;
      }
    }

    if (this._shouldShuffleChoice(choiceId, choiceKind, normalizedOptions)) {
      return this._fisherYatesShuffle(normalizedOptions);
    }
    return normalizedOptions.slice();
  }

  // ─── 선택지 팝업 및 선택 처리 ──────────────────────────────────────────────

  _presentChoices(question, options, choiceOpts = {}) {
    this.state.choiceActive = true;
    this._stopAutoTimer();
    this.setSkipMode(false);

    const choiceId = choiceOpts.choiceId || `${this.state.sceneId || 'scene'}::choice_${this.state.dialogueIndex || 0}`;
    const choiceKind = choiceOpts.choiceKind || 'reactive';

    // 각 보기에 안정적인 런타임 ID 부여 (원본 data/ 파일 수정 없음)
    const normalizedOptions = (options || []).map((opt, origIdx) => ({
      ...opt,
      _optId: String(opt.id || opt.key || opt.charId || opt.placeKey || `opt_${origIdx}`),
      _origIdx: origIdx,
    }));

    const orderedOptions = this._resolveChoiceOrder(choiceId, choiceKind, normalizedOptions);
    this.state.activeChoiceOrder = {
      choiceId,
      choiceKind,
      shuffled: this._shouldShuffleChoice(choiceId, choiceKind, normalizedOptions),
      originalIds: normalizedOptions.map(o => o._optId),
      optionIds: orderedOptions.map(o => o._optId),
    };

    // 선택지 문구 내 변수 치환 및 호감도 효과 안내 문구 제거
    const cleanOptText = (raw) => {
      if (!raw) return '';
      return raw
        .replace(/\s*—\s*효과\s*:.*$/, '')
        .replace(/\s*\(효과\s*:.*?\)/, '')
        .trim();
    };

    const vars = {
      player: this.state.playerName,
      dakgalbi: this.currentCharacters.dakgalbi?.name || (this.state.gender === 'male' ? '다고길' : '다곡희'),
      양념: this.currentCharacters.yangnyeom?.name || (this.state.gender === 'male' ? '양연우' : '양연미'),
      yangnyeom: this.currentCharacters.yangnyeom?.name || (this.state.gender === 'male' ? '양연우' : '양연미'),
      고구마: this.currentCharacters.goguma?.name || (this.state.gender === 'male' ? '고구민' : '고규미'),
      goguma: this.currentCharacters.goguma?.name || (this.state.gender === 'male' ? '고구민' : '고규미'),
      볶음밥: this.currentCharacters.bokkeumbap?.name || (this.state.gender === 'male' ? '박복검' : '박복은'),
      bokkeumbap: this.currentCharacters.bokkeumbap?.name || (this.state.gender === 'male' ? '박복검' : '박복은'),
    };

    const processedOptions = orderedOptions.map(opt => ({
      ...opt,
      text: resolveTextVariables(cleanOptText(opt.text), vars)
    }));

    if (this.ui) this.ui.setChoicesActive(true);
    if (this.renderer) {
      this.renderer.updateMenuBar(this.state.isAuto, this.state.isSkip);
      this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
      this.renderer.showChoices(question, processedOptions, (displayIdx) => {
        const picked = orderedOptions[displayIdx];
        if (!picked) return;
        this.selectChoice(normalizedOptions, picked._optId);
      }, choiceOpts);
    }
  }

  selectChoice(options, optionIdOrIndex) {
    if (!Array.isArray(options) || options.length === 0) return;
    let chosenIdx = -1;
    if (typeof optionIdOrIndex === 'string') {
      chosenIdx = options.findIndex(o => o && (o._optId === optionIdOrIndex || o.id === optionIdOrIndex));
    } else if (typeof optionIdOrIndex === 'number') {
      chosenIdx = optionIdOrIndex;
    }
    const chosen = options[chosenIdx];
    if (!chosen) return;
    const chosenId = chosen._optId || chosen.id || chosenIdx;

    this.state.choiceActive = false;
    this.state.activeChoiceOrder = null;
    if (this.ui) this.ui.setChoicesActive(false);

    // 수치 효과 적용
    if (chosen.effects) {
      this.applyEffects(chosen.effects);
    }

    // 선택에 대한 캐릭터 반응 대사 재생 (호감도 변화 -> 반응 대사 -> 원래 다음 흐름)
    if (chosen.followUp && chosen.followUp.length > 0) {
      const origId = this.state.sceneId;
      const origScene = this.scenes.get(origId) || {};
      this._followOrigId = origId;
      this.scenes.set('__followup__', {
        ...origScene,
        id: '__followup__',
        type: 'normal',
        bgm: origScene.bgm ?? null,
        _preserveBgm: true,
        dialogues: chosen.followUp.map(f => this._followUpToDialogue(f)).concat(
          (origScene.lastExtra && (this.state.day3Order || []).length === 2 && !(this.state.day3Order || []).includes(origScene.lastExtra.characters?.[0]?.id)) ? [origScene.lastExtra] : []
        ),
        choices: null,
        midChoices: null,
        next: null,
        _onDone: () => {
          this.state.sceneId = origId;
          const opts = options.map((o, i) => (i === chosenIdx ? { ...o, followUp: [], effects: null } : o));
          this.selectChoice(opts, chosenId);
        },
      });
      this.goToScene('__followup__');
      return;
    }

    // 인라인 선택지 완료 -> 원래 씬의 다음 대사(합류/공통 대사)로 복귀
    if (this._inlineChoice) {
      const { sceneId, nextIndex } = this._inlineChoice;
      this._inlineChoice = null;
      this.goToScene(sceneId, nextIndex);
      return;
    }

    // #10 수상버스 좌석 선택 기록 (bus_choice)
    if (this.state.sceneId === 's10_bus' && chosen.charId) {
      this.state.busChoice = chosen.charId;
    }

    // Day 2 대상 선택 기록
    if (this.state.sceneId === 's07_day2') {
      if (chosen.charId) {
        this.state.day2Target = chosen.charId;
      }
    }

    const currentScene = this.scenes.get(this.state.sceneId);
    const nextTarget = chosen.next || currentScene?.next;

    if (nextTarget) {
      this.goToScene(nextTarget);
    } else {
      console.warn(`[GameEngine] 다음 씬을 찾을 수 없습니다. 현재 씬: ${this.state.sceneId}`);
    }
  }

  applyEffects(effects) {
    if (effects && (effects.affection || effects.like || effects.likeVisual)) {
      this._applyLikeEffects(effects);
      return;
    }
    let delta = effects.score || 0;
    if (!delta && effects.scale && this.scoreScale) {
      delta = this.scoreScale[effects.scale] || 0;
    }

    // 복수 캐릭터 수치 효과가 명시된 경우 (예: { dakgalbi: 2, yangnyeom: 2 })
    let appliedPos = false;
    let appliedNeg = false;
    if (effects.characters) {
      for (const [cid, val] of Object.entries(effects.characters)) {
        if (this.state.affinity[cid] !== undefined) {
          if (val > 0) appliedPos = true;
          else if (val < 0) appliedNeg = true;
          const prev = this.state.affinity[cid];
          const next = Math.max(0, prev + val);
          this.state.affinity[cid] = next;
          const charName = this.currentCharacters[cid]?.name;
          if (this.settings.showAffinity && this.renderer && val) {
            if (typeof this.renderer.showLikeFeedback === 'function') {
              this.renderer.showLikeFeedback(cid, charName, val, prev, next, false);
            } else {
              this.renderer.showAffinityPopup(cid, val, charName);
            }
          }
        }
      }
    } else {
      // 단일 캐릭터 판별
      let targetChar = effects.targetChar || null;
      if (!targetChar) {
        if (this.state.sceneId.includes('dakgalbi') || this.state.sceneId === 's03_lego') targetChar = 'dakgalbi';
        else if (this.state.sceneId.includes('yangnyeom') || this.state.sceneId === 's03_myeongdong') targetChar = 'yangnyeom';
        else if (this.state.sceneId.includes('goguma') || this.state.sceneId === 's03_skywalk') targetChar = 'goguma';
      }

      if (targetChar && delta) {
        if (delta > 0) appliedPos = true;
        else if (delta < 0) appliedNeg = true;
        const prev = this.state.affinity[targetChar] || 0;
        const next = Math.max(0, prev + delta);
        this.state.affinity[targetChar] = next;
        const charName = this.currentCharacters[targetChar]?.name;

        if (this.settings.showAffinity && this.renderer) {
          if (typeof this.renderer.showLikeFeedback === 'function') {
            this.renderer.showLikeFeedback(targetChar, charName, delta, prev, next, false);
          } else {
            this.renderer.showAffinityPopup(targetChar, delta, charName);
          }
        }
      }

      // 고민 상태 업데이트
      if (targetChar && effects.troubleState) {
        this.state.troubleStates[targetChar] = effects.troubleState;
      }
    }

    if (!this._isFastSkipping && this.audioManager && typeof this.audioManager.playSFX === 'function') {
      if (appliedPos) this.audioManager.playSFX('sfx_affinity_up');
      else if (appliedNeg) this.audioManager.playSFX('sfx_affinity_down');
    }

    if (this.renderer) {
      this.renderer.updateAffinityBar(this.state.affinity, this.currentCharacters, this.settings.showAffinity);
      this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  // 자동 / 스킵 / 디버그 제어
  // ════════════════════════════════════════════════════════════════════════════

  toggleAuto() {
    if (this.state.isTransitioning) return;
    this.state.isAuto = !this.state.isAuto;
    if (this.state.isAuto) {
      this.state.isSkip = false;
      if (!this.state.isTyping && !this.state.choiceActive) {
        this._scheduleNext(this.settings.autoSpeed || 2000);
      }
    } else {
      this._stopAutoTimer();
    }
    if (this.renderer) {
      this._syncFastModeClass();
      this.renderer.updateMenuBar(this.state.isAuto, this.state.isSkip);
      this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
    }
  }

  setSkipMode(enabled) {
    const next = !!enabled;
    this.state.isSkip = next;
    if (next) {
      this.state.isAuto = false;
      this._stopAutoTimer();
    }
    this._syncFastModeClass();
    if (this.renderer) {
      this.renderer.updateMenuBar(this.state.isAuto, this.state.isSkip);
      this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
    }
  }

  toggleSkip() {
    if (this.state.isTransitioning) return;
    this.setSkipMode(!this.state.isSkip);
  }

  toggleDebug() {
    this.state.debugMode = !this.state.debugMode;
    if (this.renderer) {
      this.renderer.updateDebugPanel(this.state, Array.from(this.scenes.values()));
    }
  }

  jumpToScene(sceneId) {
    if (!this.scenes.has(sceneId)) return;
    this._pendingRestoredChoiceOrder = null;
    this.goToScene(sceneId, 0);
  }

  _scheduleNext(delay) {
    this._stopAutoTimer();
    this._autoTimer = setTimeout(() => {
      this._autoTimer = null;
      if (!this.state.choiceActive && !this.state.isTransitioning) {
        this.nextDialogue();
      }
    }, delay);
  }

  _stopAutoTimer() {
    if (this._autoTimer !== null) {
      clearTimeout(this._autoTimer);
      this._autoTimer = null;
    }
  }

  pauseForModal() {
    this._stopAutoTimer();
  }

  resumeFromModal() {
    if (this.state.choiceActive || this.state.isTyping || this.state.isTransitioning) return;
    if (this.state.isAuto) {
      this._scheduleNext(this.settings.autoSpeed || 2000);
    }
  }

  // ─── 엔딩 CG & 기록실 데이터 (config/endings.json 기반) ────────────────────

  _getEndingCatalogList() {
    return Array.isArray(this.endingsCatalog) && this.endingsCatalog.length > 0
      ? this.endingsCatalog
      : [
          {
            id: 'ending_dakgalbi',
            title: '엔딩 : 너와 함께하는 춘천',
            character: '{닭갈비}',
            sceneImage: 'assets/cg/ending_dakgalbi_f.png',
            sceneImages: { male: 'assets/cg/ending_dakgalbi_m.png', female: 'assets/cg/ending_dakgalbi_f.png' },
            summary: '',
            isPlaceholderTitle: false,
            isPlaceholderImage: false,
          },
          {
            id: 'ending_yangnyeom',
            title: '엔딩 : 솔직해지는 순간',
            character: '{양념}',
            sceneImage: 'assets/cg/ending_yangnyeom_f.png',
            sceneImages: { male: 'assets/cg/ending_yangnyeom_m.png', female: 'assets/cg/ending_yangnyeom_f.png' },
            summary: '',
            isPlaceholderTitle: false,
            isPlaceholderImage: false,
          },
          {
            id: 'ending_goguma',
            title: '엔딩 : 나를 위한 선택',
            character: '{고구마}',
            sceneImage: 'assets/cg/ending_goguma_f.png',
            sceneImages: { male: 'assets/cg/ending_goguma_m.png', female: 'assets/cg/ending_goguma_f.png' },
            summary: '',
            isPlaceholderTitle: false,
            isPlaceholderImage: false,
          },
          {
            id: 'ending_bokkeumbap_reunion',
            title: '엔딩 : 다시, 우리라는 이름으로.',
            character: '{볶음밥}',
            sceneImage: 'assets/cg/ending_bokkeumbap_f.png',
            sceneImages: { male: 'assets/cg/ending_bokkeumbap_m.png', female: 'assets/cg/ending_bokkeumbap_f.png' },
            summary: '',
            isHidden: true,
            isPlaceholderTitle: false,
            isPlaceholderImage: false,
          },
          {
            id: 'ending_bokkeumbap_normal',
            title: '엔딩 : 각자의 속도로',
            character: '{볶음밥}',
            sceneImage: 'assets/cg/ending_alone_m.png',
            sceneImages: { male: 'assets/cg/ending_alone_f.png', female: 'assets/cg/ending_alone_m.png' },
            summary: '',
            isHidden: true,
            isPlaceholderTitle: false,
            isPlaceholderImage: false,
          },
          {
            id: 'ending_alone',
            title: '엔딩 : 나만의 여행',
            character: '{주인공}',
            sceneImage: 'assets/cg/ending_alone_m.png',
            sceneImages: { male: 'assets/cg/ending_alone_f.png', female: 'assets/cg/ending_alone_m.png' },
            summary: '',
            isPlaceholderTitle: false,
            isPlaceholderImage: false,
          },
        ];
  }

  _resolveEndingCatalogEntry(sceneId) {
    if (!sceneId) return null;
    const list = this._getEndingCatalogList();
    return list.find(ed => ed && (ed.id === sceneId || (Array.isArray(ed.sceneIds) && ed.sceneIds.includes(sceneId)))) || null;
  }

  _resolveEndingCgSrc(entry, gender) {
    if (!entry) return '';
    const g = gender === 'male' ? 'male' : 'female';
    if (entry.sceneImages && entry.sceneImages[g]) {
      return entry.sceneImages[g];
    }
    return entry.sceneImage || '';
  }

  _resolveCutsceneCg(cutsceneKey, fastMode = false) {
    if (!cutsceneKey) return null;
    const entry = this.cutscenesConfig && this.cutscenesConfig[cutsceneKey];
    if (!entry) return null;
    const g = this.state.gender === 'male' ? 'male' : 'female';
    const src = entry[g] || entry.female || entry.male || '';
    if (!src) return null;
    return {
      id: cutsceneKey,
      src,
      caption: cutsceneKey,
      fullscreen: true,
      fastMode: !!fastMode,
    };
  }

  _resolveEndingCg(scene, dialogueIndex, fastMode = false) {
    if (!scene || scene.type !== 'ending') return null;
    const entry = this._resolveEndingCatalogEntry(scene.id);
    if (!entry || entry.isPlaceholderImage) return null;

    const src = this._resolveEndingCgSrc(entry, this.state.gender);
    if (!src) return null;

    // 고백 수락 인라인 선택지가 있는 엔딩은 선택 직후부터,
    // 혼자 돌아가기·볶음밥 노멀 엔딩은 배웅/이별 뒤 주인공 독백(V.O.) 시작부터,
    // 볶음밥 재회 엔딩은 씬 시작부터 표시
    const dialogues = Array.isArray(scene.dialogues) ? scene.dialogues : [];
    const inlineChoiceIdx = dialogues.findIndex(item => item && item.type === 'choice');
    let startIdx = inlineChoiceIdx >= 0 ? inlineChoiceIdx + 1 : 0;
    if (scene.id === 'ending_alone' || scene.id === 'ending_bokkeumbap_normal') {
      const voStartIdx = dialogues.findIndex(item => item && item.speaker === '주인공' && item.speakerType === 'vo');
      if (voStartIdx >= 0) startIdx = voStartIdx;
    }
    if (dialogueIndex < startIdx) return null;

    return {
      id: entry.id,
      src,
      caption: scene.endingTitle || scene.title || '엔딩 CG',
      fullscreen: true,
      fastMode: !!fastMode,
    };
  }

  getGalleryData() {
    const gender = this.state.gender || 'female';
    const vars = {
      player: this.state.playerName || '주인공',
      dakgalbi: this.currentCharacters.dakgalbi?.name || (gender === 'male' ? '다고길' : '다곡희'),
      양념: this.currentCharacters.yangnyeom?.name || (gender === 'male' ? '양연우' : '양연미'),
      yangnyeom: this.currentCharacters.yangnyeom?.name || (gender === 'male' ? '양연우' : '양연미'),
      고구마: this.currentCharacters.goguma?.name || (gender === 'male' ? '고구민' : '고규미'),
      goguma: this.currentCharacters.goguma?.name || (gender === 'male' ? '고구민' : '고규미'),
      볶음밥: this.currentCharacters.bokkeumbap?.name || (gender === 'male' ? '박복검' : '박복은'),
      bokkeumbap: this.currentCharacters.bokkeumbap?.name || (gender === 'male' ? '박복검' : '박복은'),
    };
    const resolveStr = (s) => (typeof resolveTextVariables === 'function' ? resolveTextVariables(s || '', vars) : (s || ''));

    const sourceList = this._getEndingCatalogList();

    const allEndings = sourceList.map(ed => ({
      id: ed.id,
      title: resolveStr(ed.title),
      character: resolveStr(ed.character),
      sceneImage: this._resolveEndingCgSrc(ed, gender),
      summary: resolveStr(ed.summary || ''),
      isHidden: !!ed.isHidden,
      isPlaceholderTitle: !!ed.isPlaceholderTitle,
      isPlaceholderImage: !!ed.isPlaceholderImage,
    }));

    const achievedEndings = this.saveManager ? this.saveManager.loadAchievements() : new Set();
    const newEndings = (this.saveManager && typeof this.saveManager.loadNewEndings === 'function')
      ? this.saveManager.loadNewEndings()
      : new Set();
    return { allEndings, achievedEndings, newEndings };
  }

  /**
   * 기록실 'QR 외전' 탭 전용 데이터 반환 (QR 외전 4종만 포함, 고백 씬은 제외)
   */
  getQrGalleryData() {
    const gender = this.state.gender === 'male' ? 'male' : 'female';
    const suffix = gender === 'male' ? 'm' : 'f';
    const vars = {
      player: this.state.playerName || '주인공',
      dakgalbi: this.currentCharacters.dakgalbi?.name || (gender === 'male' ? '다고길' : '다곡희'),
      양념: this.currentCharacters.yangnyeom?.name || (gender === 'male' ? '양연우' : '양연미'),
      yangnyeom: this.currentCharacters.yangnyeom?.name || (gender === 'male' ? '양연우' : '양연미'),
      고구마: this.currentCharacters.goguma?.name || (gender === 'male' ? '고구민' : '고규미'),
      goguma: this.currentCharacters.goguma?.name || (gender === 'male' ? '고구민' : '고규미'),
      볶음밥: this.currentCharacters.bokkeumbap?.name || (gender === 'male' ? '박복검' : '박복은'),
      bokkeumbap: this.currentCharacters.bokkeumbap?.name || (gender === 'male' ? '박복검' : '박복은'),
    };
    const resolveStr = (s) => (typeof resolveTextVariables === 'function' ? resolveTextVariables(s || '', vars) : (s || ''));
    const resolveCutsceneThumb = (cutKey) => {
      const entry = this.cutscenesConfig && this.cutscenesConfig[cutKey];
      if (entry && entry[gender]) return entry[gender];
      return `assets/cutscenes/cutscene_${cutKey}_${suffix}.png`;
    };

    const qrCatalog = [
      {
        id: 'side_skywalk',
        title: '외전 1 · 소양강 스카이워크',
        character: '{닭갈비} · {양념} · {고구마}',
        cutsceneKey: 'skywalk',
        summary: '소양강 스카이워크에서 세 사람이 함께 풍경을 바라보며 나눈 추억',
      },
      {
        id: 'side_myeongdong',
        title: '외전 2 · 춘천 명동 거리',
        character: '{닭갈비} · {양념} · {고구마}',
        cutsceneKey: 'myeongdong',
        summary: '명동 닭갈비 골목에서 식사를 마치고 함께 걸어 나오던 날',
      },
      {
        id: 'side_legoland',
        title: '외전 3 · 레고랜드',
        character: '{닭갈비} · {양념} · {고구마}',
        cutsceneKey: 'legoland',
        summary: '드래곤 코스터를 타며 시끌벅적하게 웃었던 레고랜드의 하루',
      },
      {
        id: 'side_cafe',
        title: '외전 4 · 카페',
        character: '{볶음밥}',
        cutsceneKey: 'cafe',
        summary: '분위기 있는 카페와 산책로에서 나눈 조용한 약속',
        isHidden: true,
      },
    ];

    const allQrScenes = qrCatalog.map(item => ({
      id: item.id,
      title: resolveStr(item.title),
      character: resolveStr(item.character),
      sceneImage: resolveCutsceneThumb(item.cutsceneKey),
      summary: resolveStr(item.summary),
      isHidden: !!item.isHidden,
      isPlaceholderTitle: false,
      isPlaceholderImage: false,
    }));

    const unlockedQrScenes = (this.saveManager && typeof this.saveManager.loadQrSideScenes === 'function')
      ? this.saveManager.loadQrSideScenes()
      : new Set();
    const newQrScenes = (this.saveManager && typeof this.saveManager.loadNewQrSideScenes === 'function')
      ? this.saveManager.loadNewQrSideScenes()
      : new Set();

    return { allQrScenes, unlockedQrScenes, newQrScenes };
  }
}

/**
 * ui.js — 사용자 인터랙션, 모달 및 디버그 이벤트 컨트롤러
 */

'use strict';

class UIController {
  static get TOOLBAR_BUTTONS() {
    return [
      { key: 'save', id: 'btn-save', label: '세이브', imageBase: 'assets/ui/ui_btn_save', theme: 'pink', toggle: false },
      { key: 'load', id: 'btn-load', label: '불러오기', imageBase: 'assets/ui/ui_btn_load', theme: 'lavender', toggle: false },
      { key: 'settings', id: 'btn-settings', label: '설정', imageBase: 'assets/ui/ui_btn_settings', theme: 'pink', toggle: false },
      { key: 'title', id: 'btn-to-title', label: '타이틀', imageBase: 'assets/ui/ui_btn_title', theme: 'lavender', toggle: false },
      { key: 'auto', id: 'btn-auto', label: '자동', imageBase: 'assets/ui/ui_btn_auto', theme: 'pink', toggle: true },
      { key: 'skip', id: 'btn-skip', label: '스킵', imageBase: 'assets/ui/ui_btn_skip', theme: 'lavender', toggle: true },
    ];
  }

  static get TITLE_MENU_BUTTONS() {
    return [
      { key: 'start', id: 'btn-new-game', label: '새로 시작', imageBase: 'assets/ui/ui_menu_start' },
      { key: 'load', id: 'btn-title-load', label: '불러오기', imageBase: 'assets/ui/ui_menu_load' },
      { key: 'records', id: 'btn-title-gallery', label: '기록실', imageBase: 'assets/ui/ui_menu_records' },
      { key: 'settings', id: 'btn-title-settings', label: '설정', imageBase: 'assets/ui/ui_menu_settings' },
    ];
  }

  // 기록실 동작 모드: 'gallery' (기존 엔딩 기록실 연결) | 'coming_soon' ("준비 중입니다." 팝업) | 'hidden' (버튼 숨김)
  static get RECORD_ROOM_MODE() {
    return 'gallery';
  }

  constructor() {
    this.engine = null;
    this.renderer = null;
    this.saveManager = null;
    this.audioManager = null;

    this._choicesActive = false;
    this._menuOpen = false;
    this._saveModalOpen = false;
    this._settingsModalOpen = false;
    this._galleryModalOpen = false;
    this._qrModalOpen = false;
    this._specialSceneOpen = false;
    this.confirmPopup = null;
    this.saveModal = null;
    this.qrTrigger = null;
  }

  init(engine, renderer, saveManager, audioManager) {
    this.engine = engine;
    this.renderer = renderer;
    this.saveManager = saveManager;
    this.audioManager = audioManager;

    this.confirmPopup = typeof ConfirmPopup === 'function' ? new ConfirmPopup() : null;
    if (typeof SaveModal === 'function') {
      this.saveModal = new SaveModal({
        saveManager: this.saveManager,
        confirmPopup: this.confirmPopup,
        getAssetManifest: () => this.engine?.assetManifest || this.renderer?.assetManifest || null,
        resolveBackground: (bgKey, gender) => this.renderer?.resolveBackground?.(bgKey, gender)?.url || null,
        onSaveAction: (slotNum) => {
          if (!this.engine || !this.saveManager) return false;
          const state = this.engine.getState();
          const ok = this.saveManager.save(slotNum, state);
          if (ok && this.renderer && typeof this.renderer.showToast === 'function') {
            this.renderer.showToast('저장되었습니다.');
          }
          return ok;
        },
        onLoadAction: (slotNum) => {
          if (!this.engine || !this.saveManager) return false;
          const loaded = this.saveManager.load(slotNum);
          if (!loaded) return false;
          if (loaded.storyVersion !== this.saveManager.STORY_VERSION) {
            if (this.confirmPopup) {
              this.confirmPopup.show({
                message: '이전 버전의 저장 데이터입니다. 불러올 수 없습니다.',
                confirmLabel: '확인',
                alertOnly: true,
              });
            }
            return false;
          }
          this.engine.loadState(loaded);
          return true;
        },
        onDeleteAction: (slotNum) => {
          if (this.saveManager) this.saveManager.delete(slotNum);
        },
        onClose: () => {
          this._saveModalOpen = false;
          if (this.engine && typeof this.engine.resumeFromModal === 'function') {
            this.engine.resumeFromModal();
          }
        },
      });
    }

    this._initToolbarButtons();
    this._initTitleMenuButtons();
    this._bindEvents();
    this.resizeGame();

    if (typeof QrTriggerController === 'function') {
      this.qrTrigger = new QrTriggerController();
      this.qrTrigger.init(engine, this);
      if (this.renderer) {
        this.renderer.onScreenChange = (screenId) => {
          if (screenId !== 'game') this.closeGameMenu();
          if (this.qrTrigger) this.qrTrigger.setScreen(screenId);
        };
      }
    }
  }

  _initTitleMenuButtons() {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio > 1.25) ? 2 : 1;
    const recordMode = this.recordRoomMode || UIController.RECORD_ROOM_MODE;

    UIController.TITLE_MENU_BUTTONS.forEach(cfg => {
      // 첫 화면에서 4개 타이틀 버튼 이미지 프리로드 (클릭 차단 없음)
      const pre1 = new Image();
      pre1.src = `${cfg.imageBase}.png`;
      if (dpr >= 2) {
        const pre2 = new Image();
        pre2.src = `${cfg.imageBase}@2x.png`;
      }

      const btn = document.getElementById(cfg.id);
      if (!btn) return;
      btn.setAttribute('aria-label', cfg.label);

      if (cfg.key === 'records' && recordMode === 'hidden') {
        btn.classList.add('hidden');
      }

      const img = btn.querySelector('.title-btn-img');
      if (img) {
        img.src = `${cfg.imageBase}.png`;
        img.srcset = `${cfg.imageBase}.png 1x, ${cfg.imageBase}@2x.png 2x`;
        img.alt = '';
        img.draggable = false;
        img.addEventListener('error', () => {
          btn.classList.add('is-fallback');
        });
        img.addEventListener('load', () => {
          btn.classList.remove('is-fallback');
        });
        if (img.complete && img.naturalWidth === 0) {
          btn.classList.add('is-fallback');
        }
      }
    });
  }

  _initToolbarButtons() {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio > 1.25) ? 2 : 1;
    UIController.TOOLBAR_BUTTONS.forEach(cfg => {
      // 첫 화면에서 6개 버튼 이미지 프리로드
      const pre1 = new Image();
      pre1.src = `${cfg.imageBase}.png`;
      if (dpr >= 2) {
        const pre2 = new Image();
        pre2.src = `${cfg.imageBase}@2x.png`;
      }

      const btn = document.getElementById(cfg.id);
      if (!btn) return;
      btn.setAttribute('aria-label', cfg.label);
      if (cfg.toggle && !btn.hasAttribute('aria-pressed')) {
        btn.setAttribute('aria-pressed', 'false');
      }

      const img = btn.querySelector('.toolbar-btn-img');
      if (img) {
        img.src = `${cfg.imageBase}.png`;
        img.srcset = `${cfg.imageBase}.png 1x, ${cfg.imageBase}@2x.png 2x`;
        img.alt = '';
        img.draggable = false;
        img.addEventListener('error', () => {
          btn.classList.add('is-fallback');
        });
        img.addEventListener('load', () => {
          btn.classList.remove('is-fallback');
        });
        // 이미 로드 실패한 상태로 들어온 경우 즉시 폴백 처리
        if (img.complete && img.naturalWidth === 0) {
          btn.classList.add('is-fallback');
        }
      }
    });
  }

  setChoicesActive(active) {
    this._choicesActive = !!active;
  }

  _bindEvents() {
    // 1. 대사창(하단 + 중앙 나레이션) 터치 및 클릭 (모바일 중복 탭 방지)
    ['dialogue-box', 'center-narration-box'].forEach(boxId => {
      const box = document.getElementById(boxId);
      if (!box) return;
      let lastTouchTime = 0;
      box.addEventListener('touchstart', () => {
        lastTouchTime = Date.now();
        this._handleAdvanceDialogue();
      }, { passive: true });

      box.addEventListener('click', () => {
        // touchstart 직후 350ms 이내에 합성되는 click 이벤트 중복 실행 차단
        if (Date.now() - lastTouchTime < 350) return;
        this._handleAdvanceDialogue();
      });
    });

    // 2. 키보드 단축키
    window.addEventListener('keydown', (e) => {
      // 텍스트 인풋 포커스 중에는 핫키 무시 (단, Escape는 제외)
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) {
        if (e.code === 'Escape') {
          e.preventDefault();
          const btnNameBack = document.getElementById('btn-name-back');
          if (btnNameBack) btnNameBack.click();
        }
        return;
      }

      if (this._qrModalOpen || this._specialSceneOpen) return;

      if (e.code === 'KeyD') {
        e.preventDefault();
        if (this.engine) this.engine.toggleDebug();
        return;
      }

      if (e.code === 'Escape') {
        if (this.confirmPopup?.isOpen() || this.saveModal?.isOpen()) return;
        if (this.renderer && typeof this.renderer.isGalleryLightboxOpen === 'function' && this.renderer.isGalleryLightboxOpen()) {
          e.preventDefault();
          this.renderer.closeGalleryLightbox();
          return;
        }
        e.preventDefault();
        const nameModal = document.getElementById('modal-name');
        const genderModal = document.getElementById('modal-gender');

        if (nameModal && !nameModal.classList.contains('hidden')) {
          const btnBack = document.getElementById('btn-name-back');
          if (btnBack) { btnBack.click(); return; }
        }
        if (genderModal && !genderModal.classList.contains('hidden')) {
          if (genderModal.classList.contains('initial-black-bg')) return;
          const btnBack = document.getElementById('btn-gender-back');
          if (btnBack) { btnBack.click(); return; }
        }

        this._closeAllModals();
        return;
      }

      if (e.code === 'Space' || e.code === 'Enter') {
        if (this.confirmPopup?.isOpen() || this._saveModalOpen || this._settingsModalOpen || this._galleryModalOpen) return;
        e.preventDefault();
        this._handleAdvanceDialogue();
        return;
      }

      // 선택지가 떠 있을 때 숫자키(1~9)는 화면에 보이는 순서 기준으로 동작
      if (this._choicesActive && /^Digit[1-9]$/.test(e.code)) {
        if (this.confirmPopup?.isOpen() || this._saveModalOpen || this._settingsModalOpen || this._galleryModalOpen) return;
        const pos = Number(e.code.replace('Digit', '')) - 1;
        const btns = document.querySelectorAll('#choices-container .choice-btn');
        const targetBtn = btns[pos];
        if (targetBtn && !targetBtn.disabled) {
          e.preventDefault();
          targetBtn.click();
        }
      }
    });

    // 3. 상단 인게임 메뉴바
    this._bindMenuBar();

    // 4. 타이틀 화면 메뉴 버튼
    this._bindTitleButtons();

    // 5. 모달 닫기 버튼들
    this._bindModalCloseButtons();

    // 6. 디버그 장면 점프 버튼
    const btnDebugJump = document.getElementById('btn-debug-jump');
    const selectDebugScene = document.getElementById('debug-scene-select');
    if (btnDebugJump && selectDebugScene) {
      btnDebugJump.addEventListener('click', () => {
        const targetScene = selectDebugScene.value;
        if (targetScene && this.engine) {
          this.engine.jumpToScene(targetScene);
        }
      });
    }

    // 7. 창 크기 / 뷰포트 / 화면 회전 변경 시 반응형 재계산
    window.addEventListener('resize', () => this.resizeGame());
    window.addEventListener('orientationchange', () => this.resizeGame());
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => this.resizeGame());
      window.visualViewport.addEventListener('scroll', () => this.resizeGame());
    }
  }

  _handleAdvanceDialogue() {
    // 햄버거 메뉴가 열려 있을 때는 대사를 넘기지 않고 메뉴만 닫음
    if (this._menuOpen) {
      this.closeGameMenu();
      return;
    }
    // 모달이 열려있거나 선택지가 떠 있거나 DAY 전환 중이면 대사 넘김 차단
    if (this._saveModalOpen || this._settingsModalOpen || this._galleryModalOpen || this._qrModalOpen || this._specialSceneOpen) return;
    if (this._choicesActive || this.engine?.state?.isTransitioning) return;

    if (this.engine) {
      this.engine.nextDialogue();
    }
  }

  openGameMenu() {
    const bar = document.getElementById('game-menu-bar');
    const dropdown = document.getElementById('game-menu-dropdown');
    const toggleBtn = document.getElementById('btn-menu-toggle');
    if (!dropdown || !toggleBtn) return;
    this._menuOpen = true;
    dropdown.classList.remove('hidden');
    if (bar) bar.classList.add('is-open');
    toggleBtn.setAttribute('aria-expanded', 'true');
    toggleBtn.setAttribute('aria-label', '게임 메뉴 닫기');
  }

  closeGameMenu() {
    const bar = document.getElementById('game-menu-bar');
    const dropdown = document.getElementById('game-menu-dropdown');
    const toggleBtn = document.getElementById('btn-menu-toggle');
    this._menuOpen = false;
    if (dropdown) dropdown.classList.add('hidden');
    if (bar) bar.classList.remove('is-open');
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', 'false');
      toggleBtn.setAttribute('aria-label', '게임 메뉴 열기');
    }
  }

  toggleGameMenu() {
    if (this._menuOpen) this.closeGameMenu();
    else this.openGameMenu();
  }

  _bindMenuBar() {
    const toggleBtn = document.getElementById('btn-menu-toggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleGameMenu();
      });
    }

    const activeIndicator = document.getElementById('menu-active-indicator');
    if (activeIndicator) {
      activeIndicator.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleGameMenu();
      });
    }

    const menuBar = document.getElementById('game-menu-bar');
    if (menuBar) {
      menuBar.addEventListener('touchstart', (e) => {
        e.stopPropagation();
      }, { passive: true });
      menuBar.addEventListener('click', (e) => {
        e.stopPropagation();
      });
    }

    // 메뉴 바깥 영역 클릭 시 닫기 (자동/스킵 상태 유지)
    document.addEventListener('click', (e) => {
      if (!this._menuOpen) return;
      const bar = document.getElementById('game-menu-bar');
      if (bar && !bar.contains(e.target)) {
        this.closeGameMenu();
      }
    });

    const bindBtn = (id, handler) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', (e) => {
        e.stopPropagation();
        handler();
      });
    };

    bindBtn('btn-save', () => {
      this.closeGameMenu();
      this.openSaveModal('save');
    });
    bindBtn('btn-load', () => {
      this.closeGameMenu();
      this.openSaveModal('load');
    });
    bindBtn('btn-settings', () => {
      this.closeGameMenu();
      this.openSettingsModal();
    });
    bindBtn('btn-to-title', () => {
      this.closeGameMenu();
      if (confirm('타이틀로 돌아가시겠습니까? 저장하지 않은 진행 상태는 사라집니다.')) {
        if (this.engine) this.engine.goToTitle();
      }
    });
    bindBtn('btn-auto', () => {
      if (this.engine) this.engine.toggleAuto();
      this.closeGameMenu();
    });
    bindBtn('btn-skip', () => {
      if (this.engine) this.engine.toggleSkip();
      this.closeGameMenu();
    });
  }

  _bindTitleButtons() {
    const bindBtn = (id, handler) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', (e) => {
        e.stopPropagation();
        handler();
      });
    };

    // 새로 시작: 성별 선택 -> 이름 입력 -> 프롤로그 시작 흐름 실행
    bindBtn('btn-new-game', () => {
      if (this.engine) this.engine.startNewGameFlow();
    });
    bindBtn('btn-title-load', () => this.openSaveModal('load'));
    bindBtn('btn-title-gallery', () => {
      const mode = this.recordRoomMode || UIController.RECORD_ROOM_MODE;
      if (mode === 'coming_soon' && this.confirmPopup) {
        this.confirmPopup.show({
          message: '준비 중입니다.',
          confirmLabel: '확인',
          alertOnly: true,
        });
        return;
      }
      this.openGalleryModal();
    });
    bindBtn('btn-title-settings', () => this.openSettingsModal());
  }

  _bindModalCloseButtons() {
    const bindClose = (btnId, closeFn) => {
      const btn = document.getElementById(btnId);
      if (btn) btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeFn();
      });
    };

    bindClose('btn-close-save', () => this.closeSaveModal());
    bindClose('btn-close-settings', () => this.closeSettingsModal());
    bindClose('btn-close-gallery', () => this.closeGalleryModal());

    // 배경 오버레이 클릭 시 닫기 (저장·불러오기 모달은 실수 닫기 방지를 위해 제외)
    ['modal-settings', 'modal-gallery'].forEach(id => {
      const modal = document.getElementById(id);
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) this._closeAllModals();
        });
      }
    });
  }

  _closeAllModals() {
    this.closeGameMenu();
    this.closeSaveModal();
    this.closeSettingsModal();
    this.closeGalleryModal();
    if (this.qrTrigger) this.qrTrigger.closeModal();
  }

  // ─── 모달 제어 ─────────────────────────────────────────────────────────────

  openSaveModal(mode) {
    if (!this.saveManager) return;
    if (this.engine && typeof this.engine.pauseForModal === 'function') {
      this.engine.pauseForModal();
    }
    this._saveModalOpen = true;
    if (this.saveModal) {
      this.saveModal.open(mode);
    }
  }

  closeSaveModal() {
    if (this.saveModal && this.saveModal.isOpen()) {
      this.saveModal.close();
    } else {
      this._saveModalOpen = false;
      if (this.renderer) this.renderer.hideSaveModal();
    }
  }

  openSettingsModal() {
    if (!this.renderer || !this.engine) return;
    this._settingsModalOpen = true;
    const curSettings = this.engine.getSettings();
    const audio = this.audioManager || this.engine.audioManager || null;

    this._settingsAudioSnapshot = {
      saved: false,
      origBgmVolume: curSettings.bgmVolume ?? 0.5,
      origSfxVolume: curSettings.sfxVolume ?? 0.7,
    };

    this.renderer.showSettingsModal(curSettings, (newSettings) => {
      if (this._settingsAudioSnapshot) {
        this._settingsAudioSnapshot.saved = true;
      }
      if (audio) {
        if (typeof audio.stopPreviewBGM === 'function') audio.stopPreviewBGM();
        if (typeof audio.stopPreviewSFX === 'function') audio.stopPreviewSFX();
      }
      this.engine.applySettings(newSettings);
      let ok = true;
      if (this.saveManager) ok = this.saveManager.saveSettings(newSettings) !== false;
      if (this.renderer && typeof this.renderer.showToast === 'function') {
        this.renderer.showToast(ok ? '설정이 저장되었습니다.' : '저장에 실패했습니다.');
      }
      this._settingsAudioSnapshot = null;
      this._settingsModalOpen = false;
    }, {
      onBgmInput: (vol) => {
        if (!audio) return;
        audio.setBgmVolume(vol);
        // 설정 화면에서 BGM이 재생 중이 아니면 타이틀 BGM으로 실시간 미리듣기
        if (vol > 0 && typeof audio.isBgmPlaying === 'function' && !audio.isBgmPlaying()) {
          if (typeof audio.startPreviewBGM === 'function') {
            audio.startPreviewBGM('bgm_title');
          }
        }
      },
      onSfxInput: (vol) => {
        if (!audio) return;
        audio.setSfxVolume(vol);
        if (typeof audio.playPreviewSFX === 'function') {
          audio.playPreviewSFX('sfx_affinity_up', vol, { force: false, intervalMs: 200 });
        }
      },
      onSfxChange: (vol) => {
        if (!audio) return;
        audio.setSfxVolume(vol);
        if (typeof audio.playPreviewSFX === 'function') {
          audio.playPreviewSFX('sfx_affinity_up', vol, { force: true });
        }
      },
      onCancel: () => this.closeSettingsModal(),
      // TODO: 테스트용 버튼 (배포/제출 전 제거)
      onUnlockAllEndings: () => {
        if (!this.saveManager || !this.engine) return;
        const { allEndings } = this.engine.getGalleryData();
        allEndings.forEach(ed => this.saveManager.addEndingToGallery(ed.id));
        const achieved = this.saveManager.loadAchievements();
        let allUnlocked = allEndings.every(ed => achieved.has(ed.id));

        if (typeof this.engine.getQrGalleryData === 'function' && typeof this.saveManager.addQrSideSceneToGallery === 'function') {
          const { allQrScenes } = this.engine.getQrGalleryData();
          allQrScenes.forEach(item => this.saveManager.addQrSideSceneToGallery(item.id));
          const unlockedQr = this.saveManager.loadQrSideScenes();
          allUnlocked = allUnlocked && allQrScenes.every(item => unlockedQr.has(item.id));
        }

        if (this._galleryModalOpen) {
          this.openGalleryModal(this._galleryActiveTab || 'endings');
        }
        if (this.renderer && typeof this.renderer.showToast === 'function') {
          this.renderer.showToast(
            allUnlocked ? '모든 엔딩과 QR 외전이 해금되었습니다.' : '해금 저장에 실패했습니다.'
          );
        }
      },
      // TODO: 테스트용 버튼 끝 (배포/제출 전 제거)
    });
  }

  closeSettingsModal() {
    const snap = this._settingsAudioSnapshot;
    const audio = this.audioManager || this.engine?.audioManager || null;
    if (snap && !snap.saved && audio) {
      if (typeof audio.stopPreviewBGM === 'function') audio.stopPreviewBGM();
      if (typeof audio.stopPreviewSFX === 'function') audio.stopPreviewSFX();
      audio.setBgmVolume(snap.origBgmVolume);
      audio.setSfxVolume(snap.origSfxVolume);
    }
    this._settingsAudioSnapshot = null;
    this._settingsModalOpen = false;
    if (this.renderer) this.renderer.hideSettingsModal();
  }

  _isLocalDevHost() {
    if (typeof window === 'undefined' || !window.location) return false;
    const h = window.location.hostname;
    return window.location.protocol === 'file:' || h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  }

  openGalleryModal(tab = 'endings') {
    if (!this.renderer || !this.engine) return;
    this._galleryModalOpen = true;
    const activeTab = tab === 'qr' ? 'qr' : 'endings';
    this._galleryActiveTab = activeTab;
    const isDev = this._isLocalDevHost();

    if (activeTab === 'qr' && typeof this.engine.getQrGalleryData === 'function') {
      const { allQrScenes, unlockedQrScenes, newQrScenes } = this.engine.getQrGalleryData();
      this.renderer.showGalleryModal(allQrScenes, unlockedQrScenes, {
        activeTab: 'qr',
        newEndings: newQrScenes,
        lockedDesc: '아직 발견하지 못한 외전입니다',
        lockedAriaLabel: '미발견 QR 외전. 아직 발견하지 못한 외전입니다.',
        onTabChange: (nextTab) => this.openGalleryModal(nextTab),
        onReplayScene: (sceneId) => {
          this.closeGalleryModal();
          if (this.qrTrigger && typeof this.qrTrigger.playSideSceneById === 'function') {
            this.qrTrigger.playSideSceneById(sceneId);
          }
        },
        devMode: isDev,
        onDevAction: isDev ? (action, sceneId) => {
          if (!this.saveManager) return;
          if (action === 'toggle') {
            const cur = this.saveManager.loadQrSideScenes();
            if (cur.has(sceneId)) this.saveManager.removeQrSideSceneFromGallery(sceneId);
            else this.saveManager.addQrSideSceneToGallery(sceneId);
          } else if (action === 'unlockAll') {
            allQrScenes.forEach(item => this.saveManager.addQrSideSceneToGallery(item.id));
          } else if (action === 'reset') {
            this.saveManager.resetQrGallery();
          }
          this.openGalleryModal('qr');
        } : null,
      });

      if (this.saveManager && typeof this.saveManager.markGalleryQrScenesSeen === 'function' && newQrScenes && newQrScenes.size > 0) {
        this.saveManager.markGalleryQrScenesSeen(Array.from(newQrScenes));
      }
      return;
    }

    const { allEndings, achievedEndings, newEndings } = this.engine.getGalleryData();

    this.renderer.showGalleryModal(allEndings, achievedEndings, {
      activeTab: 'endings',
      newEndings,
      lockedDesc: '아직 도달하지 못한 엔딩입니다',
      lockedAriaLabel: '미달성 엔딩. 아직 도달하지 못한 엔딩입니다.',
      onTabChange: (nextTab) => this.openGalleryModal(nextTab),
      devMode: isDev,
      onDevAction: isDev ? (action, endingId) => {
        if (!this.saveManager) return;
        if (action === 'toggle') {
          const cur = this.saveManager.loadAchievements();
          if (cur.has(endingId)) this.saveManager.removeEndingFromGallery(endingId);
          else this.saveManager.addEndingToGallery(endingId);
        } else if (action === 'unlockAll') {
          allEndings.forEach(ed => this.saveManager.addEndingToGallery(ed.id));
        } else if (action === 'reset') {
          this.saveManager.resetGallery();
        }
        this.openGalleryModal('endings');
      } : null,
    });

    // 기록실에서 한 번 본 NEW 엔딩은 다음 방문부터 NEW 배지 제거
    if (this.saveManager && typeof this.saveManager.markGalleryEndingsSeen === 'function' && newEndings && newEndings.size > 0) {
      this.saveManager.markGalleryEndingsSeen(Array.from(newEndings));
    }
  }

  closeGalleryModal() {
    this._galleryModalOpen = false;
    if (this.renderer) this.renderer.hideGalleryModal();
  }

  // ─── 반응형 크기 조절 (PC 16:9 가로 유지 / 모바일 세로 100dvh 풀스크린) ────

  resizeGame() {
    const mode = typeof syncDeviceBodyClasses === 'function'
      ? syncDeviceBodyClasses()
      : {
          winW: window.innerWidth,
          winH: window.visualViewport ? window.visualViewport.height : window.innerHeight,
          isMobilePortrait: window.innerWidth <= 768 && window.innerHeight > window.innerWidth,
        };

    const wrapper = document.getElementById('game-wrapper');
    if (!wrapper) return;

    const { winW, winH, isMobilePortrait } = mode;

    if (isMobilePortrait) {
      wrapper.style.width = '100%';
      wrapper.style.height = `${Math.round(winH)}px`;
      wrapper.style.aspectRatio = 'unset';
    } else {
      const targetRatio = 16 / 9;
      let w = winW;
      let h = winW / targetRatio;

      if (h > winH) {
        h = winH;
        w = winH * targetRatio;
      }

      wrapper.style.width = `${Math.floor(w)}px`;
      wrapper.style.height = `${Math.floor(h)}px`;
      wrapper.style.aspectRatio = '16 / 9';
    }
  }
}

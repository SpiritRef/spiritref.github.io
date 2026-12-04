/**
 * 靈界之門：天與地 (電影級高清影片穿梭 + iOS WebKit 強化相容版)
 * 核心機制：
 * 1. 站內入口點擊轉場 (首頁封面與右上角主選單點擊觸發，100% 手勢授權保證有聲播放，結束後跳轉)
 * 2. 外部直接進入 ghoststory (iOS/行動端自動以原生靜音屬性起播確保 100% 跳出畫面；支援點擊解鎖音效與低耗電模式備援)
 * 3. 陰陽輪替：天門與地門每次交替出現，單次分頁會話僅播放一次 (支援 ?gate=1 測試重播)
 */
(function() {
    const SESSION_KEY = 'spirit_gate_opened_v2';
    const REALM_KEY = 'spirit_gate_last_realm';

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isMobile = isIOS || /Android|Mobile/i.test(navigator.userAgent);

    // iOS Safari 返回快取 (bfcache) 清理，避免返回上一頁殘留遮罩
    window.addEventListener('pageshow', (e) => {
        if (e.persisted) {
            const stale = document.getElementById('spirit-gate-overlay');
            if (stale) stale.remove();
        }
    });

    // 取得當前陣營（天界 / 地獄），交替輪播記錄
    function getNextRealm() {
        try {
            const lastRealm = localStorage.getItem(REALM_KEY);
            const nextRealm = (lastRealm === 'heaven') ? 'hell' : 'heaven';
            localStorage.setItem(REALM_KEY, nextRealm);
            return nextRealm;
        } catch (e) {
            return 'heaven';
        }
    }

    /**
     * 核心開門函式
     * @param {Object} options
     * @param {string} [options.redirectUrl] 若提供跳轉網址，播放結束後導向該頁面 (入口轉場模式)
     * @param {boolean} [options.mustSound] 是否為使用者點擊觸發 (若是，瀏覽器保證允許有聲播放)
     */
    function playGateAnimation(options = {}) {
        if (document.getElementById('spirit-gate-overlay')) return;

        const { redirectUrl = null, mustSound = false } = options;

        const realm = getNextRealm();
        const isHeaven = (realm === 'heaven');
        const videoSrc = isHeaven ? '/ghoststory/video/gate-heaven.mp4' : '/ghoststory/video/gate-hell.mp4';

        // 行動端與 iOS 在非點擊自播情境下，必須從 HTML 初始標籤即具備 muted 屬性，否則 WebKit 會直接拒絕播放
        const startMuted = !mustSound && isMobile;

        const hintText = isHeaven
            ? (startMuted ? '穿過雲海 · 步入天界 (輕觸開啟聲音 / 略過)' : '穿過雲海 · 步入天界 (點擊可略過)')
            : (startMuted ? '穿破黑霧 · 踏入幽冥 (輕觸開啟聲音 / 略過)' : '穿破黑霧 · 踏入幽冥 (點擊可略過)');

        const overlay = document.createElement('div');
        overlay.id = 'spirit-gate-overlay';
        overlay.innerHTML = `
            <video 
                class="gate-video-player" 
                src="${videoSrc}"
                ${startMuted ? 'muted autoplay' : ''}
                playsinline 
                webkit-playsinline 
                preload="auto"
                aria-label="靈界之門入場動畫"
            ></video>
            
            <div class="gate-controls-group">
                <button class="gate-control-btn gate-sound-btn${startMuted ? ' pulse' : ''}" type="button" aria-label="切換音效">${startMuted ? '🔇 開啟聲音' : '🔊 靜音'}</button>
                <button class="gate-control-btn gate-skip-btn" type="button" aria-label="略過動畫">略過 ✕</button>
            </div>

            <div class="gate-enter-hint">${hintText}</div>
        `;

        document.body.appendChild(overlay);

        // 若為跳轉模式，立即標記會話已開啟，避免目標頁重複觸發
        if (redirectUrl) {
            try { sessionStorage.setItem(SESSION_KEY, 'true'); } catch (e) {}
        }

        const video = overlay.querySelector('.gate-video-player');
        const soundBtn = overlay.querySelector('.gate-sound-btn');
        const skipBtn = overlay.querySelector('.gate-skip-btn');
        const hintEl = overlay.querySelector('.gate-enter-hint');
        let isFinished = false;
        let waitingForTap = false;
        let safetyTimer = null;

        function startSafetyTimer(ms = 11000) {
            if (safetyTimer) clearTimeout(safetyTimer);
            safetyTimer = setTimeout(finish, ms);
        }

        function finish() {
            if (isFinished) return;
            isFinished = true;
            if (safetyTimer) clearTimeout(safetyTimer);
            try { sessionStorage.setItem(SESSION_KEY, 'true'); } catch (e) {}
            overlay.classList.add('fade-out');

            setTimeout(() => {
                if (video) {
                    video.pause();
                    video.removeAttribute('src');
                    video.load();
                }
                if (overlay.parentNode) {
                    overlay.parentNode.removeChild(overlay);
                }
                if (redirectUrl) {
                    window.location.href = redirectUrl;
                }
            }, redirectUrl ? 280 : 650);
        }

        function unmuteSound() {
            if (!video) return;
            video.defaultMuted = false;
            video.muted = false;
            video.volume = 1.0;
            if (soundBtn) {
                soundBtn.innerHTML = '🔊 靜音';
                soundBtn.classList.remove('pulse');
            }
        }

        function muteSound(withPulse = false) {
            if (!video) return;
            video.defaultMuted = true;
            video.muted = true;
            if (soundBtn) {
                soundBtn.innerHTML = '🔇 開啟聲音';
                if (withPulse) soundBtn.classList.add('pulse');
            }
        }

        // 當 iOS 開啟「低耗電模式」導致系統連靜音自動播放都禁止時，顯示首幀與輕觸啟動按鈕，絕不閃退消失
        function enableTapToStart() {
            if (isFinished || waitingForTap) return;
            waitingForTap = true;
            startSafetyTimer(20000);

            if (video) {
                const showFirstFrame = () => {
                    try { if (video.currentTime === 0) video.currentTime = 0.05; } catch (e) {}
                };
                if (video.readyState >= 1) showFirstFrame();
                else video.addEventListener('loadedmetadata', showFirstFrame, { once: true });
            }

            if (!overlay.querySelector('.gate-tap-play-btn')) {
                const tapBtn = document.createElement('button');
                tapBtn.type = 'button';
                tapBtn.className = 'gate-tap-play-btn';
                tapBtn.innerHTML = '▶ 輕觸開啟靈界之門';
                overlay.appendChild(tapBtn);
            }
            if (hintEl) {
                hintEl.textContent = isHeaven ? '輕觸畫面 · 步入天界' : '輕觸畫面 · 踏入幽冥';
            }
        }

        // 略過按鈕
        if (skipBtn) {
            skipBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                finish();
            });
        }

        // 音效開關按鈕
        if (soundBtn) {
            soundBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!video) return;
                if (waitingForTap) {
                    waitingForTap = false;
                    overlay.querySelector('.gate-tap-play-btn')?.remove();
                    unmuteSound();
                    startSafetyTimer(11000);
                    video.play().catch(() => {
                        muteSound(true);
                        video.play().catch(finish);
                    });
                    return;
                }
                if (video.muted) {
                    unmuteSound();
                } else {
                    muteSound(false);
                }
            });
        }

        // 點擊畫面任意處：
        // 1. 若因低耗電模式等待啟動 -> 立即有聲播放
        // 2. 若當前為靜音 -> 解鎖聲音
        // 3. 若已在有聲播放中 -> 略過直接進站
        overlay.addEventListener('click', () => {
            if (!video) {
                finish();
                return;
            }
            if (waitingForTap) {
                waitingForTap = false;
                overlay.querySelector('.gate-tap-play-btn')?.remove();
                unmuteSound();
                startSafetyTimer(11000);
                video.play().catch(() => {
                    muteSound(true);
                    video.play().catch(finish);
                });
                return;
            }
            if (video.muted) {
                unmuteSound();
            } else {
                finish();
            }
        });

        if (video) {
            video.playsInline = true;

            // 影片真正開始播放時，才記錄本次分頁已觀看
            video.addEventListener('playing', () => {
                waitingForTap = false;
                overlay.querySelector('.gate-tap-play-btn')?.remove();
                try { sessionStorage.setItem(SESSION_KEY, 'true'); } catch (e) {}
                startSafetyTimer(11000);
            });

            video.addEventListener('ended', finish);

            video.addEventListener('timeupdate', () => {
                if (video.duration && video.currentTime >= video.duration - 0.5) {
                    finish();
                }
            });

            video.addEventListener('error', finish);

            // 播放啟動邏輯
            if (mustSound) {
                // 使用者點擊手勢觸發：同步於點擊事件內直接滿音量播放 (iOS Safari 100% 放行)
                unmuteSound();
                startSafetyTimer(11500);
                const p = video.play();
                if (p !== undefined) {
                    p.catch(() => {
                        muteSound(true);
                        video.play().catch(enableTapToStart);
                    });
                }
            } else if (startMuted) {
                // iOS / 行動端直接進站：以原生 muted 屬性起播，確保 WebKit 100% 穩定跳出畫面
                muteSound(true);
                startSafetyTimer(11500);
                const p = video.play();
                if (p !== undefined) {
                    p.catch(() => {
                        // iOS 低耗電模式阻擋自動播放時，保留畫面等待輕觸啟動
                        enableTapToStart();
                    });
                }
            } else {
                // 桌面端直接進站：優先嘗試有聲，若被攔截則降級靜音自播
                video.muted = false;
                startSafetyTimer(11500);
                const p = video.play();
                if (p !== undefined) {
                    p.then(() => {
                        unmuteSound();
                    }).catch(() => {
                        muteSound(true);
                        video.play().catch(enableTapToStart);
                    });
                }
            }
        } else {
            finish();
        }
    }

    // 暴露全域 API 給入口頁面與選單點擊呼叫
    window.openSpiritGate = playGateAnimation;

    // 若當前在 ghoststory 頁面，執行常規的首次進入自播判定
    const isGhostStoryPage = location.pathname.includes('/ghoststory');
    if (isGhostStoryPage) {
        try {
            if (new URLSearchParams(location.search).get('gate') === '1') {
                sessionStorage.removeItem(SESSION_KEY);
            }
        } catch (e) { /* 忽略 */ }

        let alreadyOpened = false;
        try { alreadyOpened = !!sessionStorage.getItem(SESSION_KEY); } catch (e) {}

        if (!alreadyOpened) {
            if (!window.matchMedia || !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                if (document.readyState === 'loading') {
                    document.addEventListener('DOMContentLoaded', () => playGateAnimation());
                } else {
                    playGateAnimation();
                }
            }
        }
    }
})();

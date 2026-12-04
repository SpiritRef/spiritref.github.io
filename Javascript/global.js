/**
 * 讀取並解析 INI 檔案
 * @param {string} filePath - INI 檔案的路徑
 * @returns {Promise<Object>} - 回傳解析後的物件
 */
let iniCache = new Map();

export async function getIni(filePath) {
	if (iniCache.has(filePath)) return iniCache.get(filePath);
	try {
		// 拿掉 ?t= 競速器：依賴 module-level cache（同頁只一次）+ browser default cache + GitHub Pages Last-Modified
		const response = await fetch(filePath, { cache: 'default' });
		if (!response.ok) throw new Error(`找不到檔案: ${filePath}`);

		const text = await response.text();
		const config = {};
		const lines = text.split(/\r?\n/);

		lines.forEach(line => {
			line = line.trim();
			if (!line || line.startsWith(';') || line.startsWith('#')) return;
			const index = line.indexOf('=');
			if (index !== -1) {
				const key = line.substring(0, index).trim();
				const value = line.substring(index + 1).trim();
				config[key] = value;
			}
		});
		// 已解析完，完整存進 module-level 快取，這樣整頁都只有一次 INI 請求
		iniCache.set(filePath, config);
		return config;
	} catch (e) {
		console.error("INI Error:", e);
		return null;
	}
}
export function initMenu(menuData) {
    const menuContent = document.getElementById('menuContent');
    if (!menuContent) return;
    const items = menuData.split('|');
    menuContent.innerHTML = ''; 
    items.forEach(item => {
        const parts = item.split(',');
        if (parts.length >= 3) {
            const [text, link, icon] = parts;
            const a = document.createElement('a');
            a.href = link;
            a.className = 'menu-item';
            a.innerHTML = `<span class="icon">${icon}</span> <span class="text">${text}</span>`;
            menuContent.appendChild(a);
        }
    });
}
window.toggleMenu = function() {
    const menu = document.getElementById('menuContainer');
    if (menu) menu.classList.toggle('show-menu');
};
/**
 * 自動偵測 Header 高度並同步到 CSS 變數
 * 解決固定導覽列遮擋錨點標題的問題
 */
export function syncHeaderHeight() {
    const header = document.querySelector('header');
    if (header) {
        const height = header.offsetHeight;
        // 將高度動態寫入根元素的 CSS 變數 --header-h
        document.documentElement.style.setProperty('--header-h', height + 'px');
    }
}

// 初始化監聽器：確保在全站生效
export function initGlobalHeader() {
    // 1. 頁面完全載入後計算一次
    window.addEventListener('load', syncHeaderHeight);
    // 2. 視窗縮放時重新計算 (處理手機/電腦版切換)
    window.addEventListener('resize', syncHeaderHeight);
    // 3. 如果 Logo 是圖片，圖片載入完畢後再算一次最精準
    document.querySelector('.logo img')?.addEventListener('load', syncHeaderHeight);
    
    // 執行第一次計算
    syncHeaderHeight();
}

/**
 * 讀取遠端版本戳（每次後台同步 JSON 時更新，僅數百 bytes）
 * 格式：{ posts: { updatedAt, count }, services: { updatedAt, count } }
 * 回傳正規化字串，抓不到回 null
 */
/**
 * 依 PostID + 發佈日期產生文章唯一 ID（前後台共用）
 */
export function getCombinedId(post) {
	const pid = (post && post["PostID"] != null) ? String(post["PostID"]) : "0";
	let d = null;
	if (post) {
		const raw = post["發佈日期"];
		d = (typeof raw === 'number') ? new Date((raw - 25569) * 86400 * 1000) : new Date(raw);
	}
	if (!d || isNaN(d.getTime())) return `${pid}_00000000000000`;
	const pad = (n) => String(n).padStart(2, '0');
	return `${pid}_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/**
 * 格式化發佈日期（前後台共用）
 */
export function formatDate(raw) {
	if (!raw && raw !== 0) return "無日期";
	let d = (typeof raw === 'number') ? new Date((raw - 25569) * 86400 * 1000) : new Date(raw);
	if (isNaN(d.getTime())) return raw;
	const pad = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 將文字中的網址轉為可點擊連結（自動跳脫 HTML）
 */
export function linkify(text) {
	if (text == null) return '';
	const escaped = String(text)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
	const urlRegex = /(https?:\/\/[^\s<]+)/g;
	return escaped.replace(urlRegex, (url) => {
		const safe = url.replace(/"/g, '&quot;');
		return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${url}</a>`;
	});
}

export async function getRemoteVersion() {
    try {
        const r = await fetch(`/Data/postFB.version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!r.ok) return null;
        return JSON.stringify(await r.json());
    } catch (e) { return null; }
}

export function clearFrontendCache() {
    ['cached_novel_data', 'data_ver', 'cache_notices', 'cache_notices_v2', 'cache_services'].forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
}

// ---------- 全站分析追蹤 ----------
const ANALYTICS_FALLBACK_URL = 'https://ocqycgcatxdbpffpxdva.supabase.co';
const ANALYTICS_FALLBACK_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9jcXljZ2NhdHhkYnBmZnB4ZHZhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE0NjcxODksImV4cCI6MjEwNzA0MzE4OX0.ZmE5XI1LZdnZ3LagFDhcqaLqh-u3T8dtIFyBTHYzDOw';

// 公開頁不再載入整包 supabase-js（~74 KiB），改用 PostgREST 直接 insert
async function _getSupabaseConfig() {
	let url = ANALYTICS_FALLBACK_URL;
	let key = ANALYTICS_FALLBACK_ANON;
	try {
		const cfg = await getIni('/settings/global.ini');
		if (cfg?.SUPABASE_URL) url = cfg.SUPABASE_URL;
		if (cfg?.SUPABASE_ANON_KEY) key = cfg.SUPABASE_ANON_KEY;
	} catch (e) {}
	return { url, key };
}

async function _sendEvent(payload) {
	const { url, key } = await _getSupabaseConfig();
	const res = await fetch(`${url}/rest/v1/user_events`, {
		method: 'POST',
		headers: {
			apikey: key,
			Authorization: 'Bearer ' + key,
			'Content-Type': 'application/json',
			Prefer: 'return=minimal'
		},
		body: JSON.stringify(payload),
		keepalive: true // beforeunload 時瀏覽器仍會送出
	});
	if (!res.ok) {
		const text = await res.text().catch(() => '');
		console.warn('Analytics 寫入失敗:', res.status, text);
	}
}

function _getSessionId() {
	if (typeof sessionStorage === 'undefined') return null;
	let sid = sessionStorage.getItem('analytics_session_id');
	if (!sid) {
		sid = (crypto?.randomUUID?.() || Math.random().toString(36).slice(2)) + '_' + Date.now();
		sessionStorage.setItem('analytics_session_id', sid);
	}
	return sid;
}

// ---------- 自己的裝置不計入分析（localStorage 開關）----------
const ANALYTICS_OPTOUT_KEY = 'analytics_optout';
export function analyticsOptedOut() {
	try { return typeof localStorage !== 'undefined' && localStorage.getItem(ANALYTICS_OPTOUT_KEY) === '1'; } catch (e) { return false; }
}
export function setAnalyticsOptout(on) {
	try {
		if (on) localStorage.setItem(ANALYTICS_OPTOUT_KEY, '1');
		else localStorage.removeItem(ANALYTICS_OPTOUT_KEY);
	} catch (e) {}
}

function _fullPageUrl() {
	return (typeof window !== 'undefined') ? (window.location.pathname + window.location.search) : '';
}

export async function trackEvent(eventName, stayTime = 0, pageUrl = _fullPageUrl()) {
	if (typeof window === 'undefined') return;
	if (window.location.pathname.startsWith('/login/')) return; // 不追蹤後台
	if (analyticsOptedOut()) return; // 這台裝置已設為排除
	try {
		const payload = {
			event_name: eventName,
			stay_time_seconds: stayTime,
			page_url: pageUrl || (window.location.pathname + window.location.search)
		};

		// session id（同一個分頁同一個）
		payload.session_id = _getSessionId();

		// 來源／裝置／語系（供統計渠道來源與裝置比例；需 user_events 表有對應欄位，否則寫入會失敗）
		try { payload.referrer = (typeof document !== 'undefined' && document.referrer) ? document.referrer : null; } catch (e) { payload.referrer = null; }
		try { payload.user_agent = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : null; } catch (e) { payload.user_agent = null; }
		try { payload.language = (typeof navigator !== 'undefined' && (navigator.language || (navigator.languages && navigator.languages[0]))) || null; } catch (e) { payload.language = null; }

		// 地理座標：每個瀏覽器分頁只抓一次
		// 地理座標：每個瀏覽器分頁只抓一次（改用 ipwho.is，永不回傳 429 報錯，並設 1.2 秒超時防護）
		const geoCache = sessionStorage.getItem('user_geo_cache');
		if (geoCache) {
			try {
				const g = JSON.parse(geoCache);
				payload.city = g.city || null;
				payload.region = g.region || null;
				payload.country_name = g.country_name || g.country || null;
				payload.latitude = g.latitude || null;
				payload.longitude = g.longitude || null;
			} catch (e) {}
		} else {
			try {
				const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
				const timeoutId = controller ? setTimeout(() => controller.abort(), 1200) : null;
				const r = await fetch('https://ipwho.is/', { 
					cache: 'no-store',
					signal: controller ? controller.signal : undefined 
				});
				if (timeoutId) clearTimeout(timeoutId);
				if (r.ok) {
					const g = await r.json().catch(() => ({}));
					if (g && g.success !== false) {
						sessionStorage.setItem('user_geo_cache', JSON.stringify(g));
						payload.city = g.city || null;
						payload.region = g.region || null;
						payload.country_name = g.country || g.country_name || null;
						payload.latitude = g.latitude || null;
						payload.longitude = g.longitude || null;
					} else {
						sessionStorage.setItem('user_geo_cache', JSON.stringify({}));
					}
				} else {
					sessionStorage.setItem('user_geo_cache', JSON.stringify({}));
				}
			} catch (e) {
				sessionStorage.setItem('user_geo_cache', JSON.stringify({}));
			}
		}

		await _sendEvent(payload);
	} catch (e) {
		console.warn('Analytics 失敗:', e);
	}
}

export function initAnalytics() {
	if (typeof window === 'undefined') return;
	if (window.location.pathname.startsWith('/login/')) return;
	if (analyticsOptedOut()) return; // 這台裝置已設為排除

	const fullUrl = _fullPageUrl();
	// 同一個分頁同一篇文章只計一次 Page_View
	const viewKey = 'analytics_viewed_' + btoa(unescape(encodeURIComponent(fullUrl))).slice(0, 80);
	if (!sessionStorage.getItem(viewKey)) {
		sessionStorage.setItem(viewKey, '1');
		trackEvent('Page_View', 0, fullUrl);
	}

	let startTime = Date.now();
	window.addEventListener('beforeunload', () => {
		const stayTime = Math.floor((Date.now() - startTime) / 1000);
		trackEvent('Page_Leave', stayTime, fullUrl);
	});
}

// 自動追蹤（打開任意公開頁面時都會執行；延後到瀏覽器 idle／load 後，避免打到關鍵載入路徑）
if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login/') && !analyticsOptedOut()) {
	const boot = () => initAnalytics();
	if ('requestIdleCallback' in window) {
		window.requestIdleCallback(boot, { timeout: 2000 });
	} else {
		window.addEventListener('load', boot, { once: true });
	}
}

// ---------- 全站選單「靈異日誌」有聲開門轉場串接 ----------
if (typeof window !== 'undefined' && !window.__spiritGateMenuBound && !window.location.pathname.startsWith('/login/')) {
	window.__spiritGateMenuBound = true;

	// 在非 ghoststory 頁面於閒置時預載開門轉場腳本與樣式，確保點擊選單當下可同步有聲播放
	if (!window.location.pathname.includes('/ghoststory')) {
		const ensureGateAssets = () => {
			if (!document.querySelector('link[href*="/ghoststory/CSS/gate.css"], link[href*="CSS/gate.css"]')) {
				const link = document.createElement('link');
				link.rel = 'stylesheet';
				link.href = '/ghoststory/CSS/gate.css?v=20261204';
				document.head.appendChild(link);
			}
			if (typeof window.openSpiritGate !== 'function' && !document.querySelector('script[src*="/ghoststory/Javascript/gate.js"], script[src*="Javascript/gate.js"]')) {
				const s = document.createElement('script');
				s.src = '/ghoststory/Javascript/gate.js?v=20261204';
				document.body.appendChild(s);
			}
		};
		if ('requestIdleCallback' in window) {
			window.requestIdleCallback(ensureGateAssets, { timeout: 1500 });
		} else {
			window.addEventListener('load', ensureGateAssets, { once: true });
		}
	}

	// 攔截右上角選單中前往 /ghoststory/ 的點擊，享有與首頁入口相同的 100% 有聲轉場
	document.addEventListener('click', (e) => {
		if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		if (window.location.pathname.includes('/ghoststory')) return;
		const anchor = e.target && e.target.closest ? e.target.closest('#menuContainer a[href*="/ghoststory"]') : null;
		if (!anchor) return;
		let opened = false;
		try { opened = !!sessionStorage.getItem('spirit_gate_opened_v2'); } catch (err) {}
		if (!opened && typeof window.openSpiritGate === 'function') {
			e.preventDefault();
			const menu = document.getElementById('menuContainer');
			if (menu) menu.classList.remove('show-menu');
			window.openSpiritGate({ redirectUrl: anchor.href, mustSound: true });
		}
	});
}

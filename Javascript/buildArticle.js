// Inline critical CSS

// 共用：靜態頁產生器（文章 + 彙典）
// 與 /ghoststory/article/ 動態頁面輸出結構/樣式一致，但資料已內嵌。
// 注意：此檔被後台（存檔時自動增量產生靜態頁）與全量重產使用，修改時請確保兩邊一致。

const DEFAULT_SITE_BASE = 'https://spiritref.github.io';
let _siteBase = DEFAULT_SITE_BASE;
export function initSiteBase(v) {
	const s = String(v || '').trim().replace(/\/+$/, '');
	if (/^https?:\/\//i.test(s)) _siteBase = s;
}
export function siteBase() { return _siteBase; }

export function serviceDir(id) {
	const s = String(id || '');
	if (s.startsWith('Ability_')) return 'services/ability';
	if (s.startsWith('Vision_')) return 'services/vision';
	return 'services/compendium';
}

export function serviceDetailPath(id) {
	return `${serviceDir(id)}/${encodeURIComponent(String(id))}.html`;
}

// ---- helpers（與 global.js 行為一致，需保持同步）----
export function escapeHtml(s) {
	return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function linkify(text) {
	if (text == null) return '';
	const escaped = escapeHtml(String(text));
	const urlRegex = /(https?:\/\/[^\s<]+)/g;
	return escaped.replace(urlRegex, (url) => {
		const safe = url.replace(/"/g, '&quot;');
		return `<a href="${rootRelAll(safe)}" target="_blank" rel="noopener noreferrer">${url}</a>`;
	});
}

export function getCombinedId(post) {
	const pid = (post && post['PostID'] != null) ? String(post['PostID']) : '0';
	const raw = post && post['發佈日期'];
	const d = (typeof raw === 'number') ? new Date((raw - 25569) * 86400 * 1000) : new Date(raw);
	if (!d || isNaN(d.getTime())) return `${pid}_00000000000000`;
	const pad = (n) => String(n).padStart(2, '0');
	return `${pid}_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function formatDate(raw) {
	const d = (typeof raw === 'number') ? new Date((raw - 25569) * 86400 * 1000) : new Date(raw);
	if (!d || isNaN(d.getTime())) return raw ?? '無日期';
	const pad = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parsePublishMs(post) {
	const raw = post && post['發佈日期'];
	if (raw == null || raw === '') return null;
	const d = (typeof raw === 'number') ? new Date((raw - 25569) * 86400 * 1000)
		: new Date(String(raw).replace(/\//g, '-').replace(' ', 'T'));
	return isNaN(d.getTime()) ? null : d.getTime();
}

function toIsoDate(raw) {
	if (raw == null || raw === '') return null;
	const d = (typeof raw === 'number') ? new Date((raw - 25569) * 86400 * 1000)
		: new Date(String(raw).replace(/\//g, '-').replace(' ', 'T'));
	if (isNaN(d.getTime())) return null;
	const pad = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}+08:00`;
}

export function isPublished(post) {
	const ms = parsePublishMs(post);
	if (ms === null) return true;
	return ms <= Date.now();
}

function plainText(raw) {
	return String(raw == null ? '' : raw).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}
function safeTruncate(str, maxLen) {
	if (str.length <= maxLen) return str;
	const slice = str.slice(0, maxLen);
	const last = slice.charCodeAt(slice.length - 1);
	return ((last >= 0xD800 && last <= 0xDBFF) ? str.slice(0, maxLen - 1) : slice) + '…';
}

export function descOf(raw) {
	const plain = plainText(raw);
	return safeTruncate(plain, 150);
}

export function seoTitleOf(post) {
	const rawTitle = String((post && post['標題']) || '').trim();
	const customSub = rawTitle.replace(/^【[^】]*】\s*/, '').trim();
	if (customSub) return safeTruncate(customSub, 30);

	const rawBody = String((post && post['貼文內容']) || '').replace(/<[^>]*>/g, '');
	const lines = rawBody
		.split(/\r?\n/)
		.map(s => s.trim())
		.filter(s => s !== '' && !/^[#＃]/.test(s));
	if (lines.length === 0) return rawTitle || '鬼磕頭日誌';

	let combined = lines[0];
	if (combined.length <= 14 && lines.length > 1) {
		const hasEndPunct = /[？?!！。，,；;：:…~～]$/.test(combined);
		combined = hasEndPunct ? (combined + lines[1]) : (combined + ' ' + lines[1]);
	}
	return safeTruncate(combined, 30);
}

function absoluteImg(src) {
	const s = String(src || '').trim();
	if (!s) return null;
	if (/^https?:\/\//i.test(s)) return s;
	return `${siteBase()}/ghoststory/${s.replace(/^\.\//, '').replace(/^\//, '')}`;
}

// 自有網域的絕對網址 → 根絕對路徑（與靜態頁掃書一致，外部網址不動）
function rootRelAll(u) {
	const s = String(u || '');
	const own = siteBase().replace(/\/+$/, '') + '/';
	return own ? s.split(own).join('/') : s;
}

const SHARE_AND_NAV_STYLE = `.share-bar { margin-top: 28px; padding-top: 16px; border-top: 1px dashed var(--border-color, #dcbfa2); display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.share-label { font-size: 0.9rem; color: var(--text-date, #6e5a49); font-weight: 600; }
.share-btn { height: 38px; padding: 0 16px; border-radius: 20px; font-size: 0.9rem; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; text-decoration: none !important; border: none; font-family: inherit; line-height: 1; transition: transform 0.2s, opacity 0.2s; box-sizing: border-box; }
.share-btn:hover { transform: translateY(-1px); opacity: 0.92; }
.share-line { background: #06C755; color: #ffffff !important; box-shadow: 0 2px 8px rgba(6, 199, 85, 0.25); }
.share-copy { background: #4a2e1b; color: #ffffff !important; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15); }
body.dark-mode .share-copy { background: #332c24; border: 1px solid #8b7355; color: #f5f5f5 !important; }
.art-nav { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 18px; }
.art-nav-link { display: block; padding: 12px 14px; border-radius: 8px; border: 1px solid var(--border-color, #e0d4c0); background: var(--bg-main, #f9f6f0); color: var(--text-body, #333333) !important; text-decoration: none !important; font-size: 0.9rem; line-height: 1.5; transition: border-color 0.2s, transform 0.2s; }
.art-nav-link:hover { border-color: #8b7355; transform: translateY(-1px); }
.art-nav-dir { display: block; font-size: 0.78rem; color: var(--text-date, #65676b); margin-bottom: 4px; font-weight: 700; }
.art-nav-title { display: block; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 600px) { .art-nav { grid-template-columns: 1fr; } }`;

const ARTICLE_STYLE = `:root {
    --bg-main: #f0f2f5; --bg-card: #ffffff; --text-title: #1c1e21; --text-body: #333333;
    --text-date: #65676b; --border-color: #eeeeee; --base-size: 1.1rem;
}
body.dark-mode { --bg-main: #18191a; --bg-card: #1e1e1e; --text-title: #f5f5f5; --text-body: #e0e0e0; --text-date: #a0a0a0; --border-color: #333333; }
body { background: var(--bg-main); color: var(--text-body); transition: background 0.3s, color 0.3s; margin: 0; padding: 0; overflow-x: hidden; }
.article-container { background: var(--bg-card); border-radius: 12px; box-shadow: 0 4px 20px rgba(0, 0, 0, 0.15); width: 95%; max-width: 800px; margin: 20px auto 120px auto; padding: 20px; box-sizing: border-box; transition: background 0.3s, box-shadow 0.3s; }
h1#art-title { font-size: 1.5rem; line-height: 1.4; color: var(--text-title); margin: 15px 0; }
.post-date { color: var(--text-date); font-size: 0.85rem; margin-top: 15px; line-height: 1.4; }
.full-content { font-size: var(--base-size); color: var(--text-body); line-height: 1.8; white-space: pre-wrap; word-wrap: break-word; margin-top: 20px; }
.top-controls { display: flex; align-items: center; gap: 10px; margin: 0; flex-wrap: wrap; }
.btn-ui { padding: 6px 12px; border: 1px solid var(--border-color); background: var(--bg-main); color: var(--text-body); border-radius: 6px; cursor: pointer; font-size: 0.9rem; transition: all 0.2s; }
.full-img { width: 100%; max-width: 100%; height: auto; display: block; margin: 20px auto; border-radius: 8px; }
${SHARE_AND_NAV_STYLE}
@media (max-width: 600px) { .article-container { width: 100%; margin-top: 0; border-radius: 0; padding: 15px; } h1#art-title { font-size: 1.3rem; } }`;

const ARTICLE_BODY_REGION = (backHref, backText, containerClass = 'article-container') => `<div class="expandable-menu-container" id="menuContainer">
    <div class="menu-content" id="menuContent"></div>
    <button class="floating-service-btn" id="serviceBtn" type="button" onclick="toggleMenu()" aria-label="主選單" title="主選單">
        <span id="serviceIcon">
        <svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <line x1="3" y1="12" x2="21" y2="12"></line>
            <line x1="3" y1="6" x2="21" y2="6"></line>
            <line x1="3" y1="18" x2="21" y2="18"></line>
        </svg>
    </span>
        <span id="serviceText">選單</span>
    </button>
</div>

<div class="container ${containerClass}">
	<div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
        <a href="${backHref}" class="back-home">&#x2190;&#xFE0E; ${backText}</a>
        <div class="top-controls">
            <button class="back-home" onclick="changeFS(0.1)">A+</button>
            <button class="back-home" onclick="changeFS(-0.1)">A-</button>
            <button id="darkBtn" class="back-home" onclick="toggleDark()">🌙 深色</button>
        </div>
    </div>`;

const ARTICLE_INTERACT = `<script type="module">
    import { getIni } from '/Javascript/global.js?v=20261122';
    window.toggleMenu = function() {
        const menu = document.getElementById('menuContainer');
        if (menu) menu.classList.toggle('show-menu');
    };
    function renderMenu(menuData) {
        const menuContent = document.getElementById('menuContent');
        if (!menuContent) return;
        menuContent.innerHTML = '';
        menuData.split('|').forEach(item => {
            const parts = item.split(',');
            if (parts.length >= 3) {
                const [text, link, icon] = parts;
                const a = document.createElement('a');
                a.href = link;
                a.className = 'menu-item';
                a.innerHTML = '<span class="icon">' + icon + '</span> <span class="text">' + text + '</span>';
                menuContent.appendChild(a);
            }
        });
    }
    window.toggleDark = () => {
        const isDark = document.body.classList.toggle('dark-mode');
        localStorage.setItem('theme', isDark ? 'dark' : 'light');
        updateBtnText(isDark);
    };
    function updateBtnText(isDark) {
        const btn = document.getElementById('darkBtn');
        if (btn) btn.innerText = isDark ? '☀️ 淺色' : '🌙 深色';
    }
    let currentFS = parseFloat(localStorage.getItem('fontSize')) || 1.1;
    window.changeFS = (delta) => {
        currentFS = Math.min(Math.max(currentFS + delta, 0.8), 2.0);
        document.documentElement.style.setProperty('--base-size', currentFS + 'rem');
        localStorage.setItem('fontSize', currentFS);
    };
    function applySettings() {
        if (localStorage.getItem('theme') === 'dark') {
            document.body.classList.add('dark-mode');
            updateBtnText(true);
        }
        document.documentElement.style.setProperty('--base-size', currentFS + 'rem');
    }
    window.copyPageUrl = async (btn) => {
        const cleanUrl = window.location.href.split('#')[0];
        let ok = false;
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(cleanUrl);
                ok = true;
            }
        } catch (e) {}
        if (!ok) {
            try {
                const ta = document.createElement('textarea');
                ta.value = cleanUrl;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand('copy');
                document.body.removeChild(ta);
            } catch (e) {}
        }
        if (btn && ok) {
            const orig = btn.innerText;
            btn.innerText = '✅ 已複製連結！';
            btn.disabled = true;
            setTimeout(() => { btn.innerText = orig; btn.disabled = false; }, 2000);
        }
    };
    window.addEventListener('DOMContentLoaded', () => {
        applySettings();
        const from = new URLSearchParams(window.location.search).get('from');
        const back = document.querySelector('.container .back-home');
        if (from === 'notices' && back) { back.href = '/services/notices/'; back.innerHTML = '← 返回公告記錄'; }
        else if (from === 'compendium' && back) { back.href = '/services/compendium/'; back.innerHTML = '← 超自然現象彙典'; }
        getIni('/settings/global.ini').then(config => {
            if (config && config.MENU_DATA) renderMenu(config.MENU_DATA);
        }).catch(() => {});
    });
</script>`;

function buildShareBarHtml(pageUrl) {
	const lineShareUrl = `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(pageUrl)}`;
	return `
    <div class="share-bar">
        <span class="share-label">分享文章：</span>
        <a class="share-btn share-line" href="${escapeHtml(lineShareUrl)}" target="_blank" rel="noopener noreferrer" aria-label="分享到 LINE">💬 分享到 LINE</a>
        <button type="button" class="share-btn share-copy" onclick="copyPageUrl(this)" aria-label="複製文章連結">🔗 複製連結</button>
    </div>`;
}

function buildPrevNextHtml(post, allPosts) {
	if (!Array.isArray(allPosts) || allPosts.length === 0 || !isPublished(post)) return '';
	if (String(post['標題'] || '').includes('公告')) return '';
	const curId = String(post['PostID']);
	const pubList = allPosts.filter(p => p && p['PostID'] != null && isPublished(p) && !String(p['標題'] || '').includes('公告'));
	pubList.sort((a, b) => {
		const msA = parsePublishMs(a) ?? 0;
		const msB = parsePublishMs(b) ?? 0;
		if (msA !== msB) return msA - msB;
		return (Number(a['PostID']) || 0) - (Number(b['PostID']) || 0);
	});
	const idx = pubList.findIndex(p => String(p['PostID']) === curId);
	if (idx === -1) return '';
	const prev = idx > 0 ? pubList[idx - 1] : null;
	const next = idx < pubList.length - 1 ? pubList[idx + 1] : null;
	if (!prev && !next) return '';

	const labelOf = (p) => seoTitleOf(p);
	const prevHtml = prev
		? `<a class="art-nav-link" href="/ghoststory/article/${encodeURIComponent(getCombinedId(prev))}.html"><span class="art-nav-dir">← 上一篇</span><span class="art-nav-title">${escapeHtml(labelOf(prev))}</span></a>`
		: `<div></div>`;
	const nextHtml = next
		? `<a class="art-nav-link" href="/ghoststory/article/${encodeURIComponent(getCombinedId(next))}.html" style="text-align:right;"><span class="art-nav-dir">下一篇 →</span><span class="art-nav-title">${escapeHtml(labelOf(next))}</span></a>`
		: `<div></div>`;
	return `\n    <nav class="art-nav" aria-label="文章上下篇導覽">${prevHtml}${nextHtml}</nav>`;
}

const ARTICLE_FOOTER = `<footer>\n    <p>&copy; 2026 鬼磕頭日誌 | 靈界紀實. All Rights Reserved. · <a href="/sitemap.html" style="color: inherit; text-decoration: underline;">網站地圖</a></p>\n</footer>`;

function articleHead({ title, desc, pageUrl, ogType, imgUrl, jsonLdObj }) {
	const t = escapeHtml(title);
	const d = escapeHtml(desc);
	const img = escapeHtml(imgUrl);
	const ldTag = jsonLdObj
		? `\n    <script type="application/ld+json">${JSON.stringify(jsonLdObj).replace(/</g, '\\u003c')}</script>`
		: '';
	return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
    <title>${t} | 鬼磕頭日誌</title>
	<meta name="description" content="${d}">
    <link rel="icon" href="/GhostKowtow.ico" type="image/x-icon">
    <link rel="shortcut icon" href="/GhostKowtow.ico" type="image/x-icon">
    <link rel="apple-touch-icon" href="/GhostKowtow.jpg">
    <meta property="og:title" content="${t} | 鬼磕頭日誌">
    <meta property="og:description" content="${d}">
    <meta property="og:image" content="${img}">
    <meta property="og:url" content="${pageUrl}">
    <meta property="og:type" content="${ogType}">
	<meta property="og:site_name" content="鬼磕頭日誌 | 靈界紀實">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${t} | 鬼磕頭日誌">
    <meta name="twitter:description" content="${d}">
    <meta name="twitter:image" content="${img}">
    <link rel="canonical" href="${pageUrl}">${ldTag}

	<link rel="stylesheet" href="/CSS/global.css?v=20261011">
    <link rel="stylesheet" href="/ghoststory/CSS/postFB.css?v=20261011">`;
}

function articleBodyOpen(title, dateStr) {
	const t = escapeHtml(title);
	const d = escapeHtml(dateStr);
	return `
    <div id="art-date" class="post-date">${d}</div>
    <h1 id="art-title">${t}</h1>
    <hr style="border: 0; border-top: 1px solid #eee;">`;
}



function buildScheduledUnlockScript(postId, publishMs, title) {
	return `<script type="module">
    import { getIni } from '/Javascript/global.js?v=20261122';
    const POST_ID = ${JSON.stringify(String(postId))};
    const PUBLISH_MS = ${Number(publishMs)};
    const TITLE = ${JSON.stringify(String(title))};

    function renderSafeBody(container, text) {
        container.textContent = '';
        const urlRe = /(https?:\\/\\/[^\\s<]+)/g;
        let last = 0, m;
        while ((m = urlRe.exec(text)) !== null) {
            if (m.index > last) container.appendChild(document.createTextNode(text.slice(last, m.index)));
            const a = document.createElement('a');
            a.href = m[0];
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = m[0];
            container.appendChild(a);
            last = urlRe.lastIndex;
        }
        if (last < text.length) container.appendChild(document.createTextNode(text.slice(last)));
    }

    async function unlockIfReady() {
        if (Date.now() < PUBLISH_MS) return;
        try {
            let jsonUrl = '/Data/postFB.json';
            try {
                const cfg = await getIni('/settings/global.ini');
                if (cfg && cfg.JsonData) jsonUrl = cfg.JsonData;
            } catch (e) {}
            const res = await fetch(jsonUrl, { cache: 'default' });
            if (!res.ok) return;
            const posts = await res.json();
            if (!Array.isArray(posts)) return;
            const post = posts.find(p => String(p['PostID']) === POST_ID);
            if (!post) return;

            const imgContainer = document.getElementById('art-images');
            const bodyContainer = document.getElementById('art-body');
            if (imgContainer) {
                imgContainer.textContent = '';
                const imgData = String(post['圖片網址'] || post['圖片'] || '');
                imgData.split(/\\r?\\n|\\|/).map(s => s.trim()).filter(Boolean).forEach(src => {
                    const img = document.createElement('img');
                    img.src = /^(https?:)?\\/\\//.test(src) ? src : '/ghoststory/' + src.replace(/^\\.\\//, '').replace(/^\\//, '');
                    img.className = 'full-img';
                    img.alt = TITLE;
                    img.loading = 'lazy';
                    imgContainer.appendChild(img);
                });
            }
            if (bodyContainer) {
                renderSafeBody(bodyContainer, String(post['貼文內容'] || ''));
            }
        } catch (e) { console.warn('自動載入預約內容失敗:', e); }
    }

    window.addEventListener('DOMContentLoaded', unlockIfReady);
</script>`;
}

export function buildArticleHtml(post, allPosts = null) {
	if (!post || !post['PostID']) return null;

	const id = getCombinedId(post);
	const displayTitle = String(post['標題'] || '鬼磕頭日誌');
	const seoTitle = seoTitleOf(post);
	const desc = descOf(post['貼文內容']) || '穿梭陰陽，紀錄最真實的靈界對話。';
	const pageUrl = `${siteBase()}/ghoststory/article/${encodeURIComponent(id)}.html`;
	const imgData = String(post['圖片網址'] || post['圖片'] || '');
	const imgs = imgData.split(/\r?\n|\|/).map(s => s.trim()).filter(Boolean);
	const firstImg = absoluteImg(imgs[0]) || `${siteBase()}/GhostKowtow.jpg`;

	const published = isPublished(post);
	const dateStr = formatDate(post['發佈日期']);
	const isoDate = toIsoDate(post['發佈日期']);
	const jsonLdObj = {
		'@context': 'https://schema.org',
		'@type': 'BlogPosting',
		headline: seoTitle,
		description: desc,
		image: [firstImg],
		author: { '@type': 'Person', name: '鬼磕頭' },
		publisher: {
			'@type': 'Organization',
			name: '鬼磕頭 | 靈界紀實',
			logo: { '@type': 'ImageObject', url: `${siteBase()}/GhostKowtow.jpg` }
		},
		mainEntityOfPage: { '@type': 'WebPage', '@id': pageUrl }
	};
	if (isoDate) jsonLdObj.datePublished = isoDate;

	let imgTags = '';
	let bodyHtml = '';
	let scheduledScript = '';

	if (published) {
		imgTags = imgs.map(src => `<img src="${escapeHtml(rootRelAll(absoluteImg(src)))}" class="full-img" alt="${escapeHtml(seoTitle)}" loading="lazy">`).join('');
		bodyHtml = linkify(post['貼文內容'] || '');
	} else {
		const publishMs = parsePublishMs(post);
		bodyHtml = `<div style="padding:20px 18px; border-radius:8px; border:1px dashed var(--border-color); background:var(--bg-main); color:var(--text-date); font-size:0.95rem; text-align:center;">⏳ 本篇紀實尚未發佈（預計發佈時間：${escapeHtml(dateStr)}），敬請期待。</div>`;
		if (publishMs !== null) {
			scheduledScript = '\n' + buildScheduledUnlockScript(post['PostID'], publishMs, seoTitle);
		}
	}

	const shareHtml = buildShareBarHtml(pageUrl);
	const prevNextHtml = buildPrevNextHtml(post, allPosts);

	return `${articleHead({ title: seoTitle, desc, pageUrl, ogType: 'article', imgUrl: firstImg, jsonLdObj })}
    <style>
${ARTICLE_STYLE}
    </style>
</head>
<body>
${ARTICLE_BODY_REGION('/ghoststory/', '紀實首頁')}
${articleBodyOpen(displayTitle, dateStr)}
    <div id="art-images">${imgTags}</div>
    <div id="art-body" class="full-content">${bodyHtml}</div>${shareHtml}${prevNextHtml}
</div>

${ARTICLE_FOOTER}
${ARTICLE_INTERACT}${scheduledScript}
</body>
</html>
`;
}

function buildCompendiumUnlockScript(itemId, publishMs, titleText) {
	return `<script type="module">
    import { getIni } from '/Javascript/global.js?v=20261122';
    const ITEM_ID = ${JSON.stringify(String(itemId))};
    const PUBLISH_MS = ${Number(publishMs)};
    const TITLE_TEXT = ${JSON.stringify(String(titleText))};

    function renderSafeBody(container, text) {
        container.textContent = '';
        const urlRe = /(https?:\\/\\/[^\\s<]+)/g;
        let last = 0, m;
        while ((m = urlRe.exec(text)) !== null) {
            if (m.index > last) container.appendChild(document.createTextNode(text.slice(last, m.index)));
            const a = document.createElement('a');
            a.href = m[0];
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = m[0];
            container.appendChild(a);
            last = urlRe.lastIndex;
        }
        if (last < text.length) container.appendChild(document.createTextNode(text.slice(last)));
    }

    async function unlockIfReady() {
        if (Date.now() < PUBLISH_MS) return;
        try {
            let jsonUrl = '/Data/Services.json';
            try {
                const cfg = await getIni('/settings/global.ini');
                if (cfg && cfg.JsonService) jsonUrl = cfg.JsonService;
            } catch (e) {}
            const res = await fetch(jsonUrl, { cache: 'default' });
            if (!res.ok) return;
            const items = await res.json();
            if (!Array.isArray(items)) return;
            const item = items.find(s => String(s['ID'] ?? s['標題'] ?? '').trim() === ITEM_ID);
            if (!item) return;

            const noticeItem = document.querySelector('.notice-item');
            const bodyEl = document.querySelector('.notice-item .detail-body');
            if (bodyEl) {
                renderSafeBody(bodyEl, String(item['貼文內容'] || item['內容'] || '暫無內容'));
            }
            if (noticeItem) {
                const oldLinks = noticeItem.querySelector('.compendium-links');
                if (oldLinks) oldLinks.remove();
                const posturl = item['連結'] || item['貼文連結'] || '';
                let urlArray = [];
                if (Array.isArray(posturl)) urlArray = posturl;
                else if (typeof posturl === 'string' && posturl.trim() !== '') urlArray = posturl.split(/[\\s,\\n]+/).filter(u => u.trim() !== '');
                if (urlArray.length > 0) {
                    const div = document.createElement('div');
                    div.className = 'compendium-links';
                    const isImages = urlArray.every(u => /\\.(jpg|jpeg|png|webp|gif|svg)(\\?.*)?$/i.test(u) || u.startsWith('pic/') || u.startsWith('ghoststory/pic/'));
                    const label = document.createElement('span');
                    label.textContent = isImages ? '相關圖片：' : '相關文章：';
                    div.appendChild(label);
                    urlArray.forEach(u => {
                        const s = String(u).trim();
                        if (isImages) {
                            const img = document.createElement('img');
                            img.src = /^(https?:)?\\/\\//.test(s) ? s : (s.startsWith('pic/') ? '/ghoststory/' + s : (s.startsWith('ghoststory/pic/') ? '/' + s : s));
                            img.alt = TITLE_TEXT;
                            img.loading = 'lazy';
                            img.onerror = () => { img.style.display = 'none'; };
                            div.appendChild(img);
                        } else {
                            const m = s.match(/\\/ghoststory\\/article\\/\\?id=([^&\\s]+)/i);
                            const href = m ? '/ghoststory/article/' + m[1] + '.html?from=compendium'
                                : (/ghoststory\\/article\\//.test(s) ? s + (s.includes('?') ? '&' : '?') + 'from=compendium' : s);
                            const a = document.createElement('a');
                            a.href = href;
                            a.target = '_blank';
                            a.rel = 'noopener noreferrer';
                            a.textContent = '篇章蟲洞';
                            div.appendChild(a);
                        }
                    });
                    noticeItem.appendChild(div);
                }
            }
        } catch (e) { console.warn('自動載入預約彙典內容失敗:', e); }
    }

    window.addEventListener('DOMContentLoaded', unlockIfReady);
</script>`;
}

// ---- 彙典靜態頁 ----
export function buildCompendiumHtml(item) {
	if (!item) return null;
	const id = String(item['ID'] ?? item['標題'] ?? '').trim();
	if (!id) return null;

	const title = String(item['標題'] || '超自然現象彙典');
	const raw = String(item['貼文內容'] || item['內容'] || '');
	const desc = descOf(raw) || '超自然現象彙典彙整各種真實靈界紀實案例。';
	const pageUrl = `${siteBase()}/${serviceDetailPath(id)}`;
	const imgUrl = `${siteBase()}/GhostKowtow.jpg`;

	const published = isPublished(item);
	const publishMs = parsePublishMs(item);
	const dateStr = formatDate(item['發佈日期']);
	let body = '';
	let linksHtml = '';

	if (published) {
		body = linkify(raw || '暫無內容');

		const posturl = item['連結'] || item['貼文連結'] || '';
		let urlArray = [];
		if (Array.isArray(posturl)) urlArray = posturl;
		else if (typeof posturl === 'string' && posturl.trim() !== '') urlArray = posturl.split(/[\s,\n]+/).filter(u => u.trim() !== '');

		if (urlArray.length > 0) {
			const isImages = urlArray.every(u => /\.(jpg|jpeg|png|webp|gif|svg)(\?.*)?$/i.test(u) || u.startsWith('pic/') || u.startsWith('ghoststory/pic/'));
			if (isImages) {
				linksHtml = '<div class="compendium-links"><span>相關圖片：</span>' + urlArray.map(u => {
					const src = rootRelAll(String(u).trim());
					const path = /^(https?:)?\/\//.test(src) ? src : (src.startsWith('pic/') ? '/ghoststory/' + src : (src.startsWith('ghoststory/pic/') ? '/' + src : src));
					return `<img src="${escapeHtml(path)}" alt="${escapeHtml(title)}" style="max-width:100%; border-radius:8px; margin:6px 0; display:block;" loading="lazy" onerror="this.style.display='none'">`;
				}).join('') + '</div>';
			} else {
				linksHtml = '<div class="compendium-links"><span>相關文章：</span>' + urlArray.map(u => {
					const url = String(u).trim();
					const m = url.match(/\/ghoststory\/article\/\?id=([^&\s]+)/i);
					const href = m
						? '/ghoststory/article/' + m[1] + '.html?from=compendium'
						: (/ghoststory\/article\//.test(url) ? url + (url.includes('?') ? '&' : '?') + 'from=compendium' : url);
					return `<a href="${escapeHtml(rootRelAll(href))}" target="_blank" rel="noopener noreferrer">篇章蟲洞</a>`;
				}).join('') + '</div>';
			}
		}
	} else {
		body = `<div style="padding:18px 16px; border-radius:8px; border:1px dashed #8b7355; text-align:center;">⏳ 本篇內容尚未發佈（預計發佈時間：${escapeHtml(dateStr)}），敬請期待。</div>`;
	}

	const back = id.startsWith('Ability_')
		? { href: '/services/#services', text: '專業服務' }
		: id.startsWith('Vision_')
			? { href: '/services/#visual-records', text: '視覺紀錄' }
			: { href: '/services/compendium/', text: '超自然現象彙典' };

	const titleText = String(title).replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
	const h1Html = escapeHtml(title).replace(/&lt;br\s*\/?&gt;/gi, '<br>');

	const COMPENDIUM_BASE_STYLE = `:root { --base-size: 1.1rem; }
body { font-family: "PingFang TC", "Microsoft JhengHei", sans-serif; background: #f8f9fa; padding: 20px; color: #333333; line-height: 1.8; transition: background 0.3s, color 0.3s; }
.top-controls { display: flex; align-items: center; gap: 10px; margin: 0; flex-wrap: wrap; }`;

	const COMPENDIUM_EXTRA_STYLE = `.detail-wrap { max-width: 850px; margin: auto; background: rgba(216, 213, 208, 0.55); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); padding: 20px; border-radius: 12px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.04); border: 1px solid #eaeaea; }
body.cloud-bg .detail-wrap { position: relative; z-index: 1; }
.detail-title { text-align: center; color: #1a1a1a; font-size: 1.6rem; font-weight: 900; margin: 2px 0 14px; line-height: 1.4; letter-spacing: 1px; border-bottom: 2px solid #dcbfa2; padding-bottom: 12px; }
.notice-item { padding: 12px; background: linear-gradient(135deg, rgba(247, 235, 215, 0.68) 0%, rgba(230, 211, 175, 0.68) 100%); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); border: 1px solid #dcbfa2; border-left: 5px solid #8b7355; border-radius: 8px; color: #3e2723; box-shadow: 0 4px 10px rgba(0, 0, 0, 0.05); }
.detail-body { color: #5c4332; white-space: pre-wrap; word-wrap: break-word; line-height: 1.8; font-weight: 600; font-size: var(--base-size); }
.compendium-links { margin-top: 10px; padding-top: 10px; border-top: 1px dashed #dcbfa2; font-size: 0.95rem; color: #8a7c6e; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.compendium-links a { display: inline-flex; align-items: center; justify-content: center; text-decoration: none; background: rgba(28, 30, 33, 0.95); border: 1px solid #ffc107; color: #ffc107; height: 34px; padding: 0px 14px; font-size: 0.9rem; border-radius: 8px; margin-top: 4px; transition: all 0.3s ease; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2); box-sizing: border-box; cursor: pointer; font-family: inherit; line-height: 1; }
.compendium-links a:hover { background: #000000; color: #ffc107; transform: scale(1.05); }
.compendium-links img { max-width: 100%; border-radius: 8px; margin: 6px 0; display: block; }
body.dark-mode { background: #18191a !important; color: #e0e0e0; }
body.dark-mode .detail-wrap { background: rgba(30, 30, 30, 0.78); border-color: #3a332c; }
body.dark-mode .detail-title { color: #f5f5f5; border-bottom-color: #5c5245; }
body.dark-mode .notice-item { background: linear-gradient(135deg, rgba(66, 56, 45, 0.72) 0%, rgba(54, 45, 36, 0.72) 100%); border-color: #6f5f4c; border-left-color: #a8895e; color: #e8ded0; }
body.dark-mode .detail-body { color: #e8ded0; }
body.dark-mode .compendium-links { border-top-color: #4a4238; color: #a89a8a; }
${SHARE_AND_NAV_STYLE}
@media (max-width: 720px) { body { padding: 10px; } .detail-wrap { padding: 12px; } .detail-title { font-size: 1.3rem; letter-spacing: 0.5px; } .detail-body { padding-left: 0; } .back-home { height: 32px; font-size: 0.85rem; } }`;

	const isoDate = toIsoDate(item['發佈日期']);
	const compendiumLdObj = {
		'@context': 'https://schema.org',
		'@type': 'Article',
		headline: titleText,
		description: desc,
		image: [imgUrl],
		author: { '@type': 'Organization', name: '鬼磕頭' },
		publisher: {
			'@type': 'Organization',
			name: '鬼磕頭 | 靈界紀實',
			logo: { '@type': 'ImageObject', url: `${siteBase()}/GhostKowtow.jpg` }
		},
		mainEntityOfPage: { '@type': 'WebPage', '@id': pageUrl }
	};
	if (isoDate) compendiumLdObj.datePublished = isoDate;
	const compendiumLdJson = JSON.stringify(compendiumLdObj).replace(/</g, '\\u003c');
	const shareHtml = buildShareBarHtml(pageUrl);

	return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
    <title>${escapeHtml(titleText)} | 鬼磕頭</title>
	<meta name="description" content="${escapeHtml(desc)}">
    <link rel="icon" href="/GhostKowtow.ico" type="image/x-icon">
    <link rel="shortcut icon" href="/GhostKowtow.ico" type="image/x-icon">
    <link rel="apple-touch-icon" href="/GhostKowtow.jpg">
    <meta property="og:title" content="${escapeHtml(titleText + ' | 超自然現象彙典')}">
    <meta property="og:description" content="${escapeHtml(desc)}">
    <meta property="og:image" content="${escapeHtml(imgUrl)}">
    <meta property="og:url" content="${pageUrl}">
    <meta property="og:type" content="article">
	<meta property="og:site_name" content="鬼磕頭 | 靈界紀實">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escapeHtml(titleText + ' | 超自然現象彙典')}">
    <meta name="twitter:description" content="${escapeHtml(desc)}">
    <meta name="twitter:image" content="${escapeHtml(imgUrl)}">
    <link rel="canonical" href="${pageUrl}">
    <script type="application/ld+json">${compendiumLdJson}</script>
    <link rel="stylesheet" href="/CSS/global.css?v=20261012">
    <link rel="stylesheet" href="../CSS/Services.css?v=20261012">
    <link rel="stylesheet" href="../CSS/cloud.css?v=20261012">
    <style>
${COMPENDIUM_BASE_STYLE}
${COMPENDIUM_EXTRA_STYLE}
    </style>
</head>
<body class="cloud-bg">
<div id="cloud-container"></div>
${ARTICLE_BODY_REGION(escapeHtml(back.href), escapeHtml(back.text), 'detail-wrap')}
    <h1 class="detail-title">${h1Html}</h1>
    <div class="notice-item">
        <div class="detail-body">${body}</div>
        ${linksHtml}
    </div>${shareHtml}
</div>

<footer>
    <p>&copy; 2026 鬼磕頭. All Rights Reserved. · <a href="/sitemap.html" style="color: inherit; text-decoration: underline;">網站地圖</a></p>
</footer>
${ARTICLE_INTERACT}${(!published && publishMs !== null) ? '\n' + buildCompendiumUnlockScript(id, publishMs, titleText) : ''}
<script src="../Javascript/cloud.js?v=20261012"></script>
</body>
</html>
`;
}

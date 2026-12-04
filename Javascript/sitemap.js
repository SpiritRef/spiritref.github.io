// 共用：產生 sitemap.xml 與 sitemap.html 內容
import { siteBase, escapeHtml, getCombinedId, serviceDetailPath } from './buildArticle.js';

function parseEntryDate(obj) {
	const tryField = (v) => {
		if (v == null) return null;
		if (typeof v === 'number') {
			if (v > 40000 && v < 60000) return new Date((v - 25569) * 86400 * 1000);
			return null;
		}
		const s = String(v);
		if (/^\d{4}[/-]\d{2}[/-]\d{2}/.test(s)) {
			const d = new Date(s.replace(/\//g, '-').replace(' ', 'T'));
			return isNaN(d.getTime()) ? null : d;
		}
		return null;
	};
	const direct = tryField(obj && obj['發佈日期']);
	if (direct) return direct;
	for (const k of Object.keys(obj || {})) {
		const d = tryField(obj[k]);
		if (d) return d;
	}
	return null;
}

export function buildSitemapXml(posts, services) {
	const base = siteBase();
	const today = new Date().toISOString().slice(0, 10);
	const entries = [];
	const staticPages = [
		{ loc: `${base}/services/`, lastmod: today },
		{ loc: `${base}/services/compendium/`, lastmod: today },
		{ loc: `${base}/services/notices/`, lastmod: today },
		{ loc: `${base}/services/consult.html`, lastmod: today },
		{ loc: `${base}/ghoststory/`, lastmod: today },
		{ loc: `${base}/sitemap.html`, lastmod: today }
	];
	for (const s of staticPages) entries.push(s);

	// 文章頁（未發佈＝未來日期的先不收）
	if (Array.isArray(posts)) {
		for (const post of posts) {
			const pid = post && post['PostID'] != null ? String(post['PostID']) : '0';
			const d = parseEntryDate(post);
			if (d && d.getTime() > Date.now()) continue;
			const pad = (n) => String(n).padStart(2, '0');
			let ts = '00000000000000';
			let lastmod = today;
			if (d && !isNaN(d.getTime())) {
				ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
				lastmod = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
			}
			const combined = `${pid}_${ts}`;
			entries.push({ loc: `${base}/ghoststory/article/${combined}.html`, lastmod });
		}
	}

	// 服務與超自然現象彙典個別頁面
	if (Array.isArray(services)) {
		for (const svc of services) {
			if (!svc) continue;
			const d = parseEntryDate(svc);
			if (d && d.getTime() > Date.now()) continue;
			const id = String(svc['ID'] ?? svc['標題'] ?? '').trim();
			if (!id) continue;
			const pad = (n) => String(n).padStart(2, '0');
			const lastmod = d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : undefined;
			entries.push({ loc: `${base}/${serviceDetailPath(id)}`, lastmod });
		}
	}

	let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
	for (const e of entries) {
		xml += '  <url>\n';
		xml += `    <loc>${e.loc}</loc>\n`;
		if (e.lastmod) xml += `    <lastmod>${e.lastmod}</lastmod>\n`;
		xml += '  </url>\n';
	}
	xml += '</urlset>\n';
	return xml;
}

export function buildSitemapHtml(posts, services) {
	const base = siteBase();
	const now = Date.now();
	const pad = (n) => String(n).padStart(2, '0');

	// 整理已發佈的服務／彙典
	const svcItems = [];
	if (Array.isArray(services)) {
		for (const svc of services) {
			if (!svc) continue;
			const d = parseEntryDate(svc);
			if (d && d.getTime() > now) continue;
			const id = String(svc['ID'] ?? svc['標題'] ?? '').trim();
			if (!id) continue;
			const cat = String(svc['分類'] || '專區項目').trim();
			const rawTitle = String(svc['標題'] || id).replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
			svcItems.push({
				href: `/${serviceDetailPath(id)}`,
				cat,
				title: rawTitle
			});
		}
	}

	// 整理已發佈且非公告的靈異日誌（新到舊排序）
	const postItems = [];
	if (Array.isArray(posts)) {
		const valid = posts.filter(p => {
			if (!p || p['PostID'] == null) return false;
			if (String(p['標題'] || '').includes('公告')) return false;
			const d = parseEntryDate(p);
			return !d || d.getTime() <= now;
		});
		valid.sort((a, b) => {
			const dA = parseEntryDate(a)?.getTime() || 0;
			const dB = parseEntryDate(b)?.getTime() || 0;
			if (dB !== dA) return dB - dA;
			return (Number(b['PostID']) || 0) - (Number(a['PostID']) || 0);
		});
		for (const p of valid) {
			const d = parseEntryDate(p);
			const dateLabel = d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : '';
			const title = String(p['標題'] || '鬼磕頭日誌').trim();
			const plain = String(p['貼文內容'] || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
			const snippet = plain.length > 42 ? plain.slice(0, 42) + '…' : plain;
			postItems.push({
				href: `/ghoststory/article/${getCombinedId(p)}.html`,
				dateLabel,
				title,
				snippet
			});
		}
	}

	const jsonLd = JSON.stringify({
		'@context': 'https://schema.org',
		'@type': 'CollectionPage',
		name: '網站地圖與全文章總覽 | 鬼磕頭',
		description: '鬼磕頭全站導覽目錄，收錄專業靈學服務、超自然現象彙典與全部鬼磕頭靈異日誌紀實索引。',
		url: `${base}/sitemap.html`,
		isPartOf: {
			'@type': 'WebSite',
			name: '鬼磕頭 | 靈異紀實．專業靈學服務',
			url: `${base}/services/`
		}
	}).replace(/</g, '\\u003c');

	const svcHtml = svcItems.map(s =>
		`<li><span class="tag">${escapeHtml(s.cat)}</span><a href="${escapeHtml(s.href)}">${escapeHtml(s.title)}</a></li>`
	).join('\n            ');

	const postHtml = postItems.map(p =>
		`<li><time class="date">${escapeHtml(p.dateLabel)}</time><a href="${escapeHtml(p.href)}"><strong>${escapeHtml(p.title)}</strong>${p.snippet ? ' — ' + escapeHtml(p.snippet) : ''}</a></li>`
	).join('\n            ');

	return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>網站地圖與全文章總覽 | 鬼磕頭</title>
    <meta name="description" content="鬼磕頭全站導覽目錄，收錄專業靈學服務、超自然現象彙典與全部 ${postItems.length} 篇鬼磕頭靈異日誌紀實索引。">
    <link rel="icon" href="/GhostKowtow.ico" type="image/x-icon">
    <link rel="canonical" href="${base}/sitemap.html">
    <meta property="og:title" content="網站地圖與全文章總覽 | 鬼磕頭">
    <meta property="og:description" content="收錄專業靈學服務、超自然現象彙典與全部 ${postItems.length} 篇鬼磕頭靈異日誌紀實索引。">
    <meta property="og:image" content="${base}/GhostKowtow.jpg">
    <meta property="og:url" content="${base}/sitemap.html">
    <meta property="og:type" content="website">
    <script type="application/ld+json">${jsonLd}</script>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Microsoft JhengHei", sans-serif; background: #f8f9fa; color: #2b2118; margin: 0; padding: 20px 14px 60px; line-height: 1.7; }
        main { max-width: 900px; margin: 0 auto; background: #fdfaf5; border: 1px solid #dcbfa2; border-radius: 12px; padding: 24px 28px; box-shadow: 0 4px 16px rgba(0,0,0,0.05); }
        h1 { font-size: 1.7rem; color: #1a1a1a; margin: 0 0 8px; border-bottom: 2px solid #8b7355; padding-bottom: 12px; }
        .sub { color: #5c4332; font-size: 0.95rem; margin: 0 0 24px; }
        h2 { font-size: 1.2rem; color: #4a2e1b; margin: 28px 0 12px; padding-left: 10px; border-left: 4px solid #8b7355; }
        ul { list-style: none; padding: 0; margin: 0; }
        li { padding: 8px 6px; border-bottom: 1px dashed #e6d6c3; display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
        li:last-child { border-bottom: none; }
        a { color: #3e2723; text-decoration: none; flex: 1; min-width: 200px; }
        a:hover { color: #9c2718; text-decoration: underline; }
        .date { font-family: monospace; font-size: 0.88rem; color: #6e5a49; flex-shrink: 0; }
        .tag { font-size: 0.8rem; background: #efe2cc; color: #4a2e1b; padding: 2px 8px; border-radius: 4px; flex-shrink: 0; }
        .nav-links { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 18px; }
        .nav-btn { display: inline-block; padding: 6px 14px; background: #4a2e1b; color: #fff !important; border-radius: 6px; font-size: 0.9rem; flex: none; min-width: 0; text-decoration: none !important; }
        .nav-btn:hover { background: #2b1a0f; }
        footer { text-align: center; margin-top: 28px; color: #595959; font-size: 0.82rem; }
        @media (max-width: 600px) { main { padding: 16px; } h1 { font-size: 1.35rem; } }
    </style>
</head>
<body>
<main>
    <div class="nav-links">
        <a class="nav-btn" href="/services/">← 返回首頁</a>
        <a class="nav-btn" href="/ghoststory/">📖 前往靈異日誌</a>
    </div>
    <h1>🗺️ 網站地圖與全文章總覽</h1>
    <p class="sub">收錄鬼磕頭全站導覽、專業靈學服務、超自然現象彙典與全部已發佈靈異紀實（共 ${postItems.length} 篇）。</p>

    <h2>主要導覽頁面</h2>
    <ul>
        <li><a href="/services/"><strong>鬼磕頭首頁．專業靈學服務</strong> — 服務總覽、最新公告與聯絡方式</a></li>
        <li><a href="/ghoststory/"><strong>鬼磕頭日誌．靈界紀實列表</strong> — 穿梭陰陽，紀錄最真實的靈界對話</a></li>
        <li><a href="/services/compendium/"><strong>超自然現象彙典</strong> — 靈學常見問題與現象解析</a></li>
        <li><a href="/services/notices/"><strong>公告記錄</strong> — 歷次法會與服務公告</a></li>
        <li><a href="/services/consult.html"><strong>線上諮詢表單</strong> — 預約與問題諮詢</a></li>
    </ul>

    <h2>專業服務．視覺紀錄．超自然現象彙典（${svcItems.length} 篇）</h2>
    <ul>
        ${svcHtml}
    </ul>

    <h2>鬼磕頭日誌．全文章總覽（${postItems.length} 篇）</h2>
    <ul>
        ${postHtml}
    </ul>
</main>
<footer>
    <p>&copy; 2026 鬼磕頭 | 靈界紀實. All Rights Reserved.</p>
</footer>
</body>
</html>
`;
}

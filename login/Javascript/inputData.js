import { getSession, getSupabase } from './adminAuth.js?v=20261212';
import { GITHUB_USER, JSON_REPO, ghHeaders, toB64 as toBase64Utf8, fromB64 as fromBase64Utf8, netInfo } from '/Javascript/adminCommon.js?v=20261212';

async function requireSession() {
	const session = await getSession();
	if (!session) {
		location.replace('./');
		return null;
	}
	return session;
}

async function logOp(session, event, detail) {
	try {
		const sb = await getSupabase();
		const info = await netInfo().catch(() => ({}));
		const ua = navigator.userAgent || '';
		const devMatch = ua.match(/Android|iPhone|iPad|Linux|Windows|Macintosh|Mac/);
		const device = devMatch ? devMatch[0] : '其他裝置';
		const { error } = await sb.from('admin_action_logs').insert([{
			created_at: new Date().toISOString(),
			event,
			detail: detail || '',
			device,
			user_email: session?.user?.email || null,
			ip: info.ip || null,
			location: info.loc || null
		}]);
		if (error) console.warn('操作紀錄寫入失敗:', error);
	} catch (e) { console.warn('logOp 失敗:', e); }
}

// --- 1. 配置設定（資料庫 = GitHub 靜態 JSON，不再經 GAS） ---
const GITHUB_REPO = "ghoststory"; // 圖片庫
const GITHUB_PATH = "pic";
const JSON_PATH = "Data/postFB.json";
const VERSION_PATH = "Data/postFB.version.json";

// 管理密碼 = 原本邏輯：送 GAS 換 GitHub token（圖片上傳＋JSON 共用）
let authUrl = "";
let finalToken = "";

async function getToken(status) {
	if (finalToken) return finalToken;
	const name = document.getElementById('token').value.trim();
	if (!name) { alert("請輸入管理密碼！"); return ''; }
	let net = {};
	try { net = await netInfo(); } catch (e) {}
	if (!authUrl) {
		try {
			const cfg = await (await import('/Javascript/global.js')).getIni('/settings/global.ini');
			authUrl = cfg.updateGithub_URL || '';
		} catch (e) {}
	}
	if (!authUrl) throw new Error('INI 缺少 updateGithub_URL');
	if (status) { status.innerText = "⏳ 正在驗證身分..."; status.style.color = "orange"; }
	const response = await fetch(atob(authUrl), {
		method: "POST",
		body: JSON.stringify({ action: "getGithubToken", user: name, ip: net.ip || '', ua: navigator.userAgent || '' })
	});
	const result = await response.json();
	if (!result.success) throw new Error('驗證失敗：' + (result.message || ''));
	finalToken = result.githubToken;
	return finalToken;
}

async function ghRead(pat, repo, path) {
	const r = await fetch(`https://api.github.com/repos/${GITHUB_USER}/${repo}/contents/${path}`, { headers: ghHeaders(pat) });
	if (r.status === 404) return { sha: null, data: null };
	if (!r.ok) throw new Error(`讀取 ${path} 失敗: HTTP ${r.status}`);
	const j = await r.json();
	return { sha: j.sha, data: JSON.parse(fromBase64Utf8(j.content)) };
}

async function ghWrite(pat, repo, path, obj, message, sha) {
	const body = { message, content: toBase64Utf8(typeof obj === 'string' ? obj : JSON.stringify(obj, null, 1)) };
	if (sha) body.sha = sha;
	const r = await fetch(`https://api.github.com/repos/${GITHUB_USER}/${repo}/contents/${path}`, {
		method: "PUT", headers: ghHeaders(pat), body: JSON.stringify(body)
	});
	if (r.status === 409) return 'conflict';
	if (!r.ok) {
		const msg = await r.text();
		throw new Error(`GitHub 寫入失敗: HTTP ${r.status} ${msg.slice(0, 120)}`);
	}
	return 'ok';
}

function updateTime() {
	const now = new Date();
	const pad = (n) => n.toString().padStart(2, '0');
	const dateInput = document.getElementById('date');
	if (dateInput) {
		dateInput.value = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
	}
}

function resetForm() {
	document.getElementById('title').value = "【】";
	document.getElementById('content').value = "";
	document.getElementById('pic').value = "";
	document.getElementById('fileInput').value = "";
	updateTime();
	const t = document.getElementById('title');
	t.focus();
	try { t.setSelectionRange(1, 1); } catch (e) {}
}

async function initApp() {
	try {
		if (!document.getElementById('title').value) {
			document.getElementById('title').value = "【】";
		}
		updateTime();
	} catch (e) {}
}

// 手動取得 GitHub token（無 token 時按；發文/上傳時也會自動取）
window.fetchToken = async function() {
	const session = await requireSession();
	if (!session) return;
	const status = document.getElementById('status');
	try {
		finalToken = '';
		await getToken(status);
		status.innerText = "✅ Token 已取得，同分頁有效。";
		status.style.color = "green";
	} catch (e) {
		status.innerText = "❌ " + e.message;
		status.style.color = "red";
	}
};

// --- 核心功能：多檔案上傳（直傳 ghoststory/pic） ---
/**
 * 於瀏覽器端使用 HTML5 Canvas 自動產生 160x160 居中正方形輕量縮圖 (JPEG 品質 82%)
 */
async function generateThumbnailBase64(file, targetSize = 160, quality = 0.82) {
	return new Promise((resolve, reject) => {
		const img = new Image();
		const url = URL.createObjectURL(file);
		img.onload = () => {
			try {
				const canvas = document.createElement('canvas');
				canvas.width = targetSize;
				canvas.height = targetSize;
				const ctx = canvas.getContext('2d');

				const srcW = img.width;
				const srcH = img.height;
				let cropX = 0, cropY = 0, cropW = srcW, cropH = srcH;

				if (srcW > srcH) {
					cropW = srcH;
					cropX = (srcW - srcH) / 2;
				} else {
					cropH = srcW;
					cropY = (srcH - srcW) / 2;
				}

				ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, targetSize, targetSize);
				const dataUrl = canvas.toDataURL('image/jpeg', quality);
				const raw = dataUrl.split(',')[1];
				URL.revokeObjectURL(url);
				resolve(raw.replace(/\s/g, ''));
			} catch (err) {
				URL.revokeObjectURL(url);
				reject(err);
			}
		};
		img.onerror = (e) => {
			URL.revokeObjectURL(url);
			reject(e);
		};
		img.src = url;
	});
}

window.uploadToGithub = async function() {
	const session = await requireSession();
	if (!session) return;
	const status = document.getElementById('status');
	let pat = '';
	try {
		pat = await getToken(status);
	} catch (e) {
		status.innerText = "❌ " + e.message;
		status.style.color = "red";
		return;
	}
	if (!pat) { if (publishBtn) publishBtn.disabled = false; return; }

	const fileInput = document.getElementById('fileInput');
	const picInput = document.getElementById('pic');

	if (fileInput.files.length === 0) { alert("請先選擇檔案！"); return; }

	status.innerText = `⏳ 準備上傳 ${fileInput.files.length} 個檔案...`;
	status.style.color = "blue";

	let uploadedPaths = [];
	const now = new Date();
	const pad = (n) => n.toString().padStart(2, '0');
	const dateBase = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
					 pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());

	for (let i = 0; i < fileInput.files.length; i++) {
		const file = fileInput.files[i];
		const fileExt = file.name.split('.').pop().toLowerCase();
		const fileName = `${dateBase}${i}.${fileExt}`;
		const filePath = `${GITHUB_PATH}/${fileName}`;

		status.innerText = `⏳ 正在上傳 (${i + 1}/${fileInput.files.length}): ${fileName}`;

		try {
			const base64 = await new Promise((resolve, reject) => {
				const reader = new FileReader();
				reader.readAsDataURL(file);
				reader.onload = () => {
					const raw = reader.result.split(',')[1];
					resolve(raw.replace(/\s/g, ''));
				};
				reader.onerror = (e) => reject(e);
			});

			const apiUrl = `https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/${GITHUB_REPO}/${filePath}`;
			const res = await fetch(apiUrl, {
				method: "PUT",
				headers: ghHeaders(pat),
				body: JSON.stringify({
					message: `Upload: ${fileName}`,
					content: base64
				})
			});

			if (res.ok) {
				uploadedPaths.push(filePath);

				// 自動同步產生並上傳 160x160 輕量縮圖至 pic/thumb/
				try {
					const thumbBase64 = await generateThumbnailBase64(file);
					const thumbApiUrl = `https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/${GITHUB_REPO}/${GITHUB_PATH}/thumb/${fileName}`;
					await fetch(thumbApiUrl, {
						method: "PUT",
						headers: ghHeaders(pat),
						body: JSON.stringify({
							message: `Upload thumb: ${fileName}`,
							content: thumbBase64
						})
					});
				} catch (thumbErr) {
					console.warn("縮圖自動生成/上傳失敗 (不影響原圖發文):", thumbErr);
				}
			} else {
				const contentType = res.headers.get("content-type");
				let errorDetails = `HTTP ${res.status}`;
				if (contentType && contentType.includes("application/json")) {
					const errJson = await res.json();
					errorDetails = errJson.message || errorDetails;
				} else {
					errorDetails = await res.text();
				}
				throw new Error(errorDetails);
			}
		} catch (e) {
			console.error("詳細上傳失敗資訊:", e);
			status.innerText = `❌ 部分失敗: ${e.message}`;
			status.style.color = "red";
			return;
		}
	}

	picInput.value = uploadedPaths.join('|');
	status.innerText = `✅ 成功上傳 ${uploadedPaths.length} 個檔案！`;
	status.style.color = "green";
}

// --- 發文：直接附加到 GitHub JSON（讀-改-寫，衝突自動重試一次） ---
window.sendData = async function() {
	const publishBtn = document.querySelector('button[onclick="sendData()"]');
	if (publishBtn) publishBtn.disabled = true;
	const session = await requireSession();
	if (!session) { if (publishBtn) publishBtn.disabled = false; return; }
	if (!session) return;
	const status = document.getElementById('status');
	let pat = '';
	try {
		pat = await getToken(status);
	} catch (e) {
		status.innerText = "❌ " + e.message;
		status.style.color = "red";
		return;
	}
	if (!pat) { if (publishBtn) publishBtn.disabled = false; return; }

	const title = document.getElementById('title').value.trim();
	const content = document.getElementById('content').value;
	const picVal = document.getElementById('pic').value.trim();
	let rawDate = document.getElementById('date').value.trim();
	let dateVal = rawDate;
	if (rawDate) {
		const d = new Date(rawDate);
		if (!isNaN(d.getTime())) {
			const pad = (n) => n.toString().padStart(2, '0');
			dateVal = `${d.getFullYear()}/${pad(d.getMonth()+1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
		}
	}
	if (!dateVal) {
		const now = new Date();
		const pad = (n) => n.toString().padStart(2, '0');
		dateVal = `${now.getFullYear()}/${pad(now.getMonth()+1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
	}
	if (!title && !content.trim()) { alert("標題和內容不能全空！"); return; }

	status.innerText = "🚀 正在寫入 GitHub...";
	status.style.color = "blue";

	let publishedPost = null;

	try {
		for (let attempt = 0; attempt < 2; attempt++) {
			const { sha, data } = await ghRead(pat, JSON_REPO, JSON_PATH);
			const arr = Array.isArray(data) ? data : [];
			// 防重複送出：最後一筆完全相同就視為已發佈
			const last = arr[arr.length - 1];
			if (last && last["標題"] === title && (last["貼文內容"] || "") === content) {
				status.innerText = "⚠️ 偵測到相同內容已發佈，不重複寫入。";
				status.style.color = "orange";
				return;
			}
			const maxId = arr.reduce((m, p) => Math.max(m, Number(p.PostID) || 0), 0);
			arr.push({
				PostID: maxId + 1,
				"發佈日期": dateVal,
				"標題": title,
				"貼文內容": content,
				"圖片網址": picVal || null
			});
			publishedPost = arr[arr.length - 1];
			const result = await ghWrite(pat, JSON_REPO, JSON_PATH, arr, `Post: ${title}`, sha);
			if (result === 'ok') break;
			if (attempt === 1) throw new Error("連續衝突，請稍後再試");
			// 409：有人同時寫入，重抓一次再試
		}

		// 更新版本戳（保留 services 段）
		try {
			const v = await ghRead(pat, JSON_REPO, VERSION_PATH);
			const ver = (v.data && typeof v.data === 'object') ? v.data : {};
			ver.posts = { updatedAt: new Date().toISOString(), count: undefined };
			// count 以剛寫入的為準
			const cur = await ghRead(pat, JSON_REPO, JSON_PATH);
			ver.posts.count = Array.isArray(cur.data) ? cur.data.length : 0;
			await ghWrite(pat, JSON_REPO, VERSION_PATH, ver, `Sync version (post)`, v.sha);
		} catch (ve) { console.warn("版本戳寫入失敗（不影響本文）:", ve); }

		// 自動更新 sitemap.xml 與 sitemap.html（文章有變更時）
		let latestPostsForStatic = null;
		try {
			const cfg = await (await import('/Javascript/global.js')).getIni('/settings/global.ini');
			const svcPath = cfg?.JsonService ? String(cfg.JsonService).replace(/^\//, '') : '';
			const postsRes = await ghRead(pat, JSON_REPO, JSON_PATH);
			const posts = Array.isArray(postsRes.data) ? postsRes.data : [];
			latestPostsForStatic = posts;
			let services = null;
			if (svcPath) {
				const svcRes = await ghRead(pat, JSON_REPO, svcPath);
				services = Array.isArray(svcRes.data) ? svcRes.data : null;
			}
			const { buildSitemapXml, buildSitemapHtml } = await import('/Javascript/sitemap.js?v=20261204d');
			const sitemapXml = buildSitemapXml(posts, services);
			const smApi = `https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/sitemap.xml`;
			const smG = await fetch(smApi, { headers: ghHeaders(pat) });
			let smSha = null;
			if (smG.ok) smSha = (await smG.json()).sha;
			let smResult = await ghWrite(pat, JSON_REPO, 'sitemap.xml', sitemapXml, `inputData save sitemap`, smSha);
			if (smResult === 'conflict') {
				const smG2 = await fetch(smApi, { headers: ghHeaders(pat) });
				if (smG2.ok) smSha = (await smG2.json()).sha;
				smResult = await ghWrite(pat, JSON_REPO, 'sitemap.xml', sitemapXml, `inputData save sitemap`, smSha);
			}
			if (smResult !== 'ok') throw new Error('sitemap 寫入失敗: ' + smResult);

			const sitemapHtml = buildSitemapHtml(posts, services);
			const smhApi = `https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/sitemap.html`;
			const smhG = await fetch(smhApi, { headers: ghHeaders(pat) });
			let smhSha = null;
			if (smhG.ok) smhSha = (await smhG.json()).sha;
			let smhResult = await ghWrite(pat, JSON_REPO, 'sitemap.html', sitemapHtml, `inputData save sitemap.html`, smhSha);
			if (smhResult === 'conflict') {
				const smhG2 = await fetch(smhApi, { headers: ghHeaders(pat) });
				if (smhG2.ok) smhSha = (await smhG2.json()).sha;
				await ghWrite(pat, JSON_REPO, 'sitemap.html', sitemapHtml, `inputData save sitemap.html`, smhSha);
			}
		} catch (se) { console.warn("sitemap 更新失敗（不影響本文）:", se); }

		// 產生新文章的靜態頁（與後台前台同步，讓 LINE/Google 直接看到內容）
		try {
			const newPost = publishedPost; // 剛附加的文章
			if (newPost) {
				const { buildArticleHtml, getCombinedId, initSiteBase } = await import('/Javascript/buildArticle.js?v=20261204c');
				try {
					const cfg = await (await import('/Javascript/global.js')).getIni('/settings/global.ini');
					if (cfg && cfg.SITE_BASE) initSiteBase(cfg.SITE_BASE);
				} catch (e) {}
				const html = buildArticleHtml(newPost, latestPostsForStatic);
				if (html) {
					const staticPath = 'ghoststory/article/' + getCombinedId(newPost) + '.html';
					const staticApi = `https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/${staticPath}`;
					const g2 = await fetch(staticApi, { headers: ghHeaders(pat) });
					let sha = null;
					let changed = true;
					if (g2.ok) {
						const j2 = await g2.json();
						sha = j2.sha;
						try { if (fromBase64Utf8(j2.content) === html) changed = false; } catch (e) { /* 解碼失敗寫入 */ }
					} else if (g2.status !== 404) {
						throw new Error('讀取靜態頁失敗: HTTP ' + g2.status);
					}
					if (changed) {
						const body = { message: `Sync static page (post ${newPost.PostID})`, content: toBase64Utf8(html) };
						if (sha) body.sha = sha;
						const p2 = await fetch(staticApi, { method: 'PUT', headers: ghHeaders(pat), body: JSON.stringify(body) });
						if (!p2.ok) throw new Error('靜態頁寫入失敗: HTTP ' + p2.status);
					}
				}
			}
		} catch (se) { console.warn("靜態頁產生失敗（不影響發佈）:", se); }

		logOp(session, '新增文章', `${publishedPost?.PostID ?? ''} ${title}`);

		status.innerText = "✅ 已發佈！前台約 1~3 分鐘生效。";
		status.style.color = "green";

		if (publishBtn) publishBtn.disabled = false;

		resetForm();
	} catch (e) {
		if (publishBtn) publishBtn.disabled = false;
		status.innerText = "❌ 發佈失敗：" + e.message;
		console.error(e);
	}
}

initApp();

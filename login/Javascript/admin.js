import { getIni, getCombinedId } from '/Javascript/global.js?v=20261124c';
import { buildSitemapXml, buildSitemapHtml } from '/Javascript/sitemap.js?v=20261204d';
import { buildArticleHtml, buildCompendiumHtml, isPublished, serviceDetailPath, initSiteBase } from '/Javascript/buildArticle.js?v=20261204c';
import { GITHUB_USER, JSON_REPO, ghHeaders, toB64, fromB64, fetchJson, netInfo } from '/Javascript/adminCommon.js?v=20261212';
import { getSupabase } from './adminAuth.js?v=20261212';

// 資料庫 = GitHub 靜態 JSON（不再經 GAS）
// 文章 -> spiritref.github.io/Data/postFB.json
// 服務 -> INI JsonService 指向的檔案

const GHOST_REPO = 'ghoststory';
const VERSION_PATH = 'Data/postFB.version.json';

let session = null;
let jsonPostsPath = 'Data/postFB.json';
let jsonSvcPath = '';
let allPosts = [];
let allSvc = [];
let allSvcFull = []; // 不論目前停留在哪個服務分類，同步／GC 都用完整清單
let loadedPostIds = new Set(); // 頁面載入時已見過的 PostID（靜態頁增量同步判斷用）
let loadedSvcIds = new Set();  // 頁面載入時已見過的服務 ID（靜態頁增量同步判斷用）
let allNotices = [];
let editing = null; // {kind:'post'|'svc'|'notice'}
let postPage = 1;
let svcPage = 1;
let svcCat = '專業服務';
let noticePage = 1;
const ADMIN_PAGE = 10;
// 暫存制：異動先記帳，按儲存才一次寫入
let pendingOps = [];

function markDirty() {
	updateSaveBar();
}

function updateSaveBar() {
	const n = pendingOps.length;
	$('savebar').style.display = n ? 'block' : 'none';
	$('dirtyCount').innerText = n ? `未儲存變更 ${n} 筆` : '';
}

function stage(file, op) {
	pendingOps.push({ file, ...op });
	markDirty();
}

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');

function setStatus(msg, color = '#d4af37') {
	const el = $('status');
	el.innerText = msg || '';
	el.style.display = msg ? 'block' : 'none';
	el.style.borderColor = color;
}

// 管理密碼 = 原本邏輯：送 GAS 換 GitHub token（圖片＋JSON＋刪除共用）
let authUrl = '';
let finalToken = '';

async function getToken() {
	if (finalToken) return finalToken;
	const name = $('adminPwd').value.trim();
	if (name) sessionStorage.setItem('admin_pwd', name);
	const user = name || sessionStorage.getItem('admin_pwd') || '';
	if (!user) throw new Error('請先輸入管理密碼');
	if (!authUrl) throw new Error('INI 缺少 updateGithub_URL');
	let net = {};
	try { net = await netInfo(); } catch (e) {}
	const res = await fetch(atob(authUrl), { method: 'POST', body: JSON.stringify({ action: 'getGithubToken', user, ip: net.ip || '', ua: navigator.userAgent || '' }) });
	const j = await res.json();
	if (!j.success) throw new Error('身分驗證失敗：' + (j.message || ''));
	finalToken = j.githubToken;
	return finalToken;
}

// 共用工具已移至 /Javascript/adminCommon.js

async function ensurePat() {
	return getToken();
}

// GitHub 讀-改-寫：transform(arr) 回傳新陣列；409 自動重試一次
// github modify json
// 讀取並轉換 JSON 陣列，但不寫入；回傳轉換後的陣列（呼叫端負責批次提交）
async function ghTransformJson(pat, repo, path, transform) {
	const api = `https://api.github.com/repos/${GITHUB_USER}/${repo}/contents/${path}`;
	const h = ghHeaders(pat);
	let arr = [];
	const g = await fetch(api, { headers: h });
	if (g.ok) {
		const j = await g.json();
		try { arr = JSON.parse(fromB64(j.content)); } catch (e) { throw new Error(`讀取 ${path} 內容解析失敗（JSON 毀損）`); }
		if (!Array.isArray(arr)) throw new Error(`讀取 ${path} 內容不是陣列`);
	} else if (g.status !== 404) {
		throw new Error(`讀取 ${path} 失敗: HTTP ${g.status}（token 無效或權限不足？）`);
	}
	const next = transform(arr);
	const verifyErrs = validateJsonArray(next, path);
	if (verifyErrs.length) throw new Error(`JSON 驗證失敗（已中止寫入）：${verifyErrs.slice(0, 3).join('；')}`);
	return next;
}

// 靜態頁輔助：目錄列表（GitHub contents API）
async function ghListDir(pat, repo, path) {
	const api = `https://api.github.com/repos/${GITHUB_USER}/${repo}/contents/${path}`;
	const g = await fetch(api, { headers: ghHeaders(pat) });
	if (g.status === 404) return [];
	if (!g.ok) throw new Error(`讀取目錄 ${path} 失敗: HTTP ${g.status}`);
	const arr = await g.json();
	return Array.isArray(arr) ? arr.filter(f => f && f.type === 'file') : [];
}

// 刪除檔案（需 sha）
async function ghDeleteFile(pat, repo, path, sha, message) {
	const api = `https://api.github.com/repos/${GITHUB_USER}/${repo}/contents/${path}`;
	const h = ghHeaders(pat);
	const body = { message, sha };
	const p = await fetch(api, { method: 'DELETE', headers: h, body: JSON.stringify(body) });
	if (!p.ok) throw new Error(`刪除 ${path} 失敗: HTTP ${p.status}`);
	return true;
}

// 靜態頁比對：內容一致就回傳 'same'，不同（或檔案不存在、解碼失敗）就回傳 'different'
async function ghDiffRemote(pat, repo, path, content) {
	const api = `https://api.github.com/repos/${GITHUB_USER}/${repo}/contents/${path}`;
	const g = await fetch(api, { headers: ghHeaders(pat) });
	if (g.status === 404) return 'different';
	if (!g.ok) throw new Error(`讀取 ${path} 失敗: HTTP ${g.status}`);
	const j = await g.json();
	try {
		if (fromB64(j.content) === content) return 'same';
	} catch (e) { /* 解碼失敗就視為需要重寫 */ }
	return 'different';
}

// Git Data API：一次 commit 寫入多個檔案（覆寫/新增），避免逐檔 commit
async function ghBatchCommit(pat, files, message) {
	const h = ghHeaders(pat);
	const base = `https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/git`;
	const req = async (p, opts) => {
		const r = await fetch(base + p, { headers: h, ...opts });
		return r;
	};
	// 1. 取 main 最新 commit 與 base tree
	const refR = await req('/refs/heads/main', {});
	if (!refR.ok) throw new Error(`讀取 main 參照失敗: HTTP ${refR.status}`);
	const refJ = await refR.json();
	const parentSha = refJ && refJ.object && refJ.object.sha;
	if (!parentSha) throw new Error('讀取 main 參照格式異常');
	const cR = await req('/commits/' + parentSha, {});
	if (!cR.ok) throw new Error(`讀取 HEAD commit 失敗: HTTP ${cR.status}`);
	const cJ = await cR.json();
	const baseTree = cJ && cJ.tree && cJ.tree.sha;
	if (!baseTree) throw new Error('讀取 base tree 失敗');
	// 2. 建立 blob
	const treeEntries = [];
	for (const f of files) {
		const br = await req('/blobs', { method: 'POST', body: JSON.stringify({ content: toB64(f.content), encoding: 'base64' }) });
		if (!br.ok) throw new Error(`blob 建立失敗（${f.path}）: HTTP ${br.status}`);
		const bj = await br.json();
		treeEntries.push({ path: f.path, mode: '100644', type: 'blob', sha: bj.sha });
	}
	// 3. 建立 tree → commit → 更新 main
	const tr = await req('/trees', { method: 'POST', body: JSON.stringify({ base_tree: baseTree, tree: treeEntries }) });
	if (!tr.ok) throw new Error(`tree 建立失敗: HTTP ${tr.status} ${((await tr.text()) || '').slice(0, 120)}`);
	const trJ = await tr.json();
	const cr = await req('/commits', { method: 'POST', body: JSON.stringify({ message, tree: trJ.sha, parents: [parentSha] }) });
	if (!cr.ok) throw new Error(`commit 建立失敗: HTTP ${cr.status}`);
	const cj = await cr.json();
	const pr = await req('/refs/heads/main', { method: 'PATCH', body: JSON.stringify({ sha: cj.sha, force: false }) });
	if (pr.status === 422) throw new Error('main 在儲存期間被異動，已中止（不會覆蓋他人變更）');
	if (!pr.ok) throw new Error(`分支更新失敗: HTTP ${pr.status}`);
	return cj.sha;
}

// 列出不含對應文章/服務的靜態頁（文章刪除 / 發佈日期改變）；回傳需刪除路徑，由呼叫端一併處理
async function gcListStaleStatic(pat, posts, services) {
	const stale = [];
	try {
		const validPosts = new Set((posts || []).map(p => String(getCombinedId(p)) + '.html'));
		const dir = await ghListDir(pat, JSON_REPO, 'ghoststory/article');
		for (const f of dir) {
			if (!/^\d+_\d{14}\.html$/.test(f.name)) continue;
			if (!validPosts.has(f.name)) stale.push(`ghoststory/article/${f.name}`);
		}
	} catch (e) { console.warn('GC 文章靜態頁掃描失敗:', e); }
	try {
		const published = new Set((services || []).map(s => String(s['ID'] ?? s['標題'] ?? '') + '.html'));
		for (const dir of ['services/compendium', 'services/ability', 'services/vision']) {
			const files = await ghListDir(pat, JSON_REPO, dir);
			for (const f of files) {
				if (!/^(Ability|Vision|Compendium)_\d{3}\.html$/.test(f.name)) continue;
				if (!published.has(f.name)) stale.push(`${dir}/${f.name}`);
			}
		}
	} catch (e) { console.warn('GC 服務靜態頁掃描失敗:', e); }
	return stale;
}

// 產生靜態頁差異清單（不提交）；forceAll=true 時全部重產（仍跳過內容一致的檔案）
async function buildStaticPagesToSync(pat, posts, services, changePostIds, changeSvcIds, forceAll) {
	const toWrite = [];
	let skipped = 0;
	for (const p of (posts || [])) {
		const pid = String(p['PostID'] ?? '');
		if (!forceAll && !changePostIds.has(pid)) continue;
		const html = buildArticleHtml(p, posts);
		if (!html) continue;
		const path = `ghoststory/article/${getCombinedId(p)}.html`;
		try {
			const r = await ghDiffRemote(pat, JSON_REPO, path, html);
			if (r === 'same') { skipped++; continue; }
		} catch (e) { console.warn('比對遠端靜態頁失敗，視為需要寫入:', e); }
		toWrite.push({ path, content: html, message: `Sync static article ${pid}` });
	}
	for (const s of (services || [])) {
		const sid = String(s['ID'] ?? s['標題'] ?? '');
		if (!sid) continue;
		if (!forceAll && !changeSvcIds.has(sid)) continue;
		const html = buildCompendiumHtml(s);
		if (!html) continue;
		const detailPath = serviceDetailPath(sid);
		try {
			const r = await ghDiffRemote(pat, JSON_REPO, detailPath, html);
			if (r === 'same') { skipped++; continue; }
		} catch (e) { console.warn('比對遠端靜態頁失敗，視為需要寫入:', e); }
		toWrite.push({ path: detailPath, content: html, message: `Sync static service ${sid}` });
	}
	return { toWrite, skipped };
}

// 單獨刪除不存在的靜態頁（GC）；批次提交成功後才呼叫
async function gcDeleteStale(pat, posts, services) {
	let deleted = 0;
	const stale = await gcListStaleStatic(pat, posts, services);
	for (const p of stale) {
		try {
			const g = await fetch(`https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/${p}`, { headers: ghHeaders(pat) });
			if (g.ok) { const j = await g.json(); await ghDeleteFile(pat, JSON_REPO, p, j.sha, `GC stale static page ${p}`); deleted++; }
		} catch (e3) { console.warn('GC 逐檔刪除失敗:', p, e3); }
	}
	return deleted;
}

// 只重建有變更的靜態頁（供外部呼叫）；saveAll 內部改為自行組裝成同一個批次
async function syncStaticPages(pat, posts, services, changePostIds, changeSvcIds, forceAll) {
	const { toWrite, skipped } = await buildStaticPagesToSync(pat, posts, services, changePostIds, changeSvcIds, forceAll);
	if (forceAll) {
		try {
			const smXml = buildSitemapXml(posts, services);
			if (smXml && (await ghDiffRemote(pat, JSON_REPO, 'sitemap.xml', smXml)) === 'different') {
				toWrite.push({ path: 'sitemap.xml', content: smXml, message: 'Sync sitemap.xml' });
			}
			const smHtml = buildSitemapHtml(posts, services);
			if (smHtml && (await ghDiffRemote(pat, JSON_REPO, 'sitemap.html', smHtml)) === 'different') {
				toWrite.push({ path: 'sitemap.html', content: smHtml, message: 'Sync sitemap.html' });
			}
		} catch (e) { console.warn('重產靜態頁同步 sitemap 失敗:', e); }
	}
	let commit = null;
	if (toWrite.length > 0) {
		commit = await ghBatchCommit(pat, toWrite, `Sync static pages（${toWrite.length} 個）`);
	}
	const deleted = await gcDeleteStale(pat, posts, services);
	return { written: toWrite.length, skipped, deleted, commit };
}

// 驗證 saveAll 寫回的 JSON 是否合理（避免把壞掉的 JSON 推上去）
function validateJsonArray(arr, path) {
	if (!Array.isArray(arr)) return [`${path} 內容不是陣列`];
	const errs = [];
	const ids = new Set();
	for (let i = 0; i < arr.length; i++) {
		const item = arr[i];
		if (!item || typeof item !== 'object') { errs.push(`第 ${i + 1} 筆不是物件`); continue; }
		const pid = item['PostID'] ?? item['ID'];
		if (pid !== undefined && pid !== null) {
			const key = String(pid);
			if (ids.has(key)) errs.push(`ID 重複：${key}`);
			ids.add(key);
		}
	}
	return errs;
}

// buildSitemapXml 已移至 /Javascript/sitemap.js 共用

// 暫存記帳的操作套用到新抓的陣列（儲存時一次結算）
function matchItem(p, m) {
	if (!m) return false;
	if (m.PostID !== undefined) return String(p['PostID']) === String(m.PostID);
	if (m.ID !== undefined) return p['ID'] === m.ID;
	if (m.keyTitle !== undefined) return p['標題'] === m.keyTitle;
	return false;
}

function generateSvcId(cat, arr) {
	const prefix = (cat.charCodeAt(0) === 0x8D85) ? 'Compendium' : (cat.charCodeAt(0) === 0x8996) ? 'Vision' : 'Ability';
	let max = 0;
	for (const it of (arr || [])) {
		const id = it && it['ID'];
		if (typeof id === 'string' && id.indexOf(prefix + '_') === 0) {
			const n = parseInt(id.slice(prefix.length + 1), 10);
			if (!isNaN(n) && n > max) max = n;
		}
	}
	return prefix + '_' + String(max + 1).padStart(3, '0');
}

function applyOps(arr, ops) {
	let out = [...arr];
	for (const o of ops) {
		if (o.type === 'append') {
			const maxId = out.reduce((m, p) => Math.max(m, Number(p.PostID) || 0), 0);
			const e = { ...o.entry };
			if (e.PostID === undefined && out.some(p => p.PostID !== undefined)) e.PostID = maxId + 1;
			// 服務條目：插入到同分類的最後一筆之後，避免 JSON 檔順序錯亂
			if (e['分類'] !== undefined) {
				let lastIdx = -1;
				for (let i = 0; i < out.length; i++) {
					if (out[i] && out[i]['分類'] === e['分類']) lastIdx = i;
				}
				if (lastIdx >= 0) out.splice(lastIdx + 1, 0, e);
				else out.push(e);
			} else {
				out.push(e);
			}
		} else if (o.type === 'update') {
			out = out.map(p => matchItem(p, o.match) ? { ...p, ...o.fields } : p);
		} else if (o.type === 'delete') {
			out = out.filter(p => !matchItem(p, o.match));
		} else if (o.type === 'move') {
			const from = out.findIndex(p => matchItem(p, o.match));
			const to = from + o.dir;
			if (from >= 0 && to >= 0 && to < out.length) {
				const [m] = out.splice(from, 1);
				out.splice(to, 0, m);
			}
		} else if (o.type === 'pin') {
			out = out.map(p => matchItem(p, o.match) ? { ...p, '置頂': o.to } : p);
		}
	}
	return out;
}

// 儲存：各檔一次寫入＋版本戳＋操作紀錄一次結算
// save all
async function saveAll() {
	if (!pendingOps.length) return;
	setStatus('⏳ 儲存中...', 'blue');
	try {
		const pat = await ensurePat();
		const files = [...new Set(pendingOps.map(o => o.file))];
		// 1. 先依待辦操作轉換出新的 JSON（不寫入）
		const prepared = {};
		for (const file of files) {
			const path = file === 'posts' ? jsonPostsPath : jsonSvcPath;
			prepared[file] = {
				path,
				ops: pendingOps.filter(o => o.file === file).length,
				next: await ghTransformJson(pat, JSON_REPO, path, (arr) => applyOps(arr, pendingOps.filter(o => o.file === file)))
			};
		}
		const postsNext = prepared['posts'] ? prepared['posts'].next : null;
		const svcNext = prepared['services'] ? prepared['services'].next : null;
		// 2. 依序收集要放進同一批 commit 的檔案（比對遠端，一致就跳過）
		const batchFiles = [];
		for (const file of files) {
			const p = prepared[file];
			const content = JSON.stringify(p.next, null, 1);
			try {
				const d = await ghDiffRemote(pat, JSON_REPO, p.path, content);
				if (d === 'same') continue;
			} catch (e) { /* 比對失敗仍然寫 */ }
			batchFiles.push({ path: p.path, content });
		}
		// 3. sitemap.xml（只放有變更的）
		let sitemapXml = null;
		try {
			const postsForSitemap = postsNext || allPosts || [];
			let servicesForSitemap = svcNext;
			if (!servicesForSitemap && jsonSvcPath) {
				try { servicesForSitemap = await fetchJson('/' + jsonSvcPath); } catch (e) { servicesForSitemap = null; }
			}
			sitemapXml = buildSitemapXml(postsForSitemap, servicesForSitemap);
			if (sitemapXml) {
				const d = await ghDiffRemote(pat, JSON_REPO, 'sitemap.xml', sitemapXml);
				if (d === 'different') batchFiles.push({ path: 'sitemap.xml', content: sitemapXml });
			}
			const sitemapHtml = buildSitemapHtml(postsForSitemap, servicesForSitemap);
			if (sitemapHtml) {
				const dh = await ghDiffRemote(pat, JSON_REPO, 'sitemap.html', sitemapHtml);
				if (dh === 'different') batchFiles.push({ path: 'sitemap.html', content: sitemapHtml });
			}
		} catch (e) { console.warn('sitemap 更新失敗（不影響本體）:', e); }
		// 4. 靜態頁比對（只放有差異的）
		const postsNow = postsNext || allPosts || [];
		let svcNow = svcNext || allSvcFull || allSvc || [];
		if (!svcNow || svcNow.length === 0) {
			try { svcNow = await fetchJson('/' + jsonSvcPath); } catch (e) { svcNow = allSvcFull || allSvc || []; }
		}
		const changePostIds = new Set();
		const changeSvcIds = new Set();
		for (const o of pendingOps) {
			if (o.file === 'posts' && o.match && o.match.PostID != null) changePostIds.add(String(o.match.PostID));
			if (o.file === 'services' && o.match) {
				if (o.match.ID !== undefined) changeSvcIds.add(String(o.match.ID));
				else if (o.match.keyTitle !== undefined) {
					const found = (svcNow || []).find(s => s && s['標題'] === o.match.keyTitle);
					if (found && found['ID'] !== undefined) changeSvcIds.add(String(found['ID']));
				}
			}
		}
		// append 的 pendingOp 沒有 match，而且 allPosts/allSvc 在 staging 時已樂觀 push（新增項目），
		// 會污染 prev*Ids 的 diff → 補上「載入頁面後新出現的 ID」當 fallback。
		for (const p of (postsNow || [])) if (p && p['PostID'] != null && !loadedPostIds.has(String(p['PostID']))) changePostIds.add(String(p['PostID']));
		for (const s of (svcNow || [])) if (s && s['ID'] != null && !loadedSvcIds.has(String(s['ID']))) changeSvcIds.add(String(s['ID']));
		let staticSummary = 0;
		try {
			const sp = await buildStaticPagesToSync(pat, postsNow, svcNow, changePostIds, changeSvcIds, false);
			staticSummary = sp.toWrite.length;
			for (const f of sp.toWrite) batchFiles.push({ path: f.path, content: f.content });
			if (changePostIds.size || changeSvcIds.size) {
				logOp('靜態頁同步', `${staticSummary} 寫入 / ${sp.skipped} 略過（文章 ${changePostIds.size} 篇、服務 ${changeSvcIds.size} 個）`);
			}
		} catch (e) {
			console.warn('靜態頁比對失敗（不影響本體）:', e);
			try { logOp('靜態頁同步失敗', String((e && e.message) || e)); } catch (e2) {}
		}
		// 新出現的 ID 也要計入已看過（避免下次重覆當作新增項目）
		for (const p of (postsNow || [])) if (p && p['PostID'] != null) loadedPostIds.add(String(p['PostID']));
		for (const s of (svcNow || [])) if (s && s['ID'] != null) loadedSvcIds.add(String(s['ID']));
		// 4.5 若本次有異動 posts，同步輸出輕量版公告檔（前台首頁專用，與 postFB.json 同一 commit）
		if (postsNext) {
			const notices = postsNext.filter(i => String(i['標題'] || '').includes('公告'));
			batchFiles.push({ path: 'Data/notices.json', content: JSON.stringify(notices, null, 1) });
		}
		// 5. 版本戳（只在本次批次有任何內容變更時才寫）
		if (batchFiles.length > 0) {
			try {
				const api = `https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/${VERSION_PATH}`;
				const h = ghHeaders(pat);
				const g = await fetch(api, { headers: h });
				let ver = {};
				if (g.ok) {
					const j = await g.json();
					try { const parsed = JSON.parse(fromB64(j.content)); if (parsed && typeof parsed === 'object') ver = parsed; } catch (e) {}
				}
				if (postsNext) ver['posts'] = { updatedAt: new Date().toISOString(), count: postsNext.length };
				if (svcNext) ver['services'] = { updatedAt: new Date().toISOString(), count: svcNext.length };
				batchFiles.push({ path: VERSION_PATH, content: JSON.stringify(ver, null, 2) + '\n' });
			} catch (e) { console.warn('版本戳寫入失敗（不影響本體）:', e); }
		}
		// 6. 一次 batch commit（失敗就整批不落地，暫存保留可重試）
		let commit = null;
		if (batchFiles.length > 0) {
			const opsSummary = files.map(f => `${f}×${prepared[f].ops}`).join(', ');
			commit = await ghBatchCommit(pat, batchFiles, `Admin save（${opsSummary}，${batchFiles.length} 檔）`);
		}
		// 7. 清除不含發佈內容的舊靜態頁（逐檔刪除）
		const deleted = await gcDeleteStale(pat, postsNow, svcNow);
		// 8. 本地記憶體狀態更新
		if (postsNext) {
			allPosts = postsNext;
			try {
				allNotices = postsNext.filter(i => String(i['標題'] || '').includes('公告'));
				sortPinned(allNotices);
				renderPosts();
				renderNoticesAdmin();
			} catch (e) {}
		}
		if (svcNext) {
			allSvcFull = svcNext;
			try {
				const cat = svcCat;
				allSvc = svcNext.filter(i => String(i['分類'] || '') === cat);
				renderSvcRows();
			} catch (e) {}
		}
		pendingOps = [];
		updateSaveBar();
		if (commit) {
			const shortCommit = String(commit).slice(0, 7);
			const extra = staticSummary > 0 ? `、靜態頁 ${staticSummary} 頁` : '';
			logOp('儲存', `${files.join('+')}（${batchFiles.length} 檔），commit ${shortCommit}${extra}${deleted ? `，刪除 ${deleted} 頁` : ''}`);
			setStatus(`✅ 已儲存（commit ${shortCommit}${extra}），前台約 1~3 分鐘生效`, 'green');
		} else {
			setStatus('✅ 已儲存，內容無變更（無需上傳）', 'green');
		}
	} catch (e) {
		setStatus('❌ 儲存失敗：' + e.message + '（暫存保留，可重試）', 'red');
	}
}

// 全部重產：重建所有文章/彙典靜態頁（比對後只寫入有差異的），並清理舊頁，回報結果
async function rebuildAllStaticPages() {
	setStatus('⏳ 重產靜態頁中（可能需要幾十秒）…', 'blue');
	try {
		const pat = await ensurePat();
		const fullSvc = (jsonSvcPath ? await fetchJson('/' + jsonSvcPath).catch(() => allSvcFull) : allSvcFull) || allSvcFull || allSvc;
		const result = await syncStaticPages(pat, allPosts, fullSvc, new Set(), new Set(), true);
		const commitShort = result.commit ? String(result.commit).slice(0, 7) : '';
		const msg = `✅ 重產完成：寫入 ${result.written} 頁、略過 ${result.skipped} 頁、刪除舊頁 ${result.deleted} 頁${commitShort ? `（commit ${commitShort}）` : ''}`;
		setStatus(msg, 'green');
		logOp('重產靜態頁', `${result.written} 寫入 / ${result.skipped} 略過 / ${result.deleted} 刪除${commitShort ? `，commit ${commitShort}` : ''}`);
	} catch (e) {
		console.warn('重產靜態頁失敗:', e);
		setStatus('❌ 重產靜態頁失敗：' + (e?.message || e), 'red');
	}
}

async function discardAll() {
	pendingOps = [];
	updateSaveBar();
	setStatus('⏳ 已捨棄暫存，重新載入...', 'blue');
	try {
		await loadPosts();
		await loadNotices();
		await loadSvc();
	} catch (e) {}
	setStatus('✅ 已還原', 'green');
	setTimeout(() => setStatus(''), 2000);
}


function deviceLabel() {
	try {
		const ua = navigator.userAgent;
		let os = '其他裝置';
		if (/Android/i.test(ua)) os = 'Android';
		else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
		else if (/Windows/i.test(ua)) os = 'Windows';
		else if (/Macintosh/i.test(ua)) os = 'Mac';
		else if (/Linux/i.test(ua)) os = 'Linux';
		let br = '';
		if (/Edg\//i.test(ua)) br = 'Edge';
		else if (/Chrome\//i.test(ua)) br = 'Chrome';
		else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) br = 'Safari';
		else if (/Firefox\//i.test(ua)) br = 'Firefox';
		else if (/LINE\//i.test(ua)) br = 'LINE內建';
		return `${os}${br ? '·' + br : ''} ${window.innerWidth}x${window.innerHeight}`;
	} catch (e) { return '未知裝置'; }
}

// 將裝置字串標準化為「系統·瀏覽器」（去掉結尾的「 寬x高」）
function normalizeDevice(d) {
	if (!d) return '未知裝置';
	return String(d).replace(/\s+\d+x\d+$/, '').trim();
}

function oplogText(e) {
	if (typeof e === 'string') return e;
	const extra = [e.device, e.location, e.ip].filter(Boolean).join(' · ');
	return `${new Date(e.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })} [${e.user_email || '?'}] ${e.event || ''} ${e.detail || ''}${extra ? ' (' + extra + ')' : ''}`;
}

function monthOf(iso) {
	try {
		const d = new Date(iso);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
	} catch (e) { return ''; }
}

function summarizeCount(items, key) {
	const map = {};
	for (const it of (items || [])) {
		const k = String((it && it[key]) ?? '未知');
		map[k] = (map[k] || 0) + 1;
	}
	const parts = Object.entries(map).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`);
	return `共 ${(items || []).length} 筆` + (parts.length ? '（' + parts.join('、') + '）' : '');
}

function refreshMonthFilter(list, selId) {
	const sel = $(selId);
	if (!sel) return;
	const cur = sel.value;
	const months = [...new Set((list || []).map(item => monthOf(item && item.created_at)).filter(Boolean))].sort((a, b) => b.localeCompare(a));
	sel.innerHTML = '<option value="">全部月份</option>' + months.map(m => `<option value="${esc(m)}"${m === cur ? ' selected' : ''}>${esc(m)}</option>`).join('');
}

// ---------- 表格排序（點標題欄切換） ----------
const tableSorts = {
	post: { key: 'id', dir: 'desc' },
	notice: { key: 'pin', dir: 'desc' },
	svc: { key: 'id', dir: 'desc' },
	oplog: { key: 'time', dir: 'desc' },
	login: { key: 'time', dir: 'desc' }
};

function colGetter(table, key) {
	if (table === 'post') {
		if (key === 'id') return p => Number(p['PostID']) || 0;
		if (key === 'date') return p => postDateVal(p);
		if (key === 'title') return p => String(p['標題'] || '').toLowerCase();
	}
	if (table === 'notice') {
		if (key === 'pin') return p => (p['置頂'] === true ? 1 : 0);
		if (key === 'id') return p => Number(p['PostID']) || 0;
		if (key === 'title') return p => String(p['標題'] || '').toLowerCase();
		if (key === 'content') return p => String(p['貼文內容'] || p['內容'] || '').toLowerCase();
	}
	if (table === 'svc') {
		if (key === 'id') return p => String(p['ID'] ?? '').toLowerCase();
		if (key === 'title') return p => String(p['標題'] || '').toLowerCase();
	}
	if (table === 'oplog') {
		if (key === 'time') return x => new Date(x.created_at).getTime() || 0;
		if (key === 'user') return x => String(x.user_email || '').toLowerCase();
		if (key === 'event') return x => String(x.event || '').toLowerCase();
		if (key === 'detail') return x => String(x.detail || '').toLowerCase();
		if (key === 'loc') return x => String(x.location || x.ip || '').toLowerCase();
		if (key === 'device') return x => String(x.device || '').toLowerCase();
	}
	if (table === 'login') {
		if (key === 'time') return x => new Date(x.created_at).getTime() || 0;
		if (key === 'event') return x => String(x.event_name || '').toLowerCase();
		if (key === 'user') return x => String(x.user_email || '').toLowerCase();
		if (key === 'ip') return x => String(x.ip || '').toLowerCase();
		if (key === 'loc') return x => [x.city, x.region, x.country_name].filter(Boolean).join(' · ').toLowerCase();
		if (key === 'device') return x => {
			const m = (x.user_agent || '').match(/Android|iPhone|iPad|Linux|Windows|Macintosh|Mac/);
			return m ? m[0] : '';
		};
	}
	return null;
}

function toggleTableSort(table, key) {
	const s = tableSorts[table];
	if (!s) return;
	if (s.key === key) {
		s.dir = s.dir === 'asc' ? 'desc' : 'asc';
	} else {
		s.key = key;
		s.dir = 'desc';
	}
	updateSortIndicators(table);
	if (table === 'post') postPage = 1;
	if (table === 'notice') noticePage = 1;
	if (table === 'svc') svcPage = 1;
}

function getSortedRows(rows, table) {
	const s = tableSorts[table];
	if (!s) return rows;
	const g = colGetter(table, s.key);
	if (!g) return rows;
	return [...rows].sort((a, b) => {
		const va = g(a), vb = g(b);
		if (va === vb) return 0;
		const r = va > vb ? 1 : -1;
		return s.dir === 'asc' ? r : -r;
	});
}

function updateSortIndicators(table) {
	const s = tableSorts[table];
	document.querySelectorAll('th.sortable[data-table="' + table + '"]').forEach(th => {
		th.classList.remove('sorted-asc', 'sorted-desc');
		if (!s || th.dataset.sort !== s.key) return;
		th.classList.add(s.dir === 'asc' ? 'sorted-asc' : 'sorted-desc');
	});
}

function bindSortableHeaders() {
	document.querySelectorAll('th.sortable').forEach(th => {
		const table = th.dataset.table;
		const key = th.dataset.sort;
		if (!table || !key) return;
		th.addEventListener('click', () => {
			toggleTableSort(table, key);
			if (table === 'post') renderPosts();
			else if (table === 'notice') renderNoticesAdmin();
			else if (table === 'svc') renderSvcRows();
			else if (table === 'oplog') renderOplog();
			else if (table === 'login') loadLogins();
		});
	});
	['post', 'notice', 'svc', 'oplog', 'login'].forEach(updateSortIndicators);
}

function refreshDevFilter(list) {
	const sel = $('oplogDev');
	if (!sel) return;
	const cur = sel.value;
	const devs = [...new Set((list || []).map(e => normalizeDevice(e && e.device)))];
	sel.innerHTML = '<option value="">全部裝置</option>' + devs.map(d => `<option value="${esc(d).replace(/"/g, '&quot;')}"${d === cur ? ' selected' : ''}>${esc(d)}</option>`).join('');
}

function refreshUserFilter(list) {
	const sel = $('oplogUser');
	if (!sel) return;
	const cur = sel.value;
	const users = [...new Set((list || []).map(e => e && e.user_email).filter(Boolean))];
	sel.innerHTML = '<option value="">全部使用者</option>' + users.map(u => `<option value="${esc(u).replace(/"/g, '&quot;')}"${u === cur ? ' selected' : ''}>${esc(u)}</option>`).join('');
}

async function loadOplogFromDb() {
	try {
		const sb = await getSupabase();
		const { data, error } = await sb.from('admin_action_logs').select('*').order('created_at', { ascending: false }).limit(200);
		if (error) throw error;
		return data || [];
	} catch (e) {
		console.warn('讀取紀錄失敗:', e);
		return [];
	}
}

async function loadLogins() {
	try {
		const sb = await getSupabase();
		const { data, error } = await sb.from('admin_login_events').select('*').order('created_at', { ascending: false }).limit(200);
		if (error) throw error;
		const items = data || [];

		refreshMonthFilter(items, 'loginsMonth');
		const userSel = $('loginsUser');
		const eventSel = $('loginsEvent');
		const userOpts = [...new Set(items.map(item => item.user_email).filter(Boolean))];
		const eventOpts = [...new Set(items.map(item => item.event_name).filter(Boolean))];
		const buildOpts = (sel, values) => {
			if (!sel) return;
			const current = sel.value;
			sel.innerHTML = '<option value="">全部</option>' + values.map(v => `<option value="${esc(v).replace(/"/g, '&quot;')}">${esc(v)}</option>`).join('');
			// 還原原本選項（若該項目仍存在）
			if (values.includes(current)) sel.value = current;
			else sel.value = '';
		};
		buildOpts(userSel, userOpts);
		buildOpts(eventSel, eventOpts);

		const userFilter = ($('loginsUser') && $('loginsUser').value) || '';
		const eventFilter = ($('loginsEvent') && $('loginsEvent').value) || '';
		const monthFilter = ($('loginsMonth') && $('loginsMonth').value) || '';
		const filtered = items.filter(item => {
			if (userFilter && item.user_email !== userFilter) return false;
			if (eventFilter && item.event_name !== eventFilter) return false;
			if (monthFilter && monthOf(item.created_at) !== monthFilter) return false;
			return true;
		});
		const sorted = getSortedRows(filtered, 'login');
		$('loginRows').innerHTML = sorted.map(item => {
			const t = new Date(item.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
			const pos = [item.city, item.region, item.country_name].filter(Boolean).join(' · ');
			const devMatch = (item.user_agent || '').match(/Android|iPhone|iPad|Linux|Windows|Macintosh|Mac/);
			const dev = devMatch ? devMatch[0] : '其他裝置';
			return `<tr><td>${esc(t)}</td><td>${esc(item.event_name || '')}</td><td>${esc(item.user_email || '')}</td><td>${esc(item.ip || '')}</td><td>${esc(pos || '')}</td><td>${esc(dev)}</td></tr>`;
		}).join('') || '<tr><td colspan="6">（空）</td></tr>';

		const summary = $('loginsSummary');
		if (summary) summary.innerText = summarizeCount(sorted, 'event_name');
		updateSortIndicators('login');
	} catch (e) {
		console.warn('讀取登入紀錄失敗:', e);
		$('loginRows').innerHTML = `<tr><td colspan="6">讀取失敗：${esc(e.message || String(e))}</td></tr>`;
		const summary = $('loginsSummary');
		if (summary) summary.innerText = '讀取失敗';
	}
}

async function renderOplog() {
	const list = await loadOplogFromDb();
	refreshDevFilter(list);
	refreshUserFilter(list);
	refreshMonthFilter(list, 'oplogMonth');
	const devFilter = ($('oplogDev') && $('oplogDev').value) || '';
	const userFilter = ($('oplogUser') && $('oplogUser').value) || '';
	const monthFilter = ($('oplogMonth') && $('oplogMonth').value) || '';
	const filtered = list.filter(e => {
		if (devFilter && normalizeDevice(e && e.device) !== devFilter) return false;
		if (userFilter && (e && e.user_email) !== userFilter) return false;
		if (monthFilter && monthOf(e && e.created_at) !== monthFilter) return false;
		return true;
	});
	const sorted = getSortedRows(filtered, 'oplog');
	const tbody = $('oplogRows');
	if (tbody) {
		tbody.innerHTML = sorted.map(e => {
			const t = new Date(e.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
			const loc = [e.location, e.ip].filter(Boolean).join(' · ');
			return `<tr><td>${esc(t)}</td><td>${esc(e.user_email || '')}</td><td>${esc(e.event || '')}</td><td>${esc(e.detail || '')}</td><td>${esc(loc)}</td><td>${esc(e.device || '')}</td></tr>`;
		}).join('') || '<tr><td colspan="6">（空）</td></tr>';
	}
	const summary = $('oplogSummary');
	if (summary) summary.innerText = summarizeCount(sorted, 'event');
	updateSortIndicators('oplog');
}

async function logOp(event, detail) {
	try {
		const sb = await getSupabase();
		const info = await netInfo().catch(() => ({}));
		const entry = {
			created_at: new Date().toISOString(),
			event,
			detail: detail || '',
			device: (typeof deviceLabel === 'function' ? deviceLabel() : '未知裝置'),
			user_email: session?.user?.email || null,
			ip: info.ip || null,
			location: info.loc || null
		};
		const { error } = await sb.from('admin_action_logs').insert([entry]);
		if (error) console.warn('寫入紀錄失敗:', error);
	} catch (e) {
		console.warn('logOp 失敗:', e);
	}
	renderOplog();
}

// ---------- 文章 ----------
async function loadPosts() {
	$('postRows').innerHTML = '<tr><td colspan="5">載入中...</td></tr>';
	try {
		allPosts = await fetchJson('/' + jsonPostsPath);
	} catch (e) {
		try {
			const cached = localStorage.getItem('cached_novel_data');
			allPosts = cached ? JSON.parse(cached) : [];
		} catch (e2) { allPosts = []; }
		setStatus('⚠️ JSON 讀取失敗，顯示本機快取', 'orange');
	}
	loadedPostIds = new Set((allPosts || []).map(p => String((p && p['PostID']) ?? '')));
	updateTitleFilter();
	renderPosts();
}

function updateTitleFilter() {
	const sel = $('postTitleFilter');
	if (!sel) return;
	const cur = sel.value;
	const titles = [...new Set(allPosts.map(p => String(p['標題'] || '')).filter(t => t))].sort();
	sel.innerHTML = '<option value="">📌 所有標題</option>' + titles.map(t => `<option value="${esc(t).replace(/"/g, '&quot;')}"${t === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
}

// getCombinedId 已移至 /Javascript/global.js 共用

function postDateVal(p) {
	const raw = p && p["發佈日期"];
	const d = (typeof raw === 'number') ? new Date((raw - 25569) * 86400 * 1000) : new Date(String(raw).replace(/\//g, '-').replace(' ', 'T'));
	return isNaN(d.getTime()) ? 0 : d.getTime();
}

function renderPosts() {
	const term = ($('postSearch').value || '').toLowerCase();
	const picked = $('postTitleFilter') ? $('postTitleFilter').value : '';
	const list = allPosts.filter(p => {
		const titleOk = !picked || String(p['標題'] || '') === picked;
		const termOk = !term || String(p['標題'] || '').toLowerCase().includes(term) || String(p['貼文內容'] || '').toLowerCase().includes(term);
		return titleOk && termOk;
	});
	const sorted = getSortedRows(list, 'post');
	const PAGE = 10;
	const maxPage = Math.max(1, Math.ceil(sorted.length / PAGE));
	if (postPage > maxPage) postPage = maxPage;
	if (postPage < 1) postPage = 1;
	const page = sorted.slice((postPage - 1) * PAGE, postPage * PAGE);
	const scheduledCount = sorted.filter(p => postDateVal(p) > Date.now()).length;
	$('postCount').innerText = `共 ${sorted.length} 筆（預約 ${scheduledCount} 筆）`;
	$('postPageInfo').innerText = `/${maxPage}`;
	const jump = $('postJump');
	if (jump) {
		let opts = '';
		for (let i = 1; i <= maxPage; i++) opts += `<option value="${i}"${i === postPage ? ' selected' : ''}>${i}</option>`;
		jump.innerHTML = opts;
	}
	$('postRows').innerHTML = page.map((p) => {
		const pid = p['PostID'] ?? '';
		const idx = allPosts.indexOf(p);
		const pinned = p['置頂'] === true;
		const artUrl = `../ghoststory/article/${getCombinedId(p)}.html`;
		const scheduled = postDateVal(p) > Date.now() ? ' ⏳預約' : '';
		const contentPlain = String(p['貼文內容'] || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
		const contentShort = contentPlain.length > 20 ? contentPlain.slice(0, 20) + '…' : contentPlain;
		const contentTitle = esc(contentPlain).replace(/"/g, '&quot;');
		return `<tr><td>${pinned ? '📌' : ''}${esc(pid)}</td><td style="white-space:nowrap;">${esc(p['發佈日期'] || '')}${scheduled}</td>
			<td class="title">${esc(p['標題'] || '(無標題)')}</td>
			<td><div class="clamp2" title="${contentTitle}">${esc(contentShort)}</div></td>
			<td style="white-space:nowrap;">
				<button class="rowbtn" data-act="pin" data-i="${idx}">${pinned ? '取消置頂' : '置頂'}</button>
				<a class="rowbtn" style="text-decoration:none;" href="${artUrl}" target="_blank">👁查看</a>
				<button class="rowbtn" data-sact="copy" data-url="${artUrl}">複製網址</button>
				<button class="rowbtn" data-act="preview" data-i="${idx}">預覽</button>
				<button class="rowbtn" data-act="edit" data-i="${idx}">編輯</button>
				<button class="rowbtn" data-act="del" data-i="${idx}">刪除</button>
			</td></tr>`;
	}).join('') || '<tr><td colspan="5">無資料</td></tr>';
	updateSortIndicators('post');
}

// ---------- 公告（獨立頁籤＋置頂） ----------
function sortPinned(arr) {
	arr.sort((a, b) => {
		const pin = ((b['置頂'] === true) - (a['置頂'] === true));
		if (pin !== 0) return pin;
		return postDateVal(b) - postDateVal(a);
	});
}

async function loadNotices() {
	$('noticeRows').innerHTML = '<tr><td colspan="5">載入中...</td></tr>';
	try {
		const d = await fetchJson('/' + jsonPostsPath);
		allNotices = d.filter(i => String(i['標題'] || '').includes('公告'));
		sortPinned(allNotices);
	} catch (e) {
		allNotices = [];
		setStatus('⚠️ 公告讀取失敗：' + e.message, 'orange');
	}
	renderNoticesAdmin();
}

function renderNoticesAdmin() {
	const term = ($('noticeSearch') && $('noticeSearch').value || '').toLowerCase();
	const list = allNotices.filter(i => {
		if (!term) return true;
		const t = String(i['標題'] || '').toLowerCase();
		const c = String(i['貼文內容'] || i['內容'] || '').toLowerCase();
		return t.includes(term) || c.includes(term);
	});
	const sorted = getSortedRows(list, 'notice');
	const maxPage = Math.max(1, Math.ceil(sorted.length / ADMIN_PAGE));
	if (noticePage > maxPage) noticePage = maxPage;
	if (noticePage < 1) noticePage = 1;
	const page = sorted.slice((noticePage - 1) * ADMIN_PAGE, noticePage * ADMIN_PAGE);
	$('noticeCount').innerText = `共 ${sorted.length} 筆`;
	$('noticePageInfo').innerText = `/${maxPage}`;
	const jump = $('noticeJump');
	if (jump) {
		let opts = '';
		for (let i = 1; i <= maxPage; i++) opts += `<option value="${i}"${i === noticePage ? ' selected' : ''}>${i}</option>`;
		jump.innerHTML = opts;
	}
	$('noticeRows').innerHTML = page.map((it) => {
		const idx = allNotices.indexOf(it);
		const pinned = it['置頂'] === true;
		const body = String(it['貼文內容'] || it['內容'] || '');
		const isLong = body.length > 60;
		const short = isLong ? body.substring(0, 60) + '...' : body;
		return `<tr><td style="white-space:nowrap;">
				<button class="rowbtn" data-nact="pin" data-i="${idx}">${pinned ? '取消置頂' : '📌置頂'}</button>
			</td><td>${esc(it['PostID'] ?? '')}</td>
			<td class="title">${esc(it['標題'] || '')}</td>
			<td class="title cell-text" style="max-width:280px; min-width:150px; white-space:pre-wrap;" data-i="${idx}">${esc(short)}</td>
			<td style="white-space:nowrap;">
				<button class="rowbtn" data-nact="preview" data-i="${idx}">預覽</button>
				<button class="rowbtn" data-nact="edit" data-i="${idx}">編輯</button>
				<button class="rowbtn" data-nact="del" data-i="${idx}">刪除</button>
			</td></tr>`;
	}).join('') || '<tr><td colspan="5">無資料</td></tr>';
	updateSortIndicators('notice');
}

async function togglePostPin(idx) {
	const it = allPosts[idx];
	if (!it) return;
	const to = !(it['置頂'] === true);
	it['置頂'] = to;
	renderPosts();
	stage('posts', { type: 'pin', match: { PostID: it['PostID'] }, to });
	logOp(to ? '置頂文章' : '取消置頂', `${it['PostID']}`);
	setStatus('已暫存，按上方儲存才寫入', 'orange');
}

async function togglePin(idx, btn) {
	const it = allNotices[idx];
	const to = !(it['置頂'] === true);
	it['置頂'] = to;
	sortPinned(allNotices);
	renderNoticesAdmin();
	stage('posts', { type: 'pin', match: { PostID: it['PostID'] }, to });
	logOp(to ? '置頂公告' : '取消置頂', `${it['PostID']}`);
	setStatus('已暫存，按右上儲存才寫入', 'orange');
}

function openNoticeEditor(idx) {
	const src = allNotices[idx];
	editing = { kind: 'notice', idx };
	$('modalTitle').innerText = `編輯公告（${src['PostID'] ?? ''}）`;
	$('modalFields').innerHTML = [['標題', 'text'], ['發佈日期', 'text'], ['貼文內容', 'textarea'], ['圖片網址', 'text']].map(([k, t]) => {
		const v = src[k] ?? '';
		if (k === '圖片網址') {
			return `<label>${k}</label><input data-k="${k}" value="${esc(String(v)).replace(/"/g, '&quot;')}" placeholder="圖片路徑或網址（例如 pic/xxx.jpg）"><button type="button" class="rowbtn" style="margin-top:6px;" onclick="uploadNoticeImage(this)">📤 上傳圖片</button>`;
		}
		return `<label>${k}</label>` + (t === 'textarea'
			? `<textarea data-k="${k}">${esc(v)}</textarea>`
			: `<input data-k="${k}" value="${esc(String(v)).replace(/"/g, '&quot;')}">`);
	}).join('');
	$('previewBox').style.display = 'none';
	$('modal').classList.add('open');
	setModalMode(false);
}

function openNoticeCreator() {
	editing = { kind: 'notice', idx: -1 };
	$('modalTitle').innerText = '新增公告';
	const now = new Date();
	const pad = (n) => String(n).padStart(2, '0');
	const nowStr = `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
	$('modalFields').innerHTML = [['標題', 'text', '【公告】'], ['發佈日期', 'text', nowStr], ['貼文內容', 'textarea', ''], ['圖片網址', 'text', '']].map(([k, t, v]) => {
		if (k === '圖片網址') {
			return `<label>${k}</label><input data-k="${k}" value="" placeholder="圖片路徑或網址（例如 pic/xxx.jpg）"><button type="button" class="rowbtn" style="margin-top:6px;" onclick="uploadNoticeImage(this)">📤 上傳圖片</button>`;
		}
		return `<label>${k}</label>` + (t === 'textarea'
			? `<textarea data-k="${k}">${esc(v)}</textarea>`
			: `<input data-k="${k}" value="${esc(String(v)).replace(/"/g, '&quot;')}">`);
	}).join('');
	$('previewBox').style.display = 'none';
	$('modal').classList.add('open');
	setModalMode(false);
}

function openSvcCreator() {
	editing = { kind: 'svc', idx: -1 };
	const cat = svcCat;
	$('modalTitle').innerText = `新增${cat}`;
	$('modalFields').innerHTML = `<label>分類（固定為目前頁籤）</label><input value="${esc(cat)}" disabled>`
		+ fieldDefs('svc')
			.filter(([k]) => !(cat === '專業服務' && k === '連結'))
			.map(([k, t]) => {
				let input = '';
				if (t === 'textarea') {
					input = `<textarea data-k="${k}"></textarea>`;
				} else if (k === '發佈日期') {
					input = `<input type="datetime-local" data-k="${k}" value="">`;
				} else {
					input = `<input data-k="${k}" value="">`;
				}
				let hint = '';
				if (k === '連結') {
					input = `<input data-k="${k}" value="" placeholder="文章網址或圖片路徑（例如 ghoststory/pic/xxx.jpg）">
<button type="button" class="rowbtn" style="margin-top:6px;" onclick="uploadSvcImage(this)">📤 上傳圖片</button>`;
					hint = `<div style="font-size:12px;color:#8b7355;margin:2px 0 6px;">多個連結請換行或逗號分隔，一行一個也可以</div>`;
				} else if (k === '發佈日期') {
					hint = `<div style="font-size:12px;color:#8b7355;margin-top:4px;">* 選擇未來時間，將延後發佈。</div>`;
				}
				return `<label>${k}</label>` + input + hint;
			}).join('');
	$('previewBox').style.display = 'none';
	$('modal').classList.add('open');
	setModalMode(false);
	const dateInput = document.querySelector('#modalFields input[data-k="發佈日期"]');
	if (dateInput && !dateInput.value) {
		const now = new Date();
		const pad = (n) => String(n).padStart(2, '0');
		dateInput.value = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
	}
}
	
// ---------- 服務內容 ----------
async function loadSvc() {
	$('svcRows').innerHTML = '<tr><td colspan="3">載入中...</td></tr>';
	const cat = svcCat;
	try {
		if (cat === '公告') {
			const d = await fetchJson('/' + jsonPostsPath);
			allSvc = d.filter(i => String(i['標題'] || '').includes('公告'));
		} else {
			if (!jsonSvcPath) throw new Error('INI 缺少 JsonService');
			const d = await fetchJson('/' + jsonSvcPath);
			allSvcFull = d.slice();
			loadedSvcIds = new Set((d || []).map(i => String((i && i['ID']) ?? '')));
			allSvc = d.filter(i => String(i['分類'] || '') === cat);
		}
	} catch (e) {
		allSvc = [];
		setStatus('⚠️ 服務 JSON 讀取失敗：' + e.message, 'orange');
	}
	renderSvcRows();
}

function renderSvcRows() {
	const term = ($('svcSearch') && $('svcSearch').value || '').toLowerCase();
	const list = allSvc.filter(i => {
		if (!term) return true;
		const t = String(i['標題'] || '').toLowerCase();
		const c = String(i['貼文內容'] || i['內容'] || '').toLowerCase();
		return t.includes(term) || c.includes(term);
	});
	const sorted = getSortedRows(list, 'svc');
	const maxPage = Math.max(1, Math.ceil(sorted.length / ADMIN_PAGE));
	if (svcPage > maxPage) svcPage = maxPage;
	if (svcPage < 1) svcPage = 1;
	const page = sorted.slice((svcPage - 1) * ADMIN_PAGE, svcPage * ADMIN_PAGE);
	$('svcCount').innerText = `共 ${sorted.length} 筆`;
	$('svcPageInfo').innerText = `/${maxPage}`;
	const jump = $('svcJump');
	if (jump) {
		let opts = '';
		for (let i = 1; i <= maxPage; i++) opts += `<option value="${i}"${i === svcPage ? ' selected' : ''}>${i}</option>`;
		jump.innerHTML = opts;
	}
	$('svcRows').innerHTML = page.map((it) => {
		const idx = allSvc.indexOf(it);
		const cat = svcCat;
		let lookhtml = '';
		if (['專業服務', '視覺紀錄', '超自然現象彙典'].includes(cat)) {
			const artUrl = `../${serviceDetailPath(String(it['ID'] ?? idx + 1))}`;
			lookhtml = `
				<a class="rowbtn" style="text-decoration:none;" href="${artUrl}" target="_blank">👁查看</a>
				<button class="rowbtn" data-sact="copy" data-url="${artUrl}">複製網址</button>
			`;
		}
		const svcDateRaw = it['發佈日期'];
		const svcDate = (typeof svcDateRaw === 'number') ? new Date((svcDateRaw - 25569) * 86400 * 1000) : new Date(String(svcDateRaw || '').replace(/\\/g, '-').replace(/\//g, '-').replace(' ', 'T'));
		const svcScheduled = (!isNaN(svcDate.getTime()) && svcDate.getTime() > Date.now()) ? ' ⏳預約' : '';
		return '<tr><td>' + esc(it['ID'] ?? idx + 1) + '</td>'
		+ '<td class="title">' + esc(it['標題'] || '') + svcScheduled + '</td>'
		+ '<td style="white-space:nowrap;">'
		+ '<button class="rowbtn" data-sact="up" data-i="' + idx + '">↑</button>'
		+ '<button class="rowbtn" data-sact="down" data-i="' + idx + '">↓</button>'
		+ lookhtml
		+ '<button class="rowbtn" data-sact="preview" data-i="' + idx + '">預覽</button>'
		+ '<button class="rowbtn" data-sact="edit" data-i="' + idx + '">編輯</button>'
		+ '<button class="rowbtn" data-sact="del" data-i="' + idx + '">刪除</button>'
		+ '</td></tr>';
	}).join('') || '<tr><td colspan="3">無資料</td></tr>';
	updateSortIndicators('svc');
}

// ---------- 編輯 Modal ----------
function fieldDefs(kind) {
	if (kind === 'post') return [
		['標題', 'text'], ['發佈日期', 'text'], ['貼文內容', 'textarea'], ['圖片網址', 'text']
	];
	return [['標題', 'text'], ['發佈日期', 'text'], ['貼文內容', 'textarea'], ['連結', 'text']];
}

function openEditor(kind, idx) {
	const src = kind === 'post' ? allPosts[idx] : allSvc[idx];
	editing = { kind, idx };
	const hideLink = kind === 'svc' && src['分類'] === '專業服務';
	$('modalTitle').innerText = (kind === 'post' ? '編輯文章' : '編輯內容') + `（${src['PostID'] ?? src['ID'] ?? src['標題']}）`;
	$('modalFields').innerHTML = fieldDefs(kind)
		.filter(([k]) => !(hideLink && k === '連結'))
		.map(([k, t]) => {
			const v = src[k] ?? src['內容'] ?? '';
			let input = '';
			let hint = '';
			if (t === 'textarea') {
				input = `<textarea data-k="${k}">${esc(v)}</textarea>`;
			} else if (k === '發佈日期') {
				let dateVal = String(v || '');
				if (dateVal && dateVal.includes('/')) {
					// YYYY/MM/DD HH:MM:SS -> YYYY-MM-DDTHH:MM
					const m = dateVal.match(/^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})/);
					if (m) {
						dateVal = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
					}
				}
				input = `<input type="datetime-local" data-k="${k}" value="${esc(dateVal)}">`;
				hint = `<div style="font-size:12px;color:#8b7355;margin-top:4px;">* 選擇未來時間，將延後發佈。</div>`;
			} else if (k === '連結') {
				const v = src[k] ?? '';
				input = `<input data-k="${k}" value="${esc(String(v)).replace(/"/g, '&quot;')}" placeholder="文章網址或圖片路徑（例如 ghoststory/pic/xxx.jpg）">
<button type="button" class="rowbtn" style="margin-top:6px;" onclick="uploadSvcImage(this)">📤 上傳圖片</button>`;
				hint = `<div style="font-size:12px;color:#8b7355;margin:2px 0 6px;">多個連結請換行或逗號分隔，一行一個也可以</div>`;
			} else {
				input = `<input data-k="${k}" value="${esc(String(v)).replace(/"/g, '&quot;')}">`;
			}
			return `<label>${k}</label>` + input + hint;
		}).join('');
	$('previewBox').style.display = 'none';
	$('modal').classList.add('open');
	setModalMode(false);
}

function setModalMode(preview) {
	$('modalFields').style.display = preview ? 'none' : '';
	$('modalSave').style.display = preview ? 'none' : '';
	$('modalPreview').style.display = preview ? 'none' : '';
}

function previewOnly(kind, idx) {
	if (kind === 'post') openEditor('post', idx);
	else if (kind === 'notice') openNoticeEditor(idx);
	else openEditor('svc', idx);
	$('modalTitle').innerText = '預覽（唯讀）';
	setModalMode(true);
	showPreview();
}

function copyUrlToClipboard(relativeUrl) {
	if (!relativeUrl) return;
	const absoluteUrl = new URL(relativeUrl, window.location.href).href;
	navigator.clipboard.writeText(absoluteUrl).then(() => {
		setStatus(`✅ 已複製：\n${absoluteUrl}`, 'green');
		setTimeout(() => { setStatus('', ''); }, 3000);
	}).catch(() => {
		setStatus('❌ 複製失敗', 'red');
		setTimeout(() => { setStatus('', ''); }, 3000);
	});
}

function nowDateStr() {
	const d = new Date();
	const pad = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function collectFields() {
	const out = {};
	$('modalFields').querySelectorAll('[data-k]').forEach(el => { out[el.dataset.k] = el.value; });
	// 新增時發佈日期若未填，自動帶入現在時間（否則靜態頁排序／預約發佈判斷會落後）
	if (editing && editing.idx === -1 && !String(out['發佈日期'] || '').trim()) out['發佈日期'] = nowDateStr();
	return out;
}

function showPreview() {
	const f = collectFields();
	const rawImg = (f['圖片網址'] || '').trim();
	const imgList = rawImg ? rawImg.split(/\r?\n|\|/).map(s => s.trim()).filter(Boolean) : [];
	const imgs = imgList.map(s => {
		const src = s.startsWith('http') ? s : `https://spiritref.github.io/ghoststory/${s}`;
		return `<img src="${esc(src)}" style="max-width:100%;margin-top:8px;" onerror="this.style.display='none'">`;
	}).join('');
	$('previewBox').innerHTML = `<h3 style="margin:0 0 8px;">${esc(f['標題'] || '')}</h3><div>${esc(f['貼文內容'] || '').replace(/\n/g, '<br>')}</div>${imgs}`;
	$('previewBox').style.display = 'block';
}

async function saveEdit() {
	if (!editing) return;
	const f = collectFields();
	try {
		if (editing.kind === 'post') {
			const pid = allPosts[editing.idx]['PostID'];
			allPosts[editing.idx] = { ...allPosts[editing.idx], ...f };
			renderPosts();
			stage('posts', { type: 'update', match: { PostID: pid }, fields: f });
			logOp('編輯文章', `${pid} ${f['標題'] || ''}`);
			setStatus('已暫存，按上方儲存才寫入', 'orange');
		} else if (editing.kind === 'notice') {
			const picVal = (f['圖片網址'] || '').trim() || null;
			if (editing.idx === -1) {
				const entry = { "發佈日期": f['發佈日期'] || '', "標題": f['標題'] || '', "貼文內容": f['貼文內容'] || '', "圖片網址": picVal };
				stage('posts', { type: 'append', entry });
				logOp('新增公告', `${f['標題'] || ''}`);
				allNotices.push(entry);
				sortPinned(allNotices);
				renderNoticesAdmin();
				setStatus('已暫存，按上方儲存才寫入', 'orange');
			} else {
				const pid = allNotices[editing.idx]['PostID'];
				const updatedFields = { ...f, "圖片網址": picVal };
				allNotices[editing.idx] = { ...allNotices[editing.idx], ...updatedFields };
				sortPinned(allNotices);
				renderNoticesAdmin();
				stage('posts', { type: 'update', match: { PostID: pid }, fields: updatedFields });
				logOp('編輯公告', `${pid} ${f['標題'] || ''}`);
				setStatus('已暫存，按上方儲存才寫入', 'orange');
			}
		} else {
			const cat = svcCat;
			if (editing.idx === -1) {
				const entry = { "分類": cat, "標題": f["標題"] || "", "貼文內容": f["貼文內容"] || "", "連結": f["連結"] || "", "ID": generateSvcId(cat, allSvc) };
				stage('services', { type: 'append', entry });
				logOp('新增服務內容', `${cat} ${f['標題'] || ''}`);
				allSvc.push(entry);
				renderSvcRows();
				setStatus('已暫存，按上方儲存才寫入', 'orange');
			} else {
			const src = allSvc[editing.idx];
			const useId = src['ID'] !== undefined;
			const match = useId ? { ID: src['ID'] } : { keyTitle: src['標題'] };
			allSvc[editing.idx] = { ...allSvc[editing.idx], ...f };
			renderSvcRows();
			stage(cat === '公告' ? 'posts' : 'services', { type: 'update', match, fields: f });
			logOp('編輯服務內容', `${cat} ${f['標題'] || ''}`);
			setStatus('已暫存，按上方儲存才寫入', 'orange');
			}
		}
		$('modal').classList.remove('open');
		editing = null;
	} catch (e) {
		setStatus('❌ 暫存失敗：' + e.message, 'red');
	}
}

async function delNotice(idx, btn) {
	if (!btn.dataset.armed) {
		btn.dataset.armed = '1';
		btn.classList.add('confirm');
		btn.innerText = '確認刪除？';
		setTimeout(() => { btn.dataset.armed = ''; btn.classList.remove('confirm'); btn.innerText = '刪除'; }, 5000);
		return;
	}
	setStatus('⏳ 刪除中...', 'blue');
	try {
		const pid = allNotices[idx]['PostID'];
		allNotices.splice(idx, 1);
		renderNoticesAdmin();
		stage('posts', { type: 'delete', match: { PostID: pid } });
		logOp('刪除公告', `${pid}`);
		setStatus('已暫存，按上方儲存才寫入', 'orange');
	} catch (e) { setStatus('❌ 刪除失敗：' + e.message, 'red'); }
}

async function moveSvc(idx, dir) {
	const it = allSvc[idx];
	const ni = idx + dir;
	if (ni < 0 || ni >= allSvc.length) return;
	const useId = it['ID'] !== undefined;
	const [m] = allSvc.splice(idx, 1);
	allSvc.splice(ni, 0, m);
	renderSvcRows();
	stage('services', { type: 'move', match: useId ? { ID: it['ID'] } : { keyTitle: it['標題'] }, dir });
	logOp('移動服務順序', `${it['標題'] || ''} ${dir < 0 ? '上移' : '下移'}`);
	setStatus('已暫存，按上方儲存才寫入', 'orange');
}

async function delItem(kind, idx, btn) {
	if (btn.dataset.armed) {
		try {
			if (kind === 'post') {
				const pid = allPosts[idx]['PostID'];
				allPosts.splice(idx, 1);
				renderPosts();
				stage('posts', { type: 'delete', match: { PostID: pid } });
				logOp('刪除文章', `${pid}`);
				setStatus('已暫存，按上方儲存才寫入', 'orange');
			} else {
				const cat = svcCat;
				const it = allSvc[idx];
				const useId = it['ID'] !== undefined;
				allSvc.splice(idx, 1);
				renderSvcRows();
				stage(cat === '公告' ? 'posts' : 'services', { type: 'delete', match: useId ? { ID: it['ID'] } : { keyTitle: it['標題'] } });
				logOp('刪除服務內容', `${cat} ${it['標題'] || ''}`);
				setStatus('已暫存，按上方儲存才寫入', 'orange');
			}
		} catch (e) { setStatus('❌ 刪除失敗：' + e.message, 'red'); }
		return;
	}
	btn.dataset.armed = '1';
	btn.classList.add('confirm');
	btn.innerText = '確認刪除？';
	setTimeout(() => { btn.dataset.armed = ''; btn.classList.remove('confirm'); btn.innerText = '刪除'; }, 5000);
}

// ---------- 圖片 ----------
async function loadImages() {
	$('imgGrid').innerText = '載入中...';
	try {
		const pat = finalToken || '';
		const h = pat ? { Authorization: `token ${pat}` } : {};
		const r = await fetch(`https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/${GHOST_REPO}/pic`, { headers: h });
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		const files = (await r.json()).filter(f => f.type === 'file');
		$('imgGrid').innerHTML = files.map(f => `<div class="imgcell">
			<img src="${f.download_url}" loading="lazy" onerror="this.style.display='none'">
			<div>${esc(f.name)}</div>
			<div>${(f.size / 1024).toFixed(0)} KB</div>
			<button class="rowbtn" data-copy="pic/${esc(f.name)}">複製路徑</button>
			<button class="rowbtn" data-del="${esc(f.path)}" data-sha="${f.sha}">刪除</button>
		</div>`).join('') || '（空）';
	} catch (e) {
		$('imgGrid').innerText = '讀取失敗：' + e.message;
	}
}

// ---------- 系統狀態 ----------
async function healthCheck() {
	const rows = [];
	const t0 = Date.now();
	try {
		const d = await fetchJson('/' + jsonPostsPath);
		rows.push(['文章 JSON', `<span class="health-ok">正常</span>`, `${Array.isArray(d) ? d.length : '?'} 筆，${Date.now() - t0}ms`]);
	} catch (e) { rows.push(['文章 JSON', `<span class="health-bad">異常</span>`, esc(e.message)]); }
	const t1 = Date.now();
	try {
		const d = await fetchJson('/' + (jsonSvcPath || 'Data/Services.json'));
		rows.push(['服務 JSON', `<span class="health-ok">正常</span>`, `${Array.isArray(d) ? d.length : '?'} 筆，${Date.now() - t1}ms`]);
	} catch (e) { rows.push(['服務 JSON', `<span class="health-bad">異常</span>`, esc(e.message)]); }
	try {
		const pat = finalToken || '';
		const h = pat ? { Authorization: `token ${pat}` } : {};
		const r = await fetch('https://api.github.com/rate_limit', { headers: h });
		const j = await r.json();
		rows.push(['GitHub API', `<span class="health-ok">正常</span>`, `剩餘 ${j.resources.core.remaining}/${j.resources.core.limit}`]);
	} catch (e) { rows.push(['GitHub API', `<span class="health-bad">異常</span>`, esc(e.message)]); }
	try {
		const pat = finalToken || await getToken().catch(() => '');
		if (!pat) throw new Error('尚未取得 token（請先輸入管理密碼並操作一次）');
		const r = await fetch('https://api.github.com/user', { headers: { Authorization: `token ${pat}` } });
		if (!r.ok) throw new Error(`HTTP ${r.status}（token 無效或過期）`);
		const u = await r.json();
		rows.push(['Token 有效性', `<span class="health-ok">有效</span>`, esc(u.login || '')]);
	} catch (e) { rows.push(['Token 有效性', `<span class="health-bad">異常</span>`, esc(e.message)]); }
	$('healthRows').innerHTML = rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('');
}

// 重建版本戳（用現有 JSON 重新計算）
// rebuild version
async function rebuildVersion() {
	setStatus('⏳ 重建版本戳...', 'blue');
	try {
		const pat = await ensurePat();
		const posts = await fetchJson('/' + jsonPostsPath).catch(() => []);
		const svcs = jsonSvcPath ? await fetchJson('/' + jsonSvcPath).catch(() => []) : [];
		const api = `https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/${VERSION_PATH}`;
		const h = ghHeaders(pat);
		let sha = null;
		const g = await fetch(api, { headers: h });
		if (g.ok) sha = (await g.json()).sha;
		const ver = {
			posts: { updatedAt: new Date().toISOString(), count: Array.isArray(posts) ? posts.length : 0 },
			services: { updatedAt: new Date().toISOString(), count: Array.isArray(svcs) ? svcs.length : 0 }
		};
		const body = { message: 'Rebuild version (admin)', content: toB64(JSON.stringify(ver)) };
		if (sha) body.sha = sha;
		const p = await fetch(api, { method: 'PUT', headers: h, body: JSON.stringify(body) });
		if (!p.ok) throw new Error(`HTTP ${p.status}`);
		logOp('重建版本戳', '');
		setStatus('✅ 版本戳已重建', 'green');
	} catch (e) { setStatus('❌ 重建失敗：' + e.message, 'red'); }
}

// ---------- 初始化 ----------
export async function initAdmin(sess) {
	session = sess;
	const saved = sessionStorage.getItem('admin_pwd');
	if (saved) $('adminPwd').value = saved;

	try {
		const cfg = await getIni('/settings/global.ini');
		if (cfg?.JsonData) jsonPostsPath = cfg.JsonData.replace(/^\//, '');
		if (cfg?.JsonService) jsonSvcPath = cfg.JsonService.replace(/^\//, '');
		if (cfg?.updateGithub_URL) authUrl = cfg.updateGithub_URL;
		if (cfg?.SITE_BASE) initSiteBase(cfg.SITE_BASE);
	} catch (e) { setStatus('⚠️ INI 載入失敗：' + e.message, 'orange'); }
	renderOplog();

	let imgLoaded = false;
	document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
		document.querySelectorAll('.tabs button').forEach(x => x.classList.remove('active'));
		b.classList.add('active');
		document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
		$('tab-' + b.dataset.tab).classList.add('active');
		if (b.dataset.cat) {
			svcCat = b.dataset.cat;
			svcPage = 1;
			loadSvc();
		}
		if (b.dataset.tab === 'images' && !imgLoaded) {
			imgLoaded = true;
			loadImages();
		}
		if (b.dataset.tab === 'sys') loadLogins();
		if (b.dataset.tab === 'posts' && !allPosts.length) loadPosts();
		if (b.dataset.tab === 'notices' && !allNotices.length) loadNotices();
	});

	$('postSearch').oninput = () => { postPage = 1; renderPosts(); };
	$('postTitleFilter').onchange = () => { postPage = 1; renderPosts(); };
	$('postSort').onchange = () => { postPage = 1; renderPosts(); };
	$('postJump').onchange = () => { postPage = parseInt($('postJump').value) || 1; renderPosts(); };
	$('postReload').onclick = loadPosts;
	$('postAdd').onclick = () => { location.href = 'inputData.html'; };
	$('postPrev').onclick = () => { postPage--; renderPosts(); };
	$('postNext').onclick = () => { postPage++; renderPosts(); };
	$('postBackup').onclick = () => {
		const blob = new Blob([JSON.stringify(allPosts, null, 1)], { type: 'application/json' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = 'postFB_backup.json';
		a.click();
		logOp('備份JSON', `${allPosts.length} 筆`);
	};
	$('postRows').onclick = (e) => {
		const b = e.target.closest('button'); if (!b) return;
		const i = Number(b.dataset.i);
		if (b.dataset.act === 'pin') togglePostPin(i);
		else if (b.dataset.act === 'edit') openEditor('post', i);
		else if (b.dataset.act === 'preview') previewOnly('post', i);
		else if (b.dataset.act === 'del') delItem('post', i, b);
		else if (b.dataset.sact === 'copy') {
			copyUrlToClipboard(b.dataset.url);
		}
	};
	$('svcReload').onclick = loadSvc;
	$('svcSearch').oninput = () => { svcPage = 1; renderSvcRows(); };
	$('svcJump').onchange = () => { svcPage = parseInt($('svcJump').value) || 1; renderSvcRows(); };
	$('svcAdd').onclick = openSvcCreator;
	$('svcPrev').onclick = () => { svcPage--; renderSvcRows(); };
	$('svcNext').onclick = () => { svcPage++; renderSvcRows(); };
	$('noticeReload').onclick = loadNotices;
	$('noticeAdd').onclick = openNoticeCreator;
	$('noticePrev').onclick = () => { noticePage--; renderNoticesAdmin(); };
	$('noticeNext').onclick = () => { noticePage++; renderNoticesAdmin(); };
	$('noticeSearch').oninput = () => { noticePage = 1; renderNoticesAdmin(); };
	$('noticeJump').onchange = () => { noticePage = parseInt($('noticeJump').value) || 1; renderNoticesAdmin(); };
	$('noticeRows').onclick = (e) => {
		const cell = e.target.closest('.cell-text');
		if (cell && cell.dataset.expanded !== '1') {
			const it = allNotices[Number(cell.dataset.i)];
			if (it) {
				const body = String(it['貼文內容'] || it['內容'] || '');
				if (body.length > 60) {
					cell.innerText = body + ' （收起）';
					cell.dataset.expanded = '1';
					return;
				}
			}
		} else if (cell) {
			cell.dataset.expanded = '';
			const it = allNotices[Number(cell.dataset.i)];
			const body = String(it['貼文內容'] || it['內容'] || '');
			cell.innerText = body.substring(0, 60) + '...';
			return;
		}
		const b = e.target.closest('button'); if (!b) return;
		const i = Number(b.dataset.i);
		if (b.dataset.nact === 'pin') togglePin(i);
		else if (b.dataset.nact === 'preview') previewOnly('notice', i);
		else if (b.dataset.nact === 'edit') openNoticeEditor(i);
		else if (b.dataset.nact === 'del') delNotice(i, b);
	};
	$('svcRows').onclick = (e) => {
		const b = e.target.closest('button'); if (!b) return;
		const i = Number(b.dataset.i);
		if (b.dataset.sact === 'up') moveSvc(i, -1);
		else if (b.dataset.sact === 'down') moveSvc(i, 1);
		else if (b.dataset.sact === 'edit') openEditor('svc', i);
		else if (b.dataset.sact === 'preview') previewOnly('svc', i);
		else if (b.dataset.sact === 'del') delItem('svc', i, b);
		else if (b.dataset.sact === 'copy') {
			copyUrlToClipboard(b.dataset.url);
		}
	};
	$('modalPreview').onclick = showPreview;
	$('modalSave').onclick = saveEdit;
	$('modalClose').onclick = () => { $('modal').classList.remove('open'); editing = null; };
	$('modal').onclick = (e) => { if (e.target.id === 'modal') { $('modal').classList.remove('open'); editing = null; } };

	$('imgReload').onclick = loadImages;
	$('imgGrid').onclick = async (e) => {
		const b = e.target.closest('button'); if (!b) return;
		if (b.dataset.copy) {
			await navigator.clipboard.writeText(b.dataset.copy).catch(() => {});
			setStatus(`✅ 已複製：${b.dataset.copy}`, 'green');
			return;
		}
		if (b.dataset.del) {
			if (!b.dataset.armed) {
				b.dataset.armed = '1'; b.classList.add('confirm'); b.innerText = '確認刪除？';
				setTimeout(() => { b.dataset.armed = ''; b.classList.remove('confirm'); b.innerText = '刪除'; }, 5000);
				return;
			}
			try {
				const token = await ensurePat();
				const r = await fetch(`https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/${GHOST_REPO}/${b.dataset.del}`, {
					method: 'DELETE', headers: { Authorization: `token ${token}`, Accept: 'application/vnd.github.v3+json', 'Content-Type': 'application/json' },
					body: JSON.stringify({ message: `Delete ${b.dataset.del} (admin)`, sha: b.dataset.sha })
				});
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
				logOp('刪除圖片', b.dataset.del);
				setStatus('✅ 圖片已刪除', 'green');
				loadImages();
			} catch (err) { setStatus('❌ 刪除失敗：' + err.message, 'red'); }
		}
	};

	bindSortableHeaders();

	$('healthBtn').onclick = healthCheck;
	$('oplogDev').onchange = renderOplog;
	$('oplogUser').onchange = renderOplog;
	$('oplogMonth').onchange = renderOplog;
	$('loginsReload').onclick = loadLogins;
	$('loginsUser').onchange = loadLogins;
	$('loginsEvent').onchange = loadLogins;
	$('loginsMonth').onchange = loadLogins;
	$('syncPostsBtn').onclick = rebuildVersion;
	$('rebuildPagesBtn').onclick = rebuildAllStaticPages;
	$('saveAllBtn').onclick = saveAll;
	$('discardBtn').onclick = discardAll;
	window.addEventListener('beforeunload', (e) => {
		if (pendingOps.length) {
			e.preventDefault();
			e.returnValue = '';
		}
	});
	$('clearCacheBtn').onclick = () => {
		['cached_novel_data', 'cache_notices', 'cache_services', 'data_ver'].forEach(k => localStorage.removeItem(k));
		setStatus('✅ 本機快取已清除（前台下次開啟會重抓）', 'green');
		logOp('清除快取', '');
	};

	loadPosts();
	loadNotices();
	loadSvc();
}

// ---------- 圖片上傳（彙典/服務編輯用） ----------
// 用法：在輸入欄標籤下方放一個按鈕 onclick="uploadSvcImage(this)"
window.uploadSvcImage = function(btn) {
	const fileInput = document.createElement('input');
	fileInput.type = 'file';
	fileInput.accept = 'image/*';
	fileInput.onchange = async function() {
		const file = fileInput.files[0];
		if (!file) return;
		const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
		const now = new Date();
		const pad = n => String(n).padStart(2, '0');
		const dateBase = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
		const fileName = `${dateBase}.${ext}`;
		const filePath = `${GHOST_REPO}/pic/${fileName}`; // ghoststory/pic/xxx.jpg
		btn.innerText = '上傳中...';
		btn.disabled = true;
		try {
			const pat = await ensurePat();
			const base64 = await new Promise((resolve, reject) => {
				const reader = new FileReader();
				reader.readAsDataURL(file);
				reader.onload = () => {
					const raw = reader.result.split(',')[1];
					resolve(raw.replace(/\s/g, ''));
				};
				reader.onerror = (e) => reject(e);
			});
			const apiUrl = `https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/${filePath}`;
			const res = await fetch(apiUrl, {
				method: 'PUT',
				headers: ghHeaders(pat),
				body: JSON.stringify({ message: `Upload ${fileName} (svc)`, content: base64 })
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const input = document.querySelector('#modalFields input[data-k="連結"]');
			if (input) {
				input.value = filePath; // ghoststory/pic/xxx.jpg
			}
			setStatus('✅ 圖片已上傳', 'green');
			logOp('上傳圖片', filePath);
		} catch (e) {
			setStatus('❌ 上傳失敗：' + e.message, 'red');
		} finally {
			btn.innerText = '📤 上傳圖片';
			btn.disabled = false;
		}
	};
	fileInput.click();
};



// ---------- 公告圖片上傳 ----------
window.uploadNoticeImage = function(btn) {
	const fileInput = document.createElement('input');
	fileInput.type = 'file';
	fileInput.accept = 'image/*';
	fileInput.onchange = async function() {
		const file = fileInput.files[0];
		if (!file) return;
		const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
		const now = new Date();
		const pad = n => String(n).padStart(2, '0');
		const dateBase = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
		const fileName = `${dateBase}.${ext}`;
		const repoPath = `${GHOST_REPO}/pic/${fileName}`; // ghoststory/pic/xxx.jpg
		const valPath = `pic/${fileName}`;
		btn.innerText = '上傳中...';
		btn.disabled = true;
		try {
			const pat = await ensurePat();
			const base64 = await new Promise((resolve, reject) => {
				const reader = new FileReader();
				reader.readAsDataURL(file);
				reader.onload = () => {
					const raw = reader.result.split(',')[1];
					resolve(raw.replace(/\s/g, ''));
				};
				reader.onerror = (e) => reject(e);
			});
			const apiUrl = `https://api.github.com/repos/${GITHUB_USER}/${JSON_REPO}/contents/${repoPath}`;
			const res = await fetch(apiUrl, {
				method: 'PUT',
				headers: ghHeaders(pat),
				body: JSON.stringify({ message: `Upload ${fileName} (notice)`, content: base64 })
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const input = document.querySelector('#modalFields input[data-k="圖片網址"]');
			if (input) {
				input.value = input.value ? (input.value + '|' + valPath) : valPath;
			}
			setStatus('✅ 圖片已上傳', 'green');
			logOp('上傳圖片', valPath);
		} catch (e) {
			setStatus('❌ 上傳失敗：' + e.message, 'red');
		} finally {
			btn.innerText = '📤 上傳圖片';
			btn.disabled = false;
		}
	};
	fileInput.click();
};
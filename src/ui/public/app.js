// Zero-build frontend. All server data is rendered with textContent; no HTML strings from papers.
// The interface is bilingual (English / 中文); the choice is stored in localStorage.

const I18N = {
	en: {
		"app.title": "Research Workspace",
		"app.documentTitle": "Academic Research Agent",
		"app.subtitle": "Search, select and download open-access PDFs.",
		"app.downloadsAt": "Downloads: {path}",

		"session.checking": "checking…",
		"session.active": "Local session",
		"session.none": "Not signed in",

		"auth.title": "Sign in",
		"auth.body":
			"Open the link printed by npm run ui. It contains the startup token this page exchanges for a local session.",
		"auth.missing":
			"This page needs the sign-in link printed by npm run ui. Restart the server if the link expired.",

		"search.label": "Search",
		"search.placeholder": "e.g. retrieval augmented generation",
		"search.results": "Results",
		"search.yearFrom": "Year from",
		"search.yearTo": "Year to",
		"search.any": "any",
		"search.sort": "Sort",
		"search.openAccessOnly": "Open access only",
		"search.submit": "Search",
		"search.searching": "Searching…",
		"search.timedOut": "The search timed out. The source may be rate limited; try again in a moment.",

		"sort.relevance": "Relevance",
		"sort.citationCount": "Citations",
		"sort.publicationDate": "Publication date",

		"results.title": "Results",
		"results.shown": "{n} shown",
		"results.shownOf": "{shown} shown of {total} reported",
		"results.count.one": "1 result",
		"results.count.other": "{n} results",
		"results.sourcesFailed": "Some sources did not answer",

		"download.subdir": "Subdirectory",
		"download.subdirPlaceholder": "optional, e.g. 2024/rag",
		"download.conflict": "If a file exists",
		"download.rename": "Rename",
		"download.skip": "Skip",
		"download.force": "Re-download existing",
		"download.selected": "{n} selected",
		"download.review": "Review download plan",

		"plan.title": "Download plan",
		"plan.noteBefore": "Files are written under",
		"plan.noteAfter": ". Nothing has been downloaded yet.",
		"plan.summary": "{download} to download, {skipped} skipped",
		"plan.blockedSuffix": ", {blocked} blocked",
		"plan.confirm.one": "Download 1 file",
		"plan.confirm.other": "Download {n} files",
		"plan.cancel": "Cancel",
		"plan.action.download": "Download",
		"plan.action.skip_duplicate": "Already downloaded",
		"plan.action.skip_conflict": "Skipped",
		"plan.action.blocked": "Blocked",

		"progress.title": "Downloads",
		"progress.waiting": "Waiting",
		"progress.starting": "Starting",
		"progress.downloaded": "Downloaded",
		"progress.failed": "Failed",
		"progress.canceled": "Canceled",
		"progress.of": "{bytes} of {total}",
		"progress.summary":
			"{downloaded} downloaded · {duplicate} duplicate · {skipped} skipped · {failed} failed · {canceled} canceled",
		"progress.cancel": "Cancel remaining",
		"progress.canceling": "Canceling…",
		"progress.errorReported": "The download run reported an error.",
		"progress.closed": "The progress connection closed.",

		"library.title": "My Library",
		"library.refresh": "Refresh",
		"library.loading": "Loading…",
		"library.count.one": "1 paper",
		"library.count.other": "{n} papers",
		"library.empty": "No papers yet. Download a PDF and it will appear here.",
		"library.noPdf": "No PDF downloaded yet",
		"library.localPdf": "Local PDF · {size}",
		"library.notParsed": "Not parsed yet",
		"library.parsed": "Parsed · {pages} pages · {chunks} chunks",
		"library.parseFailed": "Parse failed: {message}",
		"library.parseStatus": "Parse status: {status}",
		"library.unknownError": "unknown error",
		"library.preview": "Preview",
		"library.reparse": "Reparse",
		"library.remove": "Remove",

		"parse.status.queued": "queued",
		"parse.status.running": "running",
		"parse.status.partial": "partial",
		"parse.status.unsupported": "unsupported",

		"kb.title": "Collections",
		"kb.select": "Collection",
		"kb.newName": "New collection",
		"kb.namePlaceholder": "e.g. RAG survey",
		"kb.create": "Create",
		"kb.created": "Created “{name}”.",
		"kb.delete": "Delete",
		"kb.confirmDelete": "Delete this collection? Papers, files and vectors are kept.",
		"kb.addFromLibrary": "Add from library",
		"kb.add": "Add",
		"kb.added": "Added {added}, {already} already present.",
		"kb.removed": "Removed from this collection.",
		"kb.reindex": "Reindex",
		"kb.indexQueued": "Queued {n} indexing task(s).",
		"kb.removePaper": "Remove",
		"kb.searchLabel": "Search this collection",
		"kb.searchPlaceholder": "e.g. dense retrieval",
		"kb.searching": "Searching…",
		"kb.search": "Search",
		"kb.results": "{n} passages · {mode}",
		"kb.searchEmpty": "No matching passages.",
		"kb.empty": "No collections yet. Create one to group papers.",
		"kb.selectFirst": "Create or select a collection.",
		"kb.noPapers": "No papers in this collection yet.",
		"kb.paperCount": "{n} papers · {indexed} indexed",
		"kb.allAdded": "Every library paper is already in this collection.",
		"kb.allAddedOption": "No library papers to add",
		"kb.pageRange": "pp. {start}-{end}",
		"kb.preview": "Open PDF",
		"kb.state.indexed": "Indexed",
		"kb.state.partial": "Partial",
		"kb.state.pending": "Pending",
		"kb.state.no_document": "No parsed PDF",
		"kb.state.text_only": "Keyword only",
		"kb.mode.hybrid": "Hybrid",
		"kb.mode.vector": "Vector",
		"kb.mode.fts": "Keyword",
		"kb.modeLabel": "Retrieval: {mode}",
		"kb.textOnlyNotice": "Embeddings are not configured; keyword search is active.",
		"kb.taskErrors": "Recent indexing failures",

		"paper.unknownAuthors": "unknown authors",
		"paper.moreAuthors": "{authors}, et al.",
		"paper.citations.one": "1 citation",
		"paper.citations.other": "{n} citations",
		"paper.openAccess": "open access",
		"paper.notOpenAccess": "not open access",
		"paper.abstract": "Abstract",
		"paper.noCandidates": "No PDF candidates were reported for this paper.",

		"copy.path": "Copy path",
		"copy.copied": "Copied",
		"copy.failed": "Copy failed",

		"nav.dashboard": "Dashboard",
		"nav.library": "My Library",
		"nav.search": "Search Papers",
		"nav.collections": "Collections",
		"nav.chat": "Research Chat",
		"nav.collectionsLabel": "Your collections",
		"nav.noCollections": "No collections yet",

		"app.subtitleShort": "Your local paper library",

		"page.dashboard.title": "Dashboard",
		"page.dashboard.subtitle": "Your research at a glance.",
		"page.library.title": "My Library",
		"page.library.subtitle": "Upload papers and search everything you have indexed.",
		"page.search.title": "Search Papers",
		"page.search.subtitle": "Find open-access papers and add them to your library.",
		"page.collections.title": "Collections",
		"page.collections.subtitle": "Group papers into focused knowledge bases.",
		"page.chat.title": "Research Chat",
		"page.chat.subtitle": "Ask questions over your library.",

		"dashboard.totalPapers": "Papers",
		"dashboard.parsed": "Parsed",
		"dashboard.indexed": "Searchable",
		"dashboard.collections": "Collections",
		"dashboard.uploadTitle": "Upload papers",
		"dashboard.uploadBody": "Import local PDFs. Parsing, chunking and indexing start automatically.",
		"dashboard.discoverTitle": "Discover papers",
		"dashboard.discoverBody": "Search academic literature and download open-access PDFs.",
		"dashboard.recentTitle": "Recent papers",
		"dashboard.viewAll": "View all",
		"dashboard.empty": "No papers yet. Upload a PDF to get started.",

		"upload.title": "Upload PDFs",
		"upload.dropTitle": "Drop PDFs here, or choose files",
		"upload.dropBody":
			"Select several papers at once. Each file is parsed, chunked and indexed automatically.",
		"upload.choose": "Choose PDFs",
		"upload.uploading": "Uploading…",
		"upload.queued": "Queued for parsing",
		"upload.done": "Uploaded",
		"upload.duplicate": "Already in library",
		"upload.failed": "Upload failed",
		"upload.notPdf": "{name} is not a PDF.",
		"upload.count": "Uploading {done} of {total}…",
		"upload.finished": "Uploaded {n} file(s).",
		"upload.finishedWithErrors": "Uploaded {n} file(s); {failed} failed.",

		"library.searchTitle": "Search my library",
		"library.searchHint": "Hybrid keyword + vector search over every indexed paper.",
		"library.searchPlaceholder": "e.g. how does RAG handle hallucinations?",
		"library.search": "Search",
		"library.searchEmpty": "No matching passages in your library.",
		"library.searchNeedsIndex": "Upload or download a PDF first; the library index is empty.",
		"library.index.indexed": "Indexed",
		"library.index.partial": "Partial",
		"library.index.pending": "Indexing",
		"library.index.no_document": "No parsed PDF",
		"library.index.text_only": "Keyword only",

		"chat.title": "Research Chat",
		"chat.body":
			"Cited answers over My Library. Every factual claim links back to a passage in your papers.",
		"chat.conversations": "Conversations",
		"chat.new": "New",
		"chat.scope": "Scope",
		"chat.scopeLibrary": "My Library",
		"chat.model": "Model: {model}",
		"chat.disabled": "Answer generation is not configured. Set an OpenCode Go key and restart the UI.",
		"chat.placeholder": "Ask about your library…",
		"chat.hint": "Answers cite the exact passages they use.",
		"chat.send": "Send",
		"chat.stop": "Stop",
		"chat.stopping": "Stopping…",
		"chat.thinking": "Retrieving sources…",
		"chat.streaming": "Writing…",
		"chat.empty": "Ask a question about the papers in your library.",
		"chat.noConversations": "No conversations yet.",
		"chat.insufficient": "Not enough evidence in the library.",
		"chat.citation": "Source {n}",
		"chat.sources": "Sources",
		"chat.page": "p. {start}-{end}",
		"chat.openPdf": "Open PDF",
		"chat.error": "Answer failed: {message}",
		"chat.canceled": "Generation stopped.",
		"chat.untitled": "Untitled conversation",
		"chat.you": "You",
		"chat.assistant": "Assistant",

		"footer.note":
			"Local tool. Only the open-access candidates you select are downloaded, and files stay on this machine.",
		"request.failed": "Request failed (HTTP {status})",
	},
	zh: {
		"app.title": "研究工作台",
		"app.documentTitle": "学术研究智能体",
		"app.subtitle": "搜索、选择并下载开放获取 PDF。",
		"app.downloadsAt": "下载目录：{path}",

		"session.checking": "检查中…",
		"session.active": "本地会话",
		"session.none": "未登录",

		"auth.title": "登录",
		"auth.body": "打开 npm run ui 打印的链接。链接中的启动令牌会换取本地会话。",
		"auth.missing": "此页面需要 npm run ui 打印的登录链接。若链接已过期，请重启服务器。",

		"search.label": "搜索",
		"search.placeholder": "例如：检索增强生成",
		"search.results": "结果数",
		"search.yearFrom": "起始年份",
		"search.yearTo": "结束年份",
		"search.any": "不限",
		"search.sort": "排序",
		"search.openAccessOnly": "仅开放获取",
		"search.submit": "搜索",
		"search.searching": "搜索中…",
		"search.timedOut": "搜索超时，数据源可能被限流，请稍后重试。",

		"sort.relevance": "相关度",
		"sort.citationCount": "引用量",
		"sort.publicationDate": "发表时间",

		"results.title": "搜索结果",
		"results.shown": "显示 {n} 条",
		"results.shownOf": "显示 {shown} 条，共报告 {total} 条",
		"results.count": "{n} 条结果",
		"results.sourcesFailed": "部分来源未响应",

		"download.subdir": "子目录",
		"download.subdirPlaceholder": "可选，例如 2024/rag",
		"download.conflict": "文件已存在时",
		"download.rename": "重命名",
		"download.skip": "跳过",
		"download.force": "重新下载已有文件",
		"download.selected": "已选 {n} 个",
		"download.review": "查看下载计划",

		"plan.title": "下载计划",
		"plan.noteBefore": "文件将写入",
		"plan.noteAfter": "。此时尚未开始下载。",
		"plan.summary": "待下载 {download} 个，跳过 {skipped} 个",
		"plan.blockedSuffix": "，受阻 {blocked} 个",
		"plan.confirm": "下载 {n} 个文件",
		"plan.cancel": "取消",
		"plan.action.download": "下载",
		"plan.action.skip_duplicate": "已下载",
		"plan.action.skip_conflict": "已跳过",
		"plan.action.blocked": "受阻",

		"progress.title": "下载进度",
		"progress.waiting": "等待中",
		"progress.starting": "开始中",
		"progress.downloaded": "已下载",
		"progress.failed": "失败",
		"progress.canceled": "已取消",
		"progress.of": "{bytes} / {total}",
		"progress.summary":
			"{downloaded} 个已下载 · {duplicate} 个重复 · {skipped} 个跳过 · {failed} 个失败 · {canceled} 个取消",
		"progress.cancel": "取消剩余",
		"progress.canceling": "正在取消…",
		"progress.errorReported": "下载任务报告了错误。",
		"progress.closed": "进度连接已关闭。",

		"library.title": "我的文库",
		"library.refresh": "刷新",
		"library.loading": "加载中…",
		"library.count": "{n} 篇论文",
		"library.empty": "还没有论文。下载 PDF 后会显示在这里。",
		"library.noPdf": "尚未下载 PDF",
		"library.localPdf": "本地 PDF · {size}",
		"library.notParsed": "尚未解析",
		"library.parsed": "已解析 · {pages} 页 · {chunks} 个分块",
		"library.parseFailed": "解析失败：{message}",
		"library.parseStatus": "解析状态：{status}",
		"library.unknownError": "未知错误",
		"library.preview": "预览",
		"library.reparse": "重新解析",
		"library.remove": "移除",

		"parse.status.queued": "排队中",
		"parse.status.running": "解析中",
		"parse.status.partial": "部分解析",
		"parse.status.unsupported": "不支持",

		"kb.title": "专题合集",
		"kb.select": "选择合集",
		"kb.newName": "新建合集",
		"kb.namePlaceholder": "例如：RAG 综述",
		"kb.create": "创建",
		"kb.created": "已创建“{name}”。",
		"kb.delete": "删除",
		"kb.confirmDelete": "删除该合集？论文、文件与向量都会保留。",
		"kb.addFromLibrary": "从文库添加",
		"kb.add": "添加",
		"kb.added": "已添加 {added} 篇，{already} 篇已存在。",
		"kb.removed": "已从该合集移除。",
		"kb.reindex": "重新索引",
		"kb.indexQueued": "已排队 {n} 个索引任务。",
		"kb.removePaper": "移除",
		"kb.searchLabel": "检索该合集",
		"kb.searchPlaceholder": "例如：稠密检索",
		"kb.searching": "检索中…",
		"kb.search": "检索",
		"kb.results": "{n} 个段落 · {mode}",
		"kb.searchEmpty": "没有匹配的段落。",
		"kb.empty": "还没有合集。创建一个来组织论文。",
		"kb.selectFirst": "请创建或选择一个合集。",
		"kb.noPapers": "该合集还没有论文。",
		"kb.paperCount": "{n} 篇论文 · {indexed} 篇已索引",
		"kb.allAdded": "文库中的论文都已在合集中。",
		"kb.allAddedOption": "没有可添加的文库论文",
		"kb.pageRange": "第 {start}-{end} 页",
		"kb.preview": "打开 PDF",
		"kb.state.indexed": "已索引",
		"kb.state.partial": "部分索引",
		"kb.state.pending": "待索引",
		"kb.state.no_document": "未解析 PDF",
		"kb.state.text_only": "仅关键词",
		"kb.mode.hybrid": "混合",
		"kb.mode.vector": "向量",
		"kb.mode.fts": "关键词",
		"kb.modeLabel": "检索模式：{mode}",
		"kb.textOnlyNotice": "未配置嵌入模型，当前使用关键词检索。",
		"kb.taskErrors": "最近索引失败",

		"paper.unknownAuthors": "作者未知",
		"paper.moreAuthors": "{authors} 等",
		"paper.citations": "{n} 次引用",
		"paper.openAccess": "开放获取",
		"paper.notOpenAccess": "非开放获取",
		"paper.abstract": "摘要",
		"paper.noCandidates": "该论文没有可用的 PDF 候选。",

		"copy.path": "复制路径",
		"copy.copied": "已复制",
		"copy.failed": "复制失败",

		"nav.dashboard": "工作台",
		"nav.library": "我的文库",
		"nav.search": "搜索论文",
		"nav.collections": "专题合集",
		"nav.chat": "研究问答",
		"nav.collectionsLabel": "你的合集",
		"nav.noCollections": "还没有合集",

		"app.subtitleShort": "你的本地论文库",

		"page.dashboard.title": "工作台",
		"page.dashboard.subtitle": "一眼掌握你的研究资料。",
		"page.library.title": "我的文库",
		"page.library.subtitle": "上传论文，并检索所有已建立索引的内容。",
		"page.search.title": "搜索论文",
		"page.search.subtitle": "查找开放获取论文并加入文库。",
		"page.collections.title": "专题合集",
		"page.collections.subtitle": "把论文组织成聚焦的知识库。",
		"page.chat.title": "研究问答",
		"page.chat.subtitle": "基于你的文库提问。",

		"dashboard.totalPapers": "论文总数",
		"dashboard.parsed": "已解析",
		"dashboard.indexed": "可检索",
		"dashboard.collections": "合集数",
		"dashboard.uploadTitle": "上传论文",
		"dashboard.uploadBody": "导入本地 PDF，自动解析、切片并建立索引。",
		"dashboard.discoverTitle": "发现论文",
		"dashboard.discoverBody": "搜索学术文献并下载开放获取 PDF。",
		"dashboard.recentTitle": "最近论文",
		"dashboard.viewAll": "查看全部",
		"dashboard.empty": "还没有论文。上传一个 PDF 开始使用。",

		"upload.title": "上传 PDF",
		"upload.dropTitle": "把 PDF 拖到这里，或选择文件",
		"upload.dropBody": "支持一次选择多篇论文。每个文件都会自动解析、切片并建立索引。",
		"upload.choose": "选择 PDF",
		"upload.uploading": "上传中…",
		"upload.queued": "已排队解析",
		"upload.done": "已上传",
		"upload.duplicate": "文库中已存在",
		"upload.failed": "上传失败",
		"upload.notPdf": "{name} 不是 PDF。",
		"upload.count": "正在上传 {done}/{total}…",
		"upload.finished": "已上传 {n} 个文件。",
		"upload.finishedWithErrors": "已上传 {n} 个文件，{failed} 个失败。",

		"library.searchTitle": "检索我的文库",
		"library.searchHint": "对全部已索引论文进行关键词 + 向量混合检索。",
		"library.searchPlaceholder": "例如：RAG 如何处理幻觉？",
		"library.search": "检索",
		"library.searchEmpty": "文库中没有匹配的段落。",
		"library.searchNeedsIndex": "请先上传或下载 PDF，文库索引目前为空。",
		"library.index.indexed": "已索引",
		"library.index.partial": "部分索引",
		"library.index.pending": "索引中",
		"library.index.no_document": "未解析 PDF",
		"library.index.text_only": "仅关键词",

		"chat.title": "研究问答",
		"chat.body": "基于“我的文库”的引用式问答，每条事实都会链接到论文中的原文段落。",
		"chat.conversations": "会话",
		"chat.new": "新对话",
		"chat.scope": "范围",
		"chat.scopeLibrary": "我的文库",
		"chat.model": "模型：{model}",
		"chat.disabled": "未配置答案生成。请设置 OpenCode Go key 后重启 UI。",
		"chat.placeholder": "向你的文库提问…",
		"chat.hint": "答案会引用实际使用的原文段落。",
		"chat.send": "发送",
		"chat.stop": "停止",
		"chat.stopping": "正在停止…",
		"chat.thinking": "正在检索来源…",
		"chat.streaming": "正在生成…",
		"chat.empty": "向文库中的论文提问。",
		"chat.noConversations": "还没有会话。",
		"chat.insufficient": "文库中没有足够的依据。",
		"chat.citation": "来源 {n}",
		"chat.sources": "来源",
		"chat.page": "第 {start}-{end} 页",
		"chat.openPdf": "打开 PDF",
		"chat.error": "回答失败：{message}",
		"chat.canceled": "已停止生成。",
		"chat.untitled": "未命名会话",
		"chat.you": "你",
		"chat.assistant": "助手",

		"footer.note": "本地工具。仅下载你选择的开放获取候选，文件只保存在本机。",
		"request.failed": "请求失败（HTTP {status}）",
	},
};

const LANGUAGE_KEY = "research-ui-language";

const state = {
	page: "dashboard",
	search: undefined,
	selected: new Set(),
	plan: undefined,
	executionId: undefined,
	source: undefined,
	libraryPoll: 0,
	libraryItems: undefined,
	libraryResults: undefined,
	librarySearchStatus: undefined,
	language: initialLanguage(),
	session: undefined,
	authMessage: undefined,
	searchStatus: undefined,
	progressRows: new Map(),
	progressSummary: undefined,
	kbEnabled: false,
	embeddingEnabled: false,
	answersEnabled: false,
	answerModel: undefined,
	chatConversationId: undefined,
	chatController: undefined,
	chatConversations: [],
	chatMessages: [],
	chatSources: [],
	chatStatus: undefined,
	chatStreaming: false,
	knowledgeBases: [],
	defaultKbId: undefined,
	activeKbId: undefined,
	kbDetail: undefined,
	kbResults: undefined,
	kbStatus: undefined,
	kbSearchStatus: undefined,
	kbTaskErrors: [],
	kbPoll: 0,
};

const $ = (id) => document.getElementById(id);

function initialLanguage() {
	try {
		const saved = localStorage.getItem(LANGUAGE_KEY);
		if (saved === "en" || saved === "zh") return saved;
	} catch {
		// localStorage can be unavailable (private mode); fall back to the browser language.
	}
	return navigator.language?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

/** Look up a template, preferring a language-specific plural variant when `vars.n` is a number. */
function t(key, vars) {
	const dict = I18N[state.language] ?? I18N.en;
	const english = I18N.en;
	const variant =
		vars !== undefined && typeof vars.n === "number"
			? `${key}.${vars.n === 1 ? "one" : "other"}`
			: undefined;
	const template =
		(variant === undefined ? undefined : dict[variant]) ??
		dict[key] ??
		(variant === undefined ? undefined : english[variant]) ??
		english[key] ??
		key;
	if (vars === undefined) return template;
	return template.replace(/\{(\w+)\}/g, (match, name) =>
		Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
	);
}

function applyStaticText() {
	document.documentElement.lang = state.language === "zh" ? "zh-CN" : "en";
	document.title = t("app.documentTitle");
	$("language").value = state.language;
	for (const node of document.querySelectorAll("[data-i18n]")) {
		node.textContent = t(node.dataset.i18n);
	}
	for (const node of document.querySelectorAll("[data-i18n-placeholder]")) {
		node.placeholder = t(node.dataset.i18nPlaceholder);
	}
	renderRootLine();
	renderAuthMessage();
	renderPageHeader();
	renderSidebarCollections();
	if (state.page === "dashboard") renderDashboard();
	if (state.libraryItems !== undefined) renderLibrary(state.libraryItems);
	renderLibraryResults(state.libraryResults);
	renderLibrarySearchStatus();
	renderKbUi();
	renderChatAvailability();
	renderChatScope();
	renderChatMessages();
	renderChatConversations();
}

function setLanguage(language) {
	state.language = language === "zh" ? "zh" : "en";
	try {
		localStorage.setItem(LANGUAGE_KEY, state.language);
	} catch {
		// The choice still applies for this page view.
	}
	$("language").value = state.language;
	applyStaticText();
	setSearchStatus(
		state.searchStatus === undefined
			? undefined
			: { key: state.searchStatus.key, vars: state.searchStatus.vars },
	);
	if (state.libraryItems !== undefined) renderLibrary(state.libraryItems);
	if (state.search !== undefined) renderResults(state.search);
	if (state.plan !== undefined) renderPlan(state.plan);
	if (state.progressRows.size > 0) renderProgress();
	if (state.session !== undefined) renderSessionState();
	updateSelection();
}

async function api(path, options = {}) {
	const response = await fetch(path, {
		credentials: "same-origin",
		...options,
		headers: {
			...(options.body === undefined ? {} : { "content-type": "application/json" }),
			...(options.headers ?? {}),
		},
	});
	const text = await response.text();
	let data;
	try {
		data = text.length === 0 ? undefined : JSON.parse(text);
	} catch {
		data = undefined;
	}
	if (!response.ok) {
		const error = new Error(
			data?.error ?? t("request.failed", { status: response.status }),
		);
		error.status = response.status;
		throw error;
	}
	return data;
}

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function clear(node) {
	while (node.firstChild) node.removeChild(node.firstChild);
}

function show(node, visible = true) {
	node.classList.toggle("hidden", !visible);
}

function formatBytes(bytes) {
	if (bytes === undefined) return "";
	const units = ["B", "KB", "MB", "GB"];
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function formatAuthors(authors) {
	if (!Array.isArray(authors) || authors.length === 0) return t("paper.unknownAuthors");
	if (authors.length <= 6) return authors.join(", ");
	return t("paper.moreAuthors", { authors: authors.slice(0, 6).join(", ") });
}

function localizedParseStatus(status) {
	const key = `parse.status.${status}`;
	const label = t(key);
	return label === key ? String(status) : label;
}

function renderRootLine() {
	const node = $("root-line");
	node.textContent =
		state.session === undefined
			? t("app.subtitle")
			: t("app.downloadsAt", { path: state.session.rootDisplay ?? state.session.root });
}

function renderSessionState() {
	const badge = $("session-badge");
	if (state.session === undefined) {
		badge.textContent = t("session.none");
		badge.className = "badge error";
	} else {
		badge.textContent = t("session.active");
		badge.className = "badge ok";
	}
	renderRootLine();
}

function renderAuthMessage() {
	const node = $("auth-message");
	const message = state.authMessage;
	if (message === undefined) node.textContent = "";
	else if (message.key !== undefined) node.textContent = t(message.key);
	else node.textContent = message.text ?? "";
}

function setSearchStatus(status) {
	state.searchStatus = status;
	$("search-status").textContent =
		status === undefined ? "" : t(status.key, status.vars);
}

const PAGES = ["dashboard", "library", "search", "collections", "chat"];

function navigate(page) {
	state.page = PAGES.includes(page) ? page : "dashboard";
	for (const panel of document.querySelectorAll("[data-page-panel]")) {
		show(panel, panel.dataset.pagePanel === state.page);
	}
	for (const button of document.querySelectorAll(".nav-item[data-page]")) {
		button.classList.toggle("active", button.dataset.page === state.page);
	}
	renderPageHeader();
	const url = new URL(location.href);
	url.searchParams.set("page", state.page);
	url.hash = "";
	history.replaceState(null, "", `${url.pathname}${url.search}`);
	if (state.page === "dashboard") renderDashboard();
	if (state.page === "library") {
		void loadLibrary();
	}
	if (state.page === "collections" && state.kbEnabled) {
		void loadKnowledgeBases(state.activeKbId);
	}
	if (state.page === "chat") {
		renderChatAvailability();
		renderChatScope();
		renderChatMessages();
		renderChatConversations();
		void loadChatConversations();
	}
}

function renderPageHeader() {
	const page = state.page;
	$("page-title").textContent = t(`page.${page}.title`);
	$("page-subtitle").textContent = t(`page.${page}.subtitle`);
}

function renderSidebarCollections() {
	const container = $("sidebar-collections");
	if (container === null) return;
	clear(container);
	const collections = (state.knowledgeBases ?? []).filter((base) => base.isDefault !== true);
	if (collections.length === 0) {
		container.append(el("span", "sidebar-empty", t("nav.noCollections")));
		return;
	}
	for (const base of collections) {
		const button = el("button", "collection-link", base.name);
		button.type = "button";
		button.title = base.name;
		button.addEventListener("click", () => {
			state.activeKbId = base.id;
			navigate("collections");
		});
		container.append(button);
	}
}

function renderDashboard() {
	const items = state.libraryItems ?? [];
	$("dash-total").textContent = String(items.length);
	$("dash-parsed").textContent = String(
		items.filter((item) => item.document?.status === "ready").length,
	);
	$("dash-indexed").textContent = String(
		items.filter(
			(item) => item.index?.state === "indexed" || item.index?.state === "text_only",
		).length,
	);
	$("dash-collections").textContent = String(
		(state.knowledgeBases ?? []).filter((base) => base.isDefault !== true).length,
	);

	const recent = $("dash-recent");
	clear(recent);
	if (items.length === 0) {
		recent.append(el("p", "muted", t("dashboard.empty")));
		return;
	}
	for (const item of items.slice(0, 5)) {
		const row = el("div", "recent-item");
		const text = el("div", "item-main");
		text.append(el("span", "item-title", item.title));
		const meta = [];
		if (item.year !== undefined) meta.push(String(item.year));
		if (item.index !== undefined) meta.push(t(`library.index.${item.index.state}`));
		if (meta.length > 0) text.append(el("span", "muted", meta.join(" · ")));
		row.append(text);
		const open = el("button", "link-button", t("library.preview"));
		open.type = "button";
		open.disabled = item.file?.fileId === undefined;
		open.addEventListener("click", () => {
			if (item.file?.fileId !== undefined) {
				window.open(
					`/api/files/${encodeURIComponent(item.file.fileId)}`,
					"_blank",
					"noopener",
				);
			}
		});
		row.append(open);
		recent.append(row);
	}
}

async function loadLibrary() {
	const list = $("library-list");
	const status = $("library-status");
	status.textContent = t("library.loading");
	try {
		const result = await api("/api/library");
		const items = Array.isArray(result.items) ? result.items : [];
		state.libraryItems = items;
		renderLibrary(items);
		updateKbPaperSelect();
		if (state.page === "dashboard") renderDashboard();
		const busy = items.some(
			(item) =>
				(item.document &&
					(item.document.status === "queued" || item.document.status === "running")) ||
				item.index?.state === "pending" ||
				item.index?.state === "partial",
		);
		if (busy && state.libraryPoll < 60) {
			state.libraryPoll += 1;
			setTimeout(() => {
				void loadLibrary();
			}, 1_500);
		} else {
			state.libraryPoll = 0;
		}
	} catch (error) {
		state.libraryItems = undefined;
		clear(list);
		list.append(el("div", "errors", error.message));
		status.textContent = "";
	}
}

function renderLibrary(items) {
	const list = $("library-list");
	clear(list);
	$("library-status").textContent = t("library.count", { n: items.length });
	if (items.length === 0) {
		list.append(el("p", "muted", t("library.empty")));
		return;
	}
	for (const item of items) {
		const row = el("div", "plan-item");
		const main = el("div", "item-main");
		main.append(el("span", "item-title", item.title));

		const meta = [];
		if (Array.isArray(item.authors) && item.authors.length > 0) {
			meta.push(formatAuthors(item.authors));
		}
		if (item.year !== undefined) meta.push(String(item.year));
		if (item.venue) meta.push(item.venue);
		if (meta.length > 0) main.append(el("span", "muted", meta.join(" · ")));

		if (item.file) {
			const size = formatBytes(item.file.bytes);
			main.append(
				el(
					"span",
					"item-path",
					item.file.relativePath.startsWith("uploads/")
						? t("library.localPdf", { size })
						: `${item.file.relativePath} · ${size}`,
				),
			);
		} else {
			main.append(el("span", "muted", t("library.noPdf")));
		}

		if (item.document) {
			if (item.document.status === "ready") {
				main.append(
					el(
						"span",
						"muted",
						t("library.parsed", {
							pages: item.document.pageCount ?? "?",
							chunks: item.document.chunkCount,
						}),
					),
				);
			} else if (item.document.status === "failed") {
				main.append(
					el(
						"span",
						"warnings",
						t("library.parseFailed", {
							message: item.document.error?.message ?? t("library.unknownError"),
						}),
					),
				);
			} else {
				main.append(
					el(
						"span",
						"muted",
						t("library.parseStatus", {
							status: localizedParseStatus(item.document.status),
						}),
					),
				);
			}
		} else if (item.file) {
			main.append(el("span", "muted", t("library.notParsed")));
		}
		row.append(main);

		const actions = el("div", "item-actions");
		if (item.index !== undefined) {
			actions.append(
				el(
					"span",
					`action ${kbStateClass(item.index.state)}`,
					t(`library.index.${item.index.state}`),
				),
			);
		}
		if (item.file && item.file.fileId) {
			const link = el("a", undefined, t("library.preview"));
			link.href = `/api/files/${encodeURIComponent(item.file.fileId)}`;
			link.target = "_blank";
			link.rel = "noopener";
			actions.append(link);
		}
		if (item.file) {
			const reparse = el("button", "secondary", t("library.reparse"));
			reparse.type = "button";
			reparse.addEventListener("click", async () => {
				reparse.disabled = true;
				try {
					await api("/api/library/reparse", {
						method: "POST",
						body: JSON.stringify({ paperKey: item.paperKey }),
					});
					setTimeout(() => {
						void loadLibrary();
					}, 1_000);
				} catch (error) {
					$("library-status").textContent = error.message;
					reparse.disabled = false;
				}
			});
			actions.append(reparse);
		}
		const remove = el("button", "secondary", t("library.remove"));
		remove.type = "button";
		remove.addEventListener("click", async () => {
			remove.disabled = true;
			try {
				await api("/api/library/remove", {
					method: "POST",
					body: JSON.stringify({ paperKey: item.paperKey }),
				});
				await loadLibrary();
			} catch (error) {
				$("library-status").textContent = error.message;
				remove.disabled = false;
			}
		});
		actions.append(remove);
		row.append(actions);
		list.append(row);
	}
}

function setLibrarySearchStatus(status) {
	state.librarySearchStatus = status;
	renderLibrarySearchStatus();
}

function renderLibrarySearchStatus() {
	const node = $("library-search-status");
	if (node === null) return;
	const status = state.librarySearchStatus;
	if (status === undefined) {
		node.textContent = "";
	} else if (status.key !== undefined) {
		const vars = { ...(status.vars ?? {}) };
		if (status.modeKey !== undefined) vars.mode = t(`kb.mode.${status.modeKey}`);
		node.textContent = t(status.key, vars);
	} else {
		node.textContent = status.text ?? "";
	}
}

async function uploadFiles(files) {
	const candidates = [];
	const rejected = [];
	for (const file of files) {
		if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) candidates.push(file);
		else rejected.push(file);
	}
	for (const file of rejected) {
		appendUploadRow(file.name, t("upload.notPdf", { name: file.name }), "error");
	}
	if (candidates.length === 0) return;

	const status = $("upload-status");
	let completed = 0;
	let failed = 0;
	status.textContent = t("upload.count", { done: 0, total: candidates.length });
	const queue = [...candidates];
	const worker = async () => {
		for (;;) {
			const file = queue.shift();
			if (file === undefined) return;
			const ok = await uploadOne(file);
			completed += 1;
			if (!ok) failed += 1;
			status.textContent = t("upload.count", {
				done: completed,
				total: candidates.length,
			});
		}
	};
	await Promise.all([worker(), worker()]);
	status.textContent =
		failed === 0
			? t("upload.finished", { n: candidates.length })
			: t("upload.finishedWithErrors", {
					n: candidates.length - failed,
					failed,
				});
	await loadLibrary();
	if (state.kbEnabled) await loadKnowledgeBases(state.activeKbId);
}

async function uploadOne(file) {
	const row = appendUploadRow(file.name, t("upload.uploading"), "");
	try {
		const result = await api("/api/uploads", {
			method: "POST",
			body: file,
			headers: {
				"content-type": file.type || "application/pdf",
				"x-file-name": encodeURIComponent(file.name),
			},
		});
		setUploadRowState(
			row,
			result.duplicate === true ? t("upload.duplicate") : t("upload.queued"),
			"ok",
		);
		return true;
	} catch (error) {
		setUploadRowState(row, `${t("upload.failed")}: ${error.message}`, "error");
		return false;
	}
}

function appendUploadRow(name, text, kind) {
	const row = el("div", "upload-row");
	row.append(el("span", "upload-name", name));
	row.append(el("span", `upload-state ${kind}`, text));
	$("upload-list").prepend(row);
	return row;
}

function setUploadRowState(row, text, kind) {
	const stateNode = row.querySelector(".upload-state");
	if (stateNode === null) return;
	stateNode.textContent = text;
	stateNode.className = `upload-state ${kind}`;
}

function setupUploads() {
	const input = $("upload-input");
	const drop = $("upload-drop");
	$("upload-button").addEventListener("click", () => input.click());
	$("dash-upload").addEventListener("click", () => {
		navigate("library");
		input.click();
	});
	$("dash-discover").addEventListener("click", () => navigate("search"));
	$("dash-open-library").addEventListener("click", () => navigate("library"));
	input.addEventListener("change", () => {
		const files = Array.from(input.files ?? []);
		input.value = "";
		if (files.length > 0) void uploadFiles(files);
	});
	drop.addEventListener("click", (event) => {
		if (event.target instanceof Element && event.target.closest("button") !== null) return;
		input.click();
	});
	drop.addEventListener("keydown", (event) => {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			input.click();
		}
	});
	for (const type of ["dragenter", "dragover"]) {
		drop.addEventListener(type, (event) => {
			event.preventDefault();
			drop.classList.add("dragging");
		});
	}
	for (const type of ["dragleave", "drop"]) {
		drop.addEventListener(type, (event) => {
			event.preventDefault();
			drop.classList.remove("dragging");
		});
	}
	drop.addEventListener("drop", (event) => {
		const files = Array.from(event.dataTransfer?.files ?? []);
		if (files.length > 0) void uploadFiles(files);
	});
}

function renderChatAvailability() {
	const disabled = !state.answersEnabled;
	show($("chat-disabled"), disabled);
	$("chat-question").disabled = disabled;
	$("chat-send").disabled = disabled || state.chatStreaming;
	$("chat-scope").disabled = disabled || state.chatConversationId !== undefined;
	const model = $("chat-model");
	if (state.answerModel === undefined) {
		model.textContent = "";
		show(model, false);
	} else {
		model.textContent = t("chat.model", { model: state.answerModel });
		show(model, true);
	}
}

function renderChatScope() {
	const select = $("chat-scope");
	const previous = select.value || "library";
	clear(select);
	const library = el("option", undefined, t("chat.scopeLibrary"));
	library.value = "library";
	select.append(library);
	for (const base of (state.knowledgeBases ?? []).filter((item) => item.isDefault !== true)) {
		const option = el("option", undefined, base.name);
		option.value = base.id;
		select.append(option);
	}
	if ([...select.options].some((option) => option.value === previous)) {
		select.value = previous;
	}
	select.disabled = !state.answersEnabled || state.chatConversationId !== undefined;
}

async function loadChatConversations() {
	if (!state.answersEnabled) return;
	try {
		const result = await api("/api/conversations");
		state.chatConversations = Array.isArray(result.conversations)
			? result.conversations
			: [];
		renderChatConversations();
	} catch (error) {
		setChatStatus({ text: error.message });
	}
}

function renderChatConversations() {
	const container = $("chat-conversations");
	clear(container);
	if (state.chatConversations.length === 0) {
		container.append(el("p", "muted", t("chat.noConversations")));
		return;
	}
	for (const conversation of state.chatConversations) {
		const button = el(
			"button",
			`chat-conversation${conversation.id === state.chatConversationId ? " active" : ""}`,
			conversation.title || t("chat.untitled"),
		);
		button.type = "button";
		button.addEventListener("click", () => {
			void selectChatConversation(conversation.id);
		});
		container.append(button);
	}
}

async function selectChatConversation(id) {
	if (state.chatStreaming) return;
	try {
		const detail = await api(`/api/conversations/${encodeURIComponent(id)}`);
		state.chatConversationId = detail.id;
		state.chatMessages = Array.isArray(detail.messages) ? detail.messages : [];
		state.chatSources = [];
		state.chatStatus = undefined;
		$("chat-scope").value =
			detail.scopeKind === "collection" && detail.scopeId ? detail.scopeId : "library";
		renderChatScope();
		renderChatMessages();
		renderChatConversations();
		setChatStatus(undefined);
	} catch (error) {
		setChatStatus({ text: error.message });
	}
}

function newChat() {
	if (state.chatController !== undefined) state.chatController.abort();
	state.chatConversationId = undefined;
	state.chatMessages = [];
	state.chatSources = [];
	state.chatStatus = undefined;
	state.chatStreaming = false;
	renderChatAvailability();
	renderChatScope();
	renderChatMessages();
	renderChatConversations();
	setChatStatus(undefined);
	$("chat-question").focus();
}

function setChatStatus(status) {
	state.chatStatus = status;
	const node = $("chat-status");
	if (status === undefined) node.textContent = "";
	else if (status.key !== undefined) node.textContent = t(status.key, status.vars);
	else node.textContent = status.text ?? "";
}

function renderChatMessages() {
	const container = $("chat-messages");
	clear(container);
	if (state.chatMessages.length === 0) {
		container.append(el("p", "muted chat-empty", t("chat.empty")));
		return;
	}
	for (const message of state.chatMessages) {
		container.append(renderChatMessage(message));
	}
	container.scrollTop = container.scrollHeight;
}

function renderChatMessage(message) {
	const article = el("article", `chat-message ${message.role}`);
	const header = el("div", "chat-message-head");
	header.append(
		el(
			"span",
			"chat-role",
			message.role === "user" ? t("chat.you") : t("chat.assistant"),
		),
	);
	if (message.model) header.append(el("span", "muted", message.model));
	article.append(header);

	const content = el("div", "chat-content");
	renderMessageText(content, message.content ?? "", message.citations ?? []);
	article.append(content);

	if (message.role === "assistant" && message.status === "insufficient_evidence") {
		const warning = message.error?.message ?? t("chat.insufficient");
		if (!String(message.content ?? "").includes(warning)) {
			article.append(el("div", "warnings", warning));
		}
	}
	if (message.role === "assistant" && message.status === "failed") {
		article.append(
			el(
				"div",
				"errors",
				t("chat.error", { message: message.error?.message ?? t("library.unknownError") }),
			),
		);
	}
	if (message.role === "assistant" && message.status === "canceled") {
		article.append(el("div", "muted", t("chat.canceled")));
	}
	if (Array.isArray(message.citations) && message.citations.length > 0) {
		article.append(renderChatSources(message.citations));
	}
	return article;
}

function renderMessageText(container, text, citations) {
	clear(container);
	const byOrdinal = new Map((citations ?? []).map((citation) => [citation.ordinal, citation]));
	const parts = String(text).split(/(\[\d{1,3}\])/g);
	for (const part of parts) {
		if (part.length === 0) continue;
		const match = /^\[(\d{1,3})\]$/.exec(part);
		const citation = match === null ? undefined : byOrdinal.get(Number(match[1]));
		if (citation === undefined) {
			container.append(document.createTextNode(part));
			continue;
		}
		const chip = el(
			"button",
			"citation-chip",
			`[${citation.ordinal}]`,
		 );
		chip.type = "button";
		chip.title = `${citation.title} · ${t("chat.page", {
			start: citation.pageStart,
			end: citation.pageEnd,
		})}`;
		chip.addEventListener("click", () => openCitation(citation));
		container.append(chip);
	}
}

function renderChatSources(citations) {
	const details = el("details", "chat-sources");
	details.append(el("summary", undefined, `${t("chat.sources")} (${citations.length})`));
	for (const citation of citations) {
		const card = el("div", "chat-source");
		card.append(el("strong", undefined, `[${citation.ordinal}] ${citation.title}`));
		const meta = [t("chat.page", { start: citation.pageStart, end: citation.pageEnd })];
		if (citation.sectionPath) meta.push(citation.sectionPath);
		card.append(el("span", "muted", meta.join(" · ")));
		card.append(el("p", "chat-quote", citation.quote));
		if (citation.fileId) {
			const link = el("a", undefined, t("chat.openPdf"));
			link.href = `/api/files/${encodeURIComponent(citation.fileId)}#page=${citation.pageStart}`;
			link.target = "_blank";
			link.rel = "noopener";
			card.append(link);
		}
		details.append(card);
	}
	return details;
}

function openCitation(citation) {
	if (!citation.fileId) return;
	window.open(
		`/api/files/${encodeURIComponent(citation.fileId)}#page=${citation.pageStart}`,
		"_blank",
		"noopener",
	);
}

async function sendChat(event) {
	event.preventDefault();
	if (!state.answersEnabled || state.chatStreaming) return;
	const question = $("chat-question").value.trim();
	if (question.length === 0) return;
	const scopeValue = $("chat-scope").value || "library";
	const scope =
		scopeValue === "library"
			? { kind: "library" }
			: { kind: "collection", knowledgeBaseId: scopeValue };

	state.chatStreaming = true;
	renderChatAvailability();
	show($("chat-stop"), true);
	$("chat-send").disabled = true;
	$("chat-question").value = "";
	const userMessage = {
		role: "user",
		content: question,
		status: "complete",
		citations: [],
	};
	const assistantMessage = {
		role: "assistant",
		content: "",
		status: "running",
		citations: [],
	};
	state.chatMessages.push(userMessage, assistantMessage);
	renderChatMessages();
	setChatStatus({ key: "chat.thinking" });

	const controller = new AbortController();
	state.chatController = controller;
	try {
		const response = await fetch("/api/chat/stream", {
			method: "POST",
			credentials: "same-origin",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				question,
				scope,
				...(state.chatConversationId === undefined
					? {}
					: { conversationId: state.chatConversationId }),
			}),
			signal: controller.signal,
		});
		if (!response.ok) {
			const text = await response.text();
			let message = t("request.failed", { status: response.status });
			try {
				message = JSON.parse(text)?.error ?? message;
			} catch {
				// keep the status message
			}
			throw new Error(message);
		}
		await consumeChatStream(response, assistantMessage);
	} catch (error) {
		if (error?.name === "AbortError") {
			assistantMessage.status = "canceled";
			setChatStatus({ key: "chat.canceled" });
		} else {
			assistantMessage.status = "failed";
			assistantMessage.error = { message: error.message };
			setChatStatus({ text: error.message });
		}
		renderChatMessages();
	} finally {
		state.chatStreaming = false;
		state.chatController = undefined;
		show($("chat-stop"), false);
		renderChatAvailability();
		$("chat-send").disabled = !state.answersEnabled;
	}
}

async function consumeChatStream(response, assistantMessage) {
	if (response.body === null) throw new Error("The stream was empty");
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });
		let boundary = buffer.indexOf("\n\n");
		while (boundary >= 0) {
			const block = buffer.slice(0, boundary);
			buffer = buffer.slice(boundary + 2);
			handleChatEvent(block, assistantMessage);
			boundary = buffer.indexOf("\n\n");
		}
	}
}

function handleChatEvent(block, assistantMessage) {
	let eventName = "message";
	const dataLines = [];
	for (const line of block.split(/\r?\n/)) {
		if (line.startsWith("event:")) eventName = line.slice(6).trim();
		else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
	}
	if (dataLines.length === 0) return;
	let data;
	try {
		data = JSON.parse(dataLines.join("\n"));
	} catch {
		return;
	}
	if (eventName === "start") {
		state.chatConversationId = data.conversationId;
		state.chatSources = Array.isArray(data.sources) ? data.sources : [];
		renderChatScope();
		setChatStatus({ key: "chat.streaming" });
		return;
	}
	if (eventName === "delta") {
		assistantMessage.content = `${assistantMessage.content ?? ""}${data.text ?? ""}`;
		renderChatMessages();
		return;
	}
	if (eventName === "done") {
		const result = data.result ?? data;
		assistantMessage.content = result.answer ?? "";
		assistantMessage.status =
			result.status === "answered" ? "complete" : "insufficient_evidence";
		assistantMessage.citations = result.citations ?? [];
		assistantMessage.model = result.model;
		assistantMessage.error =
			result.status === "answered"
				? undefined
				: { message: result.reason ?? t("chat.insufficient") };
		setChatStatus(undefined);
		renderChatMessages();
		void loadChatConversations();
		return;
	}
	if (eventName === "error") {
		assistantMessage.status = "failed";
		assistantMessage.error = {
			message: data.error?.message ?? t("library.unknownError"),
		};
		setChatStatus({ text: assistantMessage.error.message });
		renderChatMessages();
	}
}


function setKbStatus(status) {
	state.kbStatus = status;
	updateKbStatus();
}

function updateKbStatus() {
	const node = $("kb-status");
	const status = state.kbStatus;
	if (status === undefined) node.textContent = "";
	else if (status.key !== undefined) node.textContent = t(status.key, status.vars);
	else node.textContent = status.text ?? "";
}

function setKbSearchStatus(status) {
	state.kbSearchStatus = status;
	updateKbSearchStatus();
}

function updateKbSearchStatus() {
	const node = $("kb-search-status");
	const status = state.kbSearchStatus;
	if (status === undefined) {
		node.textContent = "";
		return;
	}
	if (status.key === "kb.results") {
		node.textContent = t("kb.results", {
			n: status.vars?.n ?? 0,
			mode: t(`kb.mode.${status.vars?.modeKey ?? "fts"}`),
		});
		return;
	}
	node.textContent =
		status.key !== undefined ? t(status.key, status.vars) : (status.text ?? "");
}

function renderKbMode() {
	$("kb-mode").textContent = t("kb.modeLabel", {
		mode: t(state.embeddingEnabled ? "kb.mode.hybrid" : "kb.mode.fts"),
	});
	$("kb-mode").className = state.embeddingEnabled ? "badge ok" : "badge";
}

async function loadKbTasks() {
	try {
		const result = await api("/api/tasks?kind=index&status=failed&limit=5");
		state.kbTaskErrors = Array.isArray(result.tasks) ? result.tasks : [];
	} catch {
		state.kbTaskErrors = [];
	}
	renderKbTaskErrors();
}

function renderKbTaskErrors() {
	const node = $("kb-task-errors");
	clear(node);
	if (state.kbTaskErrors.length === 0) return;
	const box = el("div", "errors");
	box.append(el("strong", undefined, t("kb.taskErrors")));
	const list = el("ul");
	for (const task of state.kbTaskErrors) {
		const message = task.error?.message ?? task.status;
		list.append(el("li", undefined, message));
	}
	box.append(list);
	node.append(box);
}

async function loadKnowledgeBases(preferredId) {
	try {
		const result = await api("/api/knowledge-bases");
		state.knowledgeBases = Array.isArray(result.bases) ? result.bases : [];
		state.defaultKbId = state.knowledgeBases.find((base) => base.isDefault === true)?.id;
		const collections = state.knowledgeBases.filter((base) => base.isDefault !== true);
		if (
			preferredId !== undefined &&
			collections.some((base) => base.id === preferredId)
		) {
			state.activeKbId = preferredId;
		}
		if (
			state.activeKbId === undefined ||
			!collections.some((base) => base.id === state.activeKbId)
		) {
			state.activeKbId = collections[0]?.id;
		}
		renderSidebarCollections();
		renderKbSelect();
		renderChatScope();
		if (state.page === "dashboard") renderDashboard();
		if (state.activeKbId === undefined) {
			state.kbDetail = undefined;
			renderKbDetail(undefined);
		} else {
			await loadKbDetail(state.activeKbId);
		}
	} catch (error) {
		setKbStatus({ text: error.message });
	}
}

function renderKbSelect() {
	const select = $("kb-select");
	clear(select);
	const collections = (state.knowledgeBases ?? []).filter(
		(base) => base.isDefault !== true,
	);
	if (collections.length === 0) {
		const option = el("option", undefined, t("kb.empty"));
		option.value = "";
		select.append(option);
		select.disabled = true;
		return;
	}
	select.disabled = false;
	for (const base of collections) {
		const option = el("option", undefined, `${base.name} (${base.paperCount})`);
		option.value = base.id;
		select.append(option);
	}
	if (state.activeKbId !== undefined) select.value = state.activeKbId;
}

async function loadKbDetail(id) {
	try {
		const detail = await api(`/api/knowledge-bases/${encodeURIComponent(id)}`);
		if (state.activeKbId !== id) return;
		state.kbDetail = detail;
		renderKbDetail(detail);
		const busy = detail.papers.some(
			(paper) => paper.state === "pending" || paper.state === "partial",
		);
		if (busy && state.kbPoll < 20) {
			state.kbPoll += 1;
			setTimeout(() => {
				if (state.activeKbId === id) void loadKbDetail(id);
			}, 1_500);
		} else {
			state.kbPoll = 0;
		}
	} catch (error) {
		setKbStatus({ text: error.message });
	}
}

function kbStateClass(kind) {
	if (kind === "indexed") return "downloaded";
	if (kind === "no_document") return "failed";
	return "skip";
}

function renderKbDetail(detail) {
	const list = $("kb-papers");
	clear(list);
	if (detail === undefined) {
		setKbStatus({ key: "kb.selectFirst" });
		list.append(el("p", "muted", t("kb.empty")));
		updateKbPaperSelect();
		return;
	}
	setKbStatus({
		key: "kb.paperCount",
		vars: { n: detail.paperCount, indexed: detail.indexedPaperCount },
	});
	if (detail.papers.length === 0) {
		list.append(el("p", "muted", t("kb.noPapers")));
		updateKbPaperSelect();
		return;
	}
	for (const paper of detail.papers) {
		const row = el("div", "plan-item");
		const main = el("div", "item-main");
		main.append(el("span", "item-title", paper.title));
		main.append(el("span", "item-path", paper.paperKey));
		row.append(main);

		const actions = el("div", "item-actions");
		actions.append(
			el("span", `action ${kbStateClass(paper.state)}`, t(`kb.state.${paper.state}`)),
		);
		const remove = el("button", "secondary", t("kb.removePaper"));
		remove.type = "button";
		remove.addEventListener("click", async () => {
			remove.disabled = true;
			try {
				await api("/api/knowledge-bases/papers/remove", {
					method: "POST",
					body: JSON.stringify({
						knowledgeBaseId: state.activeKbId,
						paperKey: paper.paperKey,
					}),
				});
				setKbStatus({ key: "kb.removed" });
				await loadKnowledgeBases(state.activeKbId);
				void loadLibrary();
			} catch (error) {
				setKbStatus({ text: error.message });
				remove.disabled = false;
			}
		});
		actions.append(remove);
		row.append(actions);
		list.append(row);
	}
	updateKbPaperSelect();
}

function updateKbPaperSelect() {
	const select = $("kb-add-paper");
	clear(select);
	const members = new Set((state.kbDetail?.papers ?? []).map((paper) => paper.paperKey));
	const available = (state.libraryItems ?? []).filter((item) => !members.has(item.paperKey));
	if (state.kbDetail === undefined || available.length === 0) {
		const option = el("option", undefined, t("kb.allAddedOption"));
		option.value = "";
		select.append(option);
		select.disabled = true;
		return;
	}
	select.disabled = false;
	for (const item of available) {
		const title = item.title.length > 80 ? `${item.title.slice(0, 77)}...` : item.title;
		const option = el("option", undefined, title);
		option.value = item.paperKey;
		select.append(option);
	}
}

function renderKbResults(result) {
	renderRetrievalResults($("kb-results"), result);
}

function renderLibraryResults(result) {
	renderRetrievalResults($("library-search-results"), result);
}

function renderRetrievalResults(container, result) {
	clear(container);
	if (result === undefined) return;
	if (Array.isArray(result.warnings) && result.warnings.length > 0) {
		container.append(el("div", "warnings", result.warnings.join(" · ")));
	}
	if (result.hits.length === 0) {
		container.append(el("p", "muted", t("kb.searchEmpty")));
		return;
	}
	for (const hit of result.hits) {
		const card = el("article", "kb-result");
		card.append(el("h3", undefined, hit.title));
		const authorNames = (hit.authors ?? []).map((author) =>
			typeof author === "string" ? author : author.name,
		);
		const meta = [formatAuthors(authorNames)];
		if (hit.year !== undefined) meta.push(String(hit.year));
		if (hit.venue) meta.push(hit.venue);
		card.append(el("div", "kb-meta", meta.join(" · ")));
		const location = [t("kb.pageRange", { start: hit.pageStart, end: hit.pageEnd })];
		if (hit.sectionPath) location.push(hit.sectionPath);
		card.append(el("div", "kb-meta", location.join(" · ")));
		card.append(el("p", "kb-snippet", hit.text));
		if (hit.fileId) {
			const actions = el("div", "item-actions");
			const link = el("a", undefined, t("kb.preview"));
			link.href = `/api/files/${encodeURIComponent(hit.fileId)}#page=${hit.pageStart}`;
			link.target = "_blank";
			link.rel = "noopener";
			actions.append(link);
			card.append(actions);
		}
		container.append(card);
	}
}

function renderKbUi() {
	if (!state.kbEnabled) return;
	renderKbMode();
	renderKbSelect();
	renderKbDetail(state.kbDetail);
	updateKbStatus();
	updateKbSearchStatus();
	updateKbPaperSelect();
	renderKbResults(state.kbResults);
	renderKbTaskErrors();
}

async function boot() {	applyStaticText();
	const requestedPage = new URLSearchParams(location.search).get("page");
	if (requestedPage !== null && PAGES.includes(requestedPage)) {
		state.page = requestedPage;
	}
	const hash = location.hash.startsWith("#") ? location.hash.slice(1) : "";
	if (hash.length > 0) {
		history.replaceState(null, "", `${location.pathname}${location.search}`);
	}
	const token = new URLSearchParams(hash).get("token");
	if (token) {
		try {
			await api("/api/auth", { method: "POST", body: JSON.stringify({ token }) });
		} catch {
			// Fall through to the session check; an existing cookie may still work.
		}
	}
	try {
		const session = await api("/api/session");
		applySession(session);
	} catch (error) {
		showAuth(
			error.status === 401 ? { key: "auth.missing" } : { text: error.message },
		);
	}
}

function applySession(session) {
	state.session = session;
	state.authMessage = undefined;
	state.kbEnabled = session.knowledgeBasesEnabled === true;
	state.embeddingEnabled = session.embeddingEnabled === true;
	state.answersEnabled = session.answersEnabled === true;
	state.answerModel = session.answerModel;
	renderSessionState();
	show($("auth-card"), false);
	for (const button of document.querySelectorAll(".nav-item[data-page]")) {
		button.disabled = false;
	}
	navigate(state.page);
	renderKbMode();
	$("conflict").value = session.conflict === "skip" ? "skip" : "rename";
	$("limit").value = String(session.defaultLimit ?? 10);
	void loadLibrary();
	if (state.kbEnabled) {
		void loadKnowledgeBases();
		void loadKbTasks();
	}
	if (state.answersEnabled) {
		renderChatAvailability();
		void loadChatConversations();
	}
}

function showAuth(message) {
	state.session = undefined;
	state.authMessage = message;
	renderSessionState();
	renderAuthMessage();
	for (const panel of document.querySelectorAll("[data-page-panel]")) show(panel, false);
	for (const button of document.querySelectorAll(".nav-item[data-page]")) {
		button.disabled = true;
	}
	show($("auth-card"));
}

$("search-form").addEventListener("submit", async (event) => {
	event.preventDefault();
	const button = $("search-button");
	button.disabled = true;
	setSearchStatus({ key: "search.searching" });
	// Slightly longer than the server's 30 s deadline so its richer error usually wins.
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 35_000);
	try {
		const body = { query: $("query").value.trim() };
		const limit = Number($("limit").value);
		if (Number.isInteger(limit) && limit > 0) body.limit = limit;
		const yearFrom = Number($("year-from").value);
		const yearTo = Number($("year-to").value);
		if ($("year-from").value !== "" && Number.isInteger(yearFrom)) body.yearFrom = yearFrom;
		if ($("year-to").value !== "" && Number.isInteger(yearTo)) body.yearTo = yearTo;
		if ($("open-access").checked) body.openAccessOnly = true;
		const sort = $("sort").value;
		if (sort) body.sort = sort;

		const result = await api("/api/search", {
			method: "POST",
			body: JSON.stringify(body),
			signal: controller.signal,
		});
		if (state.source) {
			state.source.close();
			state.source = undefined;
		}
		state.search = result;
		state.selected.clear();
		state.plan = undefined;
		state.executionId = undefined;
		show($("plan-section"), false);
		show($("progress-section"), false);
		renderResults(result);
		setSearchStatus({ key: "results.count", vars: { n: result.papers.length } });
	} catch (error) {
		setSearchStatus(undefined);
		renderSearchError(
			error?.name === "AbortError" ? t("search.timedOut") : error.message,
		);
	} finally {
		clearTimeout(timer);
		button.disabled = false;
	}
});

function renderSearchError(message) {
	const container = $("search-errors");
	clear(container);
	container.append(el("div", "errors", message));
}

function renderResults(result) {
	const container = $("results");
	clear(container);
	const errors = $("search-errors");
	clear(errors);

	if (Array.isArray(result.errors) && result.errors.length > 0) {
		const box = el("div", "errors");
		box.append(el("strong", undefined, t("results.sourcesFailed")));
		const list = el("ul");
		for (const error of result.errors) {
			list.append(
				el("li", undefined, `${error.provider} (${error.kind}): ${error.message}`),
			);
		}
		box.append(list);
		errors.append(box);
	}

	$("result-meta").textContent =
		result.total === undefined
			? t("results.shown", { n: result.papers.length })
			: t("results.shownOf", { shown: result.papers.length, total: result.total });

	for (const paper of result.papers) {
		container.append(renderPaper(paper));
	}

	show($("results-section"));
	show($("download-bar"));
	updateSelection();
}

function renderPaper(paper) {
	const card = el("article", "paper");
	card.append(el("h3", undefined, paper.title));

	const metaParts = [formatAuthors(paper.authors)];
	if (paper.year !== undefined) metaParts.push(String(paper.year));
	if (paper.venue) metaParts.push(paper.venue);
	if (paper.citationCount !== undefined) {
		metaParts.push(t("paper.citations", { n: paper.citationCount }));
	}
	card.append(el("div", "meta", metaParts.join(" · ")));

	const tags = el("div", "tags");
	if (paper.isOpenAccess === true) tags.append(el("span", "tag oa", t("paper.openAccess")));
	if (paper.isOpenAccess === false) {
		tags.append(el("span", "tag", t("paper.notOpenAccess")));
	}
	for (const field of paper.fieldsOfStudy ?? []) tags.append(el("span", "tag", field));
	if (paper.identifiers?.doi) tags.append(el("span", "tag", `DOI ${paper.identifiers.doi}`));
	if (paper.identifiers?.arxivId) {
		tags.append(el("span", "tag", `arXiv ${paper.identifiers.arxivId}`));
	}
	if (tags.childNodes.length > 0) card.append(tags);

	if (paper.abstract) {
		const details = el("details");
		details.append(el("summary", undefined, t("paper.abstract")));
		details.append(el("p", "abstract", paper.abstract));
		card.append(details);
	}

	const candidates = el("div", "candidates");
	const items = paper.candidates ?? [];
	if (items.length === 0) {
		candidates.append(el("p", "muted", t("paper.noCandidates")));
	}
	for (const candidate of items) {
		candidates.append(renderCandidate(candidate, paper));
	}
	card.append(candidates);
	return card;
}

function renderCandidate(candidate, paper) {
	const label = el("label", "candidate");
	const checkbox = el("input");
	checkbox.type = "checkbox";
	checkbox.dataset.candidateId = candidate.candidateId;
	checkbox.checked = state.selected.has(candidate.candidateId);
	checkbox.addEventListener("change", () => {
		if (checkbox.checked) state.selected.add(candidate.candidateId);
		else state.selected.delete(candidate.candidateId);
		updateSelection();
	});

	const body = el("span", "candidate-body");
	const title = `${candidate.source}${
		candidate.version ? ` · ${candidate.version}` : ""
	}${candidate.license ? ` · ${candidate.license}` : ""}`;
	body.append(el("span", "candidate-title", title));
	body.append(el("span", "candidate-url", candidate.displayUrl));
	body.append(
		el(
			"span",
			"muted",
			`${paper.title.length > 60 ? `${paper.title.slice(0, 57)}...` : paper.title}`,
		),
	);
	label.append(checkbox, body);
	return label;
}

function updateSelection() {
	const count = state.selected.size;
	$("selected-count").textContent = t("download.selected", { n: count });
	$("plan-button").disabled = count === 0;
}

$("plan-button").addEventListener("click", async () => {
	if (state.search === undefined || state.selected.size === 0) return;
	const button = $("plan-button");
	button.disabled = true;
	try {
		const plan = await api("/api/plans", {
			method: "POST",
			body: JSON.stringify({
				searchId: state.search.searchId,
				candidateIds: [...state.selected],
				subdir: $("subdir").value.trim(),
				conflict: $("conflict").value,
				force: $("force").checked,
			}),
		});
		state.plan = plan;
		renderPlan(plan);
	} catch (error) {
		renderSearchError(error.message);
	} finally {
		button.disabled = state.selected.size === 0;
	}
});

function renderPlan(plan) {
	$("plan-root").textContent = plan.rootDisplay ?? plan.root;
	const summary = t("plan.summary", {
		download: plan.summary.download,
		skipped: plan.summary.skipped,
	});
	$("plan-summary").textContent =
		plan.summary.blocked > 0
			? summary + t("plan.blockedSuffix", { blocked: plan.summary.blocked })
			: summary;
	const list = $("plan-items");
	clear(list);
	for (const item of plan.items) {
		list.append(renderPlanItem(item));
	}
	const confirm = $("confirm-button");
	confirm.disabled = plan.summary.download === 0;
	confirm.textContent = t("plan.confirm", { n: plan.summary.download });
	show($("plan-section"));
}

function actionLabel(action) {
	const key = `plan.action.${action}`;
	const label = t(key);
	return label === key ? action : label;
}

function actionClass(action) {
	if (action === "download") return "download";
	if (action === "blocked") return "blocked";
	return "skip";
}

function renderPlanItem(item) {
	const row = el("div", "plan-item");
	const main = el("div", "item-main");
	main.append(el("span", "item-title", item.title));
	main.append(el("span", "item-path", item.relativePath));
	if (item.note) main.append(el("span", "muted", item.note));
	if (item.error) main.append(el("span", "warnings", item.error.message));
	row.append(main);
	row.append(el("span", `action ${actionClass(item.action)}`, actionLabel(item.action)));
	return row;
}

$("dismiss-plan").addEventListener("click", () => {
	show($("plan-section"), false);
});

$("confirm-button").addEventListener("click", async () => {
	if (state.plan === undefined) return;
	const button = $("confirm-button");
	button.disabled = true;
	try {
		const result = await api(`/api/plans/${encodeURIComponent(state.plan.planId)}/execute`, {
			method: "POST",
			body: JSON.stringify({}),
		});
		state.executionId = result.executionId;
		startProgress(state.plan);
		subscribe(result.executionId);
		show($("plan-section"), false);
	} catch (error) {
		button.disabled = false;
		renderSearchError(error.message);
	}
});

function startProgress(plan) {
	state.progressRows = new Map();
	for (const item of plan.items) {
		state.progressRows.set(item.candidateId, {
			title: item.title,
			relativePath: item.relativePath,
			statusKey: "progress.waiting",
			statusClass: "skip",
		});
	}
	state.progressSummary = undefined;
	$("progress-summary").textContent = "";
	$("cancel-button").disabled = false;
	renderProgress();
	show($("progress-section"));
}

function progressRow(candidateId) {
	return document.querySelector(`.progress-item[data-candidate-id="${CSS.escape(candidateId)}"]`);
}

function setRowStatus(row, label, className) {
	const old = row.querySelector(".action");
	const badge = el("span", `action ${className}`, label);
	if (old) old.replaceWith(badge);
	else row.append(badge);
}

function updateProgressBar(row, rowState) {
	let holder = row.querySelector(".item-progress");
	if (!holder) {
		holder = el("div", "item-progress");
		holder.append(el("progress"));
		holder.append(el("span"));
		row.append(holder);
	}
	const bar = holder.querySelector("progress");
	const label = holder.querySelector("span");
	if (rowState.total !== undefined && rowState.total > 0) {
		bar.max = rowState.total;
		bar.value = rowState.bytes;
		label.textContent = t("progress.of", {
			bytes: formatBytes(rowState.bytes),
			total: formatBytes(rowState.total),
		});
	} else {
		bar.removeAttribute("value");
		label.textContent = formatBytes(rowState.bytes);
	}
}

function appendResultActions(row, result) {
	const holder = row.querySelector(".item-progress");
	if (holder) holder.remove();
	const previousActions = row.querySelector(".item-actions");
	if (previousActions) previousActions.remove();
	const pathNode = row.querySelector(".item-path");
	if (pathNode && result.relativePath) pathNode.textContent = result.relativePath;

	const actions = el("div", "item-actions");
	if (result.error) {
		actions.append(el("span", "warnings", result.error.message));
	}
	for (const warning of result.warnings ?? []) {
		actions.append(el("span", "warnings", warning));
	}
	if (result.fileId) {
		const link = el("a", undefined, t("library.preview"));
		link.href = `/api/files/${encodeURIComponent(result.fileId)}`;
		link.target = "_blank";
		link.rel = "noopener";
		actions.append(link);
		const copy = el("button", "secondary", t("copy.path"));
		copy.type = "button";
		copy.addEventListener("click", async () => {
			try {
				await navigator.clipboard.writeText(result.relativePath ?? "");
				copy.textContent = t("copy.copied");
				setTimeout(() => {
					copy.textContent = t("copy.path");
				}, 1500);
			} catch {
				copy.textContent = t("copy.failed");
			}
		});
		actions.append(copy);
	}
	if (actions.childNodes.length > 0) row.append(actions);
}

function renderProgress() {
	const list = $("progress-items");
	clear(list);
	for (const [candidateId, rowState] of state.progressRows) {
		const row = el("div", "progress-item");
		row.dataset.candidateId = candidateId;
		const main = el("div", "item-main");
		main.append(el("span", "item-title", rowState.title));
		main.append(el("span", "item-path", rowState.relativePath));
		row.append(main);
		list.append(row);
		setRowStatus(row, t(rowState.statusKey), rowState.statusClass);
		if (rowState.bytes !== undefined) updateProgressBar(row, rowState);
		if (rowState.result !== undefined) appendResultActions(row, rowState.result);
	}
	updateProgressSummary();
}

function progressStatusKey(status) {
	switch (status) {
		case "downloaded":
			return "progress.downloaded";
		case "skipped_duplicate":
			return "plan.action.skip_duplicate";
		case "skipped_conflict":
			return "plan.action.skip_conflict";
		case "failed":
			return "progress.failed";
		case "canceled":
			return "progress.canceled";
		default:
			return "progress.starting";
	}
}

function progressStatusClass(status) {
	if (status === "downloaded") return "downloaded";
	if (status === "failed") return "failed";
	if (status === "canceled") return "canceled";
	return "skip";
}

function setProgressSummary(summary) {
	state.progressSummary = summary;
	updateProgressSummary();
}

function updateProgressSummary() {
	const node = $("progress-summary");
	const summary = state.progressSummary;
	if (summary === undefined) node.textContent = "";
	else if (summary.text !== undefined) node.textContent = summary.text;
	else node.textContent = t(summary.key, summary.vars);
}

function subscribe(executionId) {
	if (state.source) state.source.close();
	const source = new EventSource(`/api/executions/${encodeURIComponent(executionId)}/events`);
	state.source = source;

	source.addEventListener("item_start", (event) => {
		const data = JSON.parse(event.data);
		const rowState = state.progressRows.get(data.candidateId);
		const row = progressRow(data.candidateId);
		if (!rowState || !row) return;
		rowState.statusKey = "progress.starting";
		rowState.statusClass = "skip";
		setRowStatus(row, t(rowState.statusKey), rowState.statusClass);
	});

	source.addEventListener("item_progress", (event) => {
		const data = JSON.parse(event.data);
		const rowState = state.progressRows.get(data.candidateId);
		const row = progressRow(data.candidateId);
		if (!rowState || !row) return;
		rowState.bytes = data.bytes;
		rowState.total = data.total;
		updateProgressBar(row, rowState);
	});

	source.addEventListener("item_done", (event) => {
		const data = JSON.parse(event.data);
		const result = data.result;
		const rowState = state.progressRows.get(result.candidateId);
		const row = progressRow(result.candidateId);
		if (!rowState || !row) return;
		rowState.statusKey = progressStatusKey(result.status);
		rowState.statusClass = progressStatusClass(result.status);
		rowState.result = result;
		if (result.relativePath) rowState.relativePath = result.relativePath;
		setRowStatus(row, t(rowState.statusKey), rowState.statusClass);
		appendResultActions(row, result);
	});

	source.addEventListener("error", (event) => {
		if (event.data) {
			try {
				const data = JSON.parse(event.data);
				setProgressSummary({ text: data.message });
			} catch {
				setProgressSummary({ key: "progress.errorReported" });
			}
		}
	});

	source.addEventListener("summary", (event) => {
		const data = JSON.parse(event.data);
		const summary = data.summary;
		setProgressSummary({
			key: "progress.summary",
			vars: {
				downloaded: summary.downloaded,
				duplicate: summary.skippedDuplicate,
				skipped: summary.skippedConflict,
				failed: summary.failed,
				canceled: summary.canceled,
			},
		});
		$("cancel-button").disabled = true;
		source.close();
		state.source = undefined;
		void loadLibrary();
	});

	source.onerror = () => {
		if (source.readyState === EventSource.CLOSED) {
			setProgressSummary({ key: "progress.closed" });
		}
	};
}

$("cancel-button").addEventListener("click", async () => {
	if (state.executionId === undefined) return;
	$("cancel-button").disabled = true;
	try {
		await api(`/api/executions/${encodeURIComponent(state.executionId)}/cancel`, {
			method: "POST",
			body: JSON.stringify({}),
		});
		setProgressSummary({ key: "progress.canceling" });
	} catch (error) {
		setProgressSummary({ text: error.message });
		$("cancel-button").disabled = false;
	}
});

$("library-refresh").addEventListener("click", () => {
	void loadLibrary();
});

$("language").addEventListener("change", (event) => {
	setLanguage(event.target.value);
});

$("kb-refresh").addEventListener("click", () => {
	if (!state.kbEnabled) return;
	void loadKnowledgeBases();
	void loadKbTasks();
});

$("kb-select").addEventListener("change", async (event) => {
	if (!state.kbEnabled) return;
	const id = event.target.value;
	state.activeKbId = id.length === 0 ? undefined : id;
	state.kbPoll = 0;
	state.kbDetail = undefined;
	state.kbResults = undefined;
	renderKbResults(undefined);
	setKbSearchStatus(undefined);
	if (state.activeKbId === undefined) renderKbDetail(undefined);
	else await loadKbDetail(state.activeKbId);
});

$("kb-create").addEventListener("click", async () => {
	if (!state.kbEnabled) return;
	const name = $("kb-name").value.trim();
	if (name.length === 0) {
		$("kb-name").focus();
		return;
	}
	$("kb-create").disabled = true;
	try {
		const created = await api("/api/knowledge-bases/create", {
			method: "POST",
			body: JSON.stringify({ name }),
		});
		$("kb-name").value = "";
		await loadKnowledgeBases(created.id);
		setKbStatus({ key: "kb.created", vars: { name: created.name } });
	} catch (error) {
		setKbStatus({ text: error.message });
	} finally {
		$("kb-create").disabled = false;
	}
});

$("kb-delete").addEventListener("click", async () => {
	if (!state.kbEnabled || state.activeKbId === undefined) return;
	if (!window.confirm(t("kb.confirmDelete"))) return;
	$("kb-delete").disabled = true;
	try {
		await api("/api/knowledge-bases/remove", {
			method: "POST",
			body: JSON.stringify({ knowledgeBaseId: state.activeKbId }),
		});
		state.activeKbId = undefined;
		state.kbDetail = undefined;
		state.kbResults = undefined;
		renderKbResults(undefined);
		setKbSearchStatus(undefined);
		await loadKnowledgeBases();
	} catch (error) {
		setKbStatus({ text: error.message });
	} finally {
		$("kb-delete").disabled = false;
	}
});

$("kb-add").addEventListener("click", async () => {
	if (!state.kbEnabled || state.activeKbId === undefined) return;
	const paperKey = $("kb-add-paper").value;
	if (paperKey.length === 0) return;
	$("kb-add").disabled = true;
	try {
		const result = await api("/api/knowledge-bases/papers/add", {
			method: "POST",
			body: JSON.stringify({ knowledgeBaseId: state.activeKbId, paperKeys: [paperKey] }),
		});
		await loadKnowledgeBases(state.activeKbId);
		setKbStatus({
			key: "kb.added",
			vars: { added: result.added, already: result.already },
		});
	} catch (error) {
		setKbStatus({ text: error.message });
	} finally {
		$("kb-add").disabled = false;
	}
});

$("kb-reindex").addEventListener("click", async () => {
	if (!state.kbEnabled || state.activeKbId === undefined) return;
	$("kb-reindex").disabled = true;
	try {
		const result = await api("/api/knowledge-bases/reindex", {
			method: "POST",
			body: JSON.stringify({ knowledgeBaseId: state.activeKbId, force: true }),
		});
		if (result.textOnly) setKbStatus({ key: "kb.textOnlyNotice" });
		else setKbStatus({ key: "kb.indexQueued", vars: { n: result.enqueued } });
		state.kbPoll = 0;
		const id = state.activeKbId;
		setTimeout(() => {
			if (state.activeKbId === id) {
				void loadKbDetail(id);
				void loadKbTasks();
			}
		}, 1_200);
	} catch (error) {
		setKbStatus({ text: error.message });
	} finally {
		$("kb-reindex").disabled = false;
	}
});

$("library-search-form").addEventListener("submit", async (event) => {
	event.preventDefault();
	const query = $("library-query").value.trim();
	if (query.length === 0) return;
	const button = $("library-search-button");
	button.disabled = true;
	setLibrarySearchStatus({ key: "kb.searching" });
	try {
		if (state.defaultKbId === undefined && state.kbEnabled) {
			await loadKnowledgeBases(state.activeKbId);
		}
		if (state.defaultKbId === undefined) {
			setLibrarySearchStatus({ key: "library.searchNeedsIndex" });
			return;
		}
		const result = await api("/api/knowledge-bases/retrieve", {
			method: "POST",
			body: JSON.stringify({ knowledgeBaseId: state.defaultKbId, query }),
		});
		state.libraryResults = result;
		renderLibraryResults(result);
		setLibrarySearchStatus({
			key: "kb.results",
			vars: { n: result.hits.length },
			modeKey: result.mode,
		});
	} catch (error) {
		state.libraryResults = undefined;
		renderLibraryResults(undefined);
		setLibrarySearchStatus({ text: error.message });
	} finally {
		button.disabled = false;
	}
});

for (const button of document.querySelectorAll(".nav-item[data-page]")) {
	button.addEventListener("click", () => navigate(button.dataset.page));
}

setupUploads();

$("kb-search-form").addEventListener("submit", async (event) => {
	event.preventDefault();
	if (!state.kbEnabled) return;
	if (state.activeKbId === undefined) {
		setKbSearchStatus({ key: "kb.selectFirst" });
		return;
	}
	const query = $("kb-query").value.trim();
	if (query.length === 0) return;
	const button = $("kb-search-button");
	button.disabled = true;
	setKbSearchStatus({ key: "kb.searching" });
	try {
		const result = await api("/api/knowledge-bases/retrieve", {
			method: "POST",
			body: JSON.stringify({ knowledgeBaseId: state.activeKbId, query }),
		});
		state.kbResults = result;
		renderKbResults(result);
		setKbSearchStatus({
			key: "kb.results",
			vars: { n: result.hits.length, modeKey: result.mode },
		});
	} catch (error) {
		state.kbResults = undefined;
		renderKbResults(undefined);
		setKbSearchStatus({ text: error.message });
	} finally {
		button.disabled = false;
	}
});

$("chat-new").addEventListener("click", newChat);
$("chat-form").addEventListener("submit", sendChat);
$("chat-stop").addEventListener("click", () => {
	if (state.chatController === undefined) return;
	setChatStatus({ key: "chat.stopping" });
	state.chatController.abort();
});
$("chat-scope").addEventListener("change", () => {
	if (state.chatConversationId !== undefined) return;
	state.chatSources = [];
});

boot();

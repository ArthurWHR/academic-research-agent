# 项目笔记

本文件是给后续会话和开发者看的交接笔记，补充 README 没有展开的部分。
项目当前实现 phase 1（论文搜索）、phase 2（PDF 下载 + 本地 Web UI）、phase 3（SQLite、Library、持久化搜索快照、PDF 解析、Chunk 入库、通用任务表与 worker 解析）、phase 4（知识库、Embedding、索引任务、FTS5 + 向量混合检索）、本地优先工作台（多文件 PDF 上传、自动索引、内置 My Library、左侧导航 + 右侧工作区）以及 phase 5（带引用的 Research Chat、SSE 流式、会话持久化）。

当前开发机器的模型、服务和参数快照见 [docs/current-setup.md](docs/current-setup.md)。真实 key 只在 `.env.local`，不提交。

## 分层与依赖方向

依赖严格单向向下。domain 和 search 核心不 import Pi。

```
src/cli/search.ts        入口：手写参数解析 -> SearchQuery -> 打印结果
src/cli/agent.ts         入口：组装 agent -> 模型调用 paper_search
src/cli/ui.ts            入口：组装搜索 + 下载 + 本地 UI
src/tools/paper-search.ts  Pi 边界：schema 校验 + 输出格式化
src/agent.ts             Pi 边界：provider / model / system prompt / tools
src/search/factory.ts    组装：providers + http + apiKeys + ranker
src/search/service.ts    调度：并发、部分失败、去重、排序、截断
src/search/dedupe.ts     合并：并查集分组 + 字段合并规则
src/search/rank.ts       Ranker 接口（当前为恒等实现）
src/search/providers/    OpenAlex / Semantic Scholar 适配器
src/download/service.ts  下载计划 + 执行：去重、冲突、并发、事件
src/download/fetch-pdf.ts 流式下载：redirect、超时、重试、魔数、hash
src/download/url-guard.ts URL 协议、私网地址、DNS 固定、重定向校验
src/download/finalize.ts 独占原子落盘（link / COPYFILE_EXCL）
src/download/manifest.ts 追加式 JSONL 索引
src/ui/server.ts         仅 loopback 的 UI 服务：令牌、Origin、SSE、上传、文件预览
src/ui/public/           零构建工作台页面（侧栏 + 面板）
src/store/               SQLite 连接、迁移、Repository、manifest 导入
src/library/             Library 用例：登记论文/文件、列表、软删除
src/parse/               PDF 解析端口、unpdf 适配器、Chunk 切分、解析服务、worker
src/tasks/               进程内任务运行器：并发、取消、重启恢复
src/embedding/           Embedding 端口、endpoint/model_key 规范化、OpenAI-compatible 适配器
src/knowledge/           知识库用例：成员、状态、增删、Reindex
src/rag/                 索引服务、混合检索、FTS 查询构建、RRF
src/answer/              ChatModel 端口、Pi/OpenCode Go 适配器、AnswerService、引用校验、prompt
src/domain/              纯数据与纯函数（Paper、Query、identifiers、pdf、download、download-path、document、chunk、task、search-snapshot、knowledge-base、retrieval、answer）
src/transport/http.ts    基础设施：fetch 注入、超时、重试、响应体上限（仅搜索 JSON）
src/config.ts            环境变量解析
src/index.ts             公开 API
```

三条执行路径：

- 直接搜索：CLI -> `createSearchService` -> `service.search`
- Agent：CLI -> `createResearchAgent` -> 模型 -> `paper_search` tool -> `service.search`
- UI：`cli/ui.ts` -> `startUiServer` -> `SearchService` / `DownloadService`

搜索与下载在 `PaperSearcher` 接口和 `SearchOutcome` 处汇合；下载只消费 `Paper.pdfCandidates`，不反向依赖搜索实现。

## 核心模式

| 模式 | 落点 | 说明 |
| --- | --- | --- |
| 端口-适配器 | `SearchProvider` | service 只认识接口，加数据源只改 factory |
| 依赖注入 | `SearchContext`、`SearchServiceOptions`、factory 默认参数 | 测试可注入 fake http/provider |
| 策略模式 | `Ranker` | 当前恒等；顺序由 provider priority、Promise.all、并查集决定 |
| 防腐层 | `*.types.ts` | 外部 JSON 只在适配器边界校验一次 |
| 值对象 | `Paper` 全 readonly | 不冻结、不复制，靠类型约束 |
| 判别联合 | `{ kind: "page" } \| { kind: "error" }` | 结果分支可检查 |
| 失败即数据 | `SearchError` | 单个 provider 失败不中断整体 |
| 分级降级 | factory 条件加入 S2 | 无 key 时少一个数据源，系统仍可用 |
| 边界规范化 | `identifiers.ts` | DOI/arXiv/标题在适配器边缘统一 |
| 可选字段"有才放" | 全项目 | `...(x === undefined ? {} : { x })`，区分"没有"与"空" |
| 端口-适配器 | `PdfFetcher` | 下载核心不依赖 `node:http` 的具体实现，测试可注入 fake fetcher |
| 计划-执行分离 | `DownloadService` | `plan` 不联网；`execute` 只接受已批准计划 |
| 服务端持有引用 | UI candidate id | 浏览器只传 `searchId` 内的 candidate id，URL 与路径永远由服务端派生 |
| 流式校验 | `fetch-pdf.ts` | 边下边计数/哈希，同时检查魔数，失败即删 `.part` |
| 独占落盘 | `finalize.ts` | `link` 优先，`COPYFILE_EXCL` 兜底，绝不覆盖 |
| 事件流 | `DownloadEvent` | SSE 同时作为进度、结果与摘要的单一通道 |

## 错误处理分层

```
HttpError（transport，状态码 + Retry-After）
  -> ProviderError（适配器，映射成 SearchErrorKind）
  -> SearchError（service，加上 provider 名，收集进 errors）
  -> isError / exitCode（tool / CLI）

DownloadFailure（fetch-pdf / url-guard / finalize）
  -> DownloadError（service，加上 code / retryable）
  -> DownloadResult（逐项状态）
  -> SSE 事件 / HTTP 400 / 404
```

唯一继续上抛错误的情况：`signal.aborted`，因为取消是用户意图（搜索与下载都是）。

## 运行

```bash
npm install

# 直接搜索，不需要任何 key（只用 OpenAlex）
npm run search -- "retrieval augmented generation" --limit 5

# Agent，需要 .env.local 里的 key
npm run agent -- "Find recent papers about retrieval evaluation."

# 本地 UI：上传 PDF、自动解析/索引、工作台检索、搜索与下载
npm run ui
```

`search`、`agent` 和 `ui` 都会先跑 build，并用 `node --env-file-if-exists=.env.local` 加载本地配置。UI 只绑 `127.0.0.1`；启动时打印的 URL 在 fragment 里带启动令牌，页面用它换 HttpOnly session cookie。

## Agent 的 provider 配置

`src/agent.ts` 支持三个 provider，通过 `RESEARCH_PROVIDER` 选择：

| PROVIDER | 默认 MODEL | 需要环境变量 |
| --- | --- | --- |
| `anthropic` | `claude-sonnet-5-5` | `ANTHROPIC_API_KEY` |
| `deepseek` | `deepseek-flash` | `DEEPSEEK_API_KEY` |
| `opencode-go` | `deepseek-v4.1-flash` | `OPENCODE_API_KEY` |

`opencode-go` 使用 Pi 内置的 `opencodeGoProvider`，自动设置 `https://opencode.ai/inference/go/openai/v1` 和必需的 `x-opencode-session` header；`createResearchAgent` 会为每次运行生成稳定的 `sessionId`。

配置文件放在项目根目录 `.env.local`（已加入 `.gitignore`），模板见 `.env.example`。

注意：`deepseek-flash` 和 `deepseek-v4.1-flash` 都是**模型 id**，显示名分别是 "DeepSeek V4.1 Flash" 与 "DeepSeek V4.1 Flash 1017"。`RESEARCH_MODEL` 必须写 id；OpenCode Go 的 key 不能填到 `DEEPSEEK_API_KEY`。

`PROVIDER_FACTORIES` 是扩展点；新增 provider 只需 import 它的 factory 并加一条映射。

## 测试

```bash
npm test          # vitest，全离线
npm run typecheck
npm run build
```

测试替身：`test/fake-http.ts`、`test/fake-provider.ts`、`test/fixtures/`、各下载测试里的 fake `PdfFetcher` 与本地 HTTP 服务。
一个源文件对应一个测试文件。

`vitest.config.ts` 固定 `pool: "vmForks"`：当前 Node 26.14 + Vitest 4.1.12 下 threads/forks 池会在套件初始化时失败（"failed to find the current suite"）。这是运行环境兼容，不是测试逻辑问题。

## 阅读时的注意点

- **参数解析有三份**：`cli/search.ts` 手写、`paper-search.ts` 用 schema 声明、约束值在 `domain/query.ts`。改约束需要同步多处。
- **顺序是隐式的**：`providerOrderRanker` 不排序，正确顺序依赖三个不显眼的性质——provider 按 priority 排序、`Promise.all` 保持输入顺序、并查集取最小下标为根。改任一处会静默改变结果顺序。
- **`paperDedupKeys` 不参与业务去重**：它返回所有 key（含标题），而 `dedupePapers` 的规则是"有强标识就不比标题"。该函数仅用于测试与检视。
- **`mergePapers` 里 `?? primary.title` 是冗余兜底**：`title` 是必填字段，该分支不会生效。
- **上传文件按哈希命名**：`<downloadRoot>/uploads/<sha256>.pdf`，原文件名只用来生成标题；不要按原文件名找磁盘文件。
- **上传上限复用下载上限**：`RESEARCH_DOWNLOAD_MAX_BYTES` 同时限制本地 PDF 上传（默认 100 MB）。
- **上传是原始字节 + header**：`POST /api/uploads`，文件名放在 URI 编码的 `x-file-name`，不是 multipart；多选由前端并发多个请求。
- **service 没有整体超时**：单次 HTTP 有超时，但 `Promise.all` 等最慢的 provider。UI 的 `/api/search` 另有 30 秒整体 deadline（`searchTimeoutMs` 可被测试覆盖），超过后返回 504；CLI 仍只依赖单次 HTTP 超时。
- **429 不硬等**：`FetchHttpClient` 只在 `Retry-After` ≤ 5 秒时重试；更长的等待立即返回 `HttpError`，避免 OpenAlex 共享额度耗尽时让交互搜索挂起一分钟。`OPENALEX_API_KEY` 会给请求独立的每日额度。
- **搜索与下载不共用 HTTP 客户端**：`transport/http.ts` 按文本读、8MB 上限，只适合搜索 JSON；PDF 走 `download/fetch-pdf.ts` 的二进制流式路径。
- **UI 的 candidate id 只对一次搜索快照有效**：搜索快照 15 分钟过期，计划 1 小时过期；执行事件最多保留 5000 条。页面刷新后需要重新搜索。
- **文件的真相在磁盘，不在 manifest**：manifest 是追加式派生索引；加载时跳过坏行，下载前会检查文件是否仍然存在，缺失则视为 stale 并重新下载。
- **`force` 不是覆盖**：它会跳过 manifest 命中和现有文件名，选择 `name (2).pdf` 之类的新名字，绝不覆盖用户已有文件。
- **路径预留按小写比较**：为了 Linux 与 Windows 行为一致，计划内的文件名校验使用小写键；在大小写敏感文件系统上可能多改一次名，但不会写坏。
- **DNS 固定**：每一跳通过 socket `lookup` 钩子连接已校验的地址，避免校验与连接之间的 rebinding 窗口；残余风险（无 `O_NOFOLLOW` 的路径组件、无 hardlink/COPYFILE_EXCL 的文件系统）记录在 `docs/phase2-download.md`。
- **UI 是本地工具**：只绑 `127.0.0.1`，校验精确 `Host` 和 `Origin`，令牌放 URL fragment 并换成 HttpOnly + SameSite=Strict cookie；不提供远程访问。
- **Windows 系统代理**：Node 不读 Internet Settings，`installProxyFromEnv()` 在无标准代理变量时自动读取系统代理，并把 loopback 加入 `NO_PROXY`，避免本地 embedding 服务被代理；`RESEARCH_USE_SYSTEM_PROXY=0` 可关闭。

## 下一阶段

- 可选：把 `AnswerService` 暴露成 agent 工具；多轮追问的查询改写；证据阈值调优。
- 可选后续：`beforeToolCall` 审批、断点续传、多实例目录锁、PDF 首页缩略图、向量扫描指标达到阈值后引入 ANN。
- 这些都不需要修改搜索或下载契约。

## 上传与工作台约定（本地优先）

- UI 是左侧导航 + 右侧工作区：Dashboard / My Library / Search Papers / Collections / Research Chat（占位）。核心路径是上传，搜索是辅助入口。
- `POST /api/uploads` 接收原始文件字节（一次一个文件，多选由前端并发 2 个请求），文件名放在 `x-file-name`（URI 编码）。服务端流式写临时文件、校验 `%PDF-`、计算 SHA-256，按 `<downloadRoot>/uploads/<sha256>.pdf` 落盘；同字节重复上传是幂等操作。
- 上传成功后登记 `papers` / `files` / `library_items`，追加 manifest（因此 `/api/files/:fileId` 可预览），并排队 `parse`；解析成功后现有 hook 自动排队 `index`。
- 内置知识库 `My Library`（`DEFAULT_KNOWLEDGE_BASE_NAME`）是隐藏索引：每次 Library 登记都会通过 `LibraryService.onRegistered` 自动加入；Library 页面用它的 id 调用现有 retrieve 接口。它由 `ensureDefault()` 创建，服务端拒绝删除（409）；Collections 页面和侧栏只展示非默认知识库。
- 从 Library 软删除会通过 `onRemoved` 同步删除 My Library 的成员行；文件、Chunk、向量与其它 Collections 的成员关系都保留。启动时会把已有 Library 论文一次性补进 My Library（`addToDefaultMany`）。
- 因此不需要“先建知识库再上传”：上传或下载完成即进入 My Library 索引；是否生成向量仍取决于 `RESEARCH_EMBEDDING_*`。
- `GET /api/library` 现在会附带 `index.state / chunkCount / embeddedChunkCount`，前端据此显示“已索引 / 部分索引 / 索引中 / 未解析 PDF / 仅关键词”，并在 pending/partial 时轮询。

## Research Chat 约定（Phase 5）

- `AnswerService` 只依赖 `HybridRetriever`、`KnowledgeBaseService`、`ConversationRepository` 和 `ChatModel` 端口；测试用 fake model，不联网。
- 检索范围：`library` 解析为内置 My Library；`collection` 使用指定知识库 id。已有会话的范围不可变，切换范围需要新会话。
- LLM 走 Pi 的 `opencode-go` provider；`sessionId` 使用 conversation id，Pi 自动加 `x-opencode-session`。
- 模型输出是纯文本，引用标记为 `[n]`；证据不足时只输出 `INSUFFICIENT_EVIDENCE`。这样可以直接流式转发 `text_delta`。
- 引用校验只接受本次检索到的 source 编号；越界或没有引用 -> `insufficient_evidence`，不保存 citations。引用是快照，不对 `chunks` 建外键，重新解析不会破坏历史答案。
- 消息状态：`running / complete / insufficient_evidence / failed / canceled / interrupted`；启动时把遗留的 `running` 标记为 `interrupted`。
- 会话/消息/引用表为迁移 v4：`conversations / messages / message_citations`。
- SSE 事件：`start / delta / done / error`；客户端断开触发 abort，保存 `canceled`。服务端同时保留非流式 `POST /api/chat`。

## 知识库与检索约定（Phase 4）

- 论文与知识库是多对多；`chunks` / `embeddings` 属于论文与文档，不随 KB 归属复制。从一个 KB 移除论文只删 `knowledge_base_papers` 一行；从 Library 移除是软删除，文档、chunk、向量都保留。删除 KB 只级联成员行。
- `embeddings.model_key` 为 `openai-compatible:v1:<规范 endpoint>:<model>@<dimensions|auto>`；endpoint 去掉默认端口、查询、fragment 和尾部斜杠后参与 key，因此同一配置的不同 URL 写法不会重复索引。换模型/endpoint/维度得到新 key，旧向量保留但检索不可见。
- 索引任务按 `(paper, 活跃文档, model_key)` 去重；幂等键 `index:<paperId>:<documentId>:<modelKey>`。失败/取消后再次入队会省略幂等键以便真正重试；排队/运行/已成功则复用。
- `IndexService` 每批向量独立事务写入；写前重新校验活跃文档（id、`parsedAt`、`chunkCount`）并确认本批 chunk 仍存在。重新解析替换 chunk 后，旧任务以 `superseded: true` 结束，不会写入失效向量。
- `active_documents` 视图与 `DocumentRepository.findByPaperId` 规则一致：优先 `ready`，再按 `created_at DESC, rowid DESC`。FTS 与向量扫描都 join 该视图，旧解析版本不会进入结果。
- 检索 = BM25 top-N + 向量 cosine top-N + RRF(k=60)；无 provider 或知识库无向量时纯 FTS；查询 embedding 失败降级为 FTS + warning。向量用 `StatementSync.iterate()` 流式扫描，返回并记录 `scanned / scored / skipped / candidates / durationMs`，同时打印 `[retrieval]` 日志。
- 向量以 BLOB 存储归一化后的 little-endian Float32；检索时点积即余弦。维度不匹配的行跳过并给出 warning。
- 解析成功后 UI 组合根调用 `KnowledgeBaseService.enqueueForPaper`，只给已属于 KB 且已有 ready 文档的论文补索引。

## 解析约定（Phase 3B）

- `PdfParser` 端口在 `src/parse/parser.ts`；生产使用 `WorkerPdfParser`，每个 PDF 启动一个 worker，取消时直接 terminate。
- `UnpdfParser` 用 `extractTextItems` 保留页码、字号和行；按字号 + 编号/常见标题识别章节。扫描版 PDF（可提取文本 < 20 字符）返回 `no_text`，不做 OCR。
- `chunkDocument` 目标约 3200 字符、最多 4800、重叠 400；不跨章节边界；记录 `pageStart/pageEnd/sectionPath/charStart/charEnd/contentHash`。
- 章节按行生效：同一页多个标题时，标题行之后才切换到新章节。
- 解析幂等键是 `sha256 + parserVersion + chunkerVersion`；`markRunning` 先写 `running`，成功后 `replaceParsed`，失败写 `failed` 且不覆盖已有的 `ready` 结果。
- `chunks_fts` 是 FTS5 external-content 表，触发器随 `chunks` 插入/删除/更新同步。
- `tasks` 由 `TaskRunner` 驱动；`recoverInterrupted()` + `TaskRunner.recover()` 处理进程重启。
- 下载完成时 UI 调用 `LibraryService.registerDownloaded`，随后 `enqueueParse(fileId)`；Library 页面轮询直到 `ready/failed`，也提供 Reparse。

## 持久化约定（Phase 3）

- `data/research.db` 是新的查询来源；`<downloadRoot>/.manifest.jsonl` 只在数据库为空时导入一次，之后作为兼容/审计格式继续追加。
- `papers.paper_key` 是规范键，`paper_keys` 保存全部别名；论文后来获得 DOI 时只增加别名并尽量升级规范键，不会创建第二条记录。
- 搜索快照持久化在 `searches / search_papers / search_candidates`；`candidateId` 是随机 opaque id，URL 永远留在服务端。
- 下载完成时，UI 的 `item_done` 事件触发 `LibraryService.registerDownloaded`，写入 `files` 与 `library_items`。Library 删除是软删除，文件字节仍留在磁盘。
- `tasks` 是通用长任务表；状态为 `queued / running / succeeded / failed / canceled / interrupted`，`recoverInterrupted()` 用于进程重启后标记中断任务。
- 迁移 SQL 写在 `src/store/migrations.ts` 中，按版本追加，不修改已应用条目。

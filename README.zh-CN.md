# Academic Research Agent

基于 Pi 构建的模块化学术研究工作台。核心流程是**本地优先**：上传自己的 PDF，自动解析、切片、Embedding 并建立索引，形成个人论文库；学术搜索与开放获取下载作为辅助入口保留。

项目有意放在 Pi monorepo 之外：它消费已发布的 `@earendil-works/*` 包，并维护自己的发布、检查和依赖策略。

[English](README.md)

## 范围

已实现：

- 与 provider 无关的 `Paper` 领域模型。
- `SearchProvider` 契约，两个实现：OpenAlex（默认）和 Semantic Scholar（配置 key 后启用）。
- `SearchService`：向多个 provider 分散请求、保留部分结果、去重、排序、分页。
- 面向 `@earendil-works/pi-agent-core` 的 `paper_search` 工具。
- 最小化的 agent 组装，以及三个 CLI 入口。
- `DownloadService`：生成下载计划、校验并执行用户已批准的 PDF 批量下载。
- 左侧导航 + 右侧工作区的本地 Web UI：Dashboard、My Library、Search Papers、Collections。
- 多文件本地 PDF 上传：魔数校验、SHA-256 去重、自动解析/切片/Embedding/索引，以及内置 **My Library** 索引；搜索是辅助入口。
- SQLite（`./data/research.db`）：论文、文件、Library、搜索快照、文档、Chunk、任务与知识库。
- `unpdf` 解析：保留页码、启发式章节识别、按章节切片、FTS5 全文索引。
- 知识库（Collections）多对多成员关系、OpenAI 兼容 Embedding、按论文索引任务、BM25 + 向量 RRF 混合检索；没有 Embedding 配置时退化为纯关键词。
- 带引用的研究问答：基于检索的答案、校验过的 Chunk 引用、SSE 流式输出、持久化会话，以及可点击跳转的 PDF 页码。
- URL 安全检查（私网地址、重定向、DNS 固定）、有界流式下载、PDF 魔数校验、原子落盘、JSONL manifest。
- 离线测试：fake provider、录制的 fixture、注入的 HTTP、本地假 HTTP 服务，不联网。

未实现：

- 面向 agent 的 RAG 工具（Research Chat 目前只在 UI 中）。
- 扫描版 PDF 的 OCR；这类文件会报告为 `no_text`。
- ANN 向量索引；当前在 SQLite 中暴力扫描并记录指标。
- 缓存或断点续传下载。
- 远程访问或多用户账号。

## 架构

依赖方向向下。domain 与 search 核心不 import Pi。

```
src/cli/             CLI 入口
  search.ts            直接搜索命令
  agent.ts             pi-agent-core agent 命令
  ui.ts                本地 Web UI 命令

src/tools/           Pi 边界
  paper-search.ts      AgentTool 适配器

src/search/          编排
  provider.ts          SearchProvider 契约与带类型的错误
  service.ts           分发、部分失败、去重、排序、截断
  dedupe.ts            身份键与元数据合并
  rank.ts              Ranker 接口（当前为 provider 顺序）
  factory.ts           provider 组装
  providers/
    openalex.ts                请求、错误映射、wire -> domain
    openalex.types.ts          wire schema 与校验
    semantic-scholar.ts        请求、错误映射、wire -> domain
    semantic-scholar.types.ts  wire schema 与校验

src/download/        PDF 下载
  fetcher.ts           PdfFetcher 契约
  fetch-pdf.ts         流式 HTTP、重定向、超时、重试
  url-guard.ts         协议、DNS、私网地址与重定向校验
  finalize.ts          独占式原子落盘
  manifest.ts          追加式 JSONL 索引
  errors.ts            DownloadFailure 与错误映射
  service.ts           计划、去重、冲突、执行、事件

src/ui/              本地 Web UI
  server.ts            仅 loopback 的服务、令牌认证、API、SSE、上传接口、文件服务
  public/              零构建的侧栏 + 工作区 HTML/CSS/JS

src/store/           持久化
  database.ts          SQLite 连接与嵌套事务
  migrations.ts        有序 schema 迁移
  *-repository.ts      papers、files、library、searches、tasks、documents、chunks、
                       knowledge bases、embeddings、retrieval
  manifest-import.ts   一次性的 Phase 2 manifest 导入

src/library/         文库用例
  library-service.ts   登记论文/文件/上传、列表、软删除、索引钩子

src/parse/           PDF 解析与切片
  parser.ts            PdfParser 契约与带类型的错误
  unpdf-parser.ts      unpdf/pdf.js 适配器，保留页码与标题
  chunker.ts           页码与章节感知的切片
  parse-service.ts     读取文件、解析、切片、持久化
  parse-worker.ts      worker 线程入口
  worker-parser.ts     主线程 worker 包装

src/tasks/           进程内持久任务运行器
  task-runner.ts       队列、并发、取消、重启恢复

src/embedding/       Embedding 端口与 OpenAI 兼容适配器
  provider.ts          EmbeddingProvider、规范 model key、endpoint 规范化
  openai-compatible.ts /embeddings 客户端，批处理、重试与校验
  factory.ts           provider 组装（缺少配置 -> 纯关键词模式）

src/knowledge/       知识库用例
  knowledge-base-service.ts  成员、状态、增删、reindex、内置 My Library

src/rag/             检索与索引
  index-service.ts     活跃文档的批量 Embedding，失效写入保护
  hybrid-retriever.ts  BM25 + 向量扫描、RRF 融合、可引用命中、扫描指标
  fts-query.ts         安全的 FTS5 MATCH 构建
  rrf.ts               倒数排名融合

src/answer/          带引用的问答
  model.ts             ChatModel 流式端口与类型化错误
  pi-chat-model.ts     OpenCode Go 适配器（Pi provider、session header）
  answer-service.ts    检索、prompt、流式、校验、持久化
  citations.ts         [n] 提取与快照校验
  prompt.ts            来源围栏的 RAG prompt

src/domain/          纯数据
  paper.ts             Paper、Author、Identifiers、PdfCandidate
  query.ts             SearchQuery、SearchPage、限制
  identifiers.ts       DOI/arXiv/OpenAlex 规范化与稳定键
  pdf.ts               PDF URL 规范化（用于去重）
  download.ts          下载计划、结果与错误类型
  download-path.ts     文件名、子目录与根目录包含规则
  document.ts          文档版本、章节与解析状态
  chunk.ts             切片草稿与持久化切片
  task.ts              持久任务类型、状态与 payload
  search-snapshot.ts   持久化搜索结果与 candidate id
  knowledge-base.ts    知识库与索引状态
  retrieval.ts         检索命中与扫描指标
  answer.ts            会话、带引用答案与流式事件

src/transport/       基础设施
  http.ts              fetch 注入、超时、响应体上限、重试（仅搜索 JSON）
  proxy.ts             标准代理变量 + Windows Internet Settings 发现

src/config.ts        环境变量解析
src/agent.ts         pi-agent-core 组装
src/index.ts         公开导出
```

为什么这样拆分：

- `domain` 不依赖 HTTP 或 Pi，可独立测试与复用。
- `providers` 只把一个 API 翻译成 `Paper`；不重试、不排序、不合并。
- `service` 负责跨 provider 的行为；不认识任何 API 的具体形状。
- `tools` 只校验参数并格式化输出；不含搜索逻辑。
- `transport` 负责搜索 JSON 的重试与超时；provider 把 HTTP 失败映射成带类型的 `ProviderError`。
- `download` 是独立的端口-适配器：计划是纯逻辑，执行负责流式字节，UI 只传 candidate id。
- `ui` 是搜索、下载与文库的适配器；绝不接受浏览器传来的 URL 或文件系统路径。上传只传字节和文件名头，所有存储路径由服务端派生。

下载的威胁模型、失败矩阵和 API 见 [docs/phase2-download.md](docs/phase2-download.md)。设计模式、隐式顺序假设、provider 配置和已知粗糙点见 [NOTES.md](NOTES.md)。

## 安装

需要 Node 22.19 或更新版本；本工作副本在 Node 26.14.0 上开发和测试。Node 不需要虚拟环境：`node_modules` 是项目本地的。可移植性来自固定 Node 版本、lockfile 和 `npm ci`。

```bash
# 使用 fnm、nvm 或 asdf：.nvmrc 和 .node-version 固定 Node 26.14.0。
npm install
npm test
npm run typecheck
```

其他机器：

```bash
nvm use
npm ci
```

`npm ci` 需要 `package-lock.json`。首次安装后请提交它。

## 环境变量

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `OPENALEX_BASE_URL` | `https://api.openalex.org` | 代理或测试服务器用的覆盖地址 |
| `OPENALEX_MAILTO` | 未设置 | OpenAlex 礼貌池的联系邮箱；可选 |
| `OPENALEX_API_KEY` | 未设置 | OpenAlex 独立每日额度的 key；2026 年起强烈建议配置 |
| `SEMANTIC_SCHOLAR_API_KEY` | 未设置 | 启用 Semantic Scholar 作为第二个数据源 |
| `SEMANTIC_SCHOLAR_BASE_URL` | `https://api.semanticscholar.org` | 代理或测试服务器用的覆盖地址 |
| `RESEARCH_HTTP_TIMEOUT_MS` | `15000` | 单次尝试超时 |
| `RESEARCH_HTTP_MAX_ATTEMPTS` | `3` | 429/5xx 与网络失败的重试次数 |
| `RESEARCH_DEFAULT_LIMIT` | `10` | 每次搜索的默认结果数 |
| `HTTPS_PROXY` / `HTTP_PROXY` | 未设置 | 搜索 API 与 PDF 下载的出站代理；支持 `NO_PROXY` |
| `RESEARCH_USE_SYSTEM_PROXY` | Windows 上 `1` | 未设置代理变量时跟随 Windows Internet Settings |
| `RESEARCH_PROVIDER` | `anthropic` | `npm run agent` 使用的 provider：`anthropic`、`deepseek` 或 `opencode-go` |
| `RESEARCH_MODEL` | 按 provider | `npm run agent` 使用的模型；默认 `claude-sonnet-5-5`、`deepseek-flash` 或 `deepseek-v4.1-flash` |
| `ANTHROPIC_API_KEY` | 未设置 | 仅当 `RESEARCH_PROVIDER=anthropic` 时需要 |
| `DEEPSEEK_API_KEY` | 未设置 | 仅当 `RESEARCH_PROVIDER=deepseek`（DeepSeek 官方 API）时需要 |
| `OPENCODE_API_KEY` | 未设置 | `RESEARCH_PROVIDER=opencode-go`（OpenCode Go 订阅）时需要 |
| `RESEARCH_ANSWER_PROVIDER` | 跟随 agent provider | 覆盖 Research Chat 使用的 provider |
| `RESEARCH_ANSWER_MODEL` | 跟随 agent model | 覆盖 Research Chat 使用的模型 |
| `RESEARCH_ANSWER_TOP_K` | `10` | 每次回答检索的 Chunk 数（1-20） |
| `RESEARCH_ANSWER_MAX_CONTEXT_CHARS` | `12000` | 来源上下文预算 |
| `RESEARCH_ANSWER_MAX_TOKENS` | `1200` | 答案 token 预算 |
| `RESEARCH_ANSWER_TIMEOUT_MS` | `60000` | 单次回答超时 |
| `RESEARCH_ANSWER_TEMPERATURE` | `0.2` | 采样温度 |
| `RESEARCH_DOWNLOAD_ROOT` | `./downloads` | 下载与上传根目录，相对于运行 `npm run ui` 的目录；UI 只接受子目录 |
| `RESEARCH_DOWNLOAD_CONCURRENCY` | `2` | 总并发下载数（1-8） |
| `RESEARCH_DOWNLOAD_MAX_BYTES` | `104857600` | 单文件上限（100 MB）；同时限制本地上传 |
| `RESEARCH_DOWNLOAD_TIMEOUT_MS` | `60000` | 单次尝试总超时 |
| `RESEARCH_DOWNLOAD_IDLE_TIMEOUT_MS` | `15000` | 空闲读超时 |
| `RESEARCH_DOWNLOAD_CONFLICT` | `rename` | 目标已存在时的策略：`rename` 或 `skip` |
| `RESEARCH_DATA_DIR` | `./data` | SQLite 数据库的本地目录 |
| `RESEARCH_DB_PATH` | `<dataDir>/research.db` | 覆盖数据库文件路径 |
| `RESEARCH_PARSE_MAX_PAGES` | `500` | 超过页数上限的 PDF 会被拒绝；扫描版会报告，不做 OCR |
| `RESEARCH_EMBEDDING_BASE_URL` | 未设置 | OpenAI 兼容 base URL，例如 `https://api.openai.com/v1`；未设置 = 纯关键词 |
| `RESEARCH_EMBEDDING_MODEL` | 未设置 | Embedding 模型 id，必须与 base URL 一起设置 |
| `RESEARCH_EMBEDDING_API_KEY` | 未设置 | Bearer token；本地服务通常不需要 |
| `RESEARCH_EMBEDDING_DIMENSIONS` | 自动 | 期望向量维度；不匹配会报错 |
| `RESEARCH_EMBEDDING_BATCH_SIZE` | `16` | 每次请求的切片数 |
| `RESEARCH_EMBEDDING_TIMEOUT_MS` | `30000` | 单次请求超时 |
| `RESEARCH_EMBEDDING_MAX_ATTEMPTS` | `3` | 429/5xx/超时的重试次数 |
| `RESEARCH_UI_PORT` | `4317` | 本地 UI 端口；服务只绑 `127.0.0.1` |

把这些写进仓库根目录的 `.env.local`。该文件被 git 忽略，由 `npm run agent`、`npm run search` 和 `npm run ui` 自动加载；`.env.example` 是提交到仓库的模板。显式设置的 shell 变量优先于文件中的值。

当前开发机器实际使用的模型与参数记录在 [docs/current-setup.md](docs/current-setup.md)，包括本地 Ollama `bge-m3` 的 Embedding 配置和换设备恢复步骤。

## 数据源

- **OpenAlex** 始终启用，无需 key。它返回 DOI、OpenAlex ID、PubMed ID、重建的摘要、引用数、主题和开放获取 PDF 链接。`OPENALEX_MAILTO` 让请求进入礼貌池。2026 年起 OpenAlex 对无 key 调用者按网络 IP 共享每日额度，常见表现是 HTTP 429；配置 `OPENALEX_API_KEY`（<https://openalex.org/settings/api>）可获得独立额度。
- **Semantic Scholar** 仅在设置了 `SEMANTIC_SCHOLAR_API_KEY` 时加入。它通过 DOI/arXiv 去重来补充 OpenAlex 的记录。没有 key 时其共享池会频繁返回 429，所以默认关闭。

单个 provider 失败不会导致整个搜索失败。如果启用了 Semantic Scholar 且它失败，OpenAlex 的结果仍会返回，并附带一条带类型的错误。

交互式搜索中，如果服务端要求的等待超过 5 秒，HTTP 客户端会立即放弃而不是继续撞限流；UI 服务端还有 30 秒整体 deadline，因此页面一定会离开“搜索中”状态并显示带类型的错误。

## 本地优先流程

主要入口是上传，而不是搜索：

```
选择/拖入 PDF → POST /api/uploads → 校验 %PDF- 与 SHA-256
  → <downloadRoot>/uploads/<sha256>.pdf → manifest + Library
  → 解析 worker → 章节感知切片 → FTS5
  → 可选 Embedding → 内置 My Library 索引
```

- 文件按内容哈希存储，重复上传相同字节是幂等操作；原始文件名会整理成论文标题。
- 解析与切片自动运行。切片目标约 3200 字符，不跨章节，保留页码与章节路径，并带最多 400 字符重叠。细节见 [chunker.ts](src/parse/chunker.ts)。
- 所有进入 Library 的论文（上传或搜索下载）都会自动加入内置 **My Library** 知识库。从 Library 移除论文会退出该索引，但保留文件、切片、向量和其它合集。
- Embedding 是可选的。配置 `RESEARCH_EMBEDDING_BASE_URL` + `RESEARCH_EMBEDDING_MODEL` 后调用 OpenAI 兼容 `/embeddings`，检索变为混合模式；未配置则同一索引使用纯关键词。本地服务通常不需要 key，云端服务一般需要 `RESEARCH_EMBEDDING_API_KEY`。
- 向量按规范化 endpoint + 模型 + 维度区分，换模型会得到独立索引，不会混用。

设计细节见 [docs/phase4-rag.md](docs/phase4-rag.md)。

## 运行

不经过模型 key 的搜索（OpenAlex 无需 key，但建议配置 `OPENALEX_API_KEY`）：

```bash
npm run search -- "retrieval augmented generation" --limit 5
npm run search -- "graph neural networks" --year-from 2022 --open-access --sort citationCount
```

设置 `SEMANTIC_SCHOLAR_API_KEY` 可增加 Semantic Scholar 作为第二个数据源。两个 provider 的结果会合并，并按 DOI/arXiv id 去重。

运行 agent（provider 和 key 来自 `.env.local`）：

```bash
npm run agent -- "Find recent papers about retrieval evaluation and summarize the top three."
```

单次运行可临时覆盖 provider：

```bash
RESEARCH_PROVIDER=anthropic npm run agent -- "Find recent papers about retrieval evaluation."
```

OpenCode Go 使用独立的 provider id 和 key；base URL 与必需的 `x-opencode-session` header 由 Pi 适配器自动处理：

```env
RESEARCH_PROVIDER=opencode-go
RESEARCH_MODEL=deepseek-v4.1-flash
OPENCODE_API_KEY=oc_sk_...
```

本阶段 agent 只能调用 `paper_search`。它不能下载或解析 PDF。

启动本地 Web UI：

```bash
npm run ui
# 不自动打开浏览器：
npm run ui -- --no-open
```

终端会打印一个仅 loopback 可用的 URL，令牌放在 fragment 里。打开后进入工作台，侧栏可切换 Dashboard、My Library、Search Papers 与 Collections；侧栏底部的语言选择器可在 English / 中文之间切换，并记住选择。

**My Library 是核心路径。** 一次选择或拖入多篇 PDF；每个文件校验 `%PDF-` 魔数，按 SHA-256 存到 `<downloadRoot>/uploads/`，登记为论文（标题来自文件名），自动加入内置 **My Library** 索引，并排队解析。解析完成后自动切片、Embedding 与索引；重复字节会解析到同一篇论文。`Reparse` 可重新排队同一文件；没有可提取文本层的扫描版 PDF 会被报告，而不是静默索引。

**Search Papers 是辅助路径。** 搜索、勾选 PDF 候选、选择可选的子目录、审阅服务端生成的计划并确认。确认之前不会开始任何下载。下载完成的论文也会进入 My Library 并自动解析/索引。

**Collections** 是额外的知识库。创建合集、从 My Library 添加论文，并观察每行在 `待索引 / 部分索引 / 已索引 / 未解析 PDF` 之间变化；`Reindex` 会用当前模型强制重算。合集只是子集：同一篇论文可以属于多个合集，向量共享。内置 My Library 索引不可删除。索引失败会在 Collections 页面通过 `GET /api/tasks?kind=index` 显示。

**Research Chat** 只基于 My Library 或选定的合集回答。它检索 top Chunks、流式生成答案，并在保存前校验答案中的每个 `[n]` 都对应本次检索到的来源。每条引用包含论文、页码范围、章节路径、原文 quote 和 `fileId`；点击可打开对应 PDF 页码。会话持久化在 SQLite 中。如果文库没有足够依据，助手会明确拒答，而不是使用外部知识。

## 下载语义

- **显式计划**：service 在不联网的情况下生成文件名、去重和冲突处理结果；只有计划被批准后才执行。
- **URL 由服务端持有**：UI 只发送属于某次搜索快照的 candidate id，浏览器永远不能提交 URL 或绝对路径。
- **去重**：先规范化 URL，再比 SHA-256，最后看 `paperKey`。同一论文内容相同则跳过；不同论文内容相同则保留文件并标记 `duplicate_content_other_paper`。
- **冲突**：`rename` 生成 `name (2).pdf`；`skip` 保留原文件。绝不覆盖。`force` 也会选择新文件名，而不是覆盖。
- **校验**：仅允许 `http`/`https`；拒绝 loopback、私网、链路本地、CGNAT、元数据与保留地址；每一跳都重新解析并固定 DNS；重定向重新校验且最多 5 跳。
- **内容**：流式写入 `.part`，受字节上限和空闲超时约束；前 1024 字节必须包含 `%PDF-`；失败会删除临时文件。
- **落盘**：通过 `link`/`COPYFILE_EXCL` 放入目标路径，已存在文件绝不覆盖。成功记录追加到 `<root>/.manifest.jsonl`，包含 URL、最终 URL、hash、大小、license 和相对路径。
- **失败模型**：每项失败都带类型化 code 与是否可重试；单项失败不中断其余项。取消会中止在途请求、清理临时文件，并把未开始项标记为 `canceled`。
- **测试离线**：本地 HTTP 服务覆盖重定向、429 重试、截断、超大响应、HTML 冒充 PDF、卡住和取消。

## 搜索语义

- **规范化**：provider 在边界处规范化 DOI 和 arXiv id，核心层只比较规范值。
- **去重**：记录按强标识分组（DOI、arXiv id、Semantic Scholar id、OpenAlex id、PubMed id）。没有任何强标识的记录，才可能通过"至少 24 个字符的规范化标题 + 年份"与另一条同类记录匹配。最早出现的记录为主记录；缺失的标量字段由后续记录补齐；PDF 候选、标识符、学科领域和来源记录取并集。有强标识的记录不参与标题匹配，因此同名但不同的论文会保持分开。
- **部分失败**：provider 失败会变成结果中的一条 `SearchError`，其余 provider 仍然返回。只有完全没有论文时，工具才把结果标记为错误。
- **限制**：`limit` 会被夹到 1-100（按 provider）。service 对合并后的结果按请求的 limit 截断。
- **分页**：`nextOffset` 取任一 provider 报告的下一页起点的最大值。多个 provider 时这是一个近似值。
- **排序**：默认使用 OpenAlex 和 Semantic Scholar 的相关性排序。`citationCount` 和 `publicationDate` 映射到各 provider 的降序排序。除非被 `Ranker` 改变，service 保持 provider 优先级顺序（OpenAlex 在前，Semantic Scholar 在后）。
- **不支持的筛选**：OpenAlex 没有精确的 `fieldsOfStudy` 筛选，因此该字段被 OpenAlex provider 忽略。年份、venue、开放获取和最低引用数筛选均支持。
- **无副作用**：搜索返回候选 PDF URL，但从不下载。

## 新增一个 provider

1. 创建 `src/search/providers/<name>.types.ts`，包含 `pi-schema` wire schema 和校验器。
2. 创建 `src/search/providers/<name>.ts` 实现 `SearchProvider`；把响应映射为 `Paper`，规范化标识符，并用带类型的 kind 抛出 `ProviderError`。
3. 在 `src/search/factory.ts` 中注册它并指定优先级。
4. 添加 fixture、provider 测试；如果改变了合并行为，再补 service 测试。

service、tool 和 agent 都不需要改动。

## 后续切片

Phase 5 已实现：`AnswerService`、引用校验、SSE 流式输出和 Research Chat 页面。`HybridRetriever` 返回 chunk id、原文、页码范围、章节路径和 file id，因此引用渲染不需要额外存储。

后续切片：把同一套检索/问答能力暴露成 agent 工具；为多轮追问加入可选的查询改写；评估证据阈值；扫描版 PDF 的 OCR；以及在扫描指标证明必要时引入 ANN / `sqlite-vec` 适配器。

## 测试

```bash
npm test          # vitest，离线
npm run typecheck
npm run build
```

测试使用 `FakeProvider`、fake `HttpClient`、录制的 OpenAlex 与 Semantic Scholar fixture、注入的 `fetch`、fake `PdfFetcher`、覆盖下载与上传行为的本地 HTTP 服务、`pdf-lib` 生成的 PDF、fake embedding provider，以及用于引用式问答的脚本化 `ChatModel`。没有测试会发起真实网络请求。实时冒烟测试有意不纳入默认套件。

`vitest.config.ts` 选择 `vmForks` 池，因为 Node 26.14 与 Vitest 4.1.12 组合下 threads/forks 池无法初始化（"failed to find the current suite"）。测试本身与池无关。

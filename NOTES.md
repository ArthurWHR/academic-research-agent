# 项目笔记

本文件是给后续会话和开发者看的交接笔记，补充 README 没有展开的部分。
项目当前实现 phase 1（论文搜索）与 phase 2（PDF 下载 + 本地 Web UI），PDF 解析、RAG、持久化均未实现。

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
src/ui/server.ts         仅 loopback 的 UI 服务：令牌、Origin、SSE、文件预览
src/ui/public/           零构建页面
src/domain/              纯数据与纯函数（Paper、Query、identifiers、pdf、download、download-path）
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

# 本地 UI：搜索、勾选、审阅计划、下载、预览
npm run ui
```

`search`、`agent` 和 `ui` 都会先跑 build，并用 `node --env-file-if-exists=.env.local` 加载本地配置。UI 只绑 `127.0.0.1`；启动时打印的 URL 在 fragment 里带启动令牌，页面用它换 HttpOnly session cookie。

## Agent 的 provider 配置

`src/agent.ts` 支持两个 provider，通过 `RESEARCH_PROVIDER` 选择：

| PROVIDER | 默认 MODEL | 需要环境变量 |
| --- | --- | --- |
| `anthropic` | `claude-sonnet-5-5` | `ANTHROPIC_API_KEY` |
| `deepseek` | `deepseek-flash` | `DEEPSEEK_API_KEY` |

配置文件放在项目根目录 `.env.local`（已加入 `.gitignore`），模板见 `.env.example`。

注意：`deepseek-flash` 是**模型 id**，它的显示名才是 "DeepSeek V4.1 Flash"。`RESEARCH_MODEL` 必须写 id。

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
- **service 没有整体超时**：单次 HTTP 有超时，但 `Promise.all` 等最慢的 provider。
- **搜索与下载不共用 HTTP 客户端**：`transport/http.ts` 按文本读、8MB 上限，只适合搜索 JSON；PDF 走 `download/fetch-pdf.ts` 的二进制流式路径。
- **UI 的 candidate id 只对一次搜索快照有效**：搜索快照 15 分钟过期，计划 1 小时过期；执行事件最多保留 5000 条。页面刷新后需要重新搜索。
- **文件的真相在磁盘，不在 manifest**：manifest 是追加式派生索引；加载时跳过坏行，下载前会检查文件是否仍然存在，缺失则视为 stale 并重新下载。
- **`force` 不是覆盖**：它会跳过 manifest 命中和现有文件名，选择 `name (2).pdf` 之类的新名字，绝不覆盖用户已有文件。
- **路径预留按小写比较**：为了 Linux 与 Windows 行为一致，计划内的文件名校验使用小写键；在大小写敏感文件系统上可能多改一次名，但不会写坏。
- **DNS 固定**：每一跳通过 socket `lookup` 钩子连接已校验的地址，避免校验与连接之间的 rebinding 窗口；残余风险（无 `O_NOFOLLOW` 的路径组件、无 hardlink/COPYFILE_EXCL 的文件系统）记录在 `docs/phase2-download.md`。
- **UI 是本地工具**：只绑 `127.0.0.1`，校验精确 `Host` 和 `Origin`，令牌放 URL fragment 并换成 HttpOnly + SameSite=Strict cookie；不提供远程访问。
- **项目当前不是 git 仓库**：`.gitignore` 已准备好，`git init` 后生效。

## 下一阶段

- Phase 3：`PaperParser` 接收本地字节或路径，返回 `ParsedPaper`，可直接消费 `<root>/.manifest.jsonl`。
- 可选后续：agent 侧的 `paper_download` 工具 + `beforeToolCall` 审批、断点续传、多实例目录锁、PDF 首页缩略图。
- 这些都不需要修改搜索契约。

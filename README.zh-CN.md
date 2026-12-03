# Academic Research Agent

基于 Pi 构建的模块化学术研究 agent。本仓库实现 **phase 1：论文搜索** 和 **phase 2：显式 PDF 下载**。PDF 解析刻意不在范围内，会作为独立切片加入。

项目有意放在 Pi monorepo 之外：它消费已发布的 `@earendil-works/*` 包，并维护自己的发布、检查和依赖策略。

[English](README.md)

## 范围

已实现：

- 与 provider 无关的 `Paper` 领域模型。
- `SearchProvider` 契约，两个实现：OpenAlex（默认，无需 key）和 Semantic Scholar（配置 key 后启用）。
- `SearchService`：向多个 provider 分散请求、保留部分结果、去重、排序、分页。
- 面向 `@earendil-works/pi-agent-core` 的 `paper_search` 工具。
- 最小化的 agent 组装，以及三个 CLI 入口。
- `DownloadService`：生成下载计划、校验并执行用户已批准的 PDF 批量下载。
- 本地 Web UI：搜索、勾选候选、选择子目录、查看进度、预览 PDF。
- URL 安全检查（私网地址、重定向、DNS 固定）、有界流式下载、PDF 魔数校验、原子落盘、JSONL manifest。
- 离线测试：fake provider、录制的 fixture、注入的 HTTP、本地假 HTTP 服务，不联网。

未实现：

- PDF 解析或全文提取。
- 向量化、向量搜索或 RAG。
- 缓存、后台索引或断点续传。
- 远程访问、多用户账号或模型可调用的下载工具。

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
  server.ts            仅 loopback 的服务、令牌认证、API、SSE、文件服务
  public/              零构建 HTML/CSS/JS

src/domain/          纯数据
  paper.ts             Paper、Author、Identifiers、PdfCandidate
  query.ts             SearchQuery、SearchPage、限制
  identifiers.ts       DOI/arXiv/OpenAlex 规范化与稳定键
  pdf.ts               PDF URL 规范化（用于去重）
  download.ts          下载计划、结果与错误类型
  download-path.ts     文件名、子目录与根目录包含规则

src/transport/       基础设施
  http.ts              fetch 注入、超时、响应体上限、重试（仅搜索 JSON）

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
- `ui` 是搜索与下载的适配器；绝不接受浏览器传来的 URL 或文件系统路径。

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
| `SEMANTIC_SCHOLAR_API_KEY` | 未设置 | 启用 Semantic Scholar 作为第二个数据源 |
| `SEMANTIC_SCHOLAR_BASE_URL` | `https://api.semanticscholar.org` | 代理或测试服务器用的覆盖地址 |
| `RESEARCH_HTTP_TIMEOUT_MS` | `15000` | 单次尝试超时 |
| `RESEARCH_HTTP_MAX_ATTEMPTS` | `3` | 429/5xx 与网络失败的重试次数 |
| `RESEARCH_DEFAULT_LIMIT` | `10` | 每次搜索的默认结果数 |
| `RESEARCH_PROVIDER` | `anthropic` | `npm run agent` 使用的 provider：`anthropic` 或 `deepseek` |
| `RESEARCH_MODEL` | 按 provider | `npm run agent` 使用的模型；Anthropic 默认 `claude-sonnet-5-5`，DeepSeek 默认 `deepseek-flash` |
| `ANTHROPIC_API_KEY` | 未设置 | 仅当 `RESEARCH_PROVIDER=anthropic` 时需要 |
| `DEEPSEEK_API_KEY` | 未设置 | 仅当 `RESEARCH_PROVIDER=deepseek` 时需要 |
| `RESEARCH_DOWNLOAD_ROOT` | `./downloads` | 下载根目录，相对于运行 `npm run ui` 的目录；UI 只接受子目录 |
| `RESEARCH_DOWNLOAD_CONCURRENCY` | `2` | 总并发下载数（1-8） |
| `RESEARCH_DOWNLOAD_MAX_BYTES` | `104857600` | 单文件上限（100 MB） |
| `RESEARCH_DOWNLOAD_TIMEOUT_MS` | `60000` | 单次尝试总超时 |
| `RESEARCH_DOWNLOAD_IDLE_TIMEOUT_MS` | `15000` | 空闲读超时 |
| `RESEARCH_DOWNLOAD_CONFLICT` | `rename` | 目标已存在时的策略：`rename` 或 `skip` |
| `RESEARCH_UI_PORT` | `4317` | 本地 UI 端口；服务只绑 `127.0.0.1` |

把这些写进仓库根目录的 `.env.local`。该文件被 git 忽略，由 `npm run agent`、`npm run search` 和 `npm run ui` 自动加载；`.env.example` 是提交到仓库的模板。显式设置的 shell 变量优先于文件中的值。

## 数据源

- **OpenAlex** 始终启用，无需 key。它返回 DOI、OpenAlex ID、PubMed ID、重建的摘要、引用数、主题和开放获取 PDF 链接。`OPENALEX_MAILTO` 让请求进入它的礼貌池。
- **Semantic Scholar** 仅在设置了 `SEMANTIC_SCHOLAR_API_KEY` 时加入。它通过 DOI/arXiv 去重来补充 OpenAlex 的记录。没有 key 时其共享池会频繁返回 429，所以默认关闭。

单个 provider 失败不会导致整个搜索失败。如果启用了 Semantic Scholar 且它失败，OpenAlex 的结果仍会返回，并附带一条带类型的错误。

## 运行

不经过模型、不需要任何 key 的搜索（OpenAlex）：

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

本阶段 agent 只能调用 `paper_search`。它不能下载或解析 PDF。

启动本地 Web UI：

```bash
npm run ui
# 不自动打开浏览器：
npm run ui -- --no-open
```

终端会打印一个仅 loopback 可用的 URL，令牌放在 fragment 里。打开后搜索、勾选需要的 PDF 候选、选择可选的子目录、审阅服务端生成的计划并确认。确认之前不会开始任何下载。文件落在 `RESEARCH_DOWNLOAD_ROOT` 下；页面可以在新标签页预览已完成文件。UI 只绑 `127.0.0.1`，并且需要启动时打印的令牌。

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

Phase 3（解析）会新增 `PaperParser`，接收本地字节或路径，返回 `ParsedPaper`。它可以直接消费 `<root>/.manifest.jsonl`，不需要修改搜索或下载契约。

## 测试

```bash
npm test          # vitest，离线
npm run typecheck
npm run build
```

测试使用 `FakeProvider`、fake `HttpClient`、录制的 OpenAlex 与 Semantic Scholar fixture、注入的 `fetch`、fake `PdfFetcher`，以及覆盖下载行为的本地 HTTP 服务。没有测试会发起真实网络请求。实时冒烟测试有意不纳入默认套件。

`vitest.config.ts` 选择 `vmForks` 池，因为 Node 26.14 与 Vitest 4.1.12 组合下 threads/forks 池无法初始化（"failed to find the current suite"）。测试本身与池无关。

# 当前运行配置（2026-12-07）

这份文档记录**当前开发和日常使用**的模型、服务与参数，方便换设备时快速恢复。
真实的 API Key 只在本地 `.env.local` 中，**不会提交到 GitHub**；本文只说明哪些 key 已配置，不记录值。

## 1. 运行环境

| 组件 | 版本 / 位置 |
| --- | --- |
| Node.js | `26.14.0` |
| npm | `11.21.3` |
| Ollama | `0.40.18` |
| 项目目录 | `d:\academic-research-agent` |
| 数据库 | `./data/research.db` |
| 文件目录 | `./downloads` |
| 本地上传文件 | `./downloads/uploads/<sha256>.pdf` |
| UI | `http://127.0.0.1:4317`，仅 loopback |

## 2. 模型一览

| 用途 | 模型 | 提供方 | Endpoint | 需要 Key | 当前状态 |
| --- | --- | --- | --- | --- | --- |
| Embedding / 向量化 | `bge-m3`（1024 维） | 本地 Ollama | `http://127.0.0.1:11434/v1` | 否 | 已启用，27/27 个 Chunk 已索引 |
| Agent / 问答 LLM | `deepseek-flash` | DeepSeek 云端 | 由 Pi 提供方配置 | 是 | **Key 为空，暂不可用** |
| 可选本地视觉/通用模型 | `qwen3-vl:2b` | 本地 Ollama | `http://127.0.0.1:11434` | 否 | 已下载，但当前 app 未使用 |

说明：

- `deepseek-flash` 是模型 **id**，显示名是 "DeepSeek V4.1 Flash"；`RESEARCH_MODEL` 必须写 id。
- Phase 5（带引用的研究问答）尚未实现，所以 DeepSeek 的空 key 目前只影响 `npm run agent`。
- `bge-m3` 通过 Ollama 的 OpenAI 兼容接口调用，不需要 API key。

## 3. 当前 `.env.local`

真实文件在项目根目录，已被 `.gitignore` 忽略。当前内容结构如下（Key 用占位符表示）：

```env
# Agent / LLM
RESEARCH_PROVIDER=deepseek
RESEARCH_MODEL=deepseek-flash
DEEPSEEK_API_KEY=
# 需要时填入；目前为空，npm run agent 不可用

# 论文搜索
SEMANTIC_SCHOLAR_API_KEY=<已配置，值只在 .env.local>
OPENALEX_API_KEY=<已配置，值只在 .env.local>
# OPENALEX_MAILTO 可选

# 本地 Embedding（Ollama）
RESEARCH_EMBEDDING_BASE_URL=http://127.0.0.1:11434/v1
RESEARCH_EMBEDDING_MODEL=bge-m3
RESEARCH_EMBEDDING_DIMENSIONS=1024
```

未显式写入、使用默认值的参数：

| 参数 | 当前值 |
| --- | --- |
| `RESEARCH_EMBEDDING_BATCH_SIZE` | `16` |
| `RESEARCH_EMBEDDING_TIMEOUT_MS` | `30000` |
| `RESEARCH_EMBEDDING_MAX_ATTEMPTS` | `3` |
| `RESEARCH_HTTP_TIMEOUT_MS` | `15000` |
| `RESEARCH_HTTP_MAX_ATTEMPTS` | `3` |
| `RESEARCH_DEFAULT_LIMIT` | `10` |
| `RESEARCH_PARSE_MAX_PAGES` | `500` |
| `RESEARCH_DOWNLOAD_MAX_BYTES` | `104857600`（100 MB，也限制上传） |
| `RESEARCH_UI_PORT` | `4317` |

代理不写死在配置里：Windows 下 app 会自动读取 Internet Settings 的系统代理，并把 loopback 加入 `NO_PROXY`；当前会话检测到的系统代理端口是 `7899`（可能随代理软件变化）。

## 4. 搜索配置

当前启用的论文搜索源：

| 数据源 | 状态 | Key | 速率 |
| --- | --- | --- | --- |
| OpenAlex | 启用 | 已配置 | 独立每日额度 |
| Semantic Scholar | 启用 | 已配置 | 每秒 1 次请求（key 全局） |

行为：

- 两个源并发查询，按 DOI / arXiv / 标题去重合并；
- 单个源失败不影响另一个；
- 429 时如果 `Retry-After > 5s` 立即失败，不在 UI 里长时间等待；
- UI 搜索整体 deadline 为 30 秒。

## 5. 解析与切片参数

| 参数 | 当前值 |
| --- | --- |
| 解析器 | `unpdf@2.2.3` |
| Chunker 版本 | `chunker-v1` |
| 目标切片大小 | 约 `3200` 字符 |
| 单行硬上限 | `4800` 字符 |
| 切片重叠 | `400` 字符 |
| 章节边界 | 不跨章节 |
| Token 估算 | 字符数 / 4 |
| 扫描版 PDF | 报告 `no_text`，不做 OCR |

每个 Chunk 记录：`pageStart/pageEnd`、`sectionPath`、`charStart/charEnd`、`contentHash`。

参数定义位置：

- [src/cli/ui.ts](../src/cli/ui.ts) 的 `chunkOptions`
- [src/parse/chunker.ts](../src/parse/chunker.ts) 默认值

## 6. 向量与检索参数

| 参数 | 当前值 |
| --- | --- |
| 向量模型 | `bge-m3`，1024 维 |
| `model_key` | `openai-compatible:v1:http://127.0.0.1:11434/v1:bge-m3@1024` |
| 向量存储 | SQLite BLOB，归一化 little-endian Float32 |
| 相似度 | 点积 = cosine |
| FTS 候选 | 40 |
| RRF k | 60 |
| 默认返回 | 10 条（最多 50） |
| 检索模式 | `hybrid`（BM25 + 向量） |

当前索引快照：

```text
Library 论文：1
解析文档：1（11 页，27 Chunk）
Embeddings：27
Collections：2（IPv6目标地址生成、内置 My Library）
```

这些数字会随使用变化，不是固定配置；数据本身在 `data/` 和 `downloads/` 中，不随 Git 同步。

## 7. 换设备恢复步骤

```bash
git clone https://github.com/ArthurWHR/academic-research-agent.git
cd academic-research-agent
npm ci

# 1. 安装 Ollama 并拉取 embedding 模型
ollama pull bge-m3

# 2. 创建本地配置
cp .env.example .env.local
# 编辑 .env.local，填入 DeepSeek / OpenAlex / Semantic Scholar 的 key
# 加入：
# RESEARCH_EMBEDDING_BASE_URL=http://127.0.0.1:11434/v1
# RESEARCH_EMBEDDING_MODEL=bge-m3
# RESEARCH_EMBEDDING_DIMENSIONS=1024

# 3. 启动
npm run ui
```

如果要把现有论文库一起带走，手动复制：

```text
data/
downloads/
```

这两个目录被 `.gitignore` 忽略，不会出现在 GitHub 仓库里。

## 8. 安全约定

- 不把真实 API Key 写进文档、代码、测试或提交信息。
- `.env.local` 只留在本地；`.env.example` 只放占位符。
- 如果 key 曾在聊天、日志或截图中出现，建议在对应平台轮换。

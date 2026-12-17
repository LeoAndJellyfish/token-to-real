# Word2Real · 词元实数化

> 交互式算术编码（Arithmetic Coding）实验室 —— 把任意 Unicode 文本无损编码为 $[0, 1)$ 区间内的唯一实数，并在数轴上实时观察区间递归切分与不同概率模型的「压缩即智能」表现。

- **在线体验**：[https://word2real.leojellyfish.cn](https://word2real.leojellyfish.cn)（部署于 Tencent EdgeOne Pages）

---

## 核心特性

- **`01 编码` · 文本转实数**
  - 基于 `BigInt` 精确有理数算术编码，输出落入最终区间 $[L/D, H/D)$ 的最短十进制或二进制实数，保证 100% 无损可逆往返。
  - **实时流式展示**：在本地 LLM 或外部服务逐步编码过程中，即刻锁定并渲染已确定的前导小数位与动态区间收缩轨迹。
  - **数轴区间可视化**：支持单步推进与自动播放，支持「聚焦（局部放大当前区间）」与「真实比例（全局比例尺）」双视角切换。
- **`02 解码` · 实数还原文本**
  - 输入任意合法十进制或二进制小数，在相同的概率模型与上下文下逐步还原原始字符/词元序列。
  - 支持直接从 `01 编码` 结果一键「反向解码」验证往返一致性。
- **`03 对比` · 多模型同题压缩率评测**
  - 支持同步勾选内置基线、多种本地 WebGPU/WASM 语言模型与自定义 API 服务，流式出分、按压缩率或分组排序。
  - 展示编码比特数、原始 UTF-8 比对基线（`100%` / `8.00 b/B`）、香农信息熵累加下界，并支持一键跳转单模型「数轴细节回放」。

---

## 五类概率模型

| 模型 | 运行位置 | 概率来源与特点 | 是否需要下载 / 网络 |
| --- | --- | --- | --- |
| **均匀分布** | 浏览器本地 | 当前语法阶段内所有合法字符/字节等概率切分（无压缩理论基线） | 无需下载 · 离线可用 |
| **静态字频** | 浏览器本地 | 固定英文与 CJK 字符静态频次（0-阶统计，不感知上下文） | 无需下载 · 离线可用 |
| **上下文预测** | 浏览器本地 | 英文 N-gram + 128 字符在线 PPM 后缀自适应 + UTF-8 字节阶段联动 | 无需下载 · 离线可用 |
| **本地 LLM** | 浏览器本地 | 基于 Transformers.js（WebGPU / WASM）直接读取完整词表 Logits（`DistilGPT-2` / `SmolLM2-135M` / `Qwen2.5-0.5B-Instruct` 或任意 ONNX HF 仓库） | 首次需拉取模型权重，支持 `hf-mirror` |
| **自定义服务** | 本地 / 外部 API | 直连 **Ollama 原生 `/api/generate`**、OpenAI 兼容接口、`llama.cpp` 或 vLLM（支持多配置保存与连接测试） | 需要对应推理服务在线 |

---

## 原理与核心机制

### 1. 算术编码与「压缩即智能」
从 $[0, 1)$ 初始区间出发，编码器在每一步根据概率模型将当前区间按候选符号概率比例切分为若干子区间，依次落入目标符号对应的子段，最终以 `EOF` 结束符收敛区间并取其中最短小数。每步信息量为 $-\log_2 p$（单位 bit）：**模型对下一字符/词元的预测越准确，对应子区间越宽、最终输出实数位数越短**。

### 2. 「上下文预测」是什么方法？
`上下文预测`（[ContextNgramModel](src/models/lightweightModels.ts)）是一套免下载、手工设计的纯本地轻量统计规则，用于离线直观演示“上下文如何压缩信息”，由三层信号实时叠加：
1. **英文 N-gram 先验**：内置词首字母、二元（Bigram）与三元（Trigram）转移权重，结合空格、大小写、数字连写与标点规则；
2. **在线 PPM 后缀自适应**：扫描已编码前缀的最近 `128` 个字符，动态匹配长度为 `3 / 2 / 1` 的历史后缀并对后继字符加权；
3. **中文 / UTF-8 字节联动**：前文出现非 ASCII 字符时自动抬升 3 字节 UTF-8 引导符（`U3`）与常见汉字首字节区间（`0xE4–0xE9`）权重，并将在线 PPM 命中的汉字权重下推至对应 UTF-8 字节阶段。

> 由于编解码双方每一步观测到的前缀完全一致、构建的概率表严格对称，人工设定的权重只会影响压缩率高低，而**始终保持 100% 无损往返**。

### 3. 外部服务的 Top-K、`Prefix-Rollup` 与 `OTHER + UTF-8` 回退
- **Top-K 截断限制**：外部 HTTP 服务（Ollama `/api/generate` 与 OpenAI 接口上限 `20`；`llama.cpp` / vLLM 原生接口最高支持 `100`）仅返回最高概率的前 K 个候选词元，无法获取完整词表。
- **对称前缀汇总（Prefix-Rollup）**：为缓解 BPE 多字词元与目标文字前几个字符不完全对齐的问题，编码器与解码器会对称地将多字候选词元 `15%` 的概率按长度加权分摊给其真前缀（最多 8 个字符，原词元保留 `85%`），直接命中前缀而不必退回单字节拆解。
- **`OTHER` 逃逸 + UTF-8 状态机回退**：若下一字符未命中 Top-K 与前缀，则显式编码 `OTHER` 符号并切入本地上下文 UTF-8 合法字节语法机（`U2` / `U3` / `U4` + 合法续字节）无损编码 1 个 Unicode 字符，随后立即切回外部 LLM 继续预测。生僻汉字、Emoji 与冷门符号同样 100% 无损可逆。

---

## 本地运行与 Ollama 接入

### 启动开发服务器

```bash
npm install
npm run dev
```

常用脚本：

```bash
npm test      # 运行 Vitest 单元测试
npm run build # TypeScript 类型检查 + Vite 生产构建
```

### 连接本地 Ollama

1. 启动 Ollama 服务前开启浏览器跨域权限（`OLLAMA_ORIGINS`）：
   - **Windows (PowerShell)**:
     ```powershell
     $env:OLLAMA_ORIGINS="*"
     ollama serve
     ```
   - **macOS / Linux**:
     ```bash
     OLLAMA_ORIGINS="*" ollama serve
     ```
2. 在页面「**配置服务**」弹窗中选择 **Ollama 原生 (`/api/generate`)** 预设：
   - 应用会自动以 `raw: true`、`logprobs: true`、`num_predict: 1` 请求原始补全概率；
   - 对 Qwen3 / DeepSeek-R1 等思考模型默认附带 `think: false` 避免推理消耗，若目标模型不支持 `think` 参数触发 HTTP 400 会自动降级并缓存。
3. **隐私说明**：所有内置模型与浏览器本地 LLM 完全运行于本地设备；自定义服务的 API Key 默认仅保存在当前浏览器标签页的 `sessionStorage`（关闭即销毁），仅在手动勾选「持久化保存到 localStorage」后写入本地存储。

---

## 项目结构

```text
src/
├── core/
│   ├── arithmetic.ts      # BigInt 精确有理数算术编解码与流式小数前缀计算
│   ├── utf8Grammar.ts     # UTF-8 多字节合法状态机（Top / U2 / U3 / U4 / 续字节）
│   └── scheduler.ts       # 可中断任务调度与浏览器让出控制
├── models/
│   ├── lightweightModels.ts # 均匀分布、静态字频、上下文预测（N-gram + 在线 PPM）
│   ├── browserLlmModel.ts   # Transformers.js 本地 WebGPU/WASM 全词表模型桥接
│   ├── customApiModel.ts    # Ollama 原生 / OpenAI / llama.cpp Top-K + Prefix-Rollup + OTHER 回退
│   └── compareRoster.ts     # 多模型对比清单与队列编排
├── workers/
│   └── llmWorker.ts         # Web Worker 推理线程
├── components/
│   ├── HeaderBar.tsx        # 顶栏导航、模型切换与原理弹窗入口
│   ├── EncodePanel.tsx      # 编码面板
│   ├── DecodePanel.tsx      # 解码面板
│   ├── CompareView.tsx      # 多模型压缩率对比视图
│   ├── NumberLineStage.tsx  # 数轴嵌套区间可视化舞台
│   ├── ResultInspector.tsx  # 分步区间、信息熵与候选概率细节表
│   ├── CustomServiceDialog.tsx # 多配置 HTTP 模型服务设置弹窗
│   └── HelpDialog.tsx       # 「？」原理与说明弹窗
└── styles/
    └── base.css             # Botanical Parchment × Heritage Forest 主题排版与现代 CSS 特性
```

---

## 致谢 · Acknowledgments

- 特别致谢 **[3Blue1Brown (Grant Sanderson)](https://www.3blue1brown.com/)**（[YouTube @3blue1brown](https://www.youtube.com/@3blue1brown)）在信息论与算术编码科普系列（*Compression is Intelligence* — *"in principle, every infinite string corresponds to a unique real number between zero and one"*）中提供的核心直觉、数轴递归区间可视化构思与经典示例文本（`successful shippath in the rest of the middle`）。
- 感谢以下开源项目与生态支持：
  - [Transformers.js](https://huggingface.co/docs/transformers.js) — 浏览器端 WebGPU / ONNX Runtime WASM 大语言模型推理
  - [Ollama](https://ollama.com/) — 简洁易用的本地大模型推理服务
  - [Lucide](https://lucide.dev/) — 统一线性矢量图标

---

## License

[MIT](LICENSE)

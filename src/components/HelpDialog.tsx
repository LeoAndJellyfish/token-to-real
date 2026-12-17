import { useId, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { attachDialogBehavior, closeTopLayerDialog } from '../utils/dialogHelpers';

interface HelpDialogProps {
  open: boolean;
  onClose: () => void;
}

type HelpItemId = 'arithmetic' | 'context' | 'fallback' | 'models' | 'compare';

const HELP_ITEM_IDS: HelpItemId[] = ['arithmetic', 'context', 'fallback', 'models', 'compare'];

const DEFAULT_OPEN_MAP: Record<HelpItemId, boolean> = {
  arithmetic: true,
  context: true,
  fallback: true,
  models: false,
  compare: false,
};

export function HelpDialog({ open, onClose }: HelpDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const [openMap, setOpenMap] = useState<Record<HelpItemId, boolean>>(DEFAULT_OPEN_MAP);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.removeAttribute('data-closing');
      dialog.showModal();
      if (bodyRef.current) {
        bodyRef.current.scrollTop = 0;
      }
      closeBtnRef.current?.focus();
    } else if (!open && dialog.open) {
      void closeTopLayerDialog(dialog);
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    return attachDialogBehavior(dialog, onClose);
  }, [onClose]);

  const allExpanded = HELP_ITEM_IDS.every((id) => openMap[id]);

  const handleToggleAll = () => {
    const nextOpen = !allExpanded;
    setOpenMap({
      arithmetic: nextOpen,
      context: nextOpen,
      fallback: nextOpen,
      models: nextOpen,
      compare: nextOpen,
    });
  };

  const handleItemToggle = (id: HelpItemId, nextOpen: boolean) => {
    setOpenMap((prev) => (prev[id] === nextOpen ? prev : { ...prev, [id]: nextOpen }));
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      className="service-dialog help-dialog"
    >
      <div className="dialog-head">
        <h1 id={titleId} className="dialog-title">
          原理与说明
        </h1>
        <button
          ref={closeBtnRef}
          type="button"
          className="icon-btn"
          aria-label="关闭说明"
          autoFocus
          onClick={() => void closeTopLayerDialog(dialogRef.current)}
        >
          <X size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      <div ref={bodyRef} className="dialog-body help-dialog-body">
        <div className="help-lead-row">
          <p className="help-lead">
            任意一段 UTF-8 文本都会按概率模型逐步切分 [0, 1) 区间并映射为唯一实数；模型预测越准，区间越宽，最终小数越短。
          </p>
          <button
            type="button"
            className="text-link-btn help-toggle-all-btn"
            aria-expanded={allExpanded}
            onClick={handleToggleAll}
          >
            {allExpanded ? '全部收起' : '全部展开'}
          </button>
        </div>

        <section className="help-accordion" aria-label="核心原理与说明">
          <details
            className="help-item"
            open={openMap.arithmetic}
            onToggle={(e) => handleItemToggle('arithmetic', e.currentTarget.open)}
          >
            <summary className="help-summary">
              <span className="editorial-index" aria-hidden="true">01</span>
              <span className="help-summary-title">算术编码与「压缩即智能」</span>
            </summary>
            <div className="help-item-body">
              <ul className="help-list">
                <li>
                  <strong>区间递归切分：</strong>从初始区间 <code className="help-code">[0, 1)</code> 出发，每一步把当前区间按概率分布划分子区间，落入当前符号所在子段，并在末尾编码 <code className="help-code">EOF</code> 结束符以锁定终点。
                </li>
                <li>
                  <strong>精确无损往返：</strong>编码全程采用 <code className="help-code">BigInt</code> 精确有理数运算，并选取落入最终区间的最短十进制或二进制小数。只要编码端与解码端使用同一概率模型，就能 100% 还原原始文本。
                </li>
                <li>
                  <strong>压缩即智能：</strong>单步理想编码代价为信息量 -log₂(p)（单位 bit）。模型越理解上下文规律，高概率字符越集中，生成的小数就越短。
                </li>
              </ul>
            </div>
          </details>

          <details
            className="help-item"
            open={openMap.context}
            onToggle={(e) => handleItemToggle('context', e.currentTarget.open)}
          >
            <summary className="help-summary">
              <span className="editorial-index" aria-hidden="true">02</span>
              <span className="help-summary-title">「上下文预测」是什么方法？</span>
            </summary>
            <div className="help-item-body">
              <p>
                <strong>上下文预测</strong>是一套纯本地、零下载、由手工规则与在线统计构成的轻量级预测模型（无需加载神经网络权重即可演示“前文如何改变后文概率”），由三层信号实时叠加而成：
              </p>
              <ul className="help-list">
                <li>
                  <strong>英文 N-gram 先验：</strong>内置英文词首字母、二元（Bigram）与三元（Trigram）转移权重，同时对空格、句末标点、大小写及数字连写做条件加权。
                </li>
                <li>
                  <strong>在线 PPM 后缀自适应：</strong>扫描已编码的最近 128 个字符，依次匹配长度为 3、2、1 的历史后缀并抬高后续字符权重，因此重复出现的词句会越编越短。
                </li>
                <li>
                  <strong>中文与 UTF-8 字节联动：</strong>只要前文出现过非 ASCII 字符，就大幅提高 3 字节引导符（<code className="help-code">U3</code>）与常见汉字首字节（<code className="help-code">0xE4–0xE9</code>）权重，并将在线 PPM 命中的候选汉字加权下推到 UTF-8 各字节阶段。
                </li>
                <li>
                  <strong>规则对称即无损：</strong>以上权重均为手工设定的工程先验，并非大模型参数；由于编解码双方观测的前缀完全一致，无论权重是否精确，往返还原依然严格无损。
                </li>
              </ul>
            </div>
          </details>

          <details
            className="help-item"
            open={openMap.fallback}
            onToggle={(e) => handleItemToggle('fallback', e.currentTarget.open)}
          >
            <summary className="help-summary">
              <span className="editorial-index" aria-hidden="true">03</span>
              <span className="help-summary-title">为什么会有 OTHER、UTF-8 回退与前缀汇总？</span>
            </summary>
            <div className="help-item-body">
              <ul className="help-list">
                <li>
                  <strong>外部 API 的 Top-K 限制：</strong>自定义 HTTP 模型每步只返回概率最高的前 K 个候选词元（Ollama / OpenAI 接口上限为 20；<code className="help-code">llama.cpp</code> / vLLM 可设到 100），拿不到完整词表。
                </li>
                <li>
                  <strong>前缀汇总（Prefix-Rollup）：</strong>BPE 分词常输出整词或多字词元，而目标可能只匹配它的前几个字。编码器与解码器会对称地把多字候选词元 15% 的概率按长度分摊给其真前缀（最多 8 个字符，原词元保留 85%），直接命中前缀而不必立刻回退。
                </li>
                <li>
                  <strong>OTHER + UTF-8 字节回退：</strong>若下一个字符既未命中 Top-K 词元也不在前缀中，编码器先落入 <code className="help-code">OTHER</code> 逃逸区间，切入本地上下文 UTF-8 状态机（<code className="help-code">U2</code>/<code className="help-code">U3</code>/<code className="help-code">U4</code> + 续字节）无损编码 1 个 Unicode 字符后，立刻切回外部 LLM 继续预测后续词元。因此生僻字与 Emoji 同样支持 100% 无损往返。
                </li>
              </ul>
            </div>
          </details>

          <details
            className="help-item"
            open={openMap.models}
            onToggle={(e) => handleItemToggle('models', e.currentTarget.open)}
          >
            <summary className="help-summary">
              <span className="editorial-index" aria-hidden="true">04</span>
              <span className="help-summary-title">五种概率模型速览</span>
            </summary>
            <div className="help-item-body">
              <dl className="help-model-grid">
                <div className="help-model-row">
                  <dt>均匀分布</dt>
                  <dd>当前语法阶段内所有合法字节或引导符等概率切分，几乎不压缩，用作理论对比基线。</dd>
                </div>
                <div className="help-model-row">
                  <dt>静态字频</dt>
                  <dd>固定英文与 CJK 字符静态频次（0-阶统计），不随前文动态变化。</dd>
                </div>
                <div className="help-model-row">
                  <dt>上下文预测</dt>
                  <dd>英文 N-gram + 128 字符在线 PPM + UTF-8 字节联动，免下载即时运行。</dd>
                </div>
                <div className="help-model-row">
                  <dt>本地 LLM</dt>
                  <dd>浏览器通过 Transformers.js（WebGPU / WASM）读取完整 5 万–15 万词表 Logits，无需 <code className="help-code">OTHER</code> 回退。</dd>
                </div>
                <div className="help-model-row">
                  <dt>自定义服务</dt>
                  <dd>直连 Ollama / <code className="help-code">llama.cpp</code> / vLLM 或云端接口，采用 Top-K + 前缀汇总 + <code className="help-code">OTHER</code> 回退策略。</dd>
                </div>
              </dl>
            </div>
          </details>

          <details
            className="help-item"
            open={openMap.compare}
            onToggle={(e) => handleItemToggle('compare', e.currentTarget.open)}
          >
            <summary className="help-summary">
              <span className="editorial-index" aria-hidden="true">05</span>
              <span className="help-summary-title">对比指标、Ollama 跨域与隐私说明</span>
            </summary>
            <div className="help-item-body">
              <ul className="help-list">
                <li>
                  <strong>压缩率与 b/B：</strong>压缩率 = 实际编码比特数 ÷ UTF-8 原文总比特数；小于 <code className="help-code">100%</code> 表示有效压缩，若模型频频猜偏或频繁触发 <code className="help-code">OTHER</code> 回退也可能高于 <code className="help-code">100%</code>。<code className="help-code">b/B</code> 表示平均每原始字节消耗的比特数（UTF-8 基线为 <code className="help-code">8.00 b/B</code>）。
                </li>
                <li>
                  <strong>Ollama 接入建议：</strong>在「配置服务」中使用 <strong>Ollama 原生 (<code className="help-code">/api/generate</code>)</strong>（自带 <code className="help-code">raw: true</code> 与 <code className="help-code">logprobs</code>；对思考模型会自动传 <code className="help-code">think: false</code> 并在老模型不支持时自动重试）。首次本地直连需先在终端设置 <code className="help-code">OLLAMA_ORIGINS="*"</code> 允许浏览器跨域访问。
                </li>
                <li>
                  <strong>本地隐私与密钥存储：</strong>内置模型与浏览器本地 LLM 全程在当前设备运行；自定义服务的 API Key 默认仅暂存于当前标签页 <code className="help-code">sessionStorage</code>，仅在显式勾选持久化选项时才写入 <code className="help-code">localStorage</code>。
                </li>
              </ul>
            </div>
          </details>
        </section>

        <aside className="help-credits" aria-label="致谢与灵感来源">
          <span className="editorial-index" aria-hidden="true">致谢</span>
          <p className="help-credits-text">
            本项目的核心直觉、数轴区间递归可视化与「压缩即智能」示例（如{' '}
            <code className="help-code">successful shippath in the rest of the middle</code>）深受{' '}
            <a
              href="https://www.3blue1brown.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="help-link"
            >
              3Blue1Brown（Grant Sanderson）
            </a>{' '}
            关于算术编码与信息论科普（<em>Compression is Intelligence</em>）的启发，特此致谢。
          </p>
        </aside>
      </div>

      <div className="dialog-foot">
        <span className="muted-caption">按 Esc 或点击弹窗外区域关闭</span>
        <button
          type="button"
          className="primary-btn"
          onClick={() => void closeTopLayerDialog(dialogRef.current)}
        >
          知道了
        </button>
      </div>
    </dialog>
  );
}

import {
  advanceUtf8DecodeState,
  buildGrammarDistribution,
  createInitialUtf8State,
  getSymbolsForPhase,
  pickNextUtf8GrammarSymbol,
  type GrammarSymbolMeta,
  type Utf8GrammarState,
} from '../core/utf8Grammar';
import {
  ENGLISH_BIGRAMS,
  ENGLISH_TRIGRAMS,
  ENGLISH_UNIGRAM_WEIGHTS,
  WORD_START_WEIGHTS,
} from './ngramData';
import type {
  DistributionSymbolRange,
  ModelDistribution,
  ProbabilityModel,
} from './types';

const sharedTextEncoder = new TextEncoder();

function encodeUtf8Chars(str: string): Uint8Array {
  return sharedTextEncoder.encode(str);
}

/**
 * Baseline Uniform Model: every symbol in the active grammar phase receives equal probability.
 */
export class UniformModel implements ProbabilityModel {
  readonly id = 'uniform' as const;
  readonly name = '均匀分布';
  readonly subtitle = '所有合法字符等概率切分（无压缩基线）';
  readonly isAsync = false;

  isReady(): boolean {
    return true;
  }

  createInitialState(): Utf8GrammarState {
    return createInitialUtf8State();
  }

  getDistribution(state: unknown): ModelDistribution {
    const s = state as Utf8GrammarState;
    const symbols = getSymbolsForPhase(s.phase);
    const weights = symbols.map(() => 100);
    return buildGrammarDistribution(symbols, weights, `Uniform · ${s.phase}`);
  }

  pickNextEncodeSymbol(
    state: unknown,
    remainingText: string,
    remainingBytes: Uint8Array,
    byteOffset: number,
  ) {
    return pickNextUtf8GrammarSymbol(
      state as Utf8GrammarState,
      remainingText,
      remainingBytes,
      byteOffset,
    );
  }

  advanceDecodeState(state: unknown, chosenRange: DistributionSymbolRange) {
    return advanceUtf8DecodeState(state as Utf8GrammarState, chosenRange);
  }
}

function unigramWeightForTopSymbol(meta: GrammarSymbolMeta): number {
  if (meta.isEof) return 38;
  if (meta.id === 'ESC_UTF8_3') return 26;
  if (meta.id === 'ESC_UTF8_2') return 8;
  if (meta.id === 'ESC_UTF8_4') return 6;
  if (meta.id === 'ESC_CTRL') return 2;

  const b = meta.byte ?? 0;
  if (b === 0x20) return ENGLISH_UNIGRAM_WEIGHTS[' '] * 4;
  if (b >= 0x61 && b <= 0x7a) {
    const ch = String.fromCharCode(b);
    return (ENGLISH_UNIGRAM_WEIGHTS[ch] ?? 5) * 4;
  }
  if (b >= 0x41 && b <= 0x5a) {
    const ch = String.fromCharCode(b + 32);
    return Math.max(4, Math.round((ENGLISH_UNIGRAM_WEIGHTS[ch] ?? 4) * 0.55));
  }
  if (b >= 0x30 && b <= 0x39) return 14;
  if (b === 0x2e || b === 0x2c) return 28; // . ,
  if (b === 0x27 || b === 0x21 || b === 0x3f || b === 0x2d || b === 0x3a) return 14;
  if (b === 0x0a) return 16;
  return 5;
}

function cjkLeadByteWeight(b: number): number {
  // Boost common CJK Unified Ideographs UTF-8 lead range (E4..E9)
  if (b >= 0xe4 && b <= 0xe9) return 85;
  if (b === 0xe3) return 45; // CJK punctuation & Hiragana/Katakana
  if (b === 0xe2) return 30; // General symbols / arrows
  if (b === 0xef) return 25; // Fullwidth forms
  return 10;
}

/**
 * Static Unigram Model: fixed global frequency distribution mirroring 3b1b's first static bar.
 */
export class UnigramModel implements ProbabilityModel {
  readonly id = 'unigram' as const;
  readonly name = '静态字频';
  readonly subtitle = '固定英文与 CJK 字符频次（0-阶统计模型）';
  readonly isAsync = false;

  isReady(): boolean {
    return true;
  }

  createInitialState(): Utf8GrammarState {
    return createInitialUtf8State();
  }

  getDistribution(state: unknown): ModelDistribution {
    const s = state as Utf8GrammarState;
    const symbols = getSymbolsForPhase(s.phase);
    const weights = symbols.map((meta) => {
      if (s.phase === 'top') return unigramWeightForTopSymbol(meta);
      if (s.phase === 'utf8_3_lead' && meta.byte !== undefined) {
        return cjkLeadByteWeight(meta.byte);
      }
      if (s.phase === 'utf8_4_lead' && meta.byte === 0xf0) return 90;
      return 20;
    });
    return buildGrammarDistribution(symbols, weights, `Unigram · ${s.phase}`);
  }

  pickNextEncodeSymbol(
    state: unknown,
    remainingText: string,
    remainingBytes: Uint8Array,
    byteOffset: number,
  ) {
    return pickNextUtf8GrammarSymbol(
      state as Utf8GrammarState,
      remainingText,
      remainingBytes,
      byteOffset,
    );
  }

  advanceDecodeState(state: unknown, chosenRange: DistributionSymbolRange) {
    return advanceUtf8DecodeState(state as Utf8GrammarState, chosenRange);
  }
}

/**
 * Compute online PPM-style adaptive counts from the already-decoded prefix.
 * Fully symmetric between encoder and decoder since both observe identical `prefix`.
 */
function computeAdaptiveBoosts(prefix: string): {
  nextCharBoosts: Map<string, number>;
  seenNonAsciiCount: number;
  trailingAsciiLength: number;
} {
  const nextCharBoosts = new Map<string, number>();
  let seenNonAsciiCount = 0;

  for (const ch of prefix) {
    if ((ch.codePointAt(0) ?? 0) > 0x7f) {
      seenNonAsciiCount += 1;
    }
  }

  // Match suffix of length 3, 2, 1 over trailing 128 chars to keep runtime O(N)
  const allChars = Array.from(prefix);
  const chars = allChars.length > 128 ? allChars.slice(-128) : allChars;
  const len = chars.length;
  for (let order = Math.min(3, len); order >= 1; order -= 1) {
    const ctx = chars.slice(len - order).join('');
    const orderBoost = order === 3 ? 280 : order === 2 ? 150 : 65;
    for (let i = 0; i <= len - order - 1; i += 1) {
      let matches = true;
      for (let k = 0; k < order; k += 1) {
        if (chars[i + k] !== chars[len - order + k]) {
          matches = false;
          break;
        }
      }
      if (matches) {
        const nextCh = chars[i + order];
        nextCharBoosts.set(nextCh, (nextCharBoosts.get(nextCh) ?? 0) + orderBoost);
      }
    }
    void ctx;
  }

  let trailingAsciiLength = 0;
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    if ((chars[i].codePointAt(0) ?? 0) < 0x80) trailingAsciiLength += 1;
    else break;
  }

  return { nextCharBoosts, seenNonAsciiCount, trailingAsciiLength };
}

/**
 * Context N-Gram + Online PPM Model: blends English word-start, bigram, trigram priors
 * with online adaptive suffix prediction and CJK byte-context boosts.
 */
export class ContextNgramModel implements ProbabilityModel {
  readonly id = 'context-ngram' as const;
  readonly name = '上下文预测';
  readonly subtitle = '英文 N-gram + 在线 PPM 自适应上下文模型';
  readonly isAsync = false;

  isReady(): boolean {
    return true;
  }

  createInitialState(): Utf8GrammarState {
    return createInitialUtf8State();
  }

  getDistribution(state: unknown): ModelDistribution {
    const s = state as Utf8GrammarState;
    const symbols = getSymbolsForPhase(s.phase);
    const { nextCharBoosts, seenNonAsciiCount } = computeAdaptiveBoosts(s.decodedPrefix);

    if (s.phase === 'top') {
      const prefix = s.decodedPrefix;
      const prev1 = prefix.length >= 1 ? prefix[prefix.length - 1] : '';
      const prev2 = prefix.length >= 2 ? prefix.slice(-2) : '';
      const prev1Lower = prev1.toLowerCase();
      const prev2Lower = prev2.toLowerCase();
      const isStartOrSpace =
        prefix.length === 0 ||
        prev1 === ' ' ||
        prev1 === '\n' ||
        prev1 === '\t' ||
        prev1 === '"' ||
        prev1 === "'" ||
        prev1 === '(';
      const afterSentencePunct = prev1 === '.' || prev1 === '!' || prev1 === '?';

      const bigramMap = ENGLISH_BIGRAMS[prev1Lower];
      const trigramMap = ENGLISH_TRIGRAMS[prev2Lower];
      const lastCharIsNonAscii = prev1 !== '' && (prev1.codePointAt(0) ?? 0) > 0x7f;

      const weights = symbols.map((meta) => {
        if (meta.isEof) {
          if (prefix.length === 0) return 15;
          if (afterSentencePunct || prev1 === ' ') return 130;
          if (lastCharIsNonAscii) return 110;
          return 75;
        }
        if (meta.id === 'ESC_UTF8_3') {
          if (lastCharIsNonAscii) return 1400;
          if (seenNonAsciiCount > 0) return 320;
          return 24;
        }
        if (meta.id === 'ESC_UTF8_2') return seenNonAsciiCount > 0 ? 18 : 6;
        if (meta.id === 'ESC_UTF8_4') return seenNonAsciiCount > 0 ? 22 : 5;
        if (meta.id === 'ESC_CTRL') return 1;

        const b = meta.byte ?? 0;
        const ch = String.fromCharCode(b);
        const chLower = ch.toLowerCase();

        // Base unigram floor
        let w = Math.max(2, Math.round(unigramWeightForTopSymbol(meta) * 0.28));

        if (b === 0x20) {
          if (prefix.length === 0 || prev1 === ' ') {
            w = 18;
          } else if (lastCharIsNonAscii) {
            w = 45;
          } else {
            const biSpace = bigramMap?.[' '] ?? 120;
            const triSpace = trigramMap?.[' '] ?? 0;
            w = Math.round(biSpace * 3.8 + triSpace * 5.2);
          }
        } else if (b >= 0x61 && b <= 0x7a) {
          if (isStartOrSpace) {
            w = (WORD_START_WEIGHTS[ch] ?? 10) * 5;
          } else if (afterSentencePunct) {
            w = (WORD_START_WEIGHTS[ch] ?? 10) * 2;
          } else {
            const bi = bigramMap?.[ch] ?? (ENGLISH_UNIGRAM_WEIGHTS[ch] ?? 6) * 0.55;
            const tri = trigramMap?.[ch] ?? 0;
            w = Math.round(bi * 4.2 + tri * 7.5 + (ENGLISH_UNIGRAM_WEIGHTS[ch] ?? 4) * 0.6);
          }
        } else if (b >= 0x41 && b <= 0x5a) {
          if (prefix.length === 0 || afterSentencePunct) {
            w = Math.round((WORD_START_WEIGHTS[chLower] ?? 8) * 2.2);
          } else if (prev1 === ' ') {
            w = Math.round((WORD_START_WEIGHTS[chLower] ?? 6) * 0.85);
          } else {
            w = 4;
          }
        } else if (b >= 0x30 && b <= 0x39) {
          w = prev1 >= '0' && prev1 <= '9' ? 160 : 10;
        } else if (b === 0x2e || b === 0x2c) {
          w = prev1 !== '' && prev1 !== ' ' && !isStartOrSpace ? 55 : 4;
        }

        const adaptive = nextCharBoosts.get(ch) ?? 0;
        if (adaptive > 0) {
          w += adaptive * 12;
        }
        return Math.max(1, w);
      });

      return buildGrammarDistribution(symbols, weights, 'Context N-gram · Top');
    }

    // Sub-byte adaptive boosts for UTF-8 characters predicted by PPM context
    const byteBoosts = new Map<number, number>();
    for (const [candidateCh, score] of nextCharBoosts.entries()) {
      const bytes = encodeUtf8Chars(candidateCh);
      if (s.phase === 'utf8_3_lead' && bytes.length === 3) {
        byteBoosts.set(bytes[0], (byteBoosts.get(bytes[0]) ?? 0) + score);
      } else if (s.phase === 'utf8_2_lead' && bytes.length === 2) {
        byteBoosts.set(bytes[0], (byteBoosts.get(bytes[0]) ?? 0) + score);
      } else if (s.phase === 'utf8_4_lead' && bytes.length === 4) {
        byteBoosts.set(bytes[0], (byteBoosts.get(bytes[0]) ?? 0) + score);
      } else if (
        s.collectedBytes.length > 0 &&
        bytes.length > s.collectedBytes.length &&
        s.collectedBytes.every((val, idx) => bytes[idx] === val)
      ) {
        const nextB = bytes[s.collectedBytes.length];
        byteBoosts.set(nextB, (byteBoosts.get(nextB) ?? 0) + score);
      }
    }

    const weights = symbols.map((meta) => {
      const b = meta.byte ?? 0;
      let base = 16;
      if (s.phase === 'utf8_3_lead') base = cjkLeadByteWeight(b);
      else if (s.phase === 'utf8_4_lead' && b === 0xf0) base = 80;
      const boost = byteBoosts.get(b) ?? 0;
      return base + boost * 8;
    });

    return buildGrammarDistribution(symbols, weights, `Context N-gram · ${s.phase}`);
  }

  pickNextEncodeSymbol(
    state: unknown,
    remainingText: string,
    remainingBytes: Uint8Array,
    byteOffset: number,
  ) {
    return pickNextUtf8GrammarSymbol(
      state as Utf8GrammarState,
      remainingText,
      remainingBytes,
      byteOffset,
    );
  }

  advanceDecodeState(state: unknown, chosenRange: DistributionSymbolRange) {
    return advanceUtf8DecodeState(state as Utf8GrammarState, chosenRange);
  }
}

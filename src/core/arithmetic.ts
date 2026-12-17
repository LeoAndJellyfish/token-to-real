import type {
  DecodeResult,
  EncodeResult,
  ModelDistribution,
  ProbabilityModel,
  Rational,
  StepRecord,
} from '../models/types';
import { yieldToMain } from './scheduler';

const sharedTextEncoder = new TextEncoder();
const TASK_BUDGET_MS = 32;

export interface ShortestDecimalResult {
  decimal: string;
  num: bigint;
  den: bigint;
  digits: number;
}

export interface ShortestBinaryResult {
  binary: string;
  bitString: string;
  bits: number;
  num: bigint;
  den: bigint;
}

export type ParseRealResult =
  | { ok: true; rational: Rational; normalized: string }
  | { ok: false; error: string };

/**
 * Compute log2(num / den) accurately for arbitrarily large BigInts without overflowing float64.
 */
export function bigIntLog2(num: bigint, den: bigint): number {
  if (num <= 0n || den <= 0n) return -Infinity;
  const nBits = num.toString(2).length;
  const dBits = den.toString(2).length;
  const KEEP = 53;
  const shiftN = Math.max(0, nBits - KEEP);
  const shiftD = Math.max(0, dBits - KEEP);
  const mN = Number(num >> BigInt(shiftN));
  const mD = Number(den >> BigInt(shiftD));
  return Math.log2(mN) + shiftN - (Math.log2(mD) + shiftD);
}

/**
 * Convert non-negative rational num / den in [0, 1] to float64 safely for huge denominators.
 */
export function bigIntRatioToNumber(num: bigint, den: bigint): number {
  if (num <= 0n) return 0;
  if (num >= den) return 1;
  const dBits = den.toString(2).length;
  if (dBits <= 900) {
    return Number(num) / Number(den);
  }
  const shift = BigInt(dBits - 60);
  const dScaled = Number(den >> shift);
  if (dScaled === 0) return 0;
  const nScaled = Number(num >> shift);
  return Math.min(1, Math.max(0, nScaled / dScaled));
}

/**
 * Format num / den as a decimal string with up to `digits` fractional digits using BigInt long division.
 */
export function formatRationalDecimal(
  num: bigint,
  den: bigint,
  digits = 16,
  trimTrailingZeros = true,
): string {
  if (den <= 0n) return '0';
  if (num <= 0n) return '0.0';
  const intPart = num / den;
  const rem = num % den;
  if (rem === 0n) return `${intPart}.0`;

  const pow = 10n ** BigInt(digits);
  const scaled = (rem * pow) / den;
  const exact = (rem * pow) % den === 0n;
  let frac = scaled.toString().padStart(digits, '0');
  if (trimTrailingZeros) {
    frac = frac.replace(/0+$/, '');
    if (frac.length === 0) frac = '0';
  }
  return `${intPart}.${frac}${exact ? '' : '…'}`;
}

/**
 * Format an interval [L/D, H/D) with adaptive decimal precision so L and H remain visually distinct.
 */
export function formatIntervalBounds(
  L: bigint,
  H: bigint,
  D: bigint,
  extraDigits = 4,
  maxDigits = 48,
): { low: string; high: string; precision: number } {
  const span = H - L;
  let spanBits = 0;
  if (span > 0n && D > span) {
    spanBits = Math.max(0, -Math.floor(bigIntLog2(span, D) / Math.log2(10)));
  }
  const precision = Math.min(maxDigits, Math.max(4, spanBits + extraDigits));
  return {
    low: formatRationalDecimal(L, D, precision, false),
    high: formatRationalDecimal(H, D, precision, false),
    precision,
  };
}

export interface StreamingRealPreview {
  lockedPrefix: string;
  tentativeSuffix: string;
  fullPreview: string;
  pointerPos: number;
  approxBits: number;
}

/**
 * Derive an exact immutable leading decimal prefix shared by every real number in [L/D, H/D),
 * plus tentative interior digits for live streaming UI updates.
 */
export function computeStreamingRealPreview(
  L: bigint,
  H: bigint,
  D: bigint,
): StreamingRealPreview {
  if (D <= 0n || L >= H || (L <= 0n && H >= D)) {
    return {
      lockedPrefix: '0.',
      tentativeSuffix: '5',
      fullPreview: '0.5',
      pointerPos: 0.5,
      approxBits: 0,
    };
  }

  const dec = shortestInteriorDecimal(L, H, D);
  const pow10 = dec.den;
  const lowFrac = ((L * pow10) / D).toString().padStart(dec.digits, '0');
  const highFrac = ((H * pow10 - 1n) / D).toString().padStart(dec.digits, '0');
  const decFrac = dec.decimal.slice(2);

  let lockLen = 0;
  const maxCheck = Math.min(lowFrac.length, highFrac.length, decFrac.length);
  while (
    lockLen < maxCheck &&
    lowFrac[lockLen] === highFrac[lockLen] &&
    lowFrac[lockLen] === decFrac[lockLen]
  ) {
    lockLen += 1;
  }

  const span = H - L;
  const approxBits =
    span > 0n && D > span ? Math.max(0, Math.ceil(-bigIntLog2(span, D))) : 0;

  return {
    lockedPrefix: `0.${decFrac.slice(0, lockLen)}`,
    tentativeSuffix: decFrac.slice(lockLen),
    fullPreview: dec.decimal,
    pointerPos: bigIntRatioToNumber(dec.num, dec.den),
    approxBits,
  };
}

/**
 * Find the shortest decimal string "0.d_1...d_p" strictly inside (L/D, H/D).
 * Choosing strictly inside guarantees no boundary ambiguity and exact round-trip decoding.
 */
export function shortestInteriorDecimal(L: bigint, H: bigint, D: bigint): ShortestDecimalResult {
  let pow10 = 10n;
  for (let p = 1; p <= 5000; p += 1) {
    const dMin = (L * pow10) / D + 1n;
    const dMax = (H * pow10 - 1n) / D;
    if (dMin <= dMax) {
      const d = (dMin + dMax) / 2n;
      const frac = d.toString().padStart(p, '0');
      return {
        decimal: `0.${frac}`,
        num: d,
        den: pow10,
        digits: p,
      };
    }
    pow10 *= 10n;
  }
  throw new Error('区间过窄，超出最大十进制精度上限');
}

/**
 * Find the shortest binary fraction k / 2^m lying in half-open [L/D, H/D).
 */
export function shortestBinaryFraction(L: bigint, H: bigint, D: bigint): ShortestBinaryResult {
  let pow2 = 2n;
  for (let m = 1; m <= 16384; m += 1) {
    const k = (L * pow2 + D - 1n) / D;
    if (k * D < H * pow2) {
      const bitString = k.toString(2).padStart(m, '0');
      return {
        binary: `0.${bitString}`,
        bitString,
        bits: m,
        num: k,
        den: pow2,
      };
    }
    pow2 <<= 1n;
  }
  throw new Error('区间过窄，超出最大二进制精度上限');
}

/**
 * Exact integer bucket target in [0, W) for decoding val = valNum / valDen inside [L/D, H/D).
 */
export function decodeStepTarget(
  valNum: bigint,
  valDen: bigint,
  L: bigint,
  H: bigint,
  D: bigint,
  W: bigint,
): bigint {
  const numer = (valNum * D - L * valDen) * W;
  const denom = (H - L) * valDen;
  const target = numer / denom;
  if (target < 0n) return 0n;
  if (target >= W) return W - 1n;
  return target;
}

/**
 * Parse a decimal or binary real number in [0, 1) into an exact Rational.
 */
export function parseRealNumber(rawInput: string, base: 10 | 2): ParseRealResult {
  const cleaned = rawInput.trim().replace(/[_\s,]/g, '');
  if (!cleaned) {
    return { ok: false, error: '请输入一个位于 [0, 1) 之间的实数。' };
  }

  if (base === 10) {
    if (cleaned.startsWith('-')) {
      return { ok: false, error: '实数不能为负数，请输入 [0, 1) 区间内的数。' };
    }
    if (/^0(?:\.0*)?$/.test(cleaned)) {
      return { ok: true, rational: { num: 0n, den: 1n }, normalized: '0.0' };
    }
    const match = /^(?:0?\.([0-9]+))$/.exec(cleaned);
    if (!match) {
      return {
        ok: false,
        error: '请输入小于 1 的非负十进制小数（例如 0.5001025 或 .14159）。',
      };
    }
    const frac = match[1];
    const num = BigInt(frac);
    const den = 10n ** BigInt(frac.length);
    return {
      ok: true,
      rational: { num, den },
      normalized: `0.${frac}`,
    };
  }

  // base === 2
  const withoutPrefix = cleaned.replace(/^0b/i, '');
  if (withoutPrefix.startsWith('-')) {
    return { ok: false, error: '二进制小数不能为负数，请输入 [0, 1) 区间内的数。' };
  }
  if (/^0(?:\.0*)?$/.test(withoutPrefix)) {
    return { ok: true, rational: { num: 0n, den: 1n }, normalized: '0.0' };
  }
  const binMatch = /^(?:(?:0?\.)?([01]+))$/.exec(withoutPrefix);
  if (!binMatch) {
    return {
      ok: false,
      error: '二进制模式下请输入只包含 0 和 1 的小数（例如 0.1011 或 1011）。',
    };
  }
  const bits = binMatch[1];
  const num = BigInt(`0b${bits}`);
  const den = 1n << BigInt(bits.length);
  return {
    ok: true,
    rational: { num, den },
    normalized: `0.${bits}`,
  };
}

/**
 * Verify deterministically that decoding `rational` across the recorded step intervals
 * recovers the exact symbolId at every step.
 */
export function verifyRecordedRoundTrip(steps: StepRecord[], rational: Rational): boolean {
  for (const step of steps) {
    const target = decodeStepTarget(
      rational.num,
      rational.den,
      step.intervalBefore.L,
      step.intervalBefore.H,
      step.intervalBefore.D,
      step.totalWeight,
    );
    if (target < step.cLow || target >= step.cHigh) {
      return false;
    }
  }
  return true;
}

export interface EncodeStepProgress {
  stepsCount: number;
  consumedBytes: number;
  totalBytes: number;
  totalShannonBits: number;
  intervalAfter: { L: bigint; H: bigint; D: bigint };
  elapsedMs: number;
}

export interface DecodeStepProgress {
  stepsCount: number;
  maxSteps: number;
  decodedText: string;
  terminatedByEof: boolean;
  intervalAfter: { L: bigint; H: bigint; D: bigint };
  elapsedMs: number;
}

export interface ArithmeticEncodeOptions {
  signal?: AbortSignal;
  onStep?: (step: StepRecord, progress: EncodeStepProgress) => void;
  verifyFullDecode?: boolean;
  note?: string;
}

export interface ArithmeticDecodeOptions {
  maxSteps?: number;
  signal?: AbortSignal;
  onStep?: (step: StepRecord, progress: DecodeStepProgress) => void;
  canStopAtMaxSteps?: (state: unknown) => boolean;
  note?: string;
}

/**
 * Encode arbitrary text using any ProbabilityModel into an exact BigInt interval and real number.
 */
export async function arithmeticEncode(
  model: ProbabilityModel,
  text: string,
  options: ArithmeticEncodeOptions = {},
): Promise<EncodeResult> {
  const startTime = performance.now();
  const rawBytes = sharedTextEncoder.encode(text);

  let state = await model.createInitialState();
  let L = 0n;
  let H = 1n;
  let D = 1n;

  let charOffset = 0;
  let byteOffset = 0;
  let totalShannonBits = 0;
  const steps: StepRecord[] = [];
  let eofEmitted = false;
  let stepIndex = 0;
  let deadline = performance.now() + TASK_BUDGET_MS;

  while (!eofEmitted) {
    if (options.signal?.aborted) {
      throw new DOMException('编码已取消', 'AbortError');
    }
    if (performance.now() >= deadline) {
      await yieldToMain();
      if (options.signal?.aborted) {
        throw new DOMException('编码已取消', 'AbortError');
      }
      deadline = performance.now() + TASK_BUDGET_MS;
    }

    const dist: ModelDistribution = await model.getDistribution(state);
    const remainingText = text.slice(charOffset);
    const pick = await model.pickNextEncodeSymbol(
      state,
      remainingText,
      rawBytes,
      byteOffset,
      dist,
    );

    const range = dist.getSymbolRange(pick.symbolId);
    const W = dist.totalWeight;
    const span = H - L;
    const nextL = L * W + span * range.cLow;
    const nextH = L * W + span * range.cHigh;
    const nextD = D * W;

    const prob = bigIntRatioToNumber(range.weight, W);
    const surprisalBits = prob > 0 ? -Math.log2(prob) : 0;
    totalShannonBits += surprisalBits;

    const contextPreview = text.slice(Math.max(0, charOffset - 24), charOffset);
    const step: StepRecord = {
      index: stepIndex,
      contextPreview,
      symbolId: range.id,
      symbolLabel: pick.labelOverride ?? range.label,
      symbolDisplayName: pick.displayNameOverride ?? range.displayName,
      isEof: Boolean(range.isEof),
      isEscape: Boolean(range.isEscape),
      prob,
      surprisalBits,
      cLow: range.cLow,
      cHigh: range.cHigh,
      totalWeight: W,
      subLowFrac: bigIntRatioToNumber(range.cLow, W),
      subHighFrac: bigIntRatioToNumber(range.cHigh, W),
      intervalBefore: { L, H, D },
      intervalAfter: { L: nextL, H: nextH, D: nextD },
      globalLowApprox: bigIntRatioToNumber(nextL, nextD),
      globalHighApprox: bigIntRatioToNumber(nextH, nextD),
      visualSegments: dist.buildVisualSegments(range.id, 64),
      topCandidates: dist.getTopCandidates(range.id, 8),
    };

    steps.push(step);

    L = nextL;
    H = nextH;
    D = nextD;
    charOffset += pick.consumedChars;
    byteOffset += pick.consumedBytes;
    state = pick.nextState;
    stepIndex += 1;

    options.onStep?.(step, {
      stepsCount: steps.length,
      consumedBytes: byteOffset,
      totalBytes: rawBytes.length,
      totalShannonBits,
      intervalAfter: { L, H, D },
      elapsedMs: Math.round(performance.now() - startTime),
    });

    if (range.isEof) {
      eofEmitted = true;
    }

    if (stepIndex > 4096) {
      throw new Error('超过最大单次编码步数上限 (4096 步)');
    }
  }

  const dec = shortestInteriorDecimal(L, H, D);
  const bin = shortestBinaryFraction(L, H, D);

  let roundTripVerified =
    verifyRecordedRoundTrip(steps, { num: dec.num, den: dec.den }) &&
    verifyRecordedRoundTrip(steps, { num: bin.num, den: bin.den });
  let roundTripDecodedText: string | undefined;

  if (options.verifyFullDecode && !model.isAsync) {
    const decoded = await arithmeticDecode(
      model,
      { num: dec.num, den: dec.den },
      { maxSteps: steps.length + 16 },
    );
    roundTripDecodedText = decoded.decodedText;
    roundTripVerified = roundTripVerified && decoded.decodedText === text && decoded.terminatedByEof;
  } else if (roundTripVerified) {
    roundTripDecodedText = text;
  }

  const rawUtf8Bits = rawBytes.length * 8;
  const compressionRatio = rawUtf8Bits > 0 ? bin.bits / rawUtf8Bits : 1;

  return {
    modelId: model.id,
    modelName: model.name,
    inputText: text,
    steps,
    finalInterval: { L, H, D },
    shortestDecimal: dec.decimal,
    shortestDecimalRational: { num: dec.num, den: dec.den },
    shortestBinary: bin.binary,
    shortestBinaryBits: bin.bits,
    shortestBinaryRational: { num: bin.num, den: bin.den },
    totalShannonBits,
    rawUtf8Bytes: rawBytes.length,
    rawUtf8Bits,
    compressionRatio,
    roundTripVerified,
    roundTripDecodedText,
    elapsedMs: Math.round((performance.now() - startTime) * 100) / 100,
    note: options.note,
  };
}

/**
 * Decode an exact Rational in [0, 1) using any ProbabilityModel back into text.
 */
export async function arithmeticDecode(
  model: ProbabilityModel,
  rational: Rational,
  options: ArithmeticDecodeOptions = {},
): Promise<DecodeResult> {
  const startTime = performance.now();
  const maxSteps = options.maxSteps ?? 48;

  let state = await model.createInitialState();
  let L = 0n;
  let H = 1n;
  let D = 1n;

  const steps: StepRecord[] = [];
  let decodedText = '';
  let terminatedByEof = false;
  let stepIndex = 0;
  let deadline = performance.now() + TASK_BUDGET_MS;

  while (!terminatedByEof) {
    if (options.signal?.aborted) {
      throw new DOMException('解码已取消', 'AbortError');
    }
    if (performance.now() >= deadline) {
      await yieldToMain();
      if (options.signal?.aborted) {
        throw new DOMException('解码已取消', 'AbortError');
      }
      deadline = performance.now() + TASK_BUDGET_MS;
    }

    const canStop = options.canStopAtMaxSteps ? options.canStopAtMaxSteps(state) : true;
    if (stepIndex >= maxSteps && canStop) {
      break;
    }
    if (stepIndex >= maxSteps + 6) {
      break;
    }

    const dist = await model.getDistribution(state);
    const W = dist.totalWeight;
    const target = decodeStepTarget(rational.num, rational.den, L, H, D, W);
    const range = dist.findSymbolAtTarget(target);

    const span = H - L;
    const nextL = L * W + span * range.cLow;
    const nextH = L * W + span * range.cHigh;
    const nextD = D * W;

    const prob = bigIntRatioToNumber(range.weight, W);
    const surprisalBits = prob > 0 ? -Math.log2(prob) : 0;

    const step: StepRecord = {
      index: stepIndex,
      contextPreview: decodedText.slice(-24),
      symbolId: range.id,
      symbolLabel: range.label,
      symbolDisplayName: range.displayName,
      isEof: Boolean(range.isEof),
      isEscape: Boolean(range.isEscape),
      prob,
      surprisalBits,
      cLow: range.cLow,
      cHigh: range.cHigh,
      totalWeight: W,
      subLowFrac: bigIntRatioToNumber(range.cLow, W),
      subHighFrac: bigIntRatioToNumber(range.cHigh, W),
      intervalBefore: { L, H, D },
      intervalAfter: { L: nextL, H: nextH, D: nextD },
      globalLowApprox: bigIntRatioToNumber(nextL, nextD),
      globalHighApprox: bigIntRatioToNumber(nextH, nextD),
      visualSegments: dist.buildVisualSegments(range.id, 64),
      topCandidates: dist.getTopCandidates(range.id, 8),
    };

    const advance = await model.advanceDecodeState(state, range);
    if (advance.labelOverride) {
      step.symbolLabel = advance.labelOverride;
    }
    if (advance.displayNameOverride) {
      step.symbolDisplayName = advance.displayNameOverride;
    }

    steps.push(step);

    if (advance.emittedText) {
      decodedText += advance.emittedText;
    }
    if (advance.isEof || range.isEof) {
      terminatedByEof = true;
    }

    L = nextL;
    H = nextH;
    D = nextD;
    state = advance.nextState;
    stepIndex += 1;

    options.onStep?.(step, {
      stepsCount: steps.length,
      maxSteps,
      decodedText,
      terminatedByEof,
      intervalAfter: { L, H, D },
      elapsedMs: Math.round(performance.now() - startTime),
    });
  }

  return {
    modelId: model.id,
    modelName: model.name,
    inputValueStr: formatRationalDecimal(rational.num, rational.den, 18),
    inputRational: rational,
    steps,
    decodedText,
    terminatedByEof,
    finalInterval: { L, H, D },
    elapsedMs: Math.round((performance.now() - startTime) * 100) / 100,
    note: options.note,
  };
}

import { describe, expect, it } from 'vitest';
import {
  arithmeticDecode,
  arithmeticEncode,
  bigIntLog2,
  computeStreamingRealPreview,
  formatIntervalBounds,
  parseRealNumber,
  shortestBinaryFraction,
  shortestInteriorDecimal,
  type DecodeStepProgress,
  type EncodeStepProgress,
} from './arithmetic';
import type { Utf8GrammarState } from './utf8Grammar';
import {
  ContextNgramModel,
  UniformModel,
  UnigramModel,
} from '../models/lightweightModels';

const LIGHTWEIGHT_MODELS = [
  new UniformModel(),
  new UnigramModel(),
  new ContextNgramModel(),
];

const ROUND_TRIP_CASES = [
  '',
  'a',
  'hello',
  'successful',
  'successful shippath in the rest of the middle',
  '压缩即智能',
  '把任意单词转换成实数',
  'AI 🚀 你好!\nTab\there',
  '\u0000',
  '\u007f',
  '\u0080',
  '\u07ff',
  '\u0800',
  '\ud7ff',
  '\ue000',
  '\uffff',
  '\u{10000}',
  '\u{10ffff}',
  '\u0000\u007f\u0080\u07ff\u0800\ud7ff\ue000\uffff\u{10000}\u{10ffff}',
];

describe('Exact BigInt Arithmetic Coding Engine', () => {
  it('computes shortest interior decimal and binary fractions strictly within bounds', () => {
    const intervals: Array<[bigint, bigint, bigint]> = [
      [0n, 1n, 1n],
      [0n, 1n, 2n],
      [1n, 2n, 3n],
      [2n, 3n, 3n],
      [5001024n, 5001026n, 10000000n],
      [123456789012345678901n, 123456789012345678903n, 1000000000000000000000n],
    ];

    for (const [L, H, D] of intervals) {
      const dec = shortestInteriorDecimal(L, H, D);
      expect(dec.num * D).toBeGreaterThan(L * dec.den);
      expect(dec.num * D).toBeLessThan(H * dec.den);

      const bin = shortestBinaryFraction(L, H, D);
      expect(bin.num * D).toBeGreaterThanOrEqual(L * bin.den);
      expect(bin.num * D).toBeLessThan(H * bin.den);
    }
  });

  it('computes bigIntLog2 accurately even above float64 max range', () => {
    const hugeDen = 1n << 2048n;
    const hugeNum = 1n << 512n;
    expect(bigIntLog2(hugeNum, hugeDen)).toBeCloseTo(-1536, 10);
    const bounds = formatIntervalBounds(hugeNum, hugeNum + 1n, hugeDen);
    expect(bounds.low).toContain('0.');
    expect(bounds.high).toContain('0.');
  });

  it('validates and parses decimal and binary real numbers in [0, 1)', () => {
    expect(parseRealNumber('0.5001025', 10)).toMatchObject({
      ok: true,
      normalized: '0.5001025',
    });
    expect(parseRealNumber('.5', 10)).toMatchObject({
      ok: true,
      normalized: '0.5',
    });
    expect(parseRealNumber('0', 10)).toMatchObject({
      ok: true,
      normalized: '0.0',
    });
    expect(parseRealNumber('1.0', 10).ok).toBe(false);
    expect(parseRealNumber('-0.25', 10).ok).toBe(false);
    expect(parseRealNumber('0.1011', 2)).toMatchObject({
      ok: true,
      normalized: '0.1011',
      rational: { num: 11n, den: 16n },
    });
    expect(parseRealNumber('1011', 2)).toMatchObject({
      ok: true,
      normalized: '0.1011',
      rational: { num: 11n, den: 16n },
    });
    expect(parseRealNumber('0.102', 2).ok).toBe(false);
  });

  for (const model of LIGHTWEIGHT_MODELS) {
    it(`round-trips arbitrary Unicode & UTF-8 boundary cases losslessly with ${model.id}`, async () => {
      for (const text of ROUND_TRIP_CASES) {
        const encoded = await arithmeticEncode(model, text, { verifyFullDecode: true });
        expect(encoded.roundTripVerified).toBe(true);
        expect(encoded.roundTripDecodedText).toBe(text);

        const binDecoded = await arithmeticDecode(model, encoded.shortestBinaryRational, {
          maxSteps: encoded.steps.length + 16,
          canStopAtMaxSteps: (s) => (s as Utf8GrammarState).phase === 'top',
        });
        expect(binDecoded.terminatedByEof).toBe(true);
        expect(binDecoded.decodedText).toBe(text);
      }
    });
  }

  it('orders compression efficiency strictly: context-ngram < unigram < uniform on English prose', async () => {
    const sample =
      'successful shippath in the rest of the middle, compression is intelligence and prediction';
    const [uniform, unigram, contextNgram] = await Promise.all(
      LIGHTWEIGHT_MODELS.map((m) => arithmeticEncode(m, sample)),
    );

    expect(contextNgram.totalShannonBits).toBeLessThan(unigram.totalShannonBits);
    expect(unigram.totalShannonBits).toBeLessThan(uniform.totalShannonBits);

    expect(contextNgram.shortestBinaryBits).toBeLessThan(unigram.shortestBinaryBits);
    expect(unigram.shortestBinaryBits).toBeLessThan(uniform.shortestBinaryBits);
  });

  it('decodes 60+ arbitrary and famous real numbers into valid UTF-8 with zero replacement chars', async () => {
    const constants = [
      '0.0',
      '0.14159265358979323846',
      '0.71828182845904523536',
      '0.61803398874989484820',
      '0.5001025',
      '0.5201314',
      '0.42',
      '0.1234567890123456789',
      '0.999999999999',
      '0.0000000001',
    ];
    for (let i = 1; i <= 55; i += 1) {
      const frac = ((i * 179424673) % 1000000000).toString().padStart(9, '0');
      constants.push(`0.${frac}`);
    }

    for (const model of LIGHTWEIGHT_MODELS) {
      for (const numStr of constants) {
        const parsed = parseRealNumber(numStr, 10);
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) continue;

        const decoded = await arithmeticDecode(model, parsed.rational, {
          maxSteps: 28,
          canStopAtMaxSteps: (s) => (s as Utf8GrammarState).phase === 'top',
        });
        expect(decoded.decodedText).not.toContain('\uFFFD');
        const bytes = new TextEncoder().encode(decoded.decodedText);
        const strict = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        expect(strict).toBe(decoded.decodedText);
      }
    }
  });

  it('preserves 100% lossless round-trip on 240-char mixed strings across time-sliced yields', async () => {
    const longText =
      'Compression is intelligence: every finite string maps to an interval inside [0, 1). ' +
      '词元实数化让每一段中英文句子都能在任意精度下精确还原，预测越准编码越短。' +
      'Repeated structure accelerates context prediction across 240+ characters! Arithmetic coding 0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ.';
    expect(longText.length).toBeGreaterThan(240);

    for (const model of LIGHTWEIGHT_MODELS) {
      const encoded = await arithmeticEncode(model, longText, { verifyFullDecode: true });
      expect(encoded.roundTripVerified).toBe(true);
      expect(encoded.roundTripDecodedText).toBe(longText);

      const decoded = await arithmeticDecode(model, encoded.shortestBinaryRational, {
        maxSteps: encoded.steps.length + 16,
        canStopAtMaxSteps: (s) => (s as Utf8GrammarState).phase === 'top',
      });
      expect(decoded.decodedText).toBe(longText);
      expect(decoded.terminatedByEof).toBe(true);
    }
  });

  it('emits monotonic streaming previews and step progress during arithmeticEncode and arithmeticDecode', async () => {
    const model = new ContextNgramModel();
    const input = 'successful';
    const encodeProgresses: EncodeStepProgress[] = [];
    const previews: string[] = [];

    const encoded = await arithmeticEncode(model, input, {
      onStep: (_step, progress) => {
        encodeProgresses.push(progress);
        const { L, H, D } = progress.intervalAfter;
        const preview = computeStreamingRealPreview(L, H, D);
        previews.push(preview.lockedPrefix);

        const parsedPreview = parseRealNumber(preview.fullPreview, 10);
        expect(parsedPreview.ok).toBe(true);
        if (parsedPreview.ok) {
          expect(parsedPreview.rational.num * D).toBeGreaterThan(L * parsedPreview.rational.den);
          expect(parsedPreview.rational.num * D).toBeLessThan(H * parsedPreview.rational.den);
        }

        if (preview.lockedPrefix.length > 2) {
          expect(encodedOrFinalCheck(preview.lockedPrefix, L, H, D)).toBe(true);
        }
      },
    });

    function encodedOrFinalCheck(locked: string, L: bigint, H: bigint, D: bigint): boolean {
      const digits = locked.slice(2);
      const scale = 10n ** BigInt(digits.length);
      const val = BigInt(digits);
      const lo = (L * scale) / D;
      const hi = (H * scale - 1n) / D;
      return val >= lo && val <= hi;
    }

    expect(encodeProgresses).toHaveLength(encoded.steps.length);
    for (let i = 0; i < encodeProgresses.length; i += 1) {
      expect(encodeProgresses[i].stepsCount).toBe(i + 1);
      if (i > 0) {
        expect(previews[i].length).toBeGreaterThanOrEqual(previews[i - 1].length);
        expect(encoded.shortestDecimal.startsWith(previews[i])).toBe(true);
      }
    }
    const lastEncodeProg = encodeProgresses[encodeProgresses.length - 1];
    expect(lastEncodeProg.consumedBytes).toBe(encoded.rawUtf8Bytes);
    expect(lastEncodeProg.consumedBytes).toBe(lastEncodeProg.totalBytes);

    const decodeProgresses: DecodeStepProgress[] = [];
    const decoded = await arithmeticDecode(model, encoded.shortestDecimalRational, {
      maxSteps: encoded.steps.length + 12,
      onStep: (_step, progress) => {
        decodeProgresses.push(progress);
      },
    });

    expect(decoded.decodedText).toBe(input);
    expect(decodeProgresses).toHaveLength(decoded.steps.length);
    for (let i = 0; i < decodeProgresses.length; i += 1) {
      expect(decodeProgresses[i].stepsCount).toBe(i + 1);
      expect(input.startsWith(decodeProgresses[i].decodedText)).toBe(true);
    }
    expect(decodeProgresses[decodeProgresses.length - 1].terminatedByEof).toBe(true);
    expect(decodeProgresses[decodeProgresses.length - 1].decodedText).toBe(input);
  });
});

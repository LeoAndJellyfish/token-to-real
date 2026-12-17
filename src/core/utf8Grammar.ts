import type {
  CandidateProb,
  DistributionSymbolRange,
  ModelDistribution,
  VisualSegment,
} from '../models/types';

export type GrammarPhase =
  | 'top'
  | 'ctrl_byte'
  | 'utf8_2_lead'
  | 'utf8_3_lead'
  | 'utf8_4_lead'
  | 'utf8_3_e0_c1'
  | 'utf8_3_ed_c1'
  | 'utf8_4_f0_c1'
  | 'utf8_4_f4_c1'
  | 'utf8_cont_80_bf';

export interface Utf8GrammarState {
  phase: GrammarPhase;
  remainingContinuations: number;
  collectedBytes: number[];
  decodedPrefix: string;
}

export interface GrammarSymbolMeta {
  id: string;
  label: string;
  displayName: string;
  byte?: number;
  isEof?: boolean;
  isEscape?: boolean;
}

const ASCII_PUNCT_BYTES: number[] = [
  0x2c, // ,
  0x2e, // .
  0x21, // !
  0x3f, // ?
  0x27, // '
  0x22, // "
  0x2d, // -
  0x5f, // _
  0x3a, // :
  0x3b, // ;
  0x28, // (
  0x29, // )
  0x2f, // /
  0x2b, // +
  0x3d, // =
  0x40, // @
  0x23, // #
  0x24, // $
  0x25, // %
  0x26, // &
  0x2a, // *
  0x5b, // [
  0x5d, // ]
  0x7b, // {
  0x7d, // }
  0x3c, // <
  0x3e, // >
  0x5c, // \
  0x5e, // ^
  0x60, // `
  0x7c, // |
  0x7e, // ~
];

const ASCII_CTRL_BYTES: number[] = [
  ...Array.from({ length: 9 }, (_, i) => i), // 0x00..0x08
  ...Array.from({ length: 21 }, (_, i) => i + 0x0b), // 0x0B..0x1F
  0x7f, // DEL
];

function makeAsciiSymbol(b: number): GrammarSymbolMeta {
  const hex = b.toString(16).toUpperCase().padStart(2, '0');
  if (b === 0x20) {
    return { id: `ascii:${hex}`, label: '␣', displayName: '空格 (0x20)', byte: b };
  }
  if (b === 0x0a) {
    return { id: `ascii:${hex}`, label: '↵', displayName: '换行符 \\n (0x0A)', byte: b };
  }
  if (b === 0x09) {
    return { id: `ascii:${hex}`, label: '⇥', displayName: '制表符 \\t (0x09)', byte: b };
  }
  const ch = String.fromCharCode(b);
  return {
    id: `ascii:${hex}`,
    label: ch,
    displayName: `'${ch}' (0x${hex})`,
    byte: b,
  };
}

export const TOP_SYMBOLS: GrammarSymbolMeta[] = [
  // Lowercase a-z first (matches 3b1b visual layout)
  ...Array.from({ length: 26 }, (_, i) => makeAsciiSymbol(0x61 + i)),
  // Space right alongside common lowercase
  makeAsciiSymbol(0x20),
  // Uppercase A-Z
  ...Array.from({ length: 26 }, (_, i) => makeAsciiSymbol(0x41 + i)),
  // Digits 0-9
  ...Array.from({ length: 10 }, (_, i) => makeAsciiSymbol(0x30 + i)),
  // Printable punctuation + newline/tab
  ...ASCII_PUNCT_BYTES.map(makeAsciiSymbol),
  makeAsciiSymbol(0x0a),
  makeAsciiSymbol(0x09),
  // Escapes for control bytes and multi-byte UTF-8
  { id: 'ESC_UTF8_3', label: 'U3', displayName: '3字节 UTF-8 (中文/日文/符号)', isEscape: true },
  { id: 'ESC_UTF8_2', label: 'U2', displayName: '2字节 UTF-8 (拉丁扩展/希腊/西里尔)', isEscape: true },
  { id: 'ESC_UTF8_4', label: 'U4', displayName: '4字节 UTF-8 (Emoji/增补平面)', isEscape: true },
  { id: 'ESC_CTRL', label: 'CTL', displayName: 'ASCII 控制字符', isEscape: true },
  // EOF at end
  { id: 'EOF', label: 'EOF', displayName: 'EOF (文本结束符)', isEof: true },
];

export const DIRECT_ASCII_SET = new Set<number>(
  TOP_SYMBOLS.filter((s) => s.byte !== undefined).map((s) => s.byte as number),
);

function makeByteRangeSymbols(start: number, end: number, prefixLabel = '0x'): GrammarSymbolMeta[] {
  const list: GrammarSymbolMeta[] = [];
  for (let b = start; b <= end; b += 1) {
    const hex = b.toString(16).toUpperCase().padStart(2, '0');
    list.push({
      id: `byte:${hex}`,
      label: `${prefixLabel}${hex}`,
      displayName: `UTF-8 字节 0x${hex}`,
      byte: b,
    });
  }
  return list;
}

export const CTRL_SYMBOLS: GrammarSymbolMeta[] = ASCII_CTRL_BYTES.map((b) => {
  const hex = b.toString(16).toUpperCase().padStart(2, '0');
  return {
    id: `ctrl:${hex}`,
    label: `^${hex}`,
    displayName: `控制字节 0x${hex}`,
    byte: b,
  };
});

export const UTF8_2_LEAD_SYMBOLS = makeByteRangeSymbols(0xc2, 0xdf);
export const UTF8_3_LEAD_SYMBOLS = makeByteRangeSymbols(0xe0, 0xef);
export const UTF8_4_LEAD_SYMBOLS = makeByteRangeSymbols(0xf0, 0xf4);
export const UTF8_3_E0_C1_SYMBOLS = makeByteRangeSymbols(0xa0, 0xbf);
export const UTF8_3_ED_C1_SYMBOLS = makeByteRangeSymbols(0x80, 0x9f);
export const UTF8_4_F0_C1_SYMBOLS = makeByteRangeSymbols(0x90, 0xbf);
export const UTF8_4_F4_C1_SYMBOLS = makeByteRangeSymbols(0x80, 0x8f);
export const UTF8_CONT_80_BF_SYMBOLS = makeByteRangeSymbols(0x80, 0xbf);

export function getSymbolsForPhase(phase: GrammarPhase): GrammarSymbolMeta[] {
  switch (phase) {
    case 'top':
      return TOP_SYMBOLS;
    case 'ctrl_byte':
      return CTRL_SYMBOLS;
    case 'utf8_2_lead':
      return UTF8_2_LEAD_SYMBOLS;
    case 'utf8_3_lead':
      return UTF8_3_LEAD_SYMBOLS;
    case 'utf8_4_lead':
      return UTF8_4_LEAD_SYMBOLS;
    case 'utf8_3_e0_c1':
      return UTF8_3_E0_C1_SYMBOLS;
    case 'utf8_3_ed_c1':
      return UTF8_3_ED_C1_SYMBOLS;
    case 'utf8_4_f0_c1':
      return UTF8_4_F0_C1_SYMBOLS;
    case 'utf8_4_f4_c1':
      return UTF8_4_F4_C1_SYMBOLS;
    case 'utf8_cont_80_bf':
      return UTF8_CONT_80_BF_SYMBOLS;
  }
}

export function createInitialUtf8State(): Utf8GrammarState {
  return {
    phase: 'top',
    remainingContinuations: 0,
    collectedBytes: [],
    decodedPrefix: '',
  };
}

/**
 * Build a fast, exact BigInt ModelDistribution from positive integer weights aligned with `symbols`.
 */
export function buildGrammarDistribution(
  symbols: GrammarSymbolMeta[],
  weights: number[],
  vocabLabel: string,
): ModelDistribution {
  const ranges: DistributionSymbolRange[] = new Array(symbols.length);
  const byId = new Map<string, DistributionSymbolRange>();
  let cumulative = 0n;

  for (let i = 0; i < symbols.length; i += 1) {
    const meta = symbols[i];
    const wInt = Math.max(1, Math.round(weights[i]));
    const weight = BigInt(wInt);
    const cLow = cumulative;
    const cHigh = cumulative + weight;
    const item: DistributionSymbolRange = {
      id: meta.id,
      label: meta.label,
      displayName: meta.displayName,
      cLow,
      cHigh,
      weight,
      isEof: meta.isEof,
      isEscape: meta.isEscape,
    };
    ranges[i] = item;
    byId.set(meta.id, item);
    cumulative = cHigh;
  }

  const totalWeight = cumulative;

  return {
    totalWeight,
    vocabLabel,
    getSymbolRange(symbolId: string): DistributionSymbolRange {
      const found = byId.get(symbolId);
      if (!found) {
        throw new Error(`未知符号 ID: ${symbolId}`);
      }
      return found;
    },
    findSymbolAtTarget(target: bigint): DistributionSymbolRange {
      let lo = 0;
      let hi = ranges.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const r = ranges[mid];
        if (target < r.cLow) {
          hi = mid - 1;
        } else if (target >= r.cHigh) {
          lo = mid + 1;
        } else {
          return r;
        }
      }
      return ranges[ranges.length - 1];
    },
    buildVisualSegments(chosenId: string, maxSegments = 128): VisualSegment[] {
      const totalNum = Number(totalWeight);
      const result: VisualSegment[] = [];
      let sliverStart = -1;
      let sliverEnd = 0;
      let sliverCount = 0;
      let sliverAnchor = 0;

      const flushSliver = () => {
        if (sliverCount === 0) return;
        result.push({
          id: `sliver:${sliverAnchor}`,
          label: '',
          displayName: `${sliverCount} 个微概率符号`,
          startFrac: sliverStart,
          endFrac: sliverEnd,
          prob: sliverEnd - sliverStart,
          isSelected: false,
          isEscape: true,
        });
        sliverStart = -1;
        sliverCount = 0;
      };

      const limit = Math.min(ranges.length, maxSegments);
      for (let i = 0; i < limit; i += 1) {
        const r = ranges[i];
        const startFrac = Number(r.cLow) / totalNum;
        const endFrac = Number(r.cHigh) / totalNum;
        const prob = endFrac - startFrac;
        const isSelected = r.id === chosenId;

        if (prob >= 0.0022 || isSelected) {
          flushSliver();
          result.push({
            id: r.id,
            label: r.label,
            displayName: r.displayName,
            startFrac,
            endFrac,
            prob,
            isSelected,
            isEof: r.isEof,
            isEscape: r.isEscape,
          });
        } else {
          if (sliverCount === 0) {
            sliverStart = startFrac;
            sliverAnchor = i;
          }
          sliverEnd = endFrac;
          sliverCount += 1;
        }
      }
      flushSliver();
      return result;
    },
    getTopCandidates(chosenId: string, topN = 8): CandidateProb[] {
      const totalNum = Number(totalWeight);
      const sorted = [...ranges].sort((a, b) => {
        if (b.weight > a.weight) return 1;
        if (b.weight < a.weight) return -1;
        return 0;
      });
      const slice = sorted.slice(0, topN);
      if (!slice.some((r) => r.id === chosenId)) {
        const chosen = byId.get(chosenId);
        if (chosen) {
          slice[slice.length - 1] = chosen;
        }
      }
      return slice.map((r) => {
        const prob = Number(r.weight) / totalNum;
        return {
          id: r.id,
          label: r.label,
          displayName: r.displayName,
          prob,
          bits: prob > 0 ? -Math.log2(prob) : 0,
          isChosen: r.id === chosenId,
        };
      });
    },
  };
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

export function pickNextUtf8GrammarSymbol(
  state: Utf8GrammarState,
  remainingText: string,
  rawBytes: Uint8Array,
  byteOffset: number,
): {
  symbolId: string;
  consumedBytes: number;
  consumedChars: number;
  nextState: Utf8GrammarState;
} {
  if (state.phase === 'top') {
    if (byteOffset >= rawBytes.length) {
      return {
        symbolId: 'EOF',
        consumedBytes: 0,
        consumedChars: 0,
        nextState: state,
      };
    }

    const b = rawBytes[byteOffset];
    if (b < 0x80) {
      if (DIRECT_ASCII_SET.has(b)) {
        const hex = b.toString(16).toUpperCase().padStart(2, '0');
        const ch = String.fromCharCode(b);
        return {
          symbolId: `ascii:${hex}`,
          consumedBytes: 1,
          consumedChars: 1,
          nextState: {
            phase: 'top',
            remainingContinuations: 0,
            collectedBytes: [],
            decodedPrefix: state.decodedPrefix + ch,
          },
        };
      }
      return {
        symbolId: 'ESC_CTRL',
        consumedBytes: 0,
        consumedChars: 0,
        nextState: {
          phase: 'ctrl_byte',
          remainingContinuations: 0,
          collectedBytes: [],
          decodedPrefix: state.decodedPrefix,
        },
      };
    }

    if (b >= 0xc2 && b <= 0xdf) {
      return {
        symbolId: 'ESC_UTF8_2',
        consumedBytes: 0,
        consumedChars: 0,
        nextState: {
          phase: 'utf8_2_lead',
          remainingContinuations: 0,
          collectedBytes: [],
          decodedPrefix: state.decodedPrefix,
        },
      };
    }
    if (b >= 0xe0 && b <= 0xef) {
      return {
        symbolId: 'ESC_UTF8_3',
        consumedBytes: 0,
        consumedChars: 0,
        nextState: {
          phase: 'utf8_3_lead',
          remainingContinuations: 0,
          collectedBytes: [],
          decodedPrefix: state.decodedPrefix,
        },
      };
    }
    if (b >= 0xf0 && b <= 0xf4) {
      return {
        symbolId: 'ESC_UTF8_4',
        consumedBytes: 0,
        consumedChars: 0,
        nextState: {
          phase: 'utf8_4_lead',
          remainingContinuations: 0,
          collectedBytes: [],
          decodedPrefix: state.decodedPrefix,
        },
      };
    }
    throw new Error(`非法 UTF-8 起始字节: 0x${b.toString(16)}`);
  }

  const b = rawBytes[byteOffset];
  const hex = b.toString(16).toUpperCase().padStart(2, '0');

  if (state.phase === 'ctrl_byte') {
    const ch = String.fromCharCode(b);
    return {
      symbolId: `ctrl:${hex}`,
      consumedBytes: 1,
      consumedChars: 1,
      nextState: {
        phase: 'top',
        remainingContinuations: 0,
        collectedBytes: [],
        decodedPrefix: state.decodedPrefix + ch,
      },
    };
  }

  if (state.phase === 'utf8_2_lead') {
    return {
      symbolId: `byte:${hex}`,
      consumedBytes: 1,
      consumedChars: 0,
      nextState: {
        phase: 'utf8_cont_80_bf',
        remainingContinuations: 1,
        collectedBytes: [b],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  if (state.phase === 'utf8_3_lead') {
    const nextPhase: GrammarPhase =
      b === 0xe0 ? 'utf8_3_e0_c1' : b === 0xed ? 'utf8_3_ed_c1' : 'utf8_cont_80_bf';
    return {
      symbolId: `byte:${hex}`,
      consumedBytes: 1,
      consumedChars: 0,
      nextState: {
        phase: nextPhase,
        remainingContinuations: nextPhase === 'utf8_cont_80_bf' ? 2 : 1,
        collectedBytes: [b],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  if (state.phase === 'utf8_4_lead') {
    const nextPhase: GrammarPhase =
      b === 0xf0 ? 'utf8_4_f0_c1' : b === 0xf4 ? 'utf8_4_f4_c1' : 'utf8_cont_80_bf';
    return {
      symbolId: `byte:${hex}`,
      consumedBytes: 1,
      consumedChars: 0,
      nextState: {
        phase: nextPhase,
        remainingContinuations: nextPhase === 'utf8_cont_80_bf' ? 3 : 2,
        collectedBytes: [b],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  if (state.phase === 'utf8_3_e0_c1' || state.phase === 'utf8_3_ed_c1') {
    return {
      symbolId: `byte:${hex}`,
      consumedBytes: 1,
      consumedChars: 0,
      nextState: {
        phase: 'utf8_cont_80_bf',
        remainingContinuations: 1,
        collectedBytes: [...state.collectedBytes, b],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  if (state.phase === 'utf8_4_f0_c1' || state.phase === 'utf8_4_f4_c1') {
    return {
      symbolId: `byte:${hex}`,
      consumedBytes: 1,
      consumedChars: 0,
      nextState: {
        phase: 'utf8_cont_80_bf',
        remainingContinuations: 2,
        collectedBytes: [...state.collectedBytes, b],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  // utf8_cont_80_bf
  const nextBytes = [...state.collectedBytes, b];
  if (state.remainingContinuations > 1) {
    return {
      symbolId: `byte:${hex}`,
      consumedBytes: 1,
      consumedChars: 0,
      nextState: {
        phase: 'utf8_cont_80_bf',
        remainingContinuations: state.remainingContinuations - 1,
        collectedBytes: nextBytes,
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  const decodedChar = utf8Decoder.decode(new Uint8Array(nextBytes));
  const cp = remainingText.codePointAt(0);
  const consumedChars = cp !== undefined && cp > 0xffff ? 2 : 1;

  return {
    symbolId: `byte:${hex}`,
    consumedBytes: 1,
    consumedChars,
    nextState: {
      phase: 'top',
      remainingContinuations: 0,
      collectedBytes: [],
      decodedPrefix: state.decodedPrefix + decodedChar,
    },
  };
}

export function advanceUtf8DecodeState(
  state: Utf8GrammarState,
  chosenRange: DistributionSymbolRange,
): {
  emittedText: string;
  isEof: boolean;
  nextState: Utf8GrammarState;
} {
  if (chosenRange.isEof) {
    return {
      emittedText: '',
      isEof: true,
      nextState: state,
    };
  }

  const id = chosenRange.id;
  if (state.phase === 'top') {
    if (id.startsWith('ascii:')) {
      const b = parseInt(id.slice(6), 16);
      const ch = String.fromCharCode(b);
      return {
        emittedText: ch,
        isEof: false,
        nextState: {
          phase: 'top',
          remainingContinuations: 0,
          collectedBytes: [],
          decodedPrefix: state.decodedPrefix + ch,
        },
      };
    }
    const phaseMap: Record<string, GrammarPhase> = {
      ESC_CTRL: 'ctrl_byte',
      ESC_UTF8_2: 'utf8_2_lead',
      ESC_UTF8_3: 'utf8_3_lead',
      ESC_UTF8_4: 'utf8_4_lead',
    };
    const nextPhase = phaseMap[id];
    if (!nextPhase) {
      throw new Error(`无效转义符号: ${id}`);
    }
    return {
      emittedText: '',
      isEof: false,
      nextState: {
        phase: nextPhase,
        remainingContinuations: 0,
        collectedBytes: [],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  if (state.phase === 'ctrl_byte') {
    const b = parseInt(id.slice(5), 16);
    const ch = String.fromCharCode(b);
    return {
      emittedText: ch,
      isEof: false,
      nextState: {
        phase: 'top',
        remainingContinuations: 0,
        collectedBytes: [],
        decodedPrefix: state.decodedPrefix + ch,
      },
    };
  }

  const b = parseInt(id.slice(5), 16);

  if (state.phase === 'utf8_2_lead') {
    return {
      emittedText: '',
      isEof: false,
      nextState: {
        phase: 'utf8_cont_80_bf',
        remainingContinuations: 1,
        collectedBytes: [b],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  if (state.phase === 'utf8_3_lead') {
    const nextPhase: GrammarPhase =
      b === 0xe0 ? 'utf8_3_e0_c1' : b === 0xed ? 'utf8_3_ed_c1' : 'utf8_cont_80_bf';
    return {
      emittedText: '',
      isEof: false,
      nextState: {
        phase: nextPhase,
        remainingContinuations: nextPhase === 'utf8_cont_80_bf' ? 2 : 1,
        collectedBytes: [b],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  if (state.phase === 'utf8_4_lead') {
    const nextPhase: GrammarPhase =
      b === 0xf0 ? 'utf8_4_f0_c1' : b === 0xf4 ? 'utf8_4_f4_c1' : 'utf8_cont_80_bf';
    return {
      emittedText: '',
      isEof: false,
      nextState: {
        phase: nextPhase,
        remainingContinuations: nextPhase === 'utf8_cont_80_bf' ? 3 : 2,
        collectedBytes: [b],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  if (state.phase === 'utf8_3_e0_c1' || state.phase === 'utf8_3_ed_c1') {
    return {
      emittedText: '',
      isEof: false,
      nextState: {
        phase: 'utf8_cont_80_bf',
        remainingContinuations: 1,
        collectedBytes: [...state.collectedBytes, b],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  if (state.phase === 'utf8_4_f0_c1' || state.phase === 'utf8_4_f4_c1') {
    return {
      emittedText: '',
      isEof: false,
      nextState: {
        phase: 'utf8_cont_80_bf',
        remainingContinuations: 2,
        collectedBytes: [...state.collectedBytes, b],
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  // utf8_cont_80_bf
  const nextBytes = [...state.collectedBytes, b];
  if (state.remainingContinuations > 1) {
    return {
      emittedText: '',
      isEof: false,
      nextState: {
        phase: 'utf8_cont_80_bf',
        remainingContinuations: state.remainingContinuations - 1,
        collectedBytes: nextBytes,
        decodedPrefix: state.decodedPrefix,
      },
    };
  }

  const ch = utf8Decoder.decode(new Uint8Array(nextBytes));
  return {
    emittedText: ch,
    isEof: false,
    nextState: {
      phase: 'top',
      remainingContinuations: 0,
      collectedBytes: [],
      decodedPrefix: state.decodedPrefix + ch,
    },
  };
}

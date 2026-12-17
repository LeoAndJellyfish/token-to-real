import { type CSSProperties, memo } from 'react';

interface HatchPatternDefsProps {
  id: string;
}

/**
 * Shared 45-degree diagonal SVG hatch pattern definition rendered once per container.
 */
export function HatchPatternDefs({ id }: HatchPatternDefsProps) {
  return (
    <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute' }}>
      <defs>
        <pattern
          id={id}
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="8"
            stroke="currentColor"
            strokeWidth="2"
            strokeOpacity="0.22"
          />
        </pattern>
      </defs>
    </svg>
  );
}

interface HatchBarProps {
  ratio: number;
  patternId: string;
  accent?: boolean;
  tone?: 'default' | 'accent' | 'over';
  baselineRatio?: number;
}

/**
 * Horizontal capacity/probability bar with shared 45-degree diagonal hatch track
 * and GPU-composited scaleX fill.
 */
export const HatchBar = memo(function HatchBar({
  ratio,
  patternId,
  accent = false,
  tone,
  baselineRatio,
}: HatchBarProps) {
  const clamped = Math.max(0.015, Math.min(1, ratio));
  const resolvedTone = tone ?? (accent ? 'accent' : 'default');
  const toneClass =
    resolvedTone === 'accent' ? ' accent' : resolvedTone === 'over' ? ' over' : '';
  const showBaseline =
    typeof baselineRatio === 'number' &&
    Number.isFinite(baselineRatio) &&
    baselineRatio > 0 &&
    baselineRatio <= 1;

  return (
    <div className="hatch-track">
      <svg className="hatch-svg" aria-hidden="true">
        <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      </svg>
      <div
        className={`bar-fill${toneClass}`}
        style={{ '--ratio': clamped } as CSSProperties}
      />
      {showBaseline && (
        <span
          className="hatch-baseline"
          style={{ left: `${baselineRatio * 100}%` }}
          title="UTF-8 原始长度 (100%)"
          aria-hidden="true"
        />
      )}
    </div>
  );
});

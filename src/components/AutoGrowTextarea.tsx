import type { TextareaHTMLAttributes } from 'react';

interface AutoGrowTextareaProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'rows'> {
  value: string;
}

/**
 * Auto-resizing textarea backed by CSS `field-sizing: content` with a CSS Grid
 * pseudo-element mirror fallback when `field-sizing` is unsupported.
 */
export function AutoGrowTextarea({ value, ...rest }: AutoGrowTextareaProps) {
  return (
    <div className="growable-textarea" data-replicated-value={value}>
      <textarea {...rest} rows={1} value={value} />
    </div>
  );
}

import { useId, useState, type InputHTMLAttributes, type Ref } from 'react';
import { parseDecimalDe } from '@sumlife/shared';
import { t } from '../../i18n';
import { cn } from './cn';
import { Field, controlClass, describedBy } from './Field';

export type NumberFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'value' | 'onChange' | 'type' | 'min' | 'max'
> & {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  /** Unit shown after the field, e.g. "g". */
  unit?: string;
  min?: number;
  max?: number;
  /** Max fraction digits shown when formatting the value. */
  decimals?: number;
  hint?: string;
  error?: string;
  id?: string;
  /** Ref to the input element (e.g. to move focus to it). */
  ref?: Ref<HTMLInputElement>;
};

function format(value: number | null, decimals: number): string {
  if (value === null) return '';
  return new Intl.NumberFormat('de-DE', {
    maximumFractionDigits: decimals,
    useGrouping: false,
  }).format(value);
}

/**
 * Numeric input accepting German decimals ("1,5"). Emits `null` for an empty field and only
 * emits valid numbers within min/max; otherwise it shows an inline error.
 */
export function NumberField({
  label,
  value,
  onChange,
  unit,
  min,
  max,
  decimals = 2,
  hint,
  error,
  id,
  className,
  onBlur,
  ref,
  ...rest
}: NumberFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const [text, setText] = useState(() => format(value, decimals));
  const [localError, setLocalError] = useState<string | undefined>();
  const [syncedValue, setSyncedValue] = useState(value);

  // Adopt external value changes (adjusting state during render, no effect) unless the text
  // already represents the same number.
  if (value !== syncedValue) {
    setSyncedValue(value);
    if (parseDecimalDe(text) !== value) {
      setText(format(value, decimals));
      setLocalError(undefined);
    }
  }

  const handleChange = (raw: string) => {
    setText(raw);
    if (raw.trim() === '') {
      setLocalError(undefined);
      onChange(null);
      return;
    }
    const parsed = parseDecimalDe(raw);
    if (
      parsed === null ||
      (min !== undefined && parsed < min) ||
      (max !== undefined && parsed > max)
    ) {
      setLocalError(t('common.invalidNumber'));
      return;
    }
    setLocalError(undefined);
    onChange(parsed);
  };

  const shownError = error ?? localError;
  return (
    <Field id={inputId} label={label} hint={hint} error={shownError}>
      <div className="relative flex items-center">
        <input
          ref={ref}
          id={inputId}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(e) => handleChange(e.target.value)}
          onBlur={(e) => {
            if (!localError) setText(format(value, decimals));
            onBlur?.(e);
          }}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={describedBy(inputId, hint, shownError)}
          className={cn(controlClass, unit && 'pr-12', className)}
          {...rest}
        />
        {unit && (
          <span aria-hidden="true" className="pointer-events-none absolute right-3 text-muted">
            {unit}
          </span>
        )}
      </div>
    </Field>
  );
}

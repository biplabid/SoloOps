import type { ReactNode } from 'react';
import { cx } from './index.tsx';

/**
 * Form primitives.
 *
 * The app had none, which is why it had no create flows at all. Everything
 * here is deliberately plain: controlled inputs, one visual language, and no
 * form library — the forms in this app are short and their validation already
 * lives in the shared zod contracts on the server.
 */

export function Field({
  label,
  hint,
  error,
  required,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline gap-1 text-xs font-medium text-on-surface-variant">
        {label}
        {required ? <span className="text-danger">*</span> : null}
        {hint ? <span className="ml-auto font-normal text-[11px] text-outline">{hint}</span> : null}
      </span>
      {children}
      {error ? <span className="mt-1 block text-[11px] text-danger">{error}</span> : null}
    </label>
  );
}

const CONTROL =
  'w-full rounded-lg border border-outline bg-surface px-3 py-2 text-sm text-on-surface ' +
  'placeholder:text-outline focus:border-primary focus:outline-none focus:ring-2 ' +
  'focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60';

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(CONTROL, props.className)} />;
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(CONTROL, 'min-h-[80px] resize-y', props.className)} />;
}

export function Select({
  options,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & {
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <select {...props} className={cx(CONTROL, 'pr-8', props.className)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/**
 * A money input that reads and writes **integer minor units**.
 *
 * Money is minor units everywhere else in this system, so the conversion has
 * to happen in exactly one place or it happens inconsistently in several.
 * `Math.round` rather than truncation, because `parseFloat('12.1') * 100` is
 * 1209.9999999999998 and truncating that loses a paisa on a value the user
 * typed exactly.
 */
export function MoneyInput({
  valueMinor,
  onChangeMinor,
  currency,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  valueMinor: number | null;
  onChangeMinor: (minor: number | null) => void;
  currency?: string;
}) {
  return (
    <div className="relative">
      {currency ? (
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-outline">
          {currency}
        </span>
      ) : null}
      <input
        {...props}
        type="number"
        step="0.01"
        min={props.min ?? 0}
        inputMode="decimal"
        value={valueMinor === null ? '' : (valueMinor / 100).toString()}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw.trim() === '') return onChangeMinor(null);
          const parsed = Number.parseFloat(raw);
          onChangeMinor(Number.isFinite(parsed) ? Math.round(parsed * 100) : null);
        }}
        className={cx(CONTROL, 'font-mono tabular-nums', currency && 'pl-12', props.className)}
      />
    </div>
  );
}

/** A file picker that hands back base64, which is what POST /api/documents takes. */
export function FileInput({
  onFile,
  accept = 'application/pdf,image/*',
  maxBytes = 10 * 1024 * 1024,
  disabled,
}: {
  onFile: (file: { filename: string; mimeType: string; contentBase64: string }) => void;
  accept?: string;
  maxBytes?: number;
  disabled?: boolean;
}) {
  return (
    <input
      type="file"
      accept={accept}
      disabled={disabled}
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > maxBytes) {
          // Surfaced through the native validation message rather than a
          // toast: the input is where the mistake was made.
          e.target.setCustomValidity(
            `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit is ${
              maxBytes / 1024 / 1024
            } MB.`,
          );
          e.target.reportValidity();
          e.target.value = '';
          return;
        }
        e.target.setCustomValidity('');
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result);
          onFile({
            filename: file.name,
            mimeType: file.type || 'application/octet-stream',
            // data:<mime>;base64,<payload>
            contentBase64: result.slice(result.indexOf(',') + 1),
          });
        };
        reader.readAsDataURL(file);
      }}
      className="block w-full cursor-pointer rounded-lg border border-dashed border-outline bg-surface-container-lowest px-3 py-2 text-xs text-on-surface-variant file:mr-3 file:rounded-md file:border-0 file:bg-primary-container file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-on-primary-container hover:border-primary"
    />
  );
}

/** Today's date as YYYY-MM-DD in local time, for date input defaults. */
export function today(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Shows the API's error message on a failed mutation. */
export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="rounded-lg border border-danger/30 bg-danger-subtle px-3 py-2 text-xs text-danger-fg">
      {message}
    </div>
  );
}

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { API_ROUTES, type Currency, type FxRate } from '@soloops/shared';
import { api } from '../../lib/api.ts';
import { cx } from '../ui/index.tsx';

/**
 * Display-currency state plus the live rate behind the header pill.
 *
 * Amounts are stored in the currency they were billed in; this only changes
 * what the UI shows. `toDisplay` converts a USD-minor figure into the selected
 * currency so every KPI can switch without refetching.
 */
type CurrencyContextValue = {
  display: Currency;
  setDisplay: (next: Currency) => void;
  rate: FxRate | undefined;
  /** USD minor units -> display-currency minor units. */
  toDisplay: (usdMinor: number) => number;
  isStale: boolean;
};

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [display, setDisplay] = useState<Currency>('USD');

  const { data: rate } = useQuery({
    queryKey: ['fx', 'USD', 'INR'],
    queryFn: () => api.get<FxRate>(`${API_ROUTES.invoices}/fx`, { base: 'USD', quote: 'INR' }),
    // The pill is informational; an hour-old rate is fine and the server
    // caches it anyway.
    staleTime: 15 * 60 * 1000,
    retry: 1,
  });

  const value = useMemo<CurrencyContextValue>(
    () => ({
      display,
      setDisplay,
      rate,
      toDisplay: (usdMinor: number) =>
        display === 'USD' || !rate ? usdMinor : Math.round(usdMinor * rate.rate),
      isStale: rate?.stale ?? false,
    }),
    [display, rate],
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext);
  if (!ctx) throw new Error('useCurrency must be used inside a CurrencyProvider');
  return ctx;
}

/** The USD / INR segment in the header. */
export function CurrencyToggle() {
  const { display, setDisplay, rate, isStale } = useCurrency();
  const options: Array<{ value: Currency; label: string }> = [
    { value: 'USD', label: 'USD $' },
    { value: 'INR', label: '₹ INR' },
  ];

  return (
    <div
      className="inline-flex items-center bg-surface-container rounded-lg p-0.5"
      role="group"
      aria-label="Display currency"
      title={
        rate
          ? `1 USD = ${rate.rate.toFixed(2)} INR${isStale ? ' (cached - rate provider unreachable)' : ''}`
          : 'Exchange rate unavailable'
      }
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={display === option.value}
          onClick={() => setDisplay(option.value)}
          className={cx(
            'px-1.5 py-0.5 rounded-lg font-label-mono-xs text-label-mono-xs transition-all',
            display === option.value
              ? 'bg-surface-container-lowest shadow-sm font-semibold text-primary'
              : 'text-on-surface-variant hover:text-on-surface',
          )}
        >
          {option.label}
        </button>
      ))}
      {isStale ? (
        <span
          className="w-1.5 h-1.5 rounded-full bg-warning ml-1 mr-0.5"
          title="Cached rate"
          aria-label="Cached exchange rate"
        />
      ) : null}
    </div>
  );
}

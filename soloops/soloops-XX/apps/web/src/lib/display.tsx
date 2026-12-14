import { createContext, useContext, useState, type ReactNode } from 'react';
import type { Currency } from '@soloops/shared';
import { useFx } from './queries';
import { money, moneyCompact } from './format';

type DisplayCur = 'USD' | 'INR';

interface Display {
  cur: DisplayCur;
  setCur: (c: DisplayCur) => void;
  /** USD -> INR, when known. */
  rate: number | null;
  /**
   * Show an amount in the chosen display currency. USD and INR convert at
   * the live rate; other currencies are shown as-is rather than guessed.
   */
  show: (minor: number | null | undefined, currency: Currency, compact?: boolean) => string;
}

const Ctx = createContext<Display | null>(null);

function stored(): DisplayCur {
  try {
    return localStorage.getItem('soloops.cur') === 'INR' ? 'INR' : 'USD';
  } catch {
    return 'USD';
  }
}

export function DisplayProvider({ children }: { children: ReactNode }) {
  const [cur, setCurState] = useState<DisplayCur>(stored);
  const fx = useFx();
  const rate = fx.data?.base === 'USD' && fx.data.quote === 'INR' ? fx.data.rate : null;

  const setCur = (c: DisplayCur) => {
    setCurState(c);
    try {
      localStorage.setItem('soloops.cur', c);
    } catch {
      /* preference only */
    }
  };

  const show: Display['show'] = (minor, currency, compact) => {
    const fmt = compact ? moneyCompact : money;
    if (minor === null || minor === undefined) return '—';
    if (currency === cur || !rate || (currency !== 'USD' && currency !== 'INR')) return fmt(minor, currency);
    const converted = currency === 'USD' ? Math.round(minor * rate) : Math.round(minor / rate);
    return fmt(converted, cur);
  };

  return <Ctx.Provider value={{ cur, setCur, rate, show }}>{children}</Ctx.Provider>;
}

export function useDisplay(): Display {
  const v = useContext(Ctx);
  if (!v) throw new Error('DisplayProvider missing');
  return v;
}

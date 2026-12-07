/**
 * The simulator's on-screen calculator: a basic calculator like the one in the UTME CBT
 * software. It works key by key (2 + 3 × 4 gives 20, as on a basic calculator) and never
 * evaluates text, so nothing typed can run as code.
 */
export type CalcOp = '+' | '−' | '×' | '÷';
export type CalcKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | CalcOp | '=' | 'C' | '⌫' | '±' | '%' | '√';

export type CalcState = {
  display: string;
  /** The number waiting for the operator, once one is pressed. */
  acc: number | null;
  op: CalcOp | null;
  /** True when the next digit starts a new number. */
  fresh: boolean;
  error: boolean;
};

export const CALC_START: CalcState = { display: '0', acc: null, op: null, fresh: true, error: false };

const MAX_DIGITS = 12;

/** A number for the display: no floating-point noise (0.1 + 0.2 shows 0.3), long ones in e-notation. */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return 'Error';
  if (Object.is(n, -0) || n === 0) return '0';
  const rounded = Number(n.toPrecision(MAX_DIGITS));
  const text = String(rounded);
  if (text.replace(/[-.]/g, '').length <= MAX_DIGITS && !/e/.test(text)) return text;
  return rounded.toExponential(6).replace(/\.?0+e/, 'e');
}

function apply(a: number, op: CalcOp, b: number): number {
  switch (op) {
    case '+':
      return a + b;
    case '−':
      return a - b;
    case '×':
      return a * b;
    case '÷':
      return b === 0 ? Number.NaN : a / b;
  }
}

function result(n: number): CalcState {
  return Number.isFinite(n)
    ? { display: formatNumber(n), acc: null, op: null, fresh: true, error: false }
    : { ...CALC_START, display: 'Error', error: true };
}

export function pressKey(state: CalcState, key: CalcKey): CalcState {
  // After an error, any key starts again (and a digit is typed straight away).
  const s = state.error ? CALC_START : state;
  if (state.error && (key === 'C' || key === '⌫' || key === '=')) return CALC_START;

  if (/^\d$/.test(key)) {
    if (s.fresh) return { ...s, display: key, fresh: false };
    if (s.display.replace(/[-.]/g, '').length >= MAX_DIGITS) return s;
    return { ...s, display: s.display === '0' ? key : s.display === '-0' ? `-${key}` : s.display + key };
  }
  switch (key) {
    case '.':
      if (s.fresh) return { ...s, display: '0.', fresh: false };
      return s.display.includes('.') ? s : { ...s, display: `${s.display}.` };
    case '+':
    case '−':
    case '×':
    case '÷': {
      const value = Number(s.display);
      if (s.acc !== null && s.op && !s.fresh) {
        const next = apply(s.acc, s.op, value);
        if (!Number.isFinite(next)) return { ...CALC_START, display: 'Error', error: true };
        return { display: formatNumber(next), acc: next, op: key, fresh: true, error: false };
      }
      return { ...s, acc: s.acc !== null && s.fresh ? s.acc : value, op: key, fresh: true };
    }
    case '=':
      if (s.acc === null || !s.op) return { ...s, fresh: true };
      return result(apply(s.acc, s.op, Number(s.display)));
    case 'C':
      return CALC_START;
    case '⌫': {
      if (s.fresh) return s;
      const shorter = s.display.slice(0, -1);
      return { ...s, display: shorter === '' || shorter === '-' ? '0' : shorter };
    }
    case '±':
      if (s.display === '0') return s;
      return { ...s, display: s.display.startsWith('-') ? s.display.slice(1) : `-${s.display}` };
    case '%':
      return { ...s, display: formatNumber(Number(s.display) / 100), fresh: true };
    case '√': {
      const value = Number(s.display);
      if (value < 0) return { ...CALC_START, display: 'Error', error: true };
      return { ...s, display: formatNumber(Math.sqrt(value)), fresh: true };
    }
    default:
      return s;
  }
}

/** What the small line above the display shows, like "12 ×". */
export function pendingLabel(state: CalcState) {
  return state.acc !== null && state.op ? `${formatNumber(state.acc)} ${state.op}` : '';
}

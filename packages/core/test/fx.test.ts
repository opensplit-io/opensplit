import { describe, expect, it } from 'vitest';
import { computeExpense, convertAmount, convertedInput, crossRate, rateFromNumber } from '../src/index';

describe('fx', () => {
  it('converts between currencies with different exponents', () => {
    expect(convertAmount(1000, 'EUR', 'USD', '1.096')).toBe(1096); // €10.00 -> $10.96
    expect(convertAmount(1000, 'EUR', 'JPY', '174.82')).toBe(1748); // €10.00 -> ¥1748.2 -> ¥1748
    expect(convertAmount(1748, 'JPY', 'EUR', '0.00572')).toBe(1000); // ¥1748 -> €9.99856 -> €10.00
    expect(convertAmount(1000, 'USD', 'BHD', '0.376')).toBe(3760); // 3-decimal currency
    expect(convertAmount(-505, 'EUR', 'USD', '1')).toBe(-505);
    expect(convertAmount(5, 'USD', 'USD', '999')).toBe(5);
  });

  it('rounds half away from zero', () => {
    expect(convertAmount(1, 'EUR', 'USD', '1.5')).toBe(2);
    expect(convertAmount(-1, 'EUR', 'USD', '1.5')).toBe(-2);
    expect(convertAmount(1, 'EUR', 'USD', '1.49')).toBe(1);
  });

  it('crosses two rates against one base', () => {
    // EUR->USD 1.096, EUR->GBP 0.83483: USD->GBP = 0.83483 / 1.096
    expect(crossRate('1.096', '0.83483')).toBe('0.76170620438');
    expect(crossRate('1.096', '1.096')).toBe('1');
  });

  it('reads feed numbers without float noise', () => {
    expect(rateFromNumber(1.096)).toBe('1.096');
    expect(rateFromNumber(174.82)).toBe('174.82');
    expect(rateFromNumber(1.05e-7)).toBe('0.000000105');
    expect(rateFromNumber(0)).toBeNull();
    expect(rateFromNumber(Number.NaN)).toBeNull();
  });

  it('refuses bad rates', () => {
    expect(() => convertAmount(100, 'EUR', 'USD', '0')).toThrow();
    expect(() => convertAmount(100, 'EUR', 'USD', '-1')).toThrow();
    expect(() => convertAmount(100, 'EUR', 'USD', 'abc')).toThrow();
  });

  it('converts a whole expense and keeps the shares adding up', () => {
    const lines = [
      { user: 'a', paid: 1000, owed: 334 },
      { user: 'b', paid: 0, owed: 333 },
      { user: 'c', paid: 0, owed: 333 },
    ];
    const input = convertedInput(lines, 'EUR', 'JPY', '174.82');
    expect(input.total).toBe('1748');
    const result = computeExpense(input);
    expect(result.total).toBe(1748);
    expect(result.lines.reduce((s, l) => s + l.owed, 0)).toBe(1748);
    expect(result.lines.find((l) => l.user === 'a')!.paid).toBe(1748);
  });
});

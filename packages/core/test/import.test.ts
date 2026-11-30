import { describe, expect, it } from 'vitest';
import {
  computeExpense,
  guessDateOrder,
  linesFromNets,
  normalizeAmount,
  parseCsv,
  parseLooseDate,
  parseSplitwiseCsv,
  parseStatement,
} from '../src/index';

describe('parseCsv', () => {
  it('reads quotes, doubled quotes, CRLF, a BOM and other separators', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
    expect(parseCsv('a;b\n1,5;2\n')).toEqual([
      ['a', 'b'],
      ['1,5', '2'],
    ]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a,b\n\n1,2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});

describe('amounts and dates from statements', () => {
  it('normalizes amounts', () => {
    expect(normalizeAmount('1,234.56')).toBe('1234.56');
    expect(normalizeAmount('1.234,56')).toBe('1234.56');
    expect(normalizeAmount('12,50')).toBe('12.50');
    expect(normalizeAmount('(12.00)')).toBe('-12.00');
    expect(normalizeAmount('-$5')).toBe('-5');
    expect(normalizeAmount('12.00-')).toBe('-12.00');
    expect(normalizeAmount('€ 3,50')).toBe('3.50');
    expect(normalizeAmount('')).toBeNull();
  });

  it('works out the date order from the whole column', () => {
    expect(guessDateOrder(['03/04/2026', '13/04/2026'])).toBe('dmy');
    expect(guessDateOrder(['03/04/2026', '04/13/2026'])).toBe('mdy');
    expect(guessDateOrder(['2026-04-03'])).toBe('ymd');
    expect(parseLooseDate('13/04/2026', 'dmy')).toBe('2026-04-13');
    expect(parseLooseDate('04/13/26', 'mdy')).toBe('2026-04-13');
    expect(parseLooseDate('20261128120000[-5:EST]', 'ymd')).toBe('2026-11-28');
    expect(parseLooseDate('2026-02-30')).toBeNull();
  });
});

describe('statements', () => {
  it('reads OFX (SGML) with ids, names and the currency', () => {
    const ofx = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261128<TRNAMT>-42.10<FITID>abc1<NAME>PINGO DOCE &amp; CO<MEMO>Card</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261129120000<TRNAMT>100.00<FITID>abc2<NAME>Salary</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    expect(parseStatement(ofx, 'statement.qfx')).toEqual([
      { id: 'abc1', date: '2026-11-28', description: 'PINGO DOCE & CO', amount: '-42.10', currency: 'EUR' },
      { id: 'abc2', date: '2026-11-29', description: 'Salary', amount: '100.00', currency: 'EUR' },
    ]);
  });

  it('reads bank CSVs with an amount column, or debit and credit columns', () => {
    const single = 'Account: 1234\nDate,Description,Amount\n11/28/2026,"Trader Joe\'s",-54.20\n11/29/2026,Refund,12.00\n';
    const rows = parseStatement(single, 'card.csv', { currency: 'USD' });
    expect(rows.map((r) => [r.date, r.description, r.amount, r.currency])).toEqual([
      ['2026-11-28', "Trader Joe's", '-54.20', 'USD'],
      ['2026-11-29', 'Refund', '12.00', 'USD'],
    ]);
    const split = 'Transaction Date;Details;Money Out;Money In\n28/11/2026;Tesco;12,30;\n29/11/2026;Transfer;;50,00\n';
    expect(parseStatement(split, 'bank.csv').map((r) => [r.date, r.amount])).toEqual([
      ['2026-11-28', '-12.30'],
      ['2026-11-29', '50.00'],
    ]);
  });
});

describe('Splitwise export', () => {
  const csv = [
    'Date,Description,Category,Cost,Currency,Ana Lopes,Ben Okafor,Cy',
    '2026-11-20,Dinner,Dining out,90.00,EUR,60.00,-30.00,-30.00',
    '2026-11-21,Ana Lopes paid Ben Okafor,Payment,30.00,EUR,-30.00,30.00,0.00',
    '2026-11-22,Bad,General,10.00,EUR,10.00,0.00,0.00',
    '',
    ',Total balance, , ,EUR,30.00,0.00,-30.00',
  ].join('\n');

  it('reads people, expenses and payments, and reports bad lines', () => {
    const result = parseSplitwiseCsv(csv);
    expect(result.people).toEqual(['Ana Lopes', 'Ben Okafor', 'Cy']);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ date: '2026-11-20', description: 'Dinner', cost: 9000, nets: [6000, -3000, -3000], isPayment: false });
    expect(result.rows[1]).toMatchObject({ isPayment: true, nets: [-3000, 3000, 0] });
    expect(result.skipped).toEqual([{ line: 4, reason: 'does not add up' }]);
    expect(() => parseSplitwiseCsv('a,b\n1,2')).toThrow();
  });

  it('turns nets into an expense with the same balances', () => {
    const lines = linesFromNets(['a', 'b', 'c'], [6000, -3000, -3000], 'EUR');
    const result = computeExpense({ currency: 'EUR', total: lines.total, payers: lines.payers, split: { kind: 'exact', shares: lines.shares } });
    expect(Object.fromEntries(result.lines.map((l) => [l.user, l.net]))).toEqual({ a: 6000, b: -3000, c: -3000 });
  });
});

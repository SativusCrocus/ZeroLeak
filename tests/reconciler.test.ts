import { describe, expect, it } from 'vitest';
import {
  extractBacsSun,
  parsePence,
  reconcileCsvStatement,
  reconcilePdfStatementText,
} from '../src/engine/reconciler.js';

describe('reconciler.ts — UK/EU CSV & PDF Statement Parsers + Hard Running-Balance Guardrail', () => {
  it('parses UK and EU currency strings into exact integer pence/cents without floating-point drift', () => {
    expect(parsePence('£1,234.56')).toBe(123456);
    expect(parsePence('-42.50')).toBe(-4250);
    expect(parsePence('€19,99')).toBe(1999);
    expect(parsePence('1.234,56 EUR')).toBe(123456);
    expect(parsePence('(12.05)')).toBe(-1205);
    expect(parsePence('NOT_A_NUMBER')).toBeNull();
  });

  it('extracts 6-digit Bacs Service User Numbers (SUNs)', () => {
    expect(extractBacsSun('VIRGIN MEDIA DD SUN 412345 REF 991')).toBe('412345');
    expect(extractBacsSun('BRITISH GAS BACS:991827')).toBe('991827');
    expect(extractBacsSun('PRET A MANGER LONDON')).toBeNull();
  });

  it('reconciles Barclays CSV with hard running-balance verification and quarantines broken rows', () => {
    const csv = [
      '# Opening Balance: 1000.00',
      'Date,Subcategory,Memo,Amount,Balance',
      '2026-11-01,FPI,"SALARY",2000.00,3000.00',
      '2026-11-03,DIRECT DEBIT,"VIRGIN MEDIA DD SUN 412345",-54.00,2946.00',
      '2026-11-04,CARD,"BROKEN AMOUNT ROW",BAD_AMT,2946.00',
      '2026-11-05,CARD,"RUNNING BALANCE MISMATCH ROW",-10.00,2900.00',
      '2026-11-06,DIRECT DEBIT,"O2 UK MOBILE DD SUN 654321",-31.00,2915.00',
      '# Closing Balance: 2915.00',
    ].join('\n');

    const res = reconcileCsvStatement(csv);
    expect(res.summary.bankFormat).toBe('BARCLAYS');
    expect(res.summary.isBalanced).toBe(true);
    expect(res.summary.discrepancyPence).toBe(0);
    expect(res.summary.openingBalancePence).toBe(100_000);
    expect(res.summary.closingBalancePence).toBe(291_500);
    expect(res.summary.validRowCount).toBe(3);
    expect(res.summary.quarantinedRowCount).toBe(2);
    expect(res.quarantinedRows.map((q) => q.reason)).toEqual([
      'INVALID_AMOUNT',
      'RUNNING_BALANCE_MISMATCH',
    ]);
    expect(res.summary.bacsSuns['412345']?.totalDebitsPence).toBe(5400);
    expect(res.summary.bacsSuns['654321']?.totalDebitsPence).toBe(3100);
  });

  it('parses Monzo, Starling, HSBC, Lloyds, NatWest, and Revolut CSV dialects accurately', () => {
    const dialects: Array<{ expected: string; csv: string }> = [
      {
        expected: 'MONZO',
        csv: [
          'Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Balance',
          'tx_1,01/11/2026,09:00:00,Direct Debit,Virgin Media SUN 412345,,Bills,-54.00,GBP,-54.00,GBP,946.00',
        ].join('\n'),
      },
      {
        expected: 'STARLING',
        csv: [
          'Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP),Spending Category',
          '01/11/2026,O2 UK,SUN 654321,DIRECT DEBIT,-31.00,969.00,BILLS',
        ].join('\n'),
      },
      {
        expected: 'LLOYDS',
        csv: [
          'Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,Balance',
          '01/11/2026,DD,30-00-00,12345678,BT BROADBAND SUN 112233,48.00,,952.00',
        ].join('\n'),
      },
      {
        expected: 'NATWEST',
        csv: [
          'Date,Type,Description,Value,Balance,Account Name,Account Number',
          '01/11/2026,D/D,BRITISH GAS SUN 991827,-115.00,885.00,Current,12345678',
        ].join('\n'),
      },
      {
        expected: 'HSBC',
        csv: [
          'Date,Description,Paid Out,Paid In,Balance',
          '01/11/2026,SKY BROADBAND SUN 556677,42.00,,958.00',
        ].join('\n'),
      },
      {
        expected: 'REVOLUT',
        csv: [
          'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance',
          'CARD_PAYMENT,Current,2026-11-01 10:00:00,2026-11-01 10:01:00,DEEPL PRO,-19.99,0.00,EUR,COMPLETED,480.01',
        ].join('\n'),
      },
    ];

    for (const d of dialects) {
      const res = reconcileCsvStatement(d.csv);
      expect(res.summary.bankFormat).toBe(d.expected);
      expect(res.summary.validRowCount).toBe(1);
      expect(res.summary.isBalanced).toBe(true);
      expect(res.summary.discrepancyPence).toBe(0);
    }
  });

  it('reconciles extracted PDF statement text lines and enforces running-balance continuity', () => {
    const pdfText = [
      'BARCLAYS BANK UK PLC - STATEMENT',
      'Opening Balance: £1,000.00',
      '01 Nov 2026 VIRGIN MEDIA DD SUN 412345 -£54.00 £946.00',
      '04 Nov 2026 O2 UK MOBILE DD SUN 654321 -£31.00 £915.00',
      '05 Nov 2026 CORRUPTED PDF LINE WITHOUT BALANCE',
      'Closing Balance: £915.00',
    ].join('\n');

    const res = reconcilePdfStatementText(pdfText);
    expect(res.summary.bankFormat).toBe('BARCLAYS');
    expect(res.summary.isBalanced).toBe(true);
    expect(res.summary.validRowCount).toBe(2);
    expect(res.summary.quarantinedRowCount).toBe(1);
    expect(res.summary.bacsSuns['412345']).toBeDefined();
  });
});

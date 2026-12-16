/**
 * Synthetic UK Bank Statement (£640.00/yr Exact Found)
 *
 * Calibrated for the 1-click "Test with Synthetic UK Statement (£640/yr Found)" demo:
 * - Valid Barclays/UK CSV with hard running-balance verification (0p discrepancy)
 * - 6-digit Bacs Service User Numbers (SUNs)
 * - #1 Leak (Gated): Virgin Media Broadband out-of-contract loyalty hike (+£21/mo = £252.00/yr) -> Ofcom GC C1 + CISAS 6-week clock
 * - #2 Leak (FREE Unlocked): O2 UK Mobile out-of-contract hike (+£13/mo = £156.00/yr) -> Ofcom Text-to-Switch sms:65075?body=PAC
 * - #3 Leak: APPLE.COM/BILL subscription (£9.99/mo = £119.88/yr) -> Official Apple Subscriptions deep link
 * - #4 Leak: Admiral Car Insurance monthly APR drag (~£66.00/yr) -> Protected essential REPRICE_OR_DISPUTE_ONLY
 * - #5 Leak: PureGym duplicate Direct Debit within 2 days (£24.99) -> Bacs Direct Debit Guarantee Indemnity script (SUN 419822)
 * - #6 Leak: Avanti West Coast UK Rail Delay Repay trigger (£16.00 benchmark)
 * - #7 Leak: TfL Contactless incomplete-tap max-fare spike (£5.13 excess)
 *   Total = £252.00 + £156.00 + £119.88 + £66.00 + £24.99 + £16.00 + £5.13 = £640.00/yr (64000p exact!)
 * - Also includes:
 *   * Steady British Gas Energy DD (essential, flat -> zero false positive)
 *   * Black Horse PCP Finance DD (auto-excluded under strict Non-CMC FCA boundary)
 *   * One corrupted export line (auto-quarantined without breaking reconciliation)
 */

interface SyntheticRow {
  date: string;
  subcategory: string;
  memo: string;
  amountPence: number; // negative = debit, positive = credit
}

const OPENING_BALANCE_PENCE = 250_000; // £2,500.00

const SYNTHETIC_ROWS: SyntheticRow[] = [
  // Month 1 — September 2026
  { date: '2026-09-01', subcategory: 'FPI', memo: 'ACME LTD PAYROLL SALARY', amountPence: 280_000 },
  { date: '2026-09-02', subcategory: 'DIRECT DEBIT', memo: 'BRITISH GAS ENERGY DD SUN 991827', amountPence: -11_500 },
  { date: '2026-09-03', subcategory: 'DIRECT DEBIT', memo: 'VIRGIN MEDIA BROADBAND DD SUN 412345', amountPence: -3_300 },
  { date: '2026-09-04', subcategory: 'DIRECT DEBIT', memo: 'O2 UK MOBILE DD SUN 654321', amountPence: -1_800 },
  { date: '2026-09-05', subcategory: 'CARD', memo: 'APPLE.COM/BILL LONDON', amountPence: -999 },
  { date: '2026-09-06', subcategory: 'DIRECT DEBIT', memo: 'ADMIRAL CAR INSURANCE DD SUN 778899', amountPence: -5_000 },
  { date: '2026-09-08', subcategory: 'DIRECT DEBIT', memo: 'BLACK HORSE PCP FINANCE DD SUN 332211', amountPence: -24_500 },
  { date: '2026-09-12', subcategory: 'CARD', memo: 'TFL TRAVEL CH LONDON', amountPence: -460 },
  { date: '2026-09-18', subcategory: 'CARD', memo: 'TESCO STORES 2341 LONDON', amountPence: -6_420 },

  // Month 2 — October 2026
  { date: '2026-10-01', subcategory: 'FPI', memo: 'ACME LTD PAYROLL SALARY', amountPence: 280_000 },
  { date: '2026-10-02', subcategory: 'DIRECT DEBIT', memo: 'BRITISH GAS ENERGY DD SUN 991827', amountPence: -11_500 },
  { date: '2026-10-03', subcategory: 'DIRECT DEBIT', memo: 'VIRGIN MEDIA BROADBAND DD SUN 412345', amountPence: -3_300 },
  { date: '2026-10-04', subcategory: 'DIRECT DEBIT', memo: 'O2 UK MOBILE DD SUN 654321', amountPence: -1_800 },
  { date: '2026-10-05', subcategory: 'CARD', memo: 'APPLE.COM/BILL LONDON', amountPence: -999 },
  { date: '2026-10-06', subcategory: 'DIRECT DEBIT', memo: 'ADMIRAL CAR INSURANCE DD SUN 778899', amountPence: -5_000 },
  { date: '2026-10-14', subcategory: 'CARD', memo: 'TFL TRAVEL CH LONDON', amountPence: -460 },

  // Month 3 — November 2026 (Out-of-contract loyalty hikes hit Virgin Media & O2!)
  { date: '2026-11-01', subcategory: 'FPI', memo: 'ACME LTD PAYROLL SALARY', amountPence: 280_000 },
  { date: '2026-11-02', subcategory: 'DIRECT DEBIT', memo: 'BRITISH GAS ENERGY DD SUN 991827', amountPence: -11_500 },
  { date: '2026-11-03', subcategory: 'DIRECT DEBIT', memo: 'VIRGIN MEDIA BROADBAND DD SUN 412345', amountPence: -5_400 },
  { date: '2026-11-04', subcategory: 'DIRECT DEBIT', memo: 'O2 UK MOBILE DD SUN 654321', amountPence: -3_100 },
  { date: '2026-11-05', subcategory: 'CARD', memo: 'APPLE.COM/BILL LONDON', amountPence: -999 },
  { date: '2026-11-06', subcategory: 'DIRECT DEBIT', memo: 'ADMIRAL CAR INSURANCE DD SUN 778899', amountPence: -5_000 },
  { date: '2026-11-19', subcategory: 'CARD', memo: 'TFL TRAVEL CH LONDON', amountPence: -460 },

  // Month 4 — December 2026 (Duplicate PureGym DD + Avanti Rail + TfL Max-Fare Spike)
  { date: '2026-12-01', subcategory: 'FPI', memo: 'ACME LTD PAYROLL SALARY', amountPence: 280_000 },
  { date: '2026-12-02', subcategory: 'DIRECT DEBIT', memo: 'BRITISH GAS ENERGY DD SUN 991827', amountPence: -11_500 },
  { date: '2026-12-03', subcategory: 'DIRECT DEBIT', memo: 'VIRGIN MEDIA BROADBAND DD SUN 412345', amountPence: -5_400 },
  { date: '2026-12-03', subcategory: 'DIRECT DEBIT', memo: 'PUREGYM LIMITED DD SUN 419822', amountPence: -2_499 },
  { date: '2026-12-04', subcategory: 'DIRECT DEBIT', memo: 'PUREGYM LIMITED DD SUN 419822', amountPence: -2_499 },
  { date: '2026-12-04', subcategory: 'DIRECT DEBIT', memo: 'O2 UK MOBILE DD SUN 654321', amountPence: -3_100 },
  { date: '2026-12-05', subcategory: 'CARD', memo: 'APPLE.COM/BILL LONDON', amountPence: -999 },
  { date: '2026-12-06', subcategory: 'DIRECT DEBIT', memo: 'ADMIRAL CAR INSURANCE DD SUN 778899', amountPence: -5_000 },
  { date: '2026-12-08', subcategory: 'CARD', memo: 'AVANTI WEST COAST EUSTON', amountPence: -3_200 },
  { date: '2026-12-11', subcategory: 'CARD', memo: 'TFL TRAVEL CH LONDON', amountPence: -973 },
];

function penceToDecimal(p: number): string {
  const sign = p < 0 ? '-' : '';
  const abs = Math.abs(p);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function generateSyntheticUkStatementCsv(): string {
  let balance = OPENING_BALANCE_PENCE;
  const lines: string[] = [
    `# Opening Balance: ${penceToDecimal(OPENING_BALANCE_PENCE)}`,
    'Date,Subcategory,Memo,Amount,Balance',
  ];

  for (const row of SYNTHETIC_ROWS) {
    balance += row.amountPence;
    lines.push(
      `${row.date},${row.subcategory},"${row.memo}",${penceToDecimal(row.amountPence)},${penceToDecimal(balance)}`,
    );
  }

  // Append one intentionally corrupted row to demonstrate ZeroLeak's quarantine guardrail
  lines.push('2026-12-12,CARD,"CORRUPTED OCR ROW",NOT_A_NUMBER,0.00');
  lines.push(`# Closing Balance: ${penceToDecimal(balance)}`);

  return lines.join('\n');
}

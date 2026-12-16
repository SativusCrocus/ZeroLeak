import { describe, expect, it } from 'vitest';
import { reconcileCsvStatement } from '../src/engine/reconciler.js';
import { detectLeaks } from '../src/engine/detector.js';
import { generateSyntheticUkStatementCsv } from '../src/engine/synthetic.js';

describe('detector.ts — Integer-Pence Bill-Diff Engine & FCA/CMC Exclusion Boundary', () => {
  it('audits the Synthetic UK Statement to exactly £640.00/yr (64000p) with 0 KB uploaded and Asymmetric Reveal', () => {
    const csv = generateSyntheticUkStatementCsv();
    const rec = reconcileCsvStatement(csv);
    expect(rec.summary.isBalanced).toBe(true);
    expect(rec.summary.quarantinedRowCount).toBe(1);

    const audit = detectLeaks(rec, { referenceDateIso: '2026-12-16' });
    expect(audit.bytesUploadedToServer).toBe(0);
    expect(audit.totalAnnualizedSavingsPence).toBe(64_000); // Exact £640.00/yr

    // Asymmetric Reveal: #1 is Virgin Media (£252/yr, gated), #2 is O2 Mobile (£156/yr, FREE)
    expect(audit.asymmetricReveal.gatedTopFinding?.merchantCanonical).toContain('VIRGIN MEDIA');
    expect(audit.asymmetricReveal.gatedTopFinding?.annualizedSavingsPence).toBe(25_200);
    expect(audit.asymmetricReveal.freeUnlockedFinding?.merchantCanonical).toContain('O2 UK');
    expect(audit.asymmetricReveal.freeUnlockedFinding?.annualizedSavingsPence).toBe(15_600);
    expect(audit.asymmetricReveal.freeUnlockedFinding?.guardrail.primaryActionUri).toBe(
      'sms:65075?body=PAC',
    );

    // Essential flat energy bill (British Gas) produces ZERO false positives
    expect(audit.findings.some((f) => f.merchantCanonical.includes('BRITISH GAS'))).toBe(false);

    // Strict Non-CMC FCA boundary excludes Black Horse PCP Finance
    expect(audit.excludedRegulatedItems.length).toBe(1);
    expect(audit.excludedRegulatedItems[0]?.excludedCategory).toBe('CAR_FINANCE_PCP');
    expect(audit.findings.some((f) => f.merchantCanonical.includes('BLACK HORSE'))).toBe(false);
  });

  it('detects parallel duplicate providers, UK261 6-year airline window, and excludes PPI / packaged bank accounts', () => {
    const csv = [
      '# Opening Balance: 3000.00',
      'Date,Subcategory,Memo,Amount,Balance',
      '2026-11-01,CARD,"NETFLIX.COM",-10.99,2989.01',
      '2026-11-05,CARD,"DISNEY PLUS",-8.99,2980.02',
      '2026-11-10,CARD,"BRITISH AIRWAYS LONDON",-240.00,2740.02',
      '2026-11-12,DIRECT DEBIT,"FLEXPLUS FEE PACKAGED ACCOUNT FEE",-18.00,2722.02',
      '2026-11-15,DIRECT DEBIT,"PAYMENT PROTECTION PPI",-12.00,2710.02',
      '# Closing Balance: 2710.02',
    ].join('\n');

    const rec = reconcileCsvStatement(csv);
    const audit = detectLeaks(rec, { referenceDateIso: '2026-12-16' });

    expect(audit.findings.some((f) => f.category === 'PARALLEL_DUPLICATE_PROVIDER')).toBe(true);
    expect(audit.findings.some((f) => f.category === 'UK261_AIRLINE_RECLAIM')).toBe(true);

    // Packaged account & PPI excluded to stay outside FCA CMC scope
    expect(audit.excludedRegulatedItems.length).toBe(2);
    expect(
      audit.excludedRegulatedItems.every((e) => e.excludedCategory === 'PPI_OR_PACKAGED_ACCOUNT'),
    ).toBe(true);
  });
});

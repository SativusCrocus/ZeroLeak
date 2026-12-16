import { describe, expect, it } from 'vitest';
import {
  extractTextFromPdfBytes,
  generateRenewalIcs,
  reconcileCsvStatement,
  reconcileMultipleStatements,
} from '../src/engine/reconciler.js';
import { detectLeaks } from '../src/engine/detector.js';
import { auditSyntheticDemo } from '../src/engine/sandbox-entry.js';
import {
  D1DatabaseLike,
  handleWorkerRequest,
  resetRateLimitForTests,
} from '../worker/src/index.js';

function createMockD1(): D1DatabaseLike {
  return {
    prepare(_query: string) {
      return {
        bind() {
          return this;
        },
        async run() {
          return { success: true };
        },
        async all() {
          return { results: [] };
        },
        async first() {
          return null;
        },
      };
    },
  };
}

describe('ZeroLeak v2 Production Hardening Suite', () => {
  it('merges multiple statements, deduplicates overlapping exports, and merges Bacs SUN ledgers', () => {
    const octCsv = [
      '# Opening Balance: 1000.00',
      'Date,Subcategory,Memo,Amount,Balance',
      '2026-10-03,DIRECT DEBIT,"VIRGIN MEDIA DD SUN 412345",-33.00,967.00',
      '2026-10-28,DIRECT DEBIT,"O2 UK MOBILE DD SUN 654321",-18.00,949.00',
      '# Closing Balance: 949.00',
    ].join('\n');

    const novCsv = [
      '# Opening Balance: 967.00',
      'Date,Subcategory,Memo,Amount,Balance',
      '2026-10-28,DIRECT DEBIT,"O2 UK MOBILE DD SUN 654321",-18.00,949.00', // Overlapping row from Oct export
      '2026-11-03,DIRECT DEBIT,"VIRGIN MEDIA DD SUN 412345",-54.00,895.00',
      '# Closing Balance: 895.00',
    ].join('\n');

    const merged = reconcileMultipleStatements([
      { fileName: 'oct.csv', kind: 'CSV', content: octCsv },
      { fileName: 'nov.csv', kind: 'CSV', content: novCsv },
    ]);

    expect(merged.summary.isBalanced).toBe(true);
    expect(merged.summary.files.length).toBe(2);
    expect(merged.summary.duplicateRowsSkipped).toBe(1);
    expect(merged.summary.validRowCount).toBe(3);
    expect(Object.keys(merged.summary.bacsSuns)).toEqual(expect.arrayContaining(['412345', '654321']));

    const audit = detectLeaks(merged);
    expect(audit.findings.some((f) => f.category === 'LOYALTY_TAX_HIKE' && f.deltaPence === 2100)).toBe(true);
  });

  it('extracts statement lines from offline %PDF text-layer byte streams', () => {
    const fakePdf = `%PDF-1.4
1 0 obj << /Type /Catalog >> endobj
BT (BARCLAYS BANK UK PLC) ET
BT (Opening Balance: 1000.00) ET
BT (01 Nov 2026 VIRGIN MEDIA DD SUN 412345 -54.00 946.00) ET
BT (Closing Balance: 946.00) ET
%%EOF`;
    const bytes = new TextEncoder().encode(fakePdf);
    const extracted = extractTextFromPdfBytes(bytes);
    expect(extracted).toContain('BARCLAYS BANK UK PLC');
    expect(extracted).toContain('VIRGIN MEDIA DD SUN 412345 -54.00 946.00');
  });

  it('handles UTF-8 BOM, semicolon EU CSV exports, and detects quarterly & annual recurring cadences', () => {
    const euCsv =
      '\uFEFF' +
      [
        'Buchungstag;Verwendungszweck;Betrag;Saldo;Waehrung',
        '2026-01-10;HETZNER CLOUD;-15,00;985,00;EUR',
        '2026-04-10;HETZNER CLOUD;-15,00;970,00;EUR',
        '2025-06-01;PROTON AG;-99,00;871,00;EUR',
        '2026-06-01;PROTON AG;-99,00;772,00;EUR',
      ].join('\n');

    const rec = reconcileCsvStatement(euCsv, { fileName: 'eu-de.csv' });
    expect(rec.summary.validRowCount).toBe(4);
    expect(rec.summary.currency).toBe('EUR');

    const audit = detectLeaks(rec, { referenceDateIso: '2026-12-16' });
    const hetzner = audit.findings.find((f) => f.merchantCanonical.includes('HETZNER'));
    const proton = audit.findings.find((f) => f.merchantCanonical.includes('PROTON'));
    expect(hetzner?.cadence).toBe('QUARTERLY');
    expect(hetzner?.annualizedSavingsPence).toBe(6_000); // €15 * 4 = €60/yr
    expect(proton?.cadence).toBe('ANNUAL');
    expect(proton?.annualizedSavingsPence).toBe(9_900); // €99 * 1 = €99/yr
    expect(proton?.guardrail.type).toBe('EU_2023_2673_ART_11A');
  });

  it('generates valid RFC-5545 .ics offline calendar reminders with 14-day VALARM triggers', () => {
    const audit = auditSyntheticDemo(true);
    const ics = generateRenewalIcs(audit.findings, 2027);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('END:VCALENDAR');
    expect(ics).toContain('TRIGGER:-P14D');
    expect(ics).toContain('ZeroLeak Check:');
  });

  it('enforces per-IP rate limiting (429) and Paddle webhook signature verification (401)', async () => {
    resetRateLimitForTests();
    const db = createMockD1();

    // Missing/invalid Paddle-Signature must return 401
    const badWebhook = new Request('https://zeroleak.app/api/paddle/webhook', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.1', 'Paddle-Signature': 'ts=100;h1=deadbeef' },
      body: JSON.stringify({ event_type: 'subscription.activated' }),
    });
    const webhookRes = await handleWorkerRequest(badWebhook, {
      DB: db,
      PADDLE_WEBHOOK_SECRET: 'whsec_test_secret',
    });
    expect(webhookRes.status).toBe(401);
    expect(webhookRes.headers.get('X-Frame-Options')).toBe('DENY');

    // Hit rate limit (>20 requests from same IP within 60s)
    let saw429 = false;
    for (let i = 0; i < 25; i++) {
      const req = new Request('https://zeroleak.app/api/reminders/unsubscribe?token=bad', {
        method: 'GET',
        headers: { 'CF-Connecting-IP': '203.0.113.9' },
      });
      const res = await handleWorkerRequest(req, { DB: db });
      if (res.status === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429).toBe(true);
    resetRateLimitForTests();
  });
});

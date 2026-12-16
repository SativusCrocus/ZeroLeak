import { describe, expect, it } from 'vitest';
import { buildScrubbedReceiptData, scrubPiiText } from '../web/receipt.js';
import { auditSyntheticDemo } from '../src/engine/sandbox-entry.js';
import {
  D1DatabaseLike,
  handleWorkerRequest,
  validateZeroPiiReminderPayload,
} from '../worker/src/index.js';

function createMockD1(): { db: D1DatabaseLike; inserted: unknown[][] } {
  const inserted: unknown[][] = [];
  const db: D1DatabaseLike = {
    prepare(_query: string) {
      let bound: unknown[] = [];
      return {
        bind(...values: unknown[]) {
          bound = values;
          return this;
        },
        async run() {
          inserted.push(bound);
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
  return { db, inserted };
}

describe('receipt.ts & worker/src/index.ts — PII Scrubbing & Zero-PII Cloudflare D1 Worker', () => {
  it('scrubs sort codes, account numbers, IBANs, card numbers, and emails from receipt strings', () => {
    const dirty = 'Acct 12345678 Sort 20-45-67 IBAN GB29NWBK60161331926819 Email user@example.co.uk';
    const clean = scrubPiiText(dirty);
    expect(clean).not.toContain('12345678');
    expect(clean).not.toContain('20-45-67');
    expect(clean).not.toContain('GB29NWBK60161331926819');
    expect(clean).not.toContain('user@example.co.uk');
  });

  it('builds PII-scrubbed receipt data containing only anonymized category totals (zero merchant names)', () => {
    const audit = auditSyntheticDemo(false);
    const receipt = buildScrubbedReceiptData(audit);
    expect(receipt.totalAnnualSavingsPence).toBe(64_000);
    expect(receipt.bytesUploaded).toBe(0);
    const serialized = JSON.stringify(receipt);
    expect(serialized).not.toContain('VIRGIN');
    expect(serialized).not.toContain('O2');
    expect(serialized).not.toContain('ADMIRAL');
    expect(serialized).not.toContain('412345');
  });

  it('enforces strict zero-PII allowlist on Cloudflare Worker POST /api/reminders', async () => {
    const validHash = 'a'.repeat(64);
    const rejected = validateZeroPiiReminderPayload({
      merchant_hash: validHash,
      renewal_month: 11,
      user_email: 'household@example.co.uk',
      merchant_name: 'Virgin Media', // MUST BE REJECTED
    });
    expect(rejected.ok).toBe(false);

    const { db, inserted } = createMockD1();
    const badReq = new Request('https://zeroleak.app/api/reminders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        merchant_hash: validHash,
        renewal_month: 11,
        user_email: 'household@example.co.uk',
        amount_pence: 5400,
      }),
    });
    const badRes = await handleWorkerRequest(badReq, { DB: db });
    expect(badRes.status).toBe(400);
    expect(inserted.length).toBe(0);

    const goodReq = new Request('https://zeroleak.app/api/reminders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        merchant_hash: validHash,
        renewal_month: 11,
        user_email: 'household@example.co.uk',
      }),
    });
    const goodRes = await handleWorkerRequest(goodReq, { DB: db });
    expect(goodRes.status).toBe(201);
    expect(inserted.length).toBe(1);
  });

  it('supports 1-click Paddle MoR Cancel Auto-Renewal endpoint', async () => {
    const { db } = createMockD1();
    const req = new Request('https://zeroleak.app/api/paddle/cancel-renewal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription_id: 'sub_01hzeroleak999' }),
    });
    const res = await handleWorkerRequest(req, { DB: db });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; effective_from: string };
    expect(json.ok).toBe(true);
    expect(json.effective_from).toBe('next_billing_period');
  });
});

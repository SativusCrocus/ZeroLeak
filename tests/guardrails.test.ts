import { describe, expect, it } from 'vitest';
import { classifyActionGuardrail } from '../src/engine/guardrails.js';

describe('guardrails.ts — classifyActionGuardrail Statutory Routing & Safety Boundaries', () => {
  it('protects all essential accounts (MORTGAGE, ENERGY, INSURANCE, COUNCIL_TAX, RENT) with REPRICE_OR_DISPUTE_ONLY and never allows raw DD cancel', () => {
    const essentials = [
      { merchant: 'NATIONWIDE MTG', expectedClass: 'MORTGAGE' },
      { merchant: 'OCTOPUS ENERGY', expectedClass: 'ENERGY' },
      { merchant: 'ADMIRAL CAR INSURANCE', expectedClass: 'INSURANCE' },
      { merchant: 'LAMBETH COUNCIL TAX', expectedClass: 'COUNCIL_TAX' },
      { merchant: 'FOXTONS RENT', expectedClass: 'RENT' },
    ];

    for (const item of essentials) {
      const g = classifyActionGuardrail({
        category: 'LOYALTY_TAX_HIKE',
        merchantCanonical: item.merchant,
        displayLabel: item.merchant,
        currency: 'GBP',
        latestChargePence: 12000,
        previousChargePence: 10000,
        annualizedSavingsPence: 24000,
        bacsSun: '991827',
        transactionDates: ['2026-11-01', '2026-12-01'],
      });
      expect(g.type).toBe('REPRICE_OR_DISPUTE_ONLY');
      expect(g.essentialClass).toBe(item.expectedClass);
      expect(g.allowRawDirectDebitCancel).toBe(false);
      expect(g.primaryActionUri.startsWith('mailto:')).toBe(true);
    }
  });

  it('routes APPLE.COM/BILL and PayPal to official platform deep links', () => {
    const apple = classifyActionGuardrail({
      category: 'RECURRING_SUBSCRIPTION',
      merchantCanonical: 'APPLE.COM/BILL',
      displayLabel: 'Apple.com/bill',
      currency: 'GBP',
      latestChargePence: 999,
      previousChargePence: 999,
      annualizedSavingsPence: 11988,
      bacsSun: null,
      transactionDates: ['2026-11-05', '2026-12-05'],
    });
    expect(apple.type).toBe('PLATFORM_DEEP_LINK');
    expect(apple.primaryActionUri).toBe('https://apps.apple.com/account/subscriptions');
    expect(apple.allowRawDirectDebitCancel).toBe(false);

    const paypal = classifyActionGuardrail({
      category: 'RECURRING_SUBSCRIPTION',
      merchantCanonical: 'PAYPAL *SPOTIFY',
      displayLabel: 'PayPal Spotify',
      currency: 'GBP',
      latestChargePence: 1199,
      previousChargePence: 1199,
      annualizedSavingsPence: 14388,
      bacsSun: null,
      transactionDates: ['2026-11-05', '2026-12-05'],
    });
    expect(paypal.type).toBe('PLATFORM_DEEP_LINK');
    expect(paypal.primaryActionUri).toBe('https://www.paypal.com/myaccount/autopay/');
  });

  it('routes UK mobile to Ofcom Text-to-Switch sms:65075?body=PAC', () => {
    const mobile = classifyActionGuardrail({
      category: 'LOYALTY_TAX_HIKE',
      merchantCanonical: 'O2 UK MOBILE',
      displayLabel: 'O2 UK Mobile',
      currency: 'GBP',
      latestChargePence: 3100,
      previousChargePence: 1800,
      annualizedSavingsPence: 15600,
      bacsSun: '654321',
      transactionDates: ['2026-11-04', '2026-12-04'],
    });
    expect(mobile.type).toBe('OFCOM_TEXT_TO_SWITCH');
    expect(mobile.primaryActionUri).toBe('sms:65075?body=PAC');
  });

  it('routes UK broadband to Ofcom GC C1 + 6-week ADR clock (CISAS vs Communications Ombudsman)', () => {
    const virgin = classifyActionGuardrail({
      category: 'LOYALTY_TAX_HIKE',
      merchantCanonical: 'VIRGIN MEDIA BROADBAND',
      displayLabel: 'Virgin Media Broadband',
      currency: 'GBP',
      latestChargePence: 5400,
      previousChargePence: 3300,
      annualizedSavingsPence: 25200,
      bacsSun: '412345',
      transactionDates: ['2026-11-03', '2026-12-03'],
    });
    expect(virgin.type).toBe('OFCOM_GC_C1_AND_ADR');
    expect(virgin.adrScheme).toBe('CISAS');
    expect(virgin.adrClockWeeks).toBe(6);

    const bt = classifyActionGuardrail({
      category: 'LOYALTY_TAX_HIKE',
      merchantCanonical: 'BT BROADBAND',
      displayLabel: 'BT Broadband',
      currency: 'GBP',
      latestChargePence: 4900,
      previousChargePence: 3200,
      annualizedSavingsPence: 20400,
      bacsSun: '112233',
      transactionDates: ['2026-11-03', '2026-12-03'],
    });
    expect(bt.type).toBe('OFCOM_GC_C1_AND_ADR');
    expect(bt.adrScheme).toBe('COMMUNICATIONS_OMBUDSMAN');
    expect(bt.adrClockWeeks).toBe(6);
  });

  it('routes EU online subscriptions to Directive (EU) 2023/2673 Art. 11a withdrawal notices', () => {
    const eu = classifyActionGuardrail({
      category: 'RECURRING_SUBSCRIPTION',
      merchantCanonical: 'DEEPL PRO',
      displayLabel: 'DeepL Pro',
      currency: 'EUR',
      latestChargePence: 1999,
      previousChargePence: 1999,
      annualizedSavingsPence: 23988,
      bacsSun: null,
      transactionDates: ['2026-11-01', '2026-12-01'],
    });
    expect(eu.type).toBe('EU_2023_2673_ART_11A');
    expect(eu.statutoryCitation).toContain('2023/2673');
    expect(eu.primaryActionUri.startsWith('mailto:')).toBe(true);
  });

  it('offers an enquiry even when a Bacs SUN is present', () => {
    const bacs = classifyActionGuardrail({
      category: 'UNAUTHORIZED_OR_DUPLICATE_DEBIT',
      merchantCanonical: 'PUREGYM LIMITED',
      displayLabel: 'PureGym Limited',
      currency: 'GBP',
      latestChargePence: 2499,
      previousChargePence: 2499,
      annualizedSavingsPence: 2499,
      bacsSun: '419822',
      transactionDates: ['2026-12-03', '2026-12-04'],
    });
    expect(bacs.type).toBe('PAYMENT_ENQUIRY');
    expect(bacs.allowRawDirectDebitCancel).toBe(false);
    expect(bacs.scriptBody).toContain('2026-12-03 and 2026-12-04');
    expect(decodeURIComponent(bacs.primaryActionUri)).not.toMatch(/refund|claim|indemnity|cancel|unauthorised/i);
    expect(bacs.primaryActionUri.startsWith('mailto:')).toBe(true);
  });
});

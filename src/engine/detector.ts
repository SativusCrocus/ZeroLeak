import {
  AsymmetricRevealView,
  AuditResult,
  ExcludedRegulatedItem,
  LeakFinding,
  ParsedTransaction,
  Pence,
  ReconciliationResult,
} from './types.js';
import { formatPence } from './reconciler.js';
import { classifyActionGuardrail, detectEssentialAccountClass } from './guardrails.js';

export const ENGINE_VERSION = '2.0.0-wasm-ts';

const REGULATED_EXCLUSIONS: Array<{
  regex: RegExp;
  category: ExcludedRegulatedItem['excludedCategory'];
  reason: string;
}> = [
  {
    regex: /\b(PCP\s+FINANCE|BLACK\s+HORSE|MOTONOVO|SANTANDER\s+CONSUMER|BMW\s+FINANCIAL|VW\s+FINANCIAL|CAR\s+FINANCE|DCA\s+CLAIM)\b/i,
    category: 'CAR_FINANCE_PCP',
    reason: 'Excluded to remain 100% outside FCA Claims Management Company (CMC) licensing scope (car finance/PCP/DCA).',
  },
  {
    regex: /\b(PPI\b|PAYMENT\s+PROTECTION|PACKAGED\s+ACCOUNT\s+FEE|FLEXPLUS\s+FEE|PLATINUM\s+ACCOUNT\s+FEE|SILVER\s+ACCOUNT\s+FEE)\b/i,
    category: 'PPI_OR_PACKAGED_ACCOUNT',
    reason: 'Excluded to remain 100% outside FCA CMC licensing scope (PPI / packaged bank account claims).',
  },
  {
    regex: /\b(ST\s+JAMES\s+PLACE|SIPP\s+ADVISORY|WEALTH\s+MGMT\s+FEE|MORTGAGE\s+BROKER\s+ADVICE)\b/i,
    category: 'REGULATED_INVESTMENT_OR_MORTGAGE_ADVICE',
    reason: 'Excluded under strict non-advisory boundary (ZeroLeak never gives regulated mortgage or investment advice).',
  },
];

const PROVIDER_GROUPS: Array<{ group: string; label: string; regex: RegExp }> = [
  {
    group: 'BROADBAND',
    label: 'Broadband ISP',
    regex: /\b(VIRGIN\s+MEDIA|BT\s+BROADBAND|SKY\s+BROADBAND|TALKTALK|PLUSNET|HYPEROPTIC|COMMUNITY\s+FIBRE|VODAFONE\s+BROADBAND|EE\s+BROADBAND)\b/i,
  },
  {
    group: 'MOBILE',
    label: 'Mobile Network',
    regex: /\b(O2\s*(UK)?|EE\s+MOBILE|EE\s+LIMITED|VODAFONE\s*(LTD|UK)?|THREE\s+UK|GIFFGAFF|SKY\s+MOBILE|TESCO\s+MOBILE|ID\s+MOBILE|LEBARA|SMARTY|VOXI)\b/i,
  },
  {
    group: 'STREAMING_VIDEO',
    label: 'Video Streaming',
    regex: /\b(NETFLIX|DISNEY\s*\+|DISNEY\s+PLUS|PRIME\s+VIDEO|PARAMOUNT\+|APPLE\s+TV\+|NOW\s+TV)\b/i,
  },
  {
    group: 'MUSIC_STREAMING',
    label: 'Music Streaming',
    regex: /\b(SPOTIFY|APPLE\s+MUSIC|TIDAL|DEEZER|AMAZON\s+MUSIC|YOUTUBE\s+MUSIC)\b/i,
  },
  {
    group: 'CLOUD_STORAGE',
    label: 'Cloud Storage',
    regex: /\b(DROPBOX|ICLOUD|GOOGLE\s+ONE|ONEDRIVE|PROTON\s+DRIVE|BACKBLAZE)\b/i,
  },
];

const AIRLINE_REGEX =
  /\b(BRITISH\s+AIRWAYS|EASYJET|RYANAIR|JET2|VIRGIN\s+ATLANTIC|WIZZ\s+AIR|LUFTHANSA|AIR\s+FRANCE|KLM\s+ROYAL|AER\s+LINGUS|VUELING|NORWEGIAN\s+AIR)\b/i;

const UK_RAIL_REGEX =
  /\b(AVANTI\s+WEST\s+COAST|LNER|GREAT\s+WESTERN\s+RAIL|GWR\s+RAIL|SOUTH\s+WESTERN\s+RAIL|THAMESLINK|NORTHERN\s+RAIL|TRANSPENNINE|CROSSCOUNTRY|SCOTRAIL|TRAINLINE|EAST\s+MIDLANDS\s+RAIL)\b/i;

const TFL_REGEX = /\b(TFL\s+TRAVEL\s+CH|TRANSPORT\s+FOR\s+LONDON|TFL\.GOV\.UK|TFL\s+CONTACTLESS)\b/i;

const INSURANCE_MONTHLY_REGEX =
  /\b(ADMIRAL|HASTINGS\s+DIRECT|DIRECT\s+LINE|AVIVA|CHURCHILL|ESURE|MORE\s+THAN|CLOSE\s+BROTHERS\s+PF|PREMIUM\s+CREDIT|PETPLAN|MANY\s*PETS)\b/i;

const NON_LEAK_EVERYDAY_REGEX =
  /\b(TESCO\s+STORES|SAINSBURYS|ASDA|ALDI|LIDL|WAITROSE|MARKS\s*&\s*SPENCER|M&S|CO-OP|PRET\s+A\s+MANGER|COSTA|STARBUCKS|GREGGS|SHELL\s+PETROL|BP\s+FUEL|SALARY|PAYROLL|HMRC)\b/i;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function daysBetween(isoA: string, isoB: string): number {
  const a = Date.parse(`${isoA}T00:00:00Z`);
  const b = Date.parse(`${isoB}T00:00:00Z`);
  return Math.round(Math.abs(b - a) / 86_400_000);
}

function monthFromIso(iso: string): number {
  const m = parseInt(iso.slice(5, 7), 10);
  return m >= 1 && m <= 12 ? m : 1;
}

function toDisplayLabel(canonical: string): string {
  return canonical
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.length <= 3 ? w : w[0] + w.slice(1).toLowerCase()))
    .join(' ');
}

function median(values: Pence[]): Pence {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}

function classifyCadence(
  medianGapDays: number,
): { cadence: 'MONTHLY' | 'QUARTERLY' | 'ANNUAL'; periodsPerYear: number; unitLabel: string } | null {
  if (medianGapDays >= 20 && medianGapDays <= 40) {
    return { cadence: 'MONTHLY', periodsPerYear: 12, unitLabel: 'mo' };
  }
  if (medianGapDays >= 80 && medianGapDays <= 105) {
    return { cadence: 'QUARTERLY', periodsPerYear: 4, unitLabel: 'qtr' };
  }
  if (medianGapDays >= 345 && medianGapDays <= 385) {
    return { cadence: 'ANNUAL', periodsPerYear: 1, unitLabel: 'yr' };
  }
  return null;
}

export interface DetectOptions {
  referenceDateIso?: string;
  isHouseholdPassUnlocked?: boolean;
}

export function buildAsymmetricReveal(
  findings: LeakFinding[],
  isHouseholdPassUnlocked = false,
): AsymmetricRevealView {
  const sorted = [...findings].sort((a, b) => b.annualizedSavingsPence - a.annualizedSavingsPence);
  const gatedTopFinding = sorted[0] ?? null;
  const freeUnlockedFinding = sorted[1] ?? sorted[0] ?? null;
  const remainingFindings = sorted.length > 2 ? sorted.slice(2) : [];

  return {
    freeUnlockedFinding: sorted.length >= 2 ? sorted[1] ?? null : freeUnlockedFinding,
    gatedTopFinding: sorted.length >= 2 ? gatedTopFinding : null,
    remainingFindings,
    isHouseholdPassUnlocked,
  };
}

/**
 * Runs the integer-pence Bill-Diff detector on a reconciled statement.
 */
export function detectLeaks(
  reconciliation: ReconciliationResult,
  options: DetectOptions = {},
): AuditResult {
  const t0 = nowMs();
  const txs = reconciliation.transactions;
  const findings: LeakFinding[] = [];
  const excludedRegulatedItems: ExcludedRegulatedItem[] = [];
  const handledMerchants = new Set<string>();

  const refDate =
    options.referenceDateIso ??
    (txs.length > 0 ? txs[txs.length - 1]?.date : undefined) ??
    new Date().toISOString().slice(0, 10);

  // 0. Strict FCA/CMC Regulated Exclusion Filter
  const eligibleDebits: ParsedTransaction[] = [];
  for (const tx of txs) {
    if (tx.debitPence <= 0) continue;
    let excluded = false;
    for (const rule of REGULATED_EXCLUSIONS) {
      if (rule.regex.test(tx.merchantCanonical) || rule.regex.test(tx.description)) {
        excludedRegulatedItems.push({
          merchantCanonical: tx.merchantCanonical,
          date: tx.date,
          amountPence: tx.debitPence,
          excludedCategory: rule.category,
          reason: rule.reason,
        });
        excluded = true;
        break;
      }
    }
    if (!excluded) eligibleDebits.push(tx);
  }

  // Group debits by canonical merchant + currency so GBP and EUR never mix
  const byMerchant = new Map<string, ParsedTransaction[]>();
  for (const tx of eligibleDebits) {
    const key = `${tx.merchantCanonical}::${tx.currency}`;
    const list = byMerchant.get(key) ?? [];
    list.push(tx);
    byMerchant.set(key, list);
  }

  let findingSeq = 1;
  const nextId = (prefix: string) => `${prefix}_${findingSeq++}`;

  // 1. Possible duplicate direct debits (same merchant + identical amount within <= 5 days)
  for (const [groupKey, list] of byMerchant.entries()) {
    const merchant = list[0]!.merchantCanonical;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (!prev || !curr) continue;
      if (
        prev.debitPence === curr.debitPence &&
        daysBetween(prev.date, curr.date) <= 5 &&
        prev.rail === curr.rail &&
        (curr.rail === 'DIRECT_DEBIT' || curr.rail === 'SEPA_DD') &&
        (!prev.bacsSun || !curr.bacsSun || prev.bacsSun === curr.bacsSun)
      ) {
        const displayLabel = toDisplayLabel(merchant);
        const guardrail = classifyActionGuardrail({
          category: 'UNAUTHORIZED_OR_DUPLICATE_DEBIT',
          merchantCanonical: merchant,
          displayLabel,
          currency: curr.currency,
          latestChargePence: curr.debitPence,
          previousChargePence: prev.debitPence,
          annualizedSavingsPence: curr.debitPence,
          bacsSun: curr.rail === 'SEPA_DD' ? null : curr.bacsSun ?? prev.bacsSun,
          transactionDates: [prev.date, curr.date],
        });

        findings.push({
          id: nextId('dup_dd'),
          category: 'UNAUTHORIZED_OR_DUPLICATE_DEBIT',
          merchantCanonical: merchant,
          displayLabel,
          currency: curr.currency,
          annualizedSavingsPence: curr.debitPence,
          latestChargePence: curr.debitPence,
          previousChargePence: prev.debitPence,
          deltaPence: curr.debitPence,
          cadence: 'ONE_OFF',
          bacsSun: curr.rail === 'SEPA_DD' ? null : curr.bacsSun ?? prev.bacsSun,
          renewalMonth: monthFromIso(curr.date),
          confidence: 'MEDIUM',
          evidenceSummary: `Two ${curr.rail === 'SEPA_DD' ? 'SEPA ' : ''}direct debits of ${formatPence(curr.debitPence, curr.currency)} each appear on ${prev.date} and ${curr.date}. The amount shown is one payment to check.`,
          transactionDates: [prev.date, curr.date],
          guardrail,
        });
        handledMerchants.add(groupKey);
        break;
      }
    }
  }

  // 2. Recurring Subscriptions (Monthly / Quarterly / Annual), Loyalty-Tax Hikes, & Monthly Insurance APR Drag
  for (const [groupKey, list] of byMerchant.entries()) {
    if (handledMerchants.has(groupKey)) continue;
    const merchant = list[0]!.merchantCanonical;
    if (NON_LEAK_EVERYDAY_REGEX.test(merchant) || TFL_REGEX.test(merchant)) continue;

    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    if (sorted.length < 2) continue;

    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (prev && curr) gaps.push(daysBetween(prev.date, curr.date));
    }
    const cadenceInfo = classifyCadence(median(gaps));
    if (!cadenceInfo) continue;

    const latest = sorted[sorted.length - 1]!;
    const earliest = sorted[0]!;
    const sun = [...sorted].reverse().find((t) => t.bacsSun)?.bacsSun ?? null;
    const essentialClass = detectEssentialAccountClass(merchant);
    const displayLabel = toDisplayLabel(merchant);

    // Monthly Insurance APR Financing Drag
    if (INSURANCE_MONTHLY_REGEX.test(merchant) && cadenceInfo.cadence === 'MONTHLY') {
      const annualSpendPence = latest.debitPence * 12;
      const aprDragPence = Math.round((annualSpendPence * 11) / 100);
      const guardrail = classifyActionGuardrail({
        category: 'INSURANCE_MONTHLY_APR_DRAG',
        merchantCanonical: merchant,
        displayLabel,
        currency: latest.currency,
        latestChargePence: latest.debitPence,
        previousChargePence: earliest.debitPence,
        annualizedSavingsPence: aprDragPence,
        bacsSun: sun,
        transactionDates: sorted.map((t) => t.date),
      });

      findings.push({
        id: nextId('ins_apr'),
        category: 'INSURANCE_MONTHLY_APR_DRAG',
        merchantCanonical: merchant,
        displayLabel,
        currency: latest.currency,
        annualizedSavingsPence: aprDragPence,
        latestChargePence: latest.debitPence,
        previousChargePence: earliest.debitPence,
        deltaPence: latest.debitPence - earliest.debitPence,
        cadence: 'MONTHLY',
        bacsSun: sun,
        renewalMonth: monthFromIso(latest.date),
        confidence: 'MEDIUM',
        evidenceSummary: `Monthly insurance instalments (${formatPence(latest.debitPence, latest.currency)}/mo = ${formatPence(annualSpendPence, latest.currency)}/yr) typically embed ~18–30% APR financing drag (~${formatPence(aprDragPence, latest.currency)}/yr vs annual lump sum). Factual cost arithmetic only — protected essential cover.`,
        transactionDates: sorted.map((t) => t.date),
        guardrail,
      });
      handledMerchants.add(groupKey);
      continue;
    }

    // Out-of-Contract / CPI+3.9% Loyalty-Tax Price Hike: Delta P = P_t - P_{t-1} > 0
    let hikeDeltaPence: Pence = 0;
    let prevPricePence: Pence = earliest.debitPence;
    for (let i = 1; i < sorted.length; i++) {
      const pPrev = sorted[i - 1]!.debitPence;
      const pCurr = sorted[i]!.debitPence;
      const delta = pCurr - pPrev;
      if (delta > hikeDeltaPence) {
        hikeDeltaPence = delta;
        prevPricePence = pPrev;
      }
    }

    if (hikeDeltaPence > 0) {
      const annualizedHikePence = hikeDeltaPence * cadenceInfo.periodsPerYear;
      const pctIncrease =
        prevPricePence > 0 ? Math.round((hikeDeltaPence * 1000) / prevPricePence) / 10 : 0;
      const guardrail = classifyActionGuardrail({
        category: 'LOYALTY_TAX_HIKE',
        merchantCanonical: merchant,
        displayLabel,
        currency: latest.currency,
        latestChargePence: latest.debitPence,
        previousChargePence: prevPricePence,
        annualizedSavingsPence: annualizedHikePence,
        bacsSun: sun,
        transactionDates: sorted.map((t) => t.date),
      });

      findings.push({
        id: nextId('hike'),
        category: 'LOYALTY_TAX_HIKE',
        merchantCanonical: merchant,
        displayLabel,
        currency: latest.currency,
        annualizedSavingsPence: annualizedHikePence,
        latestChargePence: latest.debitPence,
        previousChargePence: prevPricePence,
        deltaPence: hikeDeltaPence,
        cadence: cadenceInfo.cadence,
        bacsSun: sun,
        renewalMonth: monthFromIso(latest.date),
        confidence: 'HIGH',
        evidenceSummary: `Bill-Diff detected +${pctIncrease}% loyalty-tax hike of +${formatPence(hikeDeltaPence, latest.currency)}/${cadenceInfo.unitLabel} (${formatPence(prevPricePence, latest.currency)} -> ${formatPence(latest.debitPence, latest.currency)}), costing +${formatPence(annualizedHikePence, latest.currency)}/yr.`,
        transactionDates: sorted.map((t) => t.date),
        guardrail,
      });
      handledMerchants.add(groupKey);
      continue;
    }

    if (essentialClass !== 'NONE') continue;

    // Standard recurring subscription (Monthly / Quarterly / Annual)
    const annualizedSubPence = latest.debitPence * cadenceInfo.periodsPerYear;
    const guardrail = classifyActionGuardrail({
      category: 'RECURRING_SUBSCRIPTION',
      merchantCanonical: merchant,
      displayLabel,
      currency: latest.currency,
      latestChargePence: latest.debitPence,
      previousChargePence: earliest.debitPence,
      annualizedSavingsPence: annualizedSubPence,
      bacsSun: sun,
      transactionDates: sorted.map((t) => t.date),
    });

    findings.push({
      id: nextId('sub'),
      category: 'RECURRING_SUBSCRIPTION',
      merchantCanonical: merchant,
      displayLabel,
      currency: latest.currency,
      annualizedSavingsPence: annualizedSubPence,
      latestChargePence: latest.debitPence,
      previousChargePence: earliest.debitPence,
      deltaPence: 0,
      cadence: cadenceInfo.cadence,
      bacsSun: sun,
      renewalMonth: monthFromIso(latest.date),
      confidence: 'HIGH',
      evidenceSummary: `Recurring ${cadenceInfo.cadence.toLowerCase()} subscription of ${formatPence(latest.debitPence, latest.currency)}/${cadenceInfo.unitLabel} (${sorted.length} bills = ${formatPence(annualizedSubPence, latest.currency)}/yr).`,
      transactionDates: sorted.map((t) => t.date),
      guardrail,
    });
    handledMerchants.add(groupKey);
  }

  // 3. Parallel Duplicate Providers
  for (const grp of PROVIDER_GROUPS) {
    const matchedMerchants = new Map<string, ParsedTransaction[]>();
    for (const tx of eligibleDebits) {
      if (grp.regex.test(tx.merchantCanonical)) {
        const arr = matchedMerchants.get(tx.merchantCanonical) ?? [];
        arr.push(tx);
        matchedMerchants.set(tx.merchantCanonical, arr);
      }
    }
    if (matchedMerchants.size >= 2) {
      const entries = [...matchedMerchants.entries()].map(([m, tlist]) => {
        const sorted = [...tlist].sort((a, b) => a.date.localeCompare(b.date));
        return { merchant: m, latest: sorted[sorted.length - 1]!, dates: sorted.map((t) => t.date) };
      });
      entries.sort((a, b) => b.latest.debitPence - a.latest.debitPence);
      const primary = entries[0]!;
      const secondary = entries[1]!;
      if (daysBetween(primary.latest.date, secondary.latest.date) <= 35) {
        const annualizedOverlap = secondary.latest.debitPence * 12;
        const displayLabel = `${toDisplayLabel(secondary.merchant)} (Parallel ${grp.label})`;
        const guardrail = classifyActionGuardrail({
          category: 'PARALLEL_DUPLICATE_PROVIDER',
          merchantCanonical: secondary.merchant,
          displayLabel,
          currency: secondary.latest.currency,
          latestChargePence: secondary.latest.debitPence,
          previousChargePence: null,
          annualizedSavingsPence: annualizedOverlap,
          bacsSun: secondary.latest.bacsSun,
          transactionDates: secondary.dates,
        });

        findings.push({
          id: nextId('parallel'),
          category: 'PARALLEL_DUPLICATE_PROVIDER',
          merchantCanonical: secondary.merchant,
          displayLabel,
          currency: secondary.latest.currency,
          annualizedSavingsPence: annualizedOverlap,
          latestChargePence: secondary.latest.debitPence,
          previousChargePence: null,
          deltaPence: null,
          cadence: 'MONTHLY',
          bacsSun: secondary.latest.bacsSun,
          renewalMonth: monthFromIso(secondary.latest.date),
          confidence: 'HIGH',
          evidenceSummary: `Parallel duplicate ${grp.label} detected: billed by both ${toDisplayLabel(primary.merchant)} (${formatPence(primary.latest.debitPence, primary.latest.currency)}) and ${toDisplayLabel(secondary.merchant)} (${formatPence(secondary.latest.debitPence, secondary.latest.currency)}) within ${daysBetween(primary.latest.date, secondary.latest.date)} days.`,
          transactionDates: secondary.dates,
          guardrail,
        });
      }
    }
  }

  // 4. Statutory Reclaim Triggers: UK261 Airlines (6-year window), UK Rail Delay Repay (28-day window), TfL Max-Fare Spikes
  const airlineHits = eligibleDebits.filter((tx) => AIRLINE_REGEX.test(tx.merchantCanonical));
  for (const tx of airlineHits) {
    if (daysBetween(tx.date, refDate) <= 6 * 365) {
      const displayLabel = toDisplayLabel(tx.merchantCanonical);
      const statutoryBenchmarkPence = 22_000;
      const guardrail = classifyActionGuardrail({
        category: 'UK261_AIRLINE_RECLAIM',
        merchantCanonical: tx.merchantCanonical,
        displayLabel,
        currency: tx.currency,
        latestChargePence: tx.debitPence,
        previousChargePence: null,
        annualizedSavingsPence: statutoryBenchmarkPence,
        bacsSun: null,
        transactionDates: [tx.date],
      });

      findings.push({
        id: nextId('uk261'),
        category: 'UK261_AIRLINE_RECLAIM',
        merchantCanonical: tx.merchantCanonical,
        displayLabel,
        currency: tx.currency,
        annualizedSavingsPence: statutoryBenchmarkPence,
        latestChargePence: tx.debitPence,
        previousChargePence: null,
        deltaPence: null,
        cadence: 'ONE_OFF',
        bacsSun: null,
        renewalMonth: monthFromIso(tx.date),
        confidence: 'MEDIUM',
        evidenceSummary: `Airline booking (${formatPence(tx.debitPence, tx.currency)} on ${tx.date}) falls inside the 6-year UK261 statutory reclaim window. If delayed 3h+ or cancelled <14 days before departure, statutory compensation is £220–£520 per passenger.`,
        transactionDates: [tx.date],
        guardrail,
      });
    }
  }

  const railHits = eligibleDebits.filter((tx) => UK_RAIL_REGEX.test(tx.merchantCanonical));
  for (const tx of railHits) {
    if (daysBetween(tx.date, refDate) <= 28) {
      const displayLabel = toDisplayLabel(tx.merchantCanonical);
      const delayRepayEstimatePence = Math.round(tx.debitPence / 2);
      const guardrail = classifyActionGuardrail({
        category: 'RAIL_DELAY_REPAY',
        merchantCanonical: tx.merchantCanonical,
        displayLabel,
        currency: tx.currency,
        latestChargePence: tx.debitPence,
        previousChargePence: null,
        annualizedSavingsPence: delayRepayEstimatePence,
        bacsSun: null,
        transactionDates: [tx.date],
      });

      findings.push({
        id: nextId('rail'),
        category: 'RAIL_DELAY_REPAY',
        merchantCanonical: tx.merchantCanonical,
        displayLabel,
        currency: tx.currency,
        annualizedSavingsPence: delayRepayEstimatePence,
        latestChargePence: tx.debitPence,
        previousChargePence: null,
        deltaPence: null,
        cadence: 'ONE_OFF',
        bacsSun: null,
        renewalMonth: monthFromIso(tx.date),
        confidence: 'MEDIUM',
        evidenceSummary: `UK Rail purchase of ${formatPence(tx.debitPence, tx.currency)} on ${tx.date} is within the 28-day Delay Repay claim window (typically 25%–100% refund for 15–60+ min delays).`,
        transactionDates: [tx.date],
        guardrail,
      });
    }
  }

  const tflHits = eligibleDebits.filter((tx) => TFL_REGEX.test(tx.merchantCanonical));
  if (tflHits.length > 0) {
    const medTfl = median(tflHits.map((t) => t.debitPence));
    const spikes = tflHits.filter(
      (t) => t.debitPence >= 940 && (tflHits.length === 1 || t.debitPence >= medTfl + 350),
    );
    for (const spike of spikes) {
      const baseline = tflHits.length > 1 ? medTfl : 460;
      const excessPence = Math.max(100, spike.debitPence - baseline);
      const guardrail = classifyActionGuardrail({
        category: 'TFL_MAX_FARE_SPIKE',
        merchantCanonical: spike.merchantCanonical,
        displayLabel: 'TfL Contactless (Max-Fare Spike)',
        currency: spike.currency,
        latestChargePence: spike.debitPence,
        previousChargePence: baseline,
        annualizedSavingsPence: excessPence,
        bacsSun: null,
        transactionDates: [spike.date],
      });

      findings.push({
        id: nextId('tfl'),
        category: 'TFL_MAX_FARE_SPIKE',
        merchantCanonical: spike.merchantCanonical,
        displayLabel: 'TfL Contactless (Max-Fare Spike)',
        currency: spike.currency,
        annualizedSavingsPence: excessPence,
        latestChargePence: spike.debitPence,
        previousChargePence: baseline,
        deltaPence: excessPence,
        cadence: 'ONE_OFF',
        bacsSun: null,
        renewalMonth: monthFromIso(spike.date),
        confidence: 'HIGH',
        evidenceSummary: `TfL charge of ${formatPence(spike.debitPence, spike.currency)} on ${spike.date} spiked +${formatPence(excessPence, spike.currency)} above your typical ${formatPence(baseline, spike.currency)} TfL fare (likely incomplete tap-out maximum fare).`,
        transactionDates: [spike.date],
        guardrail,
      });
    }
  }

  findings.sort((a, b) => b.annualizedSavingsPence - a.annualizedSavingsPence);

  const totalAnnualizedSavingsPence = findings.reduce(
    (sum, f) => sum + f.annualizedSavingsPence,
    0,
  );

  return {
    engineVersion: ENGINE_VERSION,
    generatedAtIso: new Date().toISOString(),
    parseDurationMs: Math.max(0.1, Math.round((nowMs() - t0) * 10) / 10),
    bytesUploadedToServer: 0,
    reconciliation,
    findings,
    totalAnnualizedSavingsPence,
    excludedRegulatedItems,
    asymmetricReveal: buildAsymmetricReveal(findings, options.isHouseholdPassUnlocked ?? false),
  };
}

/**
 * ZeroLeak Core Types — Strictly Integer-Pence / Integer-Cent FinOps Models
 * Zero floating-point currency arithmetic anywhere in the engine.
 */

export type Pence = number; // Signed or unsigned integer minor units (e.g., £12.34 === 1234)
export type CurrencyCode = 'GBP' | 'EUR';

export type BankFormat =
  | 'BARCLAYS'
  | 'MONZO'
  | 'STARLING'
  | 'HSBC'
  | 'LLOYDS'
  | 'NATWEST'
  | 'REVOLUT'
  | 'PDF_GENERIC'
  | 'CSV_GENERIC';

export type PaymentRail =
  | 'DIRECT_DEBIT'
  | 'CARD'
  | 'STANDING_ORDER'
  | 'FASTER_PAYMENT'
  | 'SEPA_DD'
  | 'UNKNOWN';

export interface ParsedTransaction {
  id: string;
  sourceFile?: string;
  lineNumber: number;
  date: string; // ISO YYYY-MM-DD
  description: string;
  merchantCanonical: string;
  debitPence: Pence; // >= 0
  creditPence: Pence; // >= 0
  netPence: Pence; // creditPence - debitPence
  runningBalancePence: Pence | null;
  currency: CurrencyCode;
  rail: PaymentRail;
  bacsSun: string | null; // 6-digit Bacs Service User Number if present
  bankFormat: BankFormat;
  rawLine: string;
}

export type QuarantineReason =
  | 'INVALID_DATE'
  | 'INVALID_AMOUNT'
  | 'MALFORMED_COLUMNS'
  | 'RUNNING_BALANCE_MISMATCH'
  | 'EMPTY_DESCRIPTION';

export interface QuarantinedRow {
  sourceFile?: string;
  lineNumber: number;
  reason: QuarantineReason;
  detail: string;
  rawLine: string;
}

export interface BacsSunRecord {
  sun: string; // 6 digits
  merchants: string[];
  transactionCount: number;
  totalDebitsPence: Pence;
  firstSeenDate: string;
  lastSeenDate: string;
}

export interface FileReconciliationReport {
  fileName: string;
  bankFormat: BankFormat;
  currency: CurrencyCode;
  openingBalancePence: Pence | null;
  closingBalancePence: Pence | null;
  discrepancyPence: Pence;
  isBalanced: boolean;
  validRowCount: number;
  quarantinedRowCount: number;
  duplicateRowsSkipped: number;
}

export interface ReconciliationSummary {
  bankFormat: BankFormat;
  currency: CurrencyCode;
  openingBalancePence: Pence | null;
  closingBalancePence: Pence | null;
  totalCreditsPence: Pence;
  totalDebitsPence: Pence;
  computedClosingBalancePence: Pence | null;
  discrepancyPence: Pence;
  isBalanced: boolean;
  validRowCount: number;
  quarantinedRowCount: number;
  duplicateRowsSkipped: number;
  bacsSuns: Record<string, BacsSunRecord>;
  files: FileReconciliationReport[];
}

export interface ReconciliationResult {
  transactions: ParsedTransaction[];
  quarantinedRows: QuarantinedRow[];
  summary: ReconciliationSummary;
}

export interface StatementInput {
  fileName: string;
  kind: 'CSV' | 'PDF_TEXT';
  content: string;
}

export type LeakCategory =
  | 'LOYALTY_TAX_HIKE'
  | 'RECURRING_SUBSCRIPTION'
  | 'PARALLEL_DUPLICATE_PROVIDER'
  | 'UNAUTHORIZED_OR_DUPLICATE_DEBIT'
  | 'UK261_AIRLINE_RECLAIM'
  | 'RAIL_DELAY_REPAY'
  | 'TFL_MAX_FARE_SPIKE'
  | 'INSURANCE_MONTHLY_APR_DRAG';

export type EssentialAccountClass =
  | 'MORTGAGE'
  | 'ENERGY'
  | 'INSURANCE'
  | 'COUNCIL_TAX'
  | 'RENT'
  | 'NONE';

export type ActionGuardrailType =
  | 'REPRICE_OR_DISPUTE_ONLY'
  | 'PLATFORM_DEEP_LINK'
  | 'OFCOM_TEXT_TO_SWITCH'
  | 'OFCOM_GC_C1_AND_ADR'
  | 'EU_2023_2673_ART_11A'
  | 'BACS_DD_GUARANTEE_INDEMNITY'
  | 'UK261_AIRLINE_CLAIM'
  | 'RAIL_DELAY_REPAY_CLAIM'
  | 'TFL_MAX_FARE_REFUND'
  | 'STATUTORY_MAILTO_CANCEL';

export type AdrScheme = 'CISAS' | 'COMMUNICATIONS_OMBUDSMAN' | null;

export interface ActionGuardrail {
  type: ActionGuardrailType;
  essentialClass: EssentialAccountClass;
  allowRawDirectDebitCancel: boolean;
  statutoryCitation: string;
  adrScheme: AdrScheme;
  adrClockWeeks: number | null;
  primaryActionLabel: string;
  primaryActionUri: string; // mailto:, sms:65075?body=PAC, or official deep link
  secondaryActionLabel?: string;
  secondaryActionUri?: string;
  scriptBody: string;
  safetyWarning: string | null;
}

export interface LeakFinding {
  id: string;
  category: LeakCategory;
  merchantCanonical: string;
  displayLabel: string;
  currency: CurrencyCode;
  annualizedSavingsPence: Pence;
  latestChargePence: Pence;
  previousChargePence: Pence | null;
  deltaPence: Pence | null; // Delta P = P_t - P_{t-1}
  cadence: 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'ONE_OFF';
  bacsSun: string | null;
  renewalMonth: number; // 1..12 estimated renewal/billing month
  confidence: 'HIGH' | 'MEDIUM';
  evidenceSummary: string;
  transactionDates: string[];
  guardrail: ActionGuardrail;
}

export interface ExcludedRegulatedItem {
  merchantCanonical: string;
  date: string;
  amountPence: Pence;
  excludedCategory: 'CAR_FINANCE_PCP' | 'PPI_OR_PACKAGED_ACCOUNT' | 'REGULATED_INVESTMENT_OR_MORTGAGE_ADVICE';
  reason: string;
}

export interface AsymmetricRevealView {
  freeUnlockedFinding: LeakFinding | null; // #2 largest leak completely free
  gatedTopFinding: LeakFinding | null; // #1 largest leak gated behind $29/yr Flat Household Pass
  remainingFindings: LeakFinding[];
  isHouseholdPassUnlocked: boolean;
}

export interface AuditResult {
  engineVersion: string;
  generatedAtIso: string;
  parseDurationMs: number;
  bytesUploadedToServer: 0; // Hard architectural invariant
  reconciliation: ReconciliationResult;
  findings: LeakFinding[]; // Sorted descending by annualizedSavingsPence
  totalAnnualizedSavingsPence: Pence;
  excludedRegulatedItems: ExcludedRegulatedItem[];
  asymmetricReveal: AsymmetricRevealView;
}

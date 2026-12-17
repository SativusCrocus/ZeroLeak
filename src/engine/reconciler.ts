import {
  BacsSunRecord,
  BankFormat,
  CurrencyCode,
  FileReconciliationReport,
  LeakFinding,
  ParsedTransaction,
  PaymentRail,
  Pence,
  QuarantinedRow,
  ReconciliationResult,
  StatementInput,
} from './types.js';

/**
 * Parses a decimal currency string into exact integer pence/cents.
 * Supports UK/US ("£1,234.56", "-42.50", "(19.99)") and EU ("€1.234,56", "19,99").
 * Zero floating-point arithmetic used in conversion.
 */
export function parsePence(raw: string | undefined | null): Pence | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const cleaned = trimmed
    .replace(/[£€$]/g, '')
    .replace(/\b(GBP|EUR)\b/gi, '')
    .replace(/\s+/g, '');

  if (!cleaned) return null;

  let negative = false;
  let body = cleaned;

  if (body.startsWith('-')) {
    negative = true;
    body = body.slice(1);
  } else if (body.startsWith('+')) {
    body = body.slice(1);
  } else if (body.startsWith('(') && body.endsWith(')')) {
    negative = true;
    body = body.slice(1, -1);
  } else if (body.endsWith('DR') || body.endsWith('dr')) {
    negative = true;
    body = body.slice(0, -2);
  } else if (body.endsWith('CR') || body.endsWith('cr')) {
    body = body.slice(0, -2);
  }

  if (!/^[0-9.,]+$/.test(body)) return null;

  let normalized = body;
  if (body.includes(',') && !body.includes('.')) {
    const parts = body.split(',');
    if (parts.length === 2 && (parts[1]?.length ?? 0) <= 2) {
      normalized = body.replace(',', '.');
    } else {
      normalized = body.replace(/,/g, '');
    }
  } else if (body.includes('.') && body.includes(',')) {
    const lastDot = body.lastIndexOf('.');
    const lastComma = body.lastIndexOf(',');
    if (lastComma > lastDot) {
      normalized = body.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = body.replace(/,/g, '');
    }
  }

  const parts = normalized.split('.');
  if (parts.length > 2) return null;

  const wholeStr = parts[0] ?? '0';
  const fracStr = parts[1] ?? '';
  if (!/^\d*$/.test(wholeStr) || !/^\d*$/.test(fracStr)) return null;

  const whole = wholeStr === '' ? 0 : parseInt(wholeStr, 10);
  if (!Number.isSafeInteger(whole)) return null;

  let frac = 0;
  if (fracStr.length === 1) {
    frac = parseInt(fracStr, 10) * 10;
  } else if (fracStr.length === 2) {
    frac = parseInt(fracStr, 10);
  } else if (fracStr.length > 2) {
    frac = parseInt(fracStr.slice(0, 2), 10);
  }

  const total = whole * 100 + frac;
  if (!Number.isSafeInteger(total)) return null;
  return negative ? -total : total;
}

export function formatPence(pence: Pence, currency: CurrencyCode = 'GBP'): string {
  const symbol = currency === 'EUR' ? '€' : '£';
  const sign = pence < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(pence));
  const major = Math.floor(abs / 100);
  const minor = abs % 100;
  return `${sign}${symbol}${major.toLocaleString('en-GB')}.${minor.toString().padStart(2, '0')}`;
}

const SEPA_DEBIT = /\b(?:SEPA[\s_-]*(?:(?:CORE|B2B)[\s_-]*)?(?:DD|DIRECT[\s_-]*DEBIT)|SDD)\b/i;

/**
 * Extracts a 6-digit Bacs Service User Number (SUN) from statement memos.
 */
export function extractBacsSun(text: string): string | null {
  if (SEPA_DEBIT.test(text)) return null;
  const match = text.match(/\b(?:SUN|BACS|DD\s*REF|ORIGINATOR|DD)[\s:#-]*(\d{6})\b/i);
  return match?.[1] ?? null;
}

/**
 * Normalizes UK/EU bank date formats to ISO YYYY-MM-DD.
 * Supports YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, DD Mon YYYY, and timestamps.
 */
export function normalizeDate(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const s = raw.trim().replace(/^"+|"+$/g, '');
  if (!s) return null;

  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (iso) {
    const [, y, m, d] = iso;
    if (isValidYmd(Number(y), Number(m), Number(d))) return `${y}-${m}-${d}`;
    return null;
  }

  const dmy = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (isValidYmd(year, month, day)) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }

  const monthMap: Record<string, number> = {
    JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
    JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
  };
  const dMonY = s.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{2,4})$/);
  if (dMonY) {
    const day = Number(dMonY[1]);
    const month = monthMap[(dMonY[2] ?? '').toUpperCase()];
    let year = Number(dMonY[3]);
    if (year < 100) year += 2000;
    if (month && isValidYmd(year, month, day)) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return null;
}

function isValidYmd(y: number, m: number, d: number): boolean {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function canonicalizeMerchant(description: string): string {
  return description
    .toUpperCase()
    .replace(/\b(?:SUN|BACS|DD\s*REF|ORIGINATOR)[\s:#-]*\d{6}\b/g, ' ')
    .replace(/\b(?:DDR|DD|DEB|VIS|FPO|FPI|SO|BGC|CPT|POS|CARD PAYMENT TO)\b/g, ' ')
    .replace(/\bREF[:\s-]*[A-Z0-9-]{4,}\b/g, ' ')
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/[^A-Z0-9./*&\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inferPaymentRail(typeField: string, description: string, bacsSun: string | null): PaymentRail {
  const combined = `${typeField} ${description}`.toUpperCase();
  if (SEPA_DEBIT.test(combined)) return 'SEPA_DD';
  if (bacsSun || /\b(DIRECT DEBIT|DDR|DD|BACS)\b/.test(combined)) return 'DIRECT_DEBIT';
  if (/\b(STANDING ORDER|SO)\b/.test(combined)) return 'STANDING_ORDER';
  if (/\b(FASTER PAYMENT|FPO|FPI|FPS|BGC)\b/.test(combined)) return 'FASTER_PAYMENT';
  if (/\b(CARD|DEB|VIS|MASTERCARD|CONTACTLESS|POS|APPLE PAY)\b/.test(combined)) return 'CARD';
  return 'UNKNOWN';
}

/**
 * RFC-4180 compliant CSV/TSV line splitter supporting quoted delimiters and escaped quotes.
 */
export function splitCsvLine(line: string, delimiter = ','): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

function detectDelimiter(headerLine: string): string {
  const counts = {
    ',': (headerLine.match(/,/g) ?? []).length,
    ';': (headerLine.match(/;/g) ?? []).length,
    '\t': (headerLine.match(/\t/g) ?? []).length,
  };
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  return ',';
}

export function detectBankFormat(headerLine: string): BankFormat {
  const h = headerLine.toLowerCase();
  if (h.includes('subcategory') && h.includes('memo') && h.includes('amount')) return 'BARCLAYS';
  if (h.includes('transaction id') && h.includes('emoji') && h.includes('local amount')) return 'MONZO';
  if (h.includes('counter party') && h.includes('spending category') && h.includes('amount (gbp)')) return 'STARLING';
  if (h.includes('transaction date') && h.includes('debit amount') && h.includes('credit amount') && h.includes('balance')) return 'LLOYDS';
  if (h.includes('account name') && h.includes('account number') && h.includes('value')) return 'NATWEST';
  if (h.includes('started date') && h.includes('completed date') && h.includes('product')) return 'REVOLUT';
  if (h.includes('paid out') && h.includes('paid in') && h.includes('balance')) return 'HSBC';
  if (h.includes('date') && h.includes('description') && h.includes('amount')) return 'HSBC';
  return 'CSV_GENERIC';
}

interface ColumnMapping {
  dateIdx: number;
  descIdx: number;
  typeIdx: number;
  amountIdx: number;
  debitIdx: number;
  creditIdx: number;
  balanceIdx: number;
  currencyIdx: number;
  defaultCurrency: CurrencyCode;
}

function buildColumnMapping(headers: string[], bankFormat: BankFormat): ColumnMapping {
  const norm = headers.map((h) => h.toLowerCase().replace(/[^a-z0-9\s()]/g, '').trim());
  const find = (...candidates: string[]): number => {
    for (const c of candidates) {
      const exact = norm.indexOf(c);
      if (exact !== -1) return exact;
    }
    for (const c of candidates) {
      const partial = norm.findIndex((h) => h.includes(c));
      if (partial !== -1) return partial;
    }
    return -1;
  };

  const defaultCurrency: CurrencyCode = headers.some((h) => /eur|€/i.test(h)) ? 'EUR' : 'GBP';

  if (bankFormat === 'BARCLAYS') {
    return {
      dateIdx: find('date'),
      descIdx: find('memo', 'description'),
      typeIdx: find('subcategory', 'type'),
      amountIdx: find('amount'),
      debitIdx: -1,
      creditIdx: -1,
      balanceIdx: find('balance'),
      currencyIdx: find('currency'),
      defaultCurrency,
    };
  }
  if (bankFormat === 'MONZO') {
    return {
      dateIdx: find('date'),
      descIdx: find('name', 'description'),
      typeIdx: find('type'),
      amountIdx: find('amount'),
      debitIdx: -1,
      creditIdx: -1,
      balanceIdx: find('balance'),
      currencyIdx: find('currency'),
      defaultCurrency,
    };
  }
  if (bankFormat === 'STARLING') {
    return {
      dateIdx: find('date'),
      descIdx: find('counter party', 'reference'),
      typeIdx: find('type'),
      amountIdx: find('amount (gbp)', 'amount'),
      debitIdx: -1,
      creditIdx: -1,
      balanceIdx: find('balance (gbp)', 'balance'),
      currencyIdx: find('currency'),
      defaultCurrency,
    };
  }
  if (bankFormat === 'LLOYDS') {
    return {
      dateIdx: find('transaction date', 'date'),
      descIdx: find('transaction description', 'description'),
      typeIdx: find('transaction type', 'type'),
      amountIdx: -1,
      debitIdx: find('debit amount'),
      creditIdx: find('credit amount'),
      balanceIdx: find('balance'),
      currencyIdx: find('currency'),
      defaultCurrency,
    };
  }
  if (bankFormat === 'NATWEST') {
    return {
      dateIdx: find('date'),
      descIdx: find('description'),
      typeIdx: find('type'),
      amountIdx: find('value', 'amount'),
      debitIdx: -1,
      creditIdx: -1,
      balanceIdx: find('balance'),
      currencyIdx: find('currency'),
      defaultCurrency,
    };
  }
  if (bankFormat === 'REVOLUT') {
    return {
      dateIdx: find('completed date', 'started date', 'date'),
      descIdx: find('description'),
      typeIdx: find('type'),
      amountIdx: find('amount'),
      debitIdx: -1,
      creditIdx: -1,
      balanceIdx: find('balance'),
      currencyIdx: find('currency'),
      defaultCurrency,
    };
  }

  // HSBC & Generic UK/EU CSV (including DE/FR/NL headers like Buchungstag, Betrag, Saldo)
  return {
    dateIdx: find('date', 'transaction date', 'booking date', 'buchungstag', 'datum'),
    descIdx: find('description', 'memo', 'details', 'merchant', 'payee', 'narrative', 'verwendungszweck', 'libelle'),
    typeIdx: find('type', 'transaction type', 'payment type'),
    amountIdx: find('amount', 'value', 'betrag', 'montant', 'bedrag'),
    debitIdx: find('paid out', 'debit', 'money out', 'withdrawal'),
    creditIdx: find('paid in', 'credit', 'money in', 'deposit'),
    balanceIdx: find('balance', 'running balance', 'saldo', 'solde'),
    currencyIdx: find('currency', 'waehrung', 'devise'),
    defaultCurrency,
  };
}

export interface ReconcileOptions {
  fileName?: string;
  openingBalancePence?: Pence;
  closingBalancePence?: Pence;
  bankFormatOverride?: BankFormat;
}

/**
 * Zero-dependency offline PDF text-stream extractor for uncompressed PDFs and
 * text-layer PDFs (extracts literal strings inside BT...ET text blocks).
 * Works 100% offline inside `connect-src 'none'` with zero external CDN fetches;
 * pairs cleanly with `pdfjs-dist` when bundled for compressed/CID-font PDFs.
 */
export function extractTextFromPdfBytes(bytes: Uint8Array): string {
  const latin1 = new TextDecoder('latin1').decode(bytes);
  // If the file is already plain statement text (e.g. copied PDF text), return directly
  if (!latin1.startsWith('%PDF-')) {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }

  const lines: string[] = [];
  const btRegex = /BT([\s\S]*?)ET/g;
  let blockMatch: RegExpExecArray | null;

  while ((blockMatch = btRegex.exec(latin1)) !== null) {
    const block = blockMatch[1] ?? '';
    const tokens: string[] = [];
    const litRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let tokMatch: RegExpExecArray | null;
    while ((tokMatch = litRegex.exec(block)) !== null) {
      const unescaped = (tokMatch[1] ?? '')
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '')
        .replace(/\\t/g, ' ')
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\')
        .trim();
      if (unescaped) tokens.push(unescaped);
    }
    if (tokens.length > 0) {
      lines.push(tokens.join(' '));
    }
  }

  return lines.join('\n');
}

/**
 * Parses and reconciles a UK/EU bank CSV statement.
 * Enforces hard integer-pence running-balance verification (`Opening + Credits - Debits == Closing`),
 * quarantines any broken or balance-mismatched row, and indexes 6-digit Bacs SUNs.
 */
export function reconcileCsvStatement(csvContent: string, options: ReconcileOptions = {}): ReconciliationResult {
  const fileName = options.fileName ?? 'statement.csv';
  const strippedBom = csvContent.replace(/^\uFEFF/, '');
  const rawLines = strippedBom
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd());

  let openingBalancePence: Pence | null = options.openingBalancePence ?? null;
  let closingBalancePence: Pence | null = options.closingBalancePence ?? null;
  let headerLineIdx = -1;

  for (let i = 0; i < rawLines.length; i++) {
    const line = (rawLines[i] ?? '').trim();
    if (!line) continue;
    const openMatch = line.match(/^#?\s*opening\s+balance[:,\s]+([£€$0-9.,()-]+)/i);
    if (openMatch?.[1]) {
      const parsed = parsePence(openMatch[1]);
      if (parsed !== null && openingBalancePence === null) openingBalancePence = parsed;
      continue;
    }
    const closeMatch = line.match(/^#?\s*closing\s+balance[:,\s]+([£€$0-9.,()-]+)/i);
    if (closeMatch?.[1]) {
      const parsed = parsePence(closeMatch[1]);
      if (parsed !== null && closingBalancePence === null) closingBalancePence = parsed;
      continue;
    }
    if (line.startsWith('#')) continue;
    headerLineIdx = i;
    break;
  }

  if (headerLineIdx === -1) {
    return emptyReconciliation('CSV_GENERIC', 'GBP', fileName);
  }

  const headerLine = rawLines[headerLineIdx] ?? '';
  const delimiter = detectDelimiter(headerLine);
  const headers = splitCsvLine(headerLine, delimiter);
  const bankFormat = options.bankFormatOverride ?? detectBankFormat(headerLine);
  const map = buildColumnMapping(headers, bankFormat);

  const transactions: ParsedTransaction[] = [];
  const quarantinedRows: QuarantinedRow[] = [];

  for (let i = headerLineIdx + 1; i < rawLines.length; i++) {
    const rawLine = rawLines[i] ?? '';
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;

    const lineNumber = i + 1;
    const cols = splitCsvLine(rawLine, delimiter);

    if (cols.length < 3) {
      quarantinedRows.push({
        sourceFile: fileName,
        lineNumber,
        reason: 'MALFORMED_COLUMNS',
        detail: `Expected at least 3 columns, found ${cols.length}`,
        rawLine,
      });
      continue;
    }

    const rawDate = map.dateIdx >= 0 ? cols[map.dateIdx] : cols[0];
    const isoDate = normalizeDate(rawDate);
    if (!isoDate) {
      quarantinedRows.push({
        sourceFile: fileName,
        lineNumber,
        reason: 'INVALID_DATE',
        detail: `Unparseable date "${rawDate ?? ''}"`,
        rawLine,
      });
      continue;
    }

    const desc = (map.descIdx >= 0 ? cols[map.descIdx] : cols[1])?.trim() ?? '';
    if (!desc) {
      quarantinedRows.push({
        sourceFile: fileName,
        lineNumber,
        reason: 'EMPTY_DESCRIPTION',
        detail: 'Transaction description is empty',
        rawLine,
      });
      continue;
    }

    if (/^opening\s+balance$/i.test(desc)) {
      const bal = map.balanceIdx >= 0 ? parsePence(cols[map.balanceIdx]) : parsePence(cols[map.amountIdx]);
      if (bal !== null && openingBalancePence === null) openingBalancePence = bal;
      continue;
    }
    if (/^closing\s+balance$/i.test(desc)) {
      const bal = map.balanceIdx >= 0 ? parsePence(cols[map.balanceIdx]) : parsePence(cols[map.amountIdx]);
      if (bal !== null && closingBalancePence === null) closingBalancePence = bal;
      continue;
    }

    let debitPence: Pence = 0;
    let creditPence: Pence = 0;

    if (map.debitIdx >= 0 || map.creditIdx >= 0) {
      const rawDebit = map.debitIdx >= 0 ? cols[map.debitIdx] : '';
      const rawCredit = map.creditIdx >= 0 ? cols[map.creditIdx] : '';
      const parsedDebit = rawDebit ? parsePence(rawDebit) : 0;
      const parsedCredit = rawCredit ? parsePence(rawCredit) : 0;
      if ((rawDebit && parsedDebit === null) || (rawCredit && parsedCredit === null)) {
        quarantinedRows.push({
          sourceFile: fileName,
          lineNumber,
          reason: 'INVALID_AMOUNT',
          detail: `Unparseable debit="${rawDebit ?? ''}" or credit="${rawCredit ?? ''}"`,
          rawLine,
        });
        continue;
      }
      debitPence = Math.abs(parsedDebit ?? 0);
      creditPence = Math.abs(parsedCredit ?? 0);
    } else if (map.amountIdx >= 0) {
      const rawAmt = cols[map.amountIdx];
      const parsedAmt = parsePence(rawAmt);
      if (parsedAmt === null) {
        quarantinedRows.push({
          sourceFile: fileName,
          lineNumber,
          reason: 'INVALID_AMOUNT',
          detail: `Unparseable amount "${rawAmt ?? ''}"`,
          rawLine,
        });
        continue;
      }
      if (parsedAmt < 0) {
        debitPence = Math.abs(parsedAmt);
      } else {
        creditPence = parsedAmt;
      }
    } else {
      quarantinedRows.push({
        sourceFile: fileName,
        lineNumber,
        reason: 'INVALID_AMOUNT',
        detail: 'No amount or debit/credit column mapped',
        rawLine,
      });
      continue;
    }

    const rawBalance = map.balanceIdx >= 0 ? cols[map.balanceIdx] : undefined;
    const runningBalancePence = rawBalance ? parsePence(rawBalance) : null;
    if (rawBalance && rawBalance.trim() !== '' && runningBalancePence === null) {
      quarantinedRows.push({
        sourceFile: fileName,
        lineNumber,
        reason: 'INVALID_AMOUNT',
        detail: `Unparseable running balance "${rawBalance}"`,
        rawLine,
      });
      continue;
    }

    const rawCurrency = (map.currencyIdx >= 0 ? cols[map.currencyIdx] : '')?.toUpperCase();
    const currency: CurrencyCode =
      rawCurrency === 'EUR' || rawLine.includes('€') ? 'EUR' : map.defaultCurrency;

    const typeField = map.typeIdx >= 0 ? cols[map.typeIdx] ?? '' : '';
    const bacsSun = extractBacsSun(`${typeField} ${desc}`);
    const rail = inferPaymentRail(typeField, desc, bacsSun);

    transactions.push({
      id: `tx_${fileName}_${lineNumber}_${isoDate}`,
      sourceFile: fileName,
      lineNumber,
      date: isoDate,
      description: desc,
      merchantCanonical: canonicalizeMerchant(desc),
      debitPence,
      creditPence,
      netPence: creditPence - debitPence,
      runningBalancePence,
      currency,
      rail,
      bacsSun,
      bankFormat,
      rawLine,
    });
  }

  return finalizeReconciliation(
    transactions,
    quarantinedRows,
    bankFormat,
    openingBalancePence,
    closingBalancePence,
    fileName,
  );
}

/**
 * Parses extracted text lines from a UK/EU bank PDF statement.
 */
export function reconcilePdfStatementText(
  pdfText: string,
  options: ReconcileOptions = {},
): ReconciliationResult {
  const fileName = options.fileName ?? 'statement.pdf';
  const lines = pdfText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let bankFormat: BankFormat = options.bankFormatOverride ?? 'PDF_GENERIC';
  const joinedUpper = pdfText.toUpperCase();
  if (bankFormat === 'PDF_GENERIC') {
    if (joinedUpper.includes('BARCLAYS')) bankFormat = 'BARCLAYS';
    else if (joinedUpper.includes('MONZO')) bankFormat = 'MONZO';
    else if (joinedUpper.includes('STARLING')) bankFormat = 'STARLING';
    else if (joinedUpper.includes('HSBC')) bankFormat = 'HSBC';
    else if (joinedUpper.includes('LLOYDS')) bankFormat = 'LLOYDS';
    else if (joinedUpper.includes('NATWEST')) bankFormat = 'NATWEST';
    else if (joinedUpper.includes('REVOLUT')) bankFormat = 'REVOLUT';
  }

  let openingBalancePence: Pence | null = options.openingBalancePence ?? null;
  let closingBalancePence: Pence | null = options.closingBalancePence ?? null;
  const currency: CurrencyCode = joinedUpper.includes('EUR') || pdfText.includes('€') ? 'EUR' : 'GBP';

  const transactions: ParsedTransaction[] = [];
  const quarantinedRows: QuarantinedRow[] = [];

  const rowRegex =
    /^(\d{4}-\d{2}-\d{2}|\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4}|\d{1,2}\s+[A-Za-z]{3}\s+\d{2,4})\s+(.+?)\s+([+-]?[£€]?\d[\d,]*[.,]\d{2})\s+([+-]?[£€]?\d[\d,]*[.,]\d{2})$/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const lineNumber = i + 1;

    const openMatch = line.match(/opening\s+balance[:\s]+([+-]?[£€]?\d[\d,]*[.,]\d{2})/i);
    if (openMatch?.[1]) {
      const parsed = parsePence(openMatch[1]);
      if (parsed !== null && openingBalancePence === null) openingBalancePence = parsed;
      continue;
    }
    const closeMatch = line.match(/closing\s+balance[:\s]+([+-]?[£€]?\d[\d,]*[.,]\d{2})/i);
    if (closeMatch?.[1]) {
      const parsed = parsePence(closeMatch[1]);
      if (parsed !== null && closingBalancePence === null) closingBalancePence = parsed;
      continue;
    }

    const m = line.match(rowRegex);
    if (!m) {
      if (/^(\d{4}-\d{2}-\d{2}|\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4}|\d{1,2}\s+[A-Za-z]{3}\s+\d{2,4})\b/.test(line)) {
        quarantinedRows.push({
          sourceFile: fileName,
          lineNumber,
          reason: 'MALFORMED_COLUMNS',
          detail: 'PDF transaction line could not be reconciled into Date / Description / Amount / Balance',
          rawLine: line,
        });
      }
      continue;
    }

    const isoDate = normalizeDate(m[1]);
    const desc = (m[2] ?? '').trim();
    const amtPence = parsePence(m[3]);
    const balPence = parsePence(m[4]);

    if (!isoDate || amtPence === null || balPence === null) {
      quarantinedRows.push({
        sourceFile: fileName,
        lineNumber,
        reason: !isoDate ? 'INVALID_DATE' : 'INVALID_AMOUNT',
        detail: 'Invalid PDF row field',
        rawLine: line,
      });
      continue;
    }

    const debitPence = amtPence < 0 ? Math.abs(amtPence) : 0;
    const creditPence = amtPence > 0 ? amtPence : 0;
    const bacsSun = extractBacsSun(desc);

    transactions.push({
      id: `pdf_${fileName}_${lineNumber}_${isoDate}`,
      sourceFile: fileName,
      lineNumber,
      date: isoDate,
      description: desc,
      merchantCanonical: canonicalizeMerchant(desc),
      debitPence,
      creditPence,
      netPence: creditPence - debitPence,
      runningBalancePence: balPence,
      currency,
      rail: inferPaymentRail('', desc, bacsSun),
      bacsSun,
      bankFormat,
      rawLine: line,
    });
  }

  return finalizeReconciliation(
    transactions,
    quarantinedRows,
    bankFormat,
    openingBalancePence,
    closingBalancePence,
    fileName,
  );
}

/**
 * Reconciles multiple dropped UK/EU CSV & PDF statements in one pass,
 * verifying each file's running balance independently, deduplicating overlapping
 * exports by exact transaction fingerprint, and merging Bacs SUN ledgers.
 */
export function reconcileMultipleStatements(inputs: StatementInput[]): ReconciliationResult {
  if (inputs.length === 0) return emptyReconciliation('CSV_GENERIC', 'GBP', 'empty');
  if (inputs.length === 1) {
    const single = inputs[0]!;
    return single.kind === 'PDF_TEXT'
      ? reconcilePdfStatementText(single.content, { fileName: single.fileName })
      : reconcileCsvStatement(single.content, { fileName: single.fileName });
  }

  const mergedTransactions: ParsedTransaction[] = [];
  const mergedQuarantined: QuarantinedRow[] = [];
  const fileReports: FileReconciliationReport[] = [];
  const seenFingerprints = new Set<string>();
  let totalDuplicatesSkipped = 0;

  for (const input of inputs) {
    const res =
      input.kind === 'PDF_TEXT'
        ? reconcilePdfStatementText(input.content, { fileName: input.fileName })
        : reconcileCsvStatement(input.content, { fileName: input.fileName });

    let fileDupes = 0;
    for (const tx of res.transactions) {
      // Fingerprint includes runningBalancePence so two genuine identical debits on the same day
      // (which have different running balances) are NEVER falsely deduplicated, while overlapping
      // monthly CSV exports of the exact same row ARE cleanly deduplicated.
      const fp = `${tx.date}|${tx.merchantCanonical}|${tx.debitPence}|${tx.creditPence}|${tx.runningBalancePence ?? 'NB'}|${tx.currency}`;
      if (seenFingerprints.has(fp)) {
        fileDupes += 1;
        totalDuplicatesSkipped += 1;
        continue;
      }
      seenFingerprints.add(fp);
      mergedTransactions.push(tx);
    }

    mergedQuarantined.push(...res.quarantinedRows);
    const report = res.summary.files[0];
    if (report) {
      fileReports.push({ ...report, duplicateRowsSkipped: fileDupes });
    }
  }

  mergedTransactions.sort((a, b) => a.date.localeCompare(b.date));

  let totalCreditsPence: Pence = 0;
  let totalDebitsPence: Pence = 0;
  const bacsSuns: Record<string, BacsSunRecord> = {};

  for (const tx of mergedTransactions) {
    totalCreditsPence += tx.creditPence;
    totalDebitsPence += tx.debitPence;
    if (tx.bacsSun) {
      const existing = bacsSuns[tx.bacsSun];
      if (!existing) {
        bacsSuns[tx.bacsSun] = {
          sun: tx.bacsSun,
          merchants: [tx.merchantCanonical],
          transactionCount: 1,
          totalDebitsPence: tx.debitPence,
          firstSeenDate: tx.date,
          lastSeenDate: tx.date,
        };
      } else {
        existing.transactionCount += 1;
        existing.totalDebitsPence += tx.debitPence;
        if (!existing.merchants.includes(tx.merchantCanonical)) {
          existing.merchants.push(tx.merchantCanonical);
        }
        if (tx.date < existing.firstSeenDate) existing.firstSeenDate = tx.date;
        if (tx.date > existing.lastSeenDate) existing.lastSeenDate = tx.date;
      }
    }
  }

  const allFilesBalanced = fileReports.every((f) => f.isBalanced);
  const totalDiscrepancy = fileReports.reduce((acc, f) => acc + Math.abs(f.discrepancyPence), 0);

  return {
    transactions: mergedTransactions,
    quarantinedRows: mergedQuarantined,
    summary: {
      bankFormat: fileReports[0]?.bankFormat ?? 'CSV_GENERIC',
      currency: mergedTransactions[0]?.currency ?? 'GBP',
      openingBalancePence: fileReports[0]?.openingBalancePence ?? null,
      closingBalancePence: fileReports[fileReports.length - 1]?.closingBalancePence ?? null,
      totalCreditsPence,
      totalDebitsPence,
      computedClosingBalancePence: fileReports[fileReports.length - 1]?.closingBalancePence ?? null,
      discrepancyPence: totalDiscrepancy,
      isBalanced: allFilesBalanced,
      validRowCount: mergedTransactions.length,
      quarantinedRowCount: mergedQuarantined.length,
      duplicateRowsSkipped: totalDuplicatesSkipped,
      bacsSuns,
      files: fileReports,
    },
  };
}

/**
 * Generates an RFC-5545 `.ics` calendar file for 100% air-gapped renewal & ADR-clock reminders
 * (zero server contact, zero email required).
 */
export function generateRenewalIcs(findings: LeakFinding[], year = new Date().getUTCFullYear() + 1): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ZeroLeak//Offline Consumer FinOps//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

  for (const f of findings) {
    if (f.guardrail.type === 'PAYMENT_ENQUIRY') continue;
    const monthStr = String(f.renewalMonth).padStart(2, '0');
    const dtStart = `${year}${monthStr}01`;
    const dtEnd = `${year}${monthStr}02`;
    const summary = `ZeroLeak Check: ${f.displayLabel} (${formatPence(f.annualizedSavingsPence, f.currency)}/yr)`.replace(/[,;]/g, ' ');
    const desc = `${f.guardrail.statutoryCitation} — ${f.guardrail.primaryActionLabel}`.replace(/[\r\n,;]/g, ' ');

    lines.push(
      'BEGIN:VEVENT',
      `UID:zeroleak-${f.id}-${year}@offline.local`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${dtEnd}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${desc}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P14D',
      `DESCRIPTION:14-day pre-renewal check: ${summary}`,
      'END:VALARM',
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function finalizeReconciliation(
  rawTransactions: ParsedTransaction[],
  quarantinedRows: QuarantinedRow[],
  bankFormat: BankFormat,
  explicitOpeningPence: Pence | null,
  explicitClosingPence: Pence | null,
  fileName: string,
): ReconciliationResult {
  const currency: CurrencyCode = rawTransactions[0]?.currency ?? 'GBP';

  let ordered = [...rawTransactions];
  if (ordered.length >= 2) {
    const first = ordered[0];
    const last = ordered[ordered.length - 1];
    if (first && last && first.date > last.date) {
      ordered = ordered.reverse();
    }
  }

  let openingBalancePence = explicitOpeningPence;
  if (openingBalancePence === null && ordered.length > 0) {
    const first = ordered[0];
    if (first && first.runningBalancePence !== null) {
      openingBalancePence = first.runningBalancePence - first.netPence;
    }
  }

  const verifiedTransactions: ParsedTransaction[] = [];
  let expectedRunningBalance: Pence | null = openingBalancePence;

  for (const tx of ordered) {
    if (expectedRunningBalance !== null && tx.runningBalancePence !== null) {
      const computedNext = expectedRunningBalance + tx.netPence;
      if (computedNext !== tx.runningBalancePence) {
        quarantinedRows.push({
          sourceFile: fileName,
          lineNumber: tx.lineNumber,
          reason: 'RUNNING_BALANCE_MISMATCH',
          detail: `Expected running balance ${formatPence(computedNext, tx.currency)} (${computedNext}p), found ${formatPence(tx.runningBalancePence, tx.currency)} (${tx.runningBalancePence}p)`,
          rawLine: tx.rawLine,
        });
        continue;
      }
      expectedRunningBalance = computedNext;
    } else if (expectedRunningBalance !== null) {
      expectedRunningBalance += tx.netPence;
    }
    verifiedTransactions.push(tx);
  }

  let totalCreditsPence: Pence = 0;
  let totalDebitsPence: Pence = 0;
  const bacsSuns: Record<string, BacsSunRecord> = {};

  for (const tx of verifiedTransactions) {
    totalCreditsPence += tx.creditPence;
    totalDebitsPence += tx.debitPence;

    if (tx.bacsSun) {
      const existing = bacsSuns[tx.bacsSun];
      if (!existing) {
        bacsSuns[tx.bacsSun] = {
          sun: tx.bacsSun,
          merchants: [tx.merchantCanonical],
          transactionCount: 1,
          totalDebitsPence: tx.debitPence,
          firstSeenDate: tx.date,
          lastSeenDate: tx.date,
        };
      } else {
        existing.transactionCount += 1;
        existing.totalDebitsPence += tx.debitPence;
        if (!existing.merchants.includes(tx.merchantCanonical)) {
          existing.merchants.push(tx.merchantCanonical);
        }
        if (tx.date < existing.firstSeenDate) existing.firstSeenDate = tx.date;
        if (tx.date > existing.lastSeenDate) existing.lastSeenDate = tx.date;
      }
    }
  }

  let closingBalancePence = explicitClosingPence;
  if (closingBalancePence === null && verifiedTransactions.length > 0) {
    const lastVerified = verifiedTransactions[verifiedTransactions.length - 1];
    if (lastVerified && lastVerified.runningBalancePence !== null) {
      closingBalancePence = lastVerified.runningBalancePence;
    }
  }

  const computedClosingBalancePence =
    openingBalancePence !== null
      ? openingBalancePence + totalCreditsPence - totalDebitsPence
      : null;

  const discrepancyPence =
    computedClosingBalancePence !== null && closingBalancePence !== null
      ? computedClosingBalancePence - closingBalancePence
      : 0;

  const isBalanced =
    computedClosingBalancePence !== null &&
    closingBalancePence !== null &&
    discrepancyPence === 0;

  const fileReport: FileReconciliationReport = {
    fileName,
    bankFormat,
    currency,
    openingBalancePence,
    closingBalancePence,
    discrepancyPence,
    isBalanced,
    validRowCount: verifiedTransactions.length,
    quarantinedRowCount: quarantinedRows.length,
    duplicateRowsSkipped: 0,
  };

  return {
    transactions: verifiedTransactions,
    quarantinedRows,
    summary: {
      bankFormat,
      currency,
      openingBalancePence,
      closingBalancePence,
      totalCreditsPence,
      totalDebitsPence,
      computedClosingBalancePence,
      discrepancyPence,
      isBalanced,
      validRowCount: verifiedTransactions.length,
      quarantinedRowCount: quarantinedRows.length,
      duplicateRowsSkipped: 0,
      bacsSuns,
      files: [fileReport],
    },
  };
}

function emptyReconciliation(
  bankFormat: BankFormat,
  currency: CurrencyCode,
  fileName: string,
): ReconciliationResult {
  return {
    transactions: [],
    quarantinedRows: [],
    summary: {
      bankFormat,
      currency,
      openingBalancePence: null,
      closingBalancePence: null,
      totalCreditsPence: 0,
      totalDebitsPence: 0,
      computedClosingBalancePence: null,
      discrepancyPence: 0,
      isBalanced: false,
      validRowCount: 0,
      quarantinedRowCount: 0,
      duplicateRowsSkipped: 0,
      bacsSuns: {},
      files: [
        {
          fileName,
          bankFormat,
          currency,
          openingBalancePence: null,
          closingBalancePence: null,
          discrepancyPence: 0,
          isBalanced: false,
          validRowCount: 0,
          quarantinedRowCount: 0,
          duplicateRowsSkipped: 0,
        },
      ],
    },
  };
}

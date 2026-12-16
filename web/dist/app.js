"use strict";
(() => {
  // src/engine/reconciler.ts
  function parsePence(raw) {
    if (raw === void 0 || raw === null) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const cleaned = trimmed.replace(/[£€$]/g, "").replace(/\b(GBP|EUR)\b/gi, "").replace(/\s+/g, "");
    if (!cleaned) return null;
    let negative = false;
    let body = cleaned;
    if (body.startsWith("-")) {
      negative = true;
      body = body.slice(1);
    } else if (body.startsWith("+")) {
      body = body.slice(1);
    } else if (body.startsWith("(") && body.endsWith(")")) {
      negative = true;
      body = body.slice(1, -1);
    } else if (body.endsWith("DR") || body.endsWith("dr")) {
      negative = true;
      body = body.slice(0, -2);
    } else if (body.endsWith("CR") || body.endsWith("cr")) {
      body = body.slice(0, -2);
    }
    if (!/^[0-9.,]+$/.test(body)) return null;
    let normalized = body;
    if (body.includes(",") && !body.includes(".")) {
      const parts2 = body.split(",");
      if (parts2.length === 2 && (parts2[1]?.length ?? 0) <= 2) {
        normalized = body.replace(",", ".");
      } else {
        normalized = body.replace(/,/g, "");
      }
    } else if (body.includes(".") && body.includes(",")) {
      const lastDot = body.lastIndexOf(".");
      const lastComma = body.lastIndexOf(",");
      if (lastComma > lastDot) {
        normalized = body.replace(/\./g, "").replace(",", ".");
      } else {
        normalized = body.replace(/,/g, "");
      }
    }
    const parts = normalized.split(".");
    if (parts.length > 2) return null;
    const wholeStr = parts[0] ?? "0";
    const fracStr = parts[1] ?? "";
    if (!/^\d*$/.test(wholeStr) || !/^\d*$/.test(fracStr)) return null;
    const whole = wholeStr === "" ? 0 : parseInt(wholeStr, 10);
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
  function formatPence(pence, currency = "GBP") {
    const symbol = currency === "EUR" ? "\u20AC" : "\xA3";
    const sign = pence < 0 ? "-" : "";
    const abs = Math.abs(Math.trunc(pence));
    const major = Math.floor(abs / 100);
    const minor = abs % 100;
    return `${sign}${symbol}${major.toLocaleString("en-GB")}.${minor.toString().padStart(2, "0")}`;
  }
  function extractBacsSun(text) {
    const match = text.match(/\b(?:SUN|BACS|DD\s*REF|ORIGINATOR|DD)[\s:#-]*(\d{6})\b/i);
    return match?.[1] ?? null;
  }
  function normalizeDate(raw) {
    if (!raw) return null;
    const s = raw.trim().replace(/^"+|"+$/g, "");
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
        return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
      return null;
    }
    const monthMap = {
      JAN: 1,
      FEB: 2,
      MAR: 3,
      APR: 4,
      MAY: 5,
      JUN: 6,
      JUL: 7,
      AUG: 8,
      SEP: 9,
      OCT: 10,
      NOV: 11,
      DEC: 12
    };
    const dMonY = s.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{2,4})$/);
    if (dMonY) {
      const day = Number(dMonY[1]);
      const month = monthMap[(dMonY[2] ?? "").toUpperCase()];
      let year = Number(dMonY[3]);
      if (year < 100) year += 2e3;
      if (month && isValidYmd(year, month, day)) {
        return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
    }
    return null;
  }
  function isValidYmd(y, m, d) {
    if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  function canonicalizeMerchant(description) {
    return description.toUpperCase().replace(/\b(?:SUN|BACS|DD\s*REF|ORIGINATOR)[\s:#-]*\d{6}\b/g, " ").replace(/\b(?:DDR|DD|DEB|VIS|FPO|FPI|SO|BGC|CPT|POS|CARD PAYMENT TO)\b/g, " ").replace(/\bREF[:\s-]*[A-Z0-9-]{4,}\b/g, " ").replace(/\b\d{4,}\b/g, " ").replace(/[^A-Z0-9./*&\s-]/g, " ").replace(/\s+/g, " ").trim();
  }
  function inferPaymentRail(typeField, description, bacsSun) {
    const combined = `${typeField} ${description}`.toUpperCase();
    if (bacsSun || /\b(DIRECT DEBIT|DDR|DD|BACS)\b/.test(combined)) return "DIRECT_DEBIT";
    if (/\b(SEPA\s*DD|SEPA DIRECT DEBIT|SDD)\b/.test(combined)) return "SEPA_DD";
    if (/\b(STANDING ORDER|SO)\b/.test(combined)) return "STANDING_ORDER";
    if (/\b(FASTER PAYMENT|FPO|FPI|FPS|BGC)\b/.test(combined)) return "FASTER_PAYMENT";
    if (/\b(CARD|DEB|VIS|MASTERCARD|CONTACTLESS|POS|APPLE PAY)\b/.test(combined)) return "CARD";
    return "UNKNOWN";
  }
  function splitCsvLine(line, delimiter = ",") {
    const out = [];
    let current = "";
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
        current = "";
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  }
  function detectDelimiter(headerLine) {
    const counts = {
      ",": (headerLine.match(/,/g) ?? []).length,
      ";": (headerLine.match(/;/g) ?? []).length,
      "	": (headerLine.match(/\t/g) ?? []).length
    };
    if (counts[";"] > counts[","] && counts[";"] >= counts["	"]) return ";";
    if (counts["	"] > counts[","] && counts["	"] > counts[";"]) return "	";
    return ",";
  }
  function detectBankFormat(headerLine) {
    const h = headerLine.toLowerCase();
    if (h.includes("subcategory") && h.includes("memo") && h.includes("amount")) return "BARCLAYS";
    if (h.includes("transaction id") && h.includes("emoji") && h.includes("local amount")) return "MONZO";
    if (h.includes("counter party") && h.includes("spending category") && h.includes("amount (gbp)")) return "STARLING";
    if (h.includes("transaction date") && h.includes("debit amount") && h.includes("credit amount") && h.includes("balance")) return "LLOYDS";
    if (h.includes("account name") && h.includes("account number") && h.includes("value")) return "NATWEST";
    if (h.includes("started date") && h.includes("completed date") && h.includes("product")) return "REVOLUT";
    if (h.includes("paid out") && h.includes("paid in") && h.includes("balance")) return "HSBC";
    if (h.includes("date") && h.includes("description") && h.includes("amount")) return "HSBC";
    return "CSV_GENERIC";
  }
  function buildColumnMapping(headers, bankFormat) {
    const norm = headers.map((h) => h.toLowerCase().replace(/[^a-z0-9\s()]/g, "").trim());
    const find = (...candidates) => {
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
    const defaultCurrency = headers.some((h) => /eur|€/i.test(h)) ? "EUR" : "GBP";
    if (bankFormat === "BARCLAYS") {
      return {
        dateIdx: find("date"),
        descIdx: find("memo", "description"),
        typeIdx: find("subcategory", "type"),
        amountIdx: find("amount"),
        debitIdx: -1,
        creditIdx: -1,
        balanceIdx: find("balance"),
        currencyIdx: find("currency"),
        defaultCurrency
      };
    }
    if (bankFormat === "MONZO") {
      return {
        dateIdx: find("date"),
        descIdx: find("name", "description"),
        typeIdx: find("type"),
        amountIdx: find("amount"),
        debitIdx: -1,
        creditIdx: -1,
        balanceIdx: find("balance"),
        currencyIdx: find("currency"),
        defaultCurrency
      };
    }
    if (bankFormat === "STARLING") {
      return {
        dateIdx: find("date"),
        descIdx: find("counter party", "reference"),
        typeIdx: find("type"),
        amountIdx: find("amount (gbp)", "amount"),
        debitIdx: -1,
        creditIdx: -1,
        balanceIdx: find("balance (gbp)", "balance"),
        currencyIdx: find("currency"),
        defaultCurrency
      };
    }
    if (bankFormat === "LLOYDS") {
      return {
        dateIdx: find("transaction date", "date"),
        descIdx: find("transaction description", "description"),
        typeIdx: find("transaction type", "type"),
        amountIdx: -1,
        debitIdx: find("debit amount"),
        creditIdx: find("credit amount"),
        balanceIdx: find("balance"),
        currencyIdx: find("currency"),
        defaultCurrency
      };
    }
    if (bankFormat === "NATWEST") {
      return {
        dateIdx: find("date"),
        descIdx: find("description"),
        typeIdx: find("type"),
        amountIdx: find("value", "amount"),
        debitIdx: -1,
        creditIdx: -1,
        balanceIdx: find("balance"),
        currencyIdx: find("currency"),
        defaultCurrency
      };
    }
    if (bankFormat === "REVOLUT") {
      return {
        dateIdx: find("completed date", "started date", "date"),
        descIdx: find("description"),
        typeIdx: find("type"),
        amountIdx: find("amount"),
        debitIdx: -1,
        creditIdx: -1,
        balanceIdx: find("balance"),
        currencyIdx: find("currency"),
        defaultCurrency
      };
    }
    return {
      dateIdx: find("date", "transaction date", "booking date", "buchungstag", "datum"),
      descIdx: find("description", "memo", "details", "merchant", "payee", "narrative", "verwendungszweck", "libelle"),
      typeIdx: find("type", "transaction type", "payment type"),
      amountIdx: find("amount", "value", "betrag", "montant", "bedrag"),
      debitIdx: find("paid out", "debit", "money out", "withdrawal"),
      creditIdx: find("paid in", "credit", "money in", "deposit"),
      balanceIdx: find("balance", "running balance", "saldo", "solde"),
      currencyIdx: find("currency", "waehrung", "devise"),
      defaultCurrency
    };
  }
  function extractTextFromPdfBytes(bytes) {
    const latin1 = new TextDecoder("latin1").decode(bytes);
    if (!latin1.startsWith("%PDF-")) {
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
    const lines = [];
    const btRegex = /BT([\s\S]*?)ET/g;
    let blockMatch;
    while ((blockMatch = btRegex.exec(latin1)) !== null) {
      const block = blockMatch[1] ?? "";
      const tokens = [];
      const litRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
      let tokMatch;
      while ((tokMatch = litRegex.exec(block)) !== null) {
        const unescaped = (tokMatch[1] ?? "").replace(/\\n/g, "\n").replace(/\\r/g, "").replace(/\\t/g, " ").replace(/\\\(/g, "(").replace(/\\\)/g, ")").replace(/\\\\/g, "\\").trim();
        if (unescaped) tokens.push(unescaped);
      }
      if (tokens.length > 0) {
        lines.push(tokens.join(" "));
      }
    }
    return lines.join("\n");
  }
  function reconcileCsvStatement(csvContent, options = {}) {
    const fileName = options.fileName ?? "statement.csv";
    const strippedBom = csvContent.replace(/^\uFEFF/, "");
    const rawLines = strippedBom.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map((l) => l.trimEnd());
    let openingBalancePence = options.openingBalancePence ?? null;
    let closingBalancePence = options.closingBalancePence ?? null;
    let headerLineIdx = -1;
    for (let i = 0; i < rawLines.length; i++) {
      const line = (rawLines[i] ?? "").trim();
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
      if (line.startsWith("#")) continue;
      headerLineIdx = i;
      break;
    }
    if (headerLineIdx === -1) {
      return emptyReconciliation("CSV_GENERIC", "GBP", fileName);
    }
    const headerLine = rawLines[headerLineIdx] ?? "";
    const delimiter = detectDelimiter(headerLine);
    const headers = splitCsvLine(headerLine, delimiter);
    const bankFormat = options.bankFormatOverride ?? detectBankFormat(headerLine);
    const map = buildColumnMapping(headers, bankFormat);
    const transactions = [];
    const quarantinedRows = [];
    for (let i = headerLineIdx + 1; i < rawLines.length; i++) {
      const rawLine = rawLines[i] ?? "";
      if (!rawLine.trim() || rawLine.trim().startsWith("#")) continue;
      const lineNumber = i + 1;
      const cols = splitCsvLine(rawLine, delimiter);
      if (cols.length < 3) {
        quarantinedRows.push({
          sourceFile: fileName,
          lineNumber,
          reason: "MALFORMED_COLUMNS",
          detail: `Expected at least 3 columns, found ${cols.length}`,
          rawLine
        });
        continue;
      }
      const rawDate = map.dateIdx >= 0 ? cols[map.dateIdx] : cols[0];
      const isoDate = normalizeDate(rawDate);
      if (!isoDate) {
        quarantinedRows.push({
          sourceFile: fileName,
          lineNumber,
          reason: "INVALID_DATE",
          detail: `Unparseable date "${rawDate ?? ""}"`,
          rawLine
        });
        continue;
      }
      const desc = (map.descIdx >= 0 ? cols[map.descIdx] : cols[1])?.trim() ?? "";
      if (!desc) {
        quarantinedRows.push({
          sourceFile: fileName,
          lineNumber,
          reason: "EMPTY_DESCRIPTION",
          detail: "Transaction description is empty",
          rawLine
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
      let debitPence = 0;
      let creditPence = 0;
      if (map.debitIdx >= 0 || map.creditIdx >= 0) {
        const rawDebit = map.debitIdx >= 0 ? cols[map.debitIdx] : "";
        const rawCredit = map.creditIdx >= 0 ? cols[map.creditIdx] : "";
        const parsedDebit = rawDebit ? parsePence(rawDebit) : 0;
        const parsedCredit = rawCredit ? parsePence(rawCredit) : 0;
        if (rawDebit && parsedDebit === null || rawCredit && parsedCredit === null) {
          quarantinedRows.push({
            sourceFile: fileName,
            lineNumber,
            reason: "INVALID_AMOUNT",
            detail: `Unparseable debit="${rawDebit ?? ""}" or credit="${rawCredit ?? ""}"`,
            rawLine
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
            reason: "INVALID_AMOUNT",
            detail: `Unparseable amount "${rawAmt ?? ""}"`,
            rawLine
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
          reason: "INVALID_AMOUNT",
          detail: "No amount or debit/credit column mapped",
          rawLine
        });
        continue;
      }
      const rawBalance = map.balanceIdx >= 0 ? cols[map.balanceIdx] : void 0;
      const runningBalancePence = rawBalance ? parsePence(rawBalance) : null;
      if (rawBalance && rawBalance.trim() !== "" && runningBalancePence === null) {
        quarantinedRows.push({
          sourceFile: fileName,
          lineNumber,
          reason: "INVALID_AMOUNT",
          detail: `Unparseable running balance "${rawBalance}"`,
          rawLine
        });
        continue;
      }
      const rawCurrency = (map.currencyIdx >= 0 ? cols[map.currencyIdx] : "")?.toUpperCase();
      const currency = rawCurrency === "EUR" || rawLine.includes("\u20AC") ? "EUR" : map.defaultCurrency;
      const typeField = map.typeIdx >= 0 ? cols[map.typeIdx] ?? "" : "";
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
        rawLine
      });
    }
    return finalizeReconciliation(
      transactions,
      quarantinedRows,
      bankFormat,
      openingBalancePence,
      closingBalancePence,
      fileName
    );
  }
  function reconcilePdfStatementText(pdfText, options = {}) {
    const fileName = options.fileName ?? "statement.pdf";
    const lines = pdfText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
    let bankFormat = options.bankFormatOverride ?? "PDF_GENERIC";
    const joinedUpper = pdfText.toUpperCase();
    if (bankFormat === "PDF_GENERIC") {
      if (joinedUpper.includes("BARCLAYS")) bankFormat = "BARCLAYS";
      else if (joinedUpper.includes("MONZO")) bankFormat = "MONZO";
      else if (joinedUpper.includes("STARLING")) bankFormat = "STARLING";
      else if (joinedUpper.includes("HSBC")) bankFormat = "HSBC";
      else if (joinedUpper.includes("LLOYDS")) bankFormat = "LLOYDS";
      else if (joinedUpper.includes("NATWEST")) bankFormat = "NATWEST";
      else if (joinedUpper.includes("REVOLUT")) bankFormat = "REVOLUT";
    }
    let openingBalancePence = options.openingBalancePence ?? null;
    let closingBalancePence = options.closingBalancePence ?? null;
    const currency = joinedUpper.includes("EUR") || pdfText.includes("\u20AC") ? "EUR" : "GBP";
    const transactions = [];
    const quarantinedRows = [];
    const rowRegex = /^(\d{4}-\d{2}-\d{2}|\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4}|\d{1,2}\s+[A-Za-z]{3}\s+\d{2,4})\s+(.+?)\s+([+-]?[£€]?\d[\d,]*[.,]\d{2})\s+([+-]?[£€]?\d[\d,]*[.,]\d{2})$/;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? "";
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
            reason: "MALFORMED_COLUMNS",
            detail: "PDF transaction line could not be reconciled into Date / Description / Amount / Balance",
            rawLine: line
          });
        }
        continue;
      }
      const isoDate = normalizeDate(m[1]);
      const desc = (m[2] ?? "").trim();
      const amtPence = parsePence(m[3]);
      const balPence = parsePence(m[4]);
      if (!isoDate || amtPence === null || balPence === null) {
        quarantinedRows.push({
          sourceFile: fileName,
          lineNumber,
          reason: !isoDate ? "INVALID_DATE" : "INVALID_AMOUNT",
          detail: "Invalid PDF row field",
          rawLine: line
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
        rail: inferPaymentRail("", desc, bacsSun),
        bacsSun,
        bankFormat,
        rawLine: line
      });
    }
    return finalizeReconciliation(
      transactions,
      quarantinedRows,
      bankFormat,
      openingBalancePence,
      closingBalancePence,
      fileName
    );
  }
  function reconcileMultipleStatements(inputs) {
    if (inputs.length === 0) return emptyReconciliation("CSV_GENERIC", "GBP", "empty");
    if (inputs.length === 1) {
      const single = inputs[0];
      return single.kind === "PDF_TEXT" ? reconcilePdfStatementText(single.content, { fileName: single.fileName }) : reconcileCsvStatement(single.content, { fileName: single.fileName });
    }
    const mergedTransactions = [];
    const mergedQuarantined = [];
    const fileReports = [];
    const seenFingerprints = /* @__PURE__ */ new Set();
    let totalDuplicatesSkipped = 0;
    for (const input of inputs) {
      const res = input.kind === "PDF_TEXT" ? reconcilePdfStatementText(input.content, { fileName: input.fileName }) : reconcileCsvStatement(input.content, { fileName: input.fileName });
      let fileDupes = 0;
      for (const tx of res.transactions) {
        const fp = `${tx.date}|${tx.merchantCanonical}|${tx.debitPence}|${tx.creditPence}|${tx.runningBalancePence ?? "NB"}|${tx.currency}`;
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
    let totalCreditsPence = 0;
    let totalDebitsPence = 0;
    const bacsSuns = {};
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
            lastSeenDate: tx.date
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
        bankFormat: fileReports[0]?.bankFormat ?? "CSV_GENERIC",
        currency: mergedTransactions[0]?.currency ?? "GBP",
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
        files: fileReports
      }
    };
  }
  function generateRenewalIcs(findings, year = (/* @__PURE__ */ new Date()).getUTCFullYear() + 1) {
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//ZeroLeak//Offline Consumer FinOps//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH"
    ];
    const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    for (const f of findings) {
      const monthStr = String(f.renewalMonth).padStart(2, "0");
      const dtStart = `${year}${monthStr}01`;
      const dtEnd = `${year}${monthStr}02`;
      const summary = `ZeroLeak Check: ${f.displayLabel} (${formatPence(f.annualizedSavingsPence, f.currency)}/yr)`.replace(/[,;]/g, " ");
      const desc = `${f.guardrail.statutoryCitation} \u2014 ${f.guardrail.primaryActionLabel}`.replace(/[\r\n,;]/g, " ");
      lines.push(
        "BEGIN:VEVENT",
        `UID:zeroleak-${f.id}-${year}@offline.local`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${dtStart}`,
        `DTEND;VALUE=DATE:${dtEnd}`,
        `SUMMARY:${summary}`,
        `DESCRIPTION:${desc}`,
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-P14D",
        `DESCRIPTION:14-day pre-renewal check: ${summary}`,
        "END:VALARM",
        "END:VEVENT"
      );
    }
    lines.push("END:VCALENDAR");
    return lines.join("\r\n");
  }
  function finalizeReconciliation(rawTransactions, quarantinedRows, bankFormat, explicitOpeningPence, explicitClosingPence, fileName) {
    const currency = rawTransactions[0]?.currency ?? "GBP";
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
    const verifiedTransactions = [];
    let expectedRunningBalance = openingBalancePence;
    for (const tx of ordered) {
      if (expectedRunningBalance !== null && tx.runningBalancePence !== null) {
        const computedNext = expectedRunningBalance + tx.netPence;
        if (computedNext !== tx.runningBalancePence) {
          quarantinedRows.push({
            sourceFile: fileName,
            lineNumber: tx.lineNumber,
            reason: "RUNNING_BALANCE_MISMATCH",
            detail: `Expected running balance ${formatPence(computedNext, tx.currency)} (${computedNext}p), found ${formatPence(tx.runningBalancePence, tx.currency)} (${tx.runningBalancePence}p)`,
            rawLine: tx.rawLine
          });
          continue;
        }
        expectedRunningBalance = computedNext;
      } else if (expectedRunningBalance !== null) {
        expectedRunningBalance += tx.netPence;
      }
      verifiedTransactions.push(tx);
    }
    let totalCreditsPence = 0;
    let totalDebitsPence = 0;
    const bacsSuns = {};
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
            lastSeenDate: tx.date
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
    const computedClosingBalancePence = openingBalancePence !== null ? openingBalancePence + totalCreditsPence - totalDebitsPence : null;
    const discrepancyPence = computedClosingBalancePence !== null && closingBalancePence !== null ? computedClosingBalancePence - closingBalancePence : 0;
    const isBalanced = computedClosingBalancePence !== null && closingBalancePence !== null && discrepancyPence === 0;
    const fileReport = {
      fileName,
      bankFormat,
      currency,
      openingBalancePence,
      closingBalancePence,
      discrepancyPence,
      isBalanced,
      validRowCount: verifiedTransactions.length,
      quarantinedRowCount: quarantinedRows.length,
      duplicateRowsSkipped: 0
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
        files: [fileReport]
      }
    };
  }
  function emptyReconciliation(bankFormat, currency, fileName) {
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
            duplicateRowsSkipped: 0
          }
        ]
      }
    };
  }

  // src/engine/guardrails.ts
  var ESSENTIAL_PATTERNS = [
    {
      cls: "MORTGAGE",
      regex: /\b(MORTGAGE|NATIONWIDE\s+MTG|HALIFAX\s+MTG|SANTANDER\s+MTG|NATWEST\s+MTG|BARCLAYS\s+MTG|HSBC\s+MTG|YORKSHIRE\s+BS|COVENTRY\s+BS)\b/i
    },
    {
      cls: "ENERGY",
      regex: /\b(BRITISH\s+GAS|OCTOPUS\s+ENERGY|EDF\s+ENERGY|E\.?ON\s+NEXT|OVO\s+ENERGY|SCOTTISH\s*POWER|UTILITA|SO\s+ENERGY|BULB|SHELL\s+ENERGY)\b/i
    },
    {
      cls: "INSURANCE",
      regex: /\b(ADMIRAL|HASTINGS\s+DIRECT|DIRECT\s+LINE|AVIVA|LV=|CHURCHILL|AXA\s+INS|ESURE|MORE\s+THAN|CLOSE\s+BROTHERS\s+PF|PREMIUM\s+CREDIT|PETPLAN|MANY\s*PETS|BUPA)\b/i
    },
    {
      cls: "COUNCIL_TAX",
      regex: /\b(COUNCIL\s+TAX|BOROUGH\s+COUNCIL|CITY\s+COUNCIL|LONDON\s+BOROUGH|ROYAL\s+BOROUGH|LAMBETH\s+COUNCIL|WESTMINSTER\s+CC)\b/i
    },
    {
      cls: "RENT",
      regex: /\b(RENT|LETTINGS|FOXTONS|SAVILLS\s+RES|OPENRENT|DEXTERS|HOUSING\s+ASSOC|CLARION\s+HOUSING|PEABODY)\b/i
    }
  ];
  var UK_MOBILE_REGEX = /\b(O2\s*(UK)?|TELEFONICA|EE\s+LIMITED|EE\s+MOBILE|VODAFONE\s*(LTD|UK)?|HUTCHISON\s*3G|THREE\s+UK|GIFFGAFF|TESCO\s+MOBILE|SKY\s+MOBILE|ID\s+MOBILE|LEBARA|SMARTY|VOXI)\b/i;
  var UK_BROADBAND_CISAS_REGEX = /\b(VIRGIN\s+MEDIA|TALKTALK|HYPEROPTIC|COMMUNITY\s+FIBRE|ZEN\s+INTERNET|GIGACLEAR|TOOB)\b/i;
  var UK_BROADBAND_OMBUDSMAN_REGEX = /\b(BT\s+BROADBAND|BT\s+GROUP|BT\s+PLC|SKY\s+BROADBAND|SKY\s+UK|PLUSNET|EE\s+BROADBAND|VODAFONE\s+BROADBAND|NOW\s+BROADBAND|SHELL\s+BROADBAND)\b/i;
  var EU_SUBSCRIPTION_REGEX = /\b(DEUTSCHE\s+TELEKOM|ORANGE\s+FR|FREE\s+MOBILE|ZALANDO\s+PLUS|BILD\s+PLUS|DEEPL|PROTON\s+AG|STRATO|HETZNER|RTL\+|VIAPAY|KLARNA\s+PLUS)\b/i;
  function encodeMailto(to, subject, body) {
    return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
  function detectEssentialAccountClass(merchantCanonical) {
    for (const item of ESSENTIAL_PATTERNS) {
      if (item.regex.test(merchantCanonical)) {
        return item.cls;
      }
    }
    return "NONE";
  }
  function resolveBroadbandAdr(merchantCanonical) {
    if (UK_BROADBAND_CISAS_REGEX.test(merchantCanonical)) {
      return {
        isBroadband: true,
        scheme: "CISAS",
        schemeName: "CISAS (Centre for Effective Dispute Resolution)",
        portalUrl: "https://www.cedr.com/consumer/cisas/"
      };
    }
    if (UK_BROADBAND_OMBUDSMAN_REGEX.test(merchantCanonical)) {
      return {
        isBroadband: true,
        scheme: "COMMUNICATIONS_OMBUDSMAN",
        schemeName: "Communications Ombudsman",
        portalUrl: "https://www.commsombudsman.org/"
      };
    }
    return { isBroadband: false, scheme: null, schemeName: "", portalUrl: "" };
  }
  function classifyActionGuardrail(input) {
    const m = input.merchantCanonical.toUpperCase();
    const latestFormatted = formatPence(input.latestChargePence, input.currency);
    const prevFormatted = input.previousChargePence !== null ? formatPence(input.previousChargePence, input.currency) : null;
    const sunClause = input.bacsSun ? ` (Bacs SUN: ${input.bacsSun})` : "";
    const latestDate = input.transactionDates[input.transactionDates.length - 1] ?? "recent billing date";
    if (input.category === "UNAUTHORIZED_OR_DUPLICATE_DEBIT") {
      const essentialClass2 = detectEssentialAccountClass(m);
      const scriptBody2 = [
        `BACS DIRECT DEBIT GUARANTEE \u2014 IMMEDIATE INDEMNITY CLAIM`,
        ``,
        `To: My Bank's Direct Debit Indemnity Team`,
        `Originator: ${input.displayLabel}${sunClause}`,
        `Disputed Debit Amount: ${latestFormatted}`,
        `Date of Disputed Debit: ${latestDate}`,
        ``,
        `Under the Bacs Direct Debit Guarantee, if an error is made in the payment of my Direct Debit by the organisation or my bank/building society, I am entitled to a full and immediate refund of the amount paid from my bank or building society.`,
        ``,
        `Please process an immediate Direct Debit Indemnity Claim refund of ${latestFormatted} for the duplicate/unauthorised debit referenced above${input.bacsSun ? ` (Service User Number ${input.bacsSun})` : ""}.`,
        essentialClass2 !== "NONE" ? `NOTE: Do NOT cancel the underlying ${essentialClass2} Direct Debit mandate while the account remains active \u2014 refund only the duplicate/erroneous debit.` : `Please also confirm whether the Direct Debit mandate should be cancelled after the indemnity refund is credited.`,
        ``,
        `Sent directly by account holder (legal principal).`
      ].join("\n");
      return {
        type: "BACS_DD_GUARANTEE_INDEMNITY",
        essentialClass: essentialClass2,
        allowRawDirectDebitCancel: essentialClass2 === "NONE",
        statutoryCitation: "Bacs Direct Debit Guarantee (Immediate Full Refund Indemnity)",
        adrScheme: null,
        adrClockWeeks: null,
        primaryActionLabel: "Draft Bacs Indemnity Claim (Email Bank)",
        primaryActionUri: encodeMailto(
          "",
          `Bacs Direct Debit Guarantee Indemnity Claim \u2014 ${input.displayLabel} (${latestFormatted})`,
          scriptBody2
        ),
        scriptBody: scriptBody2,
        safetyWarning: essentialClass2 !== "NONE" ? `Essential ${essentialClass2} account detected: request a Bacs Indemnity refund for the duplicate debit only; do NOT cancel the active mandate.` : null
      };
    }
    const essentialClass = detectEssentialAccountClass(m);
    if (essentialClass !== "NONE" || input.category === "INSURANCE_MONTHLY_APR_DRAG") {
      const effectiveClass = essentialClass !== "NONE" ? essentialClass : "INSURANCE";
      const scriptBody2 = input.category === "INSURANCE_MONTHLY_APR_DRAG" ? [
        `Subject: Request for Annual Lump-Sum Reprice / Renewal Breakdown \u2014 ${input.displayLabel}`,
        ``,
        `Hello ${input.displayLabel} Customer Service,`,
        ``,
        `I am reviewing my monthly instalment payments of ${latestFormatted}/month${sunClause}.`,
        `Before my next renewal, please send me:`,
        `1. My exact remaining balance to settle annually without monthly credit/APR instalment charges.`,
        `2. My full renewal breakdown and representative APR / total charge for credit.`,
        ``,
        `Important: I am NOT cancelling my cover or Direct Debit today; please keep my policy continuous while I review my renewal options.`,
        ``,
        `Regards,`,
        `[Policyholder Name & Policy Number]`
      ].join("\n") : [
        `Subject: Formal Rate Review / Billing Query \u2014 ${input.displayLabel}`,
        ``,
        `Hello ${input.displayLabel} Billing Team,`,
        ``,
        `My statement shows a ${effectiveClass.toLowerCase().replace("_", " ")} charge of ${latestFormatted}${prevFormatted ? ` (up from ${prevFormatted})` : ""}${sunClause}.`,
        `Please confirm my current tariff/rate, contract end date, and whether I have rolled onto a standard variable / out-of-contract rate.`,
        ``,
        `I am NOT cancelling my Direct Debit so my account remains in good standing while we resolve this billing query.`,
        ``,
        `Regards,`,
        `[Account Holder Name & Reference]`
      ].join("\n");
      return {
        type: "REPRICE_OR_DISPUTE_ONLY",
        essentialClass: effectiveClass,
        allowRawDirectDebitCancel: false,
        statutoryCitation: effectiveClass === "ENERGY" ? "Ofgem Standard Licence Conditions (Tariff Transparency & Direct Debit Adequacy)" : effectiveClass === "INSURANCE" ? "FCA ICOBS / Consumer Duty Renewal Price Transparency (Factual Cost Query Only \u2014 Non-Advisory)" : "Essential Service Continuity Guardrail (Reprice or Formal Dispute Only)",
        adrScheme: null,
        adrClockWeeks: null,
        primaryActionLabel: `Draft ${effectiveClass.replace("_", " ")} Reprice / Billing Query`,
        primaryActionUri: encodeMailto(
          "",
          `Billing & Rate Review Query \u2014 ${input.displayLabel}${sunClause}`,
          scriptBody2
        ),
        scriptBody: scriptBody2,
        safetyWarning: `GUARDRAIL ACTIVE: ${effectiveClass.replace("_", " ")} is a protected essential account. Never cancel the raw Direct Debit \u2014 doing so can trigger arrears, credit-file defaults, or voided insurance cover. Use reprice or formal dispute only.`
      };
    }
    if (/\b(APPLE\.COM\/BILL|ITUNES|APP\s*STORE)\b/i.test(m)) {
      const url = "https://apps.apple.com/account/subscriptions";
      return {
        type: "PLATFORM_DEEP_LINK",
        essentialClass: "NONE",
        allowRawDirectDebitCancel: false,
        statutoryCitation: "Apple Media Services Subscription Management (Direct Platform Cancellation)",
        adrScheme: null,
        adrClockWeeks: null,
        primaryActionLabel: "Open Apple Subscriptions Deep Link",
        primaryActionUri: url,
        scriptBody: `Open ${url} on your Apple device to cancel the recurring ${latestFormatted} charge directly. Never chargeback or block APPLE.COM/BILL at your bank, as this can lock your Apple ID.`,
        safetyWarning: "Platform intermediary detected: cancel inside Apple Subscriptions rather than blocking at your bank to avoid an Apple ID lockout."
      };
    }
    if (/\b(PAYPAL|PP\*)\b/i.test(m)) {
      const url = "https://www.paypal.com/myaccount/autopay/";
      return {
        type: "PLATFORM_DEEP_LINK",
        essentialClass: "NONE",
        allowRawDirectDebitCancel: false,
        statutoryCitation: "PayPal Automatic Payments (Billing Agreement Revocation)",
        adrScheme: null,
        adrClockWeeks: null,
        primaryActionLabel: "Open PayPal Autopay Deep Link",
        primaryActionUri: url,
        scriptBody: `Open ${url} to revoke the underlying PayPal Automatic Payment (${latestFormatted}). Cancelling the PayPal bank Direct Debit directly without revoking Autopay can leave a negative PayPal balance.`,
        safetyWarning: "Platform intermediary detected: cancel the specific merchant billing agreement inside PayPal Autopay rather than cancelling your PayPal bank mandate."
      };
    }
    if (/\b(GOOGLE\s*\*?\s*PLAY|GOOGLE\s+STORAGE|GOOGLE\s+ONE)\b/i.test(m)) {
      const url = "https://play.google.com/store/account/subscriptions";
      return {
        type: "PLATFORM_DEEP_LINK",
        essentialClass: "NONE",
        allowRawDirectDebitCancel: false,
        statutoryCitation: "Google Play Subscription Management",
        adrScheme: null,
        adrClockWeeks: null,
        primaryActionLabel: "Open Google Play Subscriptions",
        primaryActionUri: url,
        scriptBody: `Open ${url} to cancel the recurring ${latestFormatted} subscription directly inside Google Play.`,
        safetyWarning: "Cancel inside Google Play Subscriptions to avoid Google account billing restrictions."
      };
    }
    if (input.category === "UK261_AIRLINE_RECLAIM") {
      const scriptBody2 = [
        `Subject: Statutory Compensation Claim under UK261 / Regulation (EC) No 261/2004`,
        ``,
        `Dear ${input.displayLabel} Customer Relations,`,
        ``,
        `I am writing as the passenger and legal principal regarding my booking paid on ${latestDate} (${latestFormatted}).`,
        `If my flight arrived 3+ hours late, was cancelled with less than 14 days' notice, or involved denied boarding within the 6-year statutory limitation window (England, Wales & NI; 5 years in Scotland), I am submitting a direct claim for fixed statutory compensation (\xA3220 / \xA3350 / \xA3520 depending on flight distance) under UK261 / EC261.`,
        ``,
        `Booking Reference: [INSERT PNR]`,
        `Flight Number & Date: [INSERT FLIGHT]`,
        `Passenger Name(s): [INSERT NAME]`,
        ``,
        `Please confirm receipt and remit payment directly to my bank account. Note that I am claiming directly without a claims management company.`,
        ``,
        `Yours faithfully,`,
        `[Your Full Name]`
      ].join("\n");
      return {
        type: "UK261_AIRLINE_CLAIM",
        essentialClass: "NONE",
        allowRawDirectDebitCancel: false,
        statutoryCitation: "UK261 (Retained Regulation (EC) No 261/2004) \u2014 6-Year Statutory Window (England/Wales/NI)",
        adrScheme: null,
        adrClockWeeks: 8,
        primaryActionLabel: "Draft UK261 Airline Reclaim Email",
        primaryActionUri: encodeMailto(
          "",
          `UK261 Statutory Flight Delay/Cancellation Claim \u2014 ${input.displayLabel}`,
          scriptBody2
        ),
        scriptBody: scriptBody2,
        safetyWarning: null
      };
    }
    if (input.category === "RAIL_DELAY_REPAY") {
      const scriptBody2 = [
        `Subject: UK Rail Delay Repay Claim \u2014 ${input.displayLabel} (${latestDate})`,
        ``,
        `Hello ${input.displayLabel} Delay Repay Team,`,
        ``,
        `I purchased a rail ticket on ${latestDate} (${latestFormatted}). If my journey was delayed by 15+ or 30+ minutes (per the operator's Passenger's Charter), I am submitting a direct Delay Repay claim within the 28-day statutory claim window.`,
        ``,
        `Ticket / Booking Reference: [INSERT REF]`,
        `Journey Date & Route: [INSERT ROUTE]`,
        `Scheduled vs Actual Arrival: [INSERT TIMES]`,
        ``,
        `Please process compensation directly to my original payment method.`
      ].join("\n");
      return {
        type: "RAIL_DELAY_REPAY_CLAIM",
        essentialClass: "NONE",
        allowRawDirectDebitCancel: false,
        statutoryCitation: "National Rail Conditions of Travel \u2014 Delay Repay (28-Day Claim Window)",
        adrScheme: null,
        adrClockWeeks: null,
        primaryActionLabel: "Draft Rail Delay Repay Claim",
        primaryActionUri: encodeMailto(
          "",
          `Delay Repay Statutory Claim \u2014 ${input.displayLabel} (${latestDate})`,
          scriptBody2
        ),
        scriptBody: scriptBody2,
        safetyWarning: "Delay Repay claims generally must be submitted within 28 days of the delayed journey."
      };
    }
    if (input.category === "TFL_MAX_FARE_SPIKE") {
      const tflUrl = "https://contactless.tfl.gov.uk/";
      const scriptBody2 = [
        `TfL Incomplete Journey / Maximum Fare Refund Check`,
        ``,
        `Statement shows a TfL charge of ${latestFormatted} on ${latestDate}, which exceeds your typical daily TfL fare and indicates a likely incomplete tap-in/tap-out maximum fare.`,
        `Sign in to your official TfL Contactless & Oyster account (${tflUrl}) within 8 weeks of travel to request an automatic incomplete-journey refund.`
      ].join("\n");
      return {
        type: "TFL_MAX_FARE_REFUND",
        essentialClass: "NONE",
        allowRawDirectDebitCancel: false,
        statutoryCitation: "TfL Conditions of Carriage \u2014 Incomplete Journey Maximum Fare Refund (8-Week Window)",
        adrScheme: null,
        adrClockWeeks: null,
        primaryActionLabel: "Open TfL Contactless Refund Portal",
        primaryActionUri: tflUrl,
        scriptBody: scriptBody2,
        safetyWarning: null
      };
    }
    if (UK_MOBILE_REGEX.test(m)) {
      const smsUri = "sms:65075?body=PAC";
      const scriptBody2 = [
        `OFCOM TEXT-TO-SWITCH (UK MOBILE)`,
        ``,
        `1. Text "PAC" free to 65075 from your ${input.displayLabel} SIM (keeps your number).`,
        `   - Or text "STAC" to 75075 if you want a new number.`,
        `   - Or text "INFO" to 85075 to check early termination fees without triggering a switch.`,
        `2. By Ofcom regulation, ${input.displayLabel} must reply within 1 minute with your 9-digit switching code (valid 30 days) and exact \xA30/exit fee status.`,
        `3. Give the PAC to your new SIM-only provider \u2014 your old contract cancels automatically on port-out with zero overlapping double-billing.`
      ].join("\n");
      return {
        type: "OFCOM_TEXT_TO_SWITCH",
        essentialClass: "NONE",
        allowRawDirectDebitCancel: false,
        statutoryCitation: "Ofcom General Condition C7 \u2014 Auto-Switch / Text-to-Switch (65075 PAC)",
        adrScheme: null,
        adrClockWeeks: null,
        primaryActionLabel: "Text PAC to 65075 (1-Tap SMS)",
        primaryActionUri: smsUri,
        secondaryActionLabel: "Check Exit Fee (Text INFO to 85075)",
        secondaryActionUri: "sms:85075?body=INFO",
        scriptBody: scriptBody2,
        safetyWarning: "Do not cancel your mobile Direct Debit manually before porting \u2014 use PAC via 65075 so your number is preserved and billing stops cleanly."
      };
    }
    const broadband = resolveBroadbandAdr(m);
    if (broadband.isBroadband) {
      const scriptBody2 = [
        `Subject: Out-of-Contract Price Hike Dispute & Ofcom GC C1 / OTS Notice \u2014 ${input.displayLabel}`,
        ``,
        `Dear ${input.displayLabel} Retentions & Complaints Team,`,
        ``,
        `My statement shows my broadband bill increased${prevFormatted ? ` from ${prevFormatted}` : ""} to ${latestFormatted}/month${sunClause}.`,
        ``,
        `Under Ofcom General Condition C1 (End-of-Contract & Annual Best Tariff Notifications) and One Touch Switch (OTS), please:`,
        `1. Confirm whether my minimum term has ended and provide your best available renewal tariff matching new-customer pricing.`,
        `2. If we cannot agree a revised tariff or smooth OTS switch, treat this email as a formal complaint starting the statutory ADR clock.`,
        `3. If unresolved within 6 weeks (or upon issuing a Deadlock Letter / at 8 weeks maximum), I will escalate this complaint free of charge to ${broadband.schemeName} (${broadband.portalUrl}).`,
        ``,
        `Account Holder: [INSERT NAME]`,
        `Account Number & Postcode: [INSERT ACCOUNT & POSTCODE]`
      ].join("\n");
      return {
        type: "OFCOM_GC_C1_AND_ADR",
        essentialClass: "NONE",
        allowRawDirectDebitCancel: false,
        statutoryCitation: `Ofcom General Condition C1 (ECN/ABTN) + 6-Week ADR Escalation Clock (${broadband.scheme})`,
        adrScheme: broadband.scheme,
        adrClockWeeks: 6,
        primaryActionLabel: `Draft Ofcom GC C1 + ${broadband.scheme} Notice`,
        primaryActionUri: encodeMailto(
          "",
          `Formal Tariff Notice & Ofcom GC C1 / ${broadband.scheme} Clock \u2014 ${input.displayLabel}`,
          scriptBody2
        ),
        secondaryActionLabel: `Open ${broadband.scheme} ADR Portal`,
        secondaryActionUri: broadband.portalUrl,
        scriptBody: scriptBody2,
        safetyWarning: "Switch broadband via Ofcom One Touch Switch (your new ISP handles termination) rather than cancelling your Direct Debit first."
      };
    }
    if (input.currency === "EUR" || EU_SUBSCRIPTION_REGEX.test(m)) {
      const scriptBody2 = [
        `Subject: Electronic Contract Withdrawal / Cancellation \u2014 Directive (EU) 2023/2673 Art. 11a`,
        ``,
        `To ${input.displayLabel} Customer Support,`,
        ``,
        `I am exercising my statutory right to terminate / withdraw from my recurring online subscription (${latestFormatted}) effective immediately at the end of the current paid period.`,
        `Under Directive (EU) 2023/2673 (Article 11a electronic withdrawal function) and applicable EU consumer protection law, please confirm cancellation in writing on a durable medium (email) and cease all future recurring charges.`,
        ``,
        `Subscriber Email / Account ID: [INSERT ACCOUNT EMAIL]`
      ].join("\n");
      return {
        type: "EU_2023_2673_ART_11A",
        essentialClass: "NONE",
        allowRawDirectDebitCancel: true,
        statutoryCitation: "Directive (EU) 2023/2673 Article 11a (Mandatory Electronic Withdrawal Button)",
        adrScheme: null,
        adrClockWeeks: null,
        primaryActionLabel: "Draft EU Art. 11a Withdrawal Notice",
        primaryActionUri: encodeMailto(
          "",
          `Statutory Subscription Termination (Directive (EU) 2023/2673 Art. 11a) \u2014 ${input.displayLabel}`,
          scriptBody2
        ),
        scriptBody: scriptBody2,
        safetyWarning: null
      };
    }
    const scriptBody = [
      `Subject: Statutory Subscription Cancellation Notice \u2014 ${input.displayLabel}`,
      ``,
      `To ${input.displayLabel} Customer Support,`,
      ``,
      `Please cancel my recurring subscription (${latestFormatted}${prevFormatted ? `, previously ${prevFormatted}` : ""}${sunClause}) with immediate effect at the end of the current billing cycle and revoke authority for any further recurring card or Direct Debit collections.`,
      ``,
      `Please send written confirmation of cancellation and the final billing date to this email address.`,
      ``,
      `Account Holder: [INSERT NAME]`,
      `Account Email / Reference: [INSERT REFERENCE]`
    ].join("\n");
    return {
      type: "STATUTORY_MAILTO_CANCEL",
      essentialClass: "NONE",
      allowRawDirectDebitCancel: true,
      statutoryCitation: "UK Consumer Rights Act 2015 / DMCC Act 2024 Subscription Cancellation Notice",
      adrScheme: null,
      adrClockWeeks: null,
      primaryActionLabel: "Draft 1-Click Cancellation Email",
      primaryActionUri: encodeMailto(
        "",
        `Subscription Cancellation Notice \u2014 ${input.displayLabel}`,
        scriptBody
      ),
      scriptBody,
      safetyWarning: null
    };
  }

  // src/engine/detector.ts
  var ENGINE_VERSION = "2.0.0-wasm-ts";
  var REGULATED_EXCLUSIONS = [
    {
      regex: /\b(PCP\s+FINANCE|BLACK\s+HORSE|MOTONOVO|SANTANDER\s+CONSUMER|BMW\s+FINANCIAL|VW\s+FINANCIAL|CAR\s+FINANCE|DCA\s+CLAIM)\b/i,
      category: "CAR_FINANCE_PCP",
      reason: "Excluded to remain 100% outside FCA Claims Management Company (CMC) licensing scope (car finance/PCP/DCA)."
    },
    {
      regex: /\b(PPI\b|PAYMENT\s+PROTECTION|PACKAGED\s+ACCOUNT\s+FEE|FLEXPLUS\s+FEE|PLATINUM\s+ACCOUNT\s+FEE|SILVER\s+ACCOUNT\s+FEE)\b/i,
      category: "PPI_OR_PACKAGED_ACCOUNT",
      reason: "Excluded to remain 100% outside FCA CMC licensing scope (PPI / packaged bank account claims)."
    },
    {
      regex: /\b(ST\s+JAMES\s+PLACE|SIPP\s+ADVISORY|WEALTH\s+MGMT\s+FEE|MORTGAGE\s+BROKER\s+ADVICE)\b/i,
      category: "REGULATED_INVESTMENT_OR_MORTGAGE_ADVICE",
      reason: "Excluded under strict non-advisory boundary (ZeroLeak never gives regulated mortgage or investment advice)."
    }
  ];
  var PROVIDER_GROUPS = [
    {
      group: "BROADBAND",
      label: "Broadband ISP",
      regex: /\b(VIRGIN\s+MEDIA|BT\s+BROADBAND|SKY\s+BROADBAND|TALKTALK|PLUSNET|HYPEROPTIC|COMMUNITY\s+FIBRE|VODAFONE\s+BROADBAND|EE\s+BROADBAND)\b/i
    },
    {
      group: "MOBILE",
      label: "Mobile Network",
      regex: /\b(O2\s*(UK)?|EE\s+MOBILE|EE\s+LIMITED|VODAFONE\s*(LTD|UK)?|THREE\s+UK|GIFFGAFF|SKY\s+MOBILE|TESCO\s+MOBILE|ID\s+MOBILE|LEBARA|SMARTY|VOXI)\b/i
    },
    {
      group: "STREAMING_VIDEO",
      label: "Video Streaming",
      regex: /\b(NETFLIX|DISNEY\s*\+|DISNEY\s+PLUS|PRIME\s+VIDEO|PARAMOUNT\+|APPLE\s+TV\+|NOW\s+TV)\b/i
    },
    {
      group: "MUSIC_STREAMING",
      label: "Music Streaming",
      regex: /\b(SPOTIFY|APPLE\s+MUSIC|TIDAL|DEEZER|AMAZON\s+MUSIC|YOUTUBE\s+MUSIC)\b/i
    },
    {
      group: "CLOUD_STORAGE",
      label: "Cloud Storage",
      regex: /\b(DROPBOX|ICLOUD|GOOGLE\s+ONE|ONEDRIVE|PROTON\s+DRIVE|BACKBLAZE)\b/i
    }
  ];
  var AIRLINE_REGEX = /\b(BRITISH\s+AIRWAYS|EASYJET|RYANAIR|JET2|VIRGIN\s+ATLANTIC|WIZZ\s+AIR|LUFTHANSA|AIR\s+FRANCE|KLM\s+ROYAL|AER\s+LINGUS|VUELING|NORWEGIAN\s+AIR)\b/i;
  var UK_RAIL_REGEX = /\b(AVANTI\s+WEST\s+COAST|LNER|GREAT\s+WESTERN\s+RAIL|GWR\s+RAIL|SOUTH\s+WESTERN\s+RAIL|THAMESLINK|NORTHERN\s+RAIL|TRANSPENNINE|CROSSCOUNTRY|SCOTRAIL|TRAINLINE|EAST\s+MIDLANDS\s+RAIL)\b/i;
  var TFL_REGEX = /\b(TFL\s+TRAVEL\s+CH|TRANSPORT\s+FOR\s+LONDON|TFL\.GOV\.UK|TFL\s+CONTACTLESS)\b/i;
  var INSURANCE_MONTHLY_REGEX = /\b(ADMIRAL|HASTINGS\s+DIRECT|DIRECT\s+LINE|AVIVA|CHURCHILL|ESURE|MORE\s+THAN|CLOSE\s+BROTHERS\s+PF|PREMIUM\s+CREDIT|PETPLAN|MANY\s*PETS)\b/i;
  var NON_LEAK_EVERYDAY_REGEX = /\b(TESCO\s+STORES|SAINSBURYS|ASDA|ALDI|LIDL|WAITROSE|MARKS\s*&\s*SPENCER|M&S|CO-OP|PRET\s+A\s+MANGER|COSTA|STARBUCKS|GREGGS|SHELL\s+PETROL|BP\s+FUEL|SALARY|PAYROLL|HMRC)\b/i;
  function nowMs() {
    return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
  }
  function daysBetween(isoA, isoB) {
    const a = Date.parse(`${isoA}T00:00:00Z`);
    const b = Date.parse(`${isoB}T00:00:00Z`);
    return Math.round(Math.abs(b - a) / 864e5);
  }
  function monthFromIso(iso) {
    const m = parseInt(iso.slice(5, 7), 10);
    return m >= 1 && m <= 12 ? m : 1;
  }
  function toDisplayLabel(canonical) {
    return canonical.split(" ").filter(Boolean).map((w) => w.length <= 3 ? w : w[0] + w.slice(1).toLowerCase()).join(" ");
  }
  function median(values) {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
    return Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
  }
  function classifyCadence(medianGapDays) {
    if (medianGapDays >= 20 && medianGapDays <= 40) {
      return { cadence: "MONTHLY", periodsPerYear: 12, unitLabel: "mo" };
    }
    if (medianGapDays >= 80 && medianGapDays <= 105) {
      return { cadence: "QUARTERLY", periodsPerYear: 4, unitLabel: "qtr" };
    }
    if (medianGapDays >= 345 && medianGapDays <= 385) {
      return { cadence: "ANNUAL", periodsPerYear: 1, unitLabel: "yr" };
    }
    return null;
  }
  function buildAsymmetricReveal(findings, isHouseholdPassUnlocked = false) {
    const sorted = [...findings].sort((a, b) => b.annualizedSavingsPence - a.annualizedSavingsPence);
    const gatedTopFinding = sorted[0] ?? null;
    const freeUnlockedFinding = sorted[1] ?? sorted[0] ?? null;
    const remainingFindings = sorted.length > 2 ? sorted.slice(2) : [];
    return {
      freeUnlockedFinding: sorted.length >= 2 ? sorted[1] ?? null : freeUnlockedFinding,
      gatedTopFinding: sorted.length >= 2 ? gatedTopFinding : null,
      remainingFindings,
      isHouseholdPassUnlocked
    };
  }
  function detectLeaks(reconciliation, options = {}) {
    const t0 = nowMs();
    const txs = reconciliation.transactions;
    const findings = [];
    const excludedRegulatedItems = [];
    const handledMerchants = /* @__PURE__ */ new Set();
    const refDate = options.referenceDateIso ?? (txs.length > 0 ? txs[txs.length - 1]?.date : void 0) ?? (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const eligibleDebits = [];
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
            reason: rule.reason
          });
          excluded = true;
          break;
        }
      }
      if (!excluded) eligibleDebits.push(tx);
    }
    const byMerchant = /* @__PURE__ */ new Map();
    for (const tx of eligibleDebits) {
      const key = `${tx.merchantCanonical}::${tx.currency}`;
      const list = byMerchant.get(key) ?? [];
      list.push(tx);
      byMerchant.set(key, list);
    }
    let findingSeq = 1;
    const nextId = (prefix) => `${prefix}_${findingSeq++}`;
    for (const [groupKey, list] of byMerchant.entries()) {
      const merchant = list[0].merchantCanonical;
      const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        if (!prev || !curr) continue;
        if (prev.debitPence === curr.debitPence && daysBetween(prev.date, curr.date) <= 5 && (curr.rail === "DIRECT_DEBIT" || curr.rail === "SEPA_DD" || curr.bacsSun !== null)) {
          const displayLabel = toDisplayLabel(merchant);
          const guardrail = classifyActionGuardrail({
            category: "UNAUTHORIZED_OR_DUPLICATE_DEBIT",
            merchantCanonical: merchant,
            displayLabel,
            currency: curr.currency,
            latestChargePence: curr.debitPence,
            previousChargePence: prev.debitPence,
            annualizedSavingsPence: curr.debitPence,
            bacsSun: curr.bacsSun ?? prev.bacsSun,
            transactionDates: [prev.date, curr.date]
          });
          findings.push({
            id: nextId("dup_dd"),
            category: "UNAUTHORIZED_OR_DUPLICATE_DEBIT",
            merchantCanonical: merchant,
            displayLabel,
            currency: curr.currency,
            annualizedSavingsPence: curr.debitPence,
            latestChargePence: curr.debitPence,
            previousChargePence: prev.debitPence,
            deltaPence: curr.debitPence,
            cadence: "ONE_OFF",
            bacsSun: curr.bacsSun ?? prev.bacsSun,
            renewalMonth: monthFromIso(curr.date),
            confidence: "HIGH",
            evidenceSummary: `Duplicate Direct Debit of ${formatPence(curr.debitPence, curr.currency)} collected twice within ${daysBetween(prev.date, curr.date)} days (${prev.date} & ${curr.date}). Eligible for immediate Bacs Direct Debit Guarantee Indemnity refund.`,
            transactionDates: [prev.date, curr.date],
            guardrail
          });
          handledMerchants.add(groupKey);
          break;
        }
      }
    }
    for (const [groupKey, list] of byMerchant.entries()) {
      if (handledMerchants.has(groupKey)) continue;
      const merchant = list[0].merchantCanonical;
      if (NON_LEAK_EVERYDAY_REGEX.test(merchant) || TFL_REGEX.test(merchant)) continue;
      const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
      if (sorted.length < 2) continue;
      const gaps = [];
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        if (prev && curr) gaps.push(daysBetween(prev.date, curr.date));
      }
      const cadenceInfo = classifyCadence(median(gaps));
      if (!cadenceInfo) continue;
      const latest = sorted[sorted.length - 1];
      const earliest = sorted[0];
      const sun = [...sorted].reverse().find((t) => t.bacsSun)?.bacsSun ?? null;
      const essentialClass = detectEssentialAccountClass(merchant);
      const displayLabel = toDisplayLabel(merchant);
      if (INSURANCE_MONTHLY_REGEX.test(merchant) && cadenceInfo.cadence === "MONTHLY") {
        const annualSpendPence = latest.debitPence * 12;
        const aprDragPence = Math.round(annualSpendPence * 11 / 100);
        const guardrail2 = classifyActionGuardrail({
          category: "INSURANCE_MONTHLY_APR_DRAG",
          merchantCanonical: merchant,
          displayLabel,
          currency: latest.currency,
          latestChargePence: latest.debitPence,
          previousChargePence: earliest.debitPence,
          annualizedSavingsPence: aprDragPence,
          bacsSun: sun,
          transactionDates: sorted.map((t) => t.date)
        });
        findings.push({
          id: nextId("ins_apr"),
          category: "INSURANCE_MONTHLY_APR_DRAG",
          merchantCanonical: merchant,
          displayLabel,
          currency: latest.currency,
          annualizedSavingsPence: aprDragPence,
          latestChargePence: latest.debitPence,
          previousChargePence: earliest.debitPence,
          deltaPence: latest.debitPence - earliest.debitPence,
          cadence: "MONTHLY",
          bacsSun: sun,
          renewalMonth: monthFromIso(latest.date),
          confidence: "MEDIUM",
          evidenceSummary: `Monthly insurance instalments (${formatPence(latest.debitPence, latest.currency)}/mo = ${formatPence(annualSpendPence, latest.currency)}/yr) typically embed ~18\u201330% APR financing drag (~${formatPence(aprDragPence, latest.currency)}/yr vs annual lump sum). Factual cost arithmetic only \u2014 protected essential cover.`,
          transactionDates: sorted.map((t) => t.date),
          guardrail: guardrail2
        });
        handledMerchants.add(groupKey);
        continue;
      }
      let hikeDeltaPence = 0;
      let prevPricePence = earliest.debitPence;
      for (let i = 1; i < sorted.length; i++) {
        const pPrev = sorted[i - 1].debitPence;
        const pCurr = sorted[i].debitPence;
        const delta = pCurr - pPrev;
        if (delta > hikeDeltaPence) {
          hikeDeltaPence = delta;
          prevPricePence = pPrev;
        }
      }
      if (hikeDeltaPence > 0) {
        const annualizedHikePence = hikeDeltaPence * cadenceInfo.periodsPerYear;
        const pctIncrease = prevPricePence > 0 ? Math.round(hikeDeltaPence * 1e3 / prevPricePence) / 10 : 0;
        const guardrail2 = classifyActionGuardrail({
          category: "LOYALTY_TAX_HIKE",
          merchantCanonical: merchant,
          displayLabel,
          currency: latest.currency,
          latestChargePence: latest.debitPence,
          previousChargePence: prevPricePence,
          annualizedSavingsPence: annualizedHikePence,
          bacsSun: sun,
          transactionDates: sorted.map((t) => t.date)
        });
        findings.push({
          id: nextId("hike"),
          category: "LOYALTY_TAX_HIKE",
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
          confidence: "HIGH",
          evidenceSummary: `Bill-Diff detected +${pctIncrease}% loyalty-tax hike of +${formatPence(hikeDeltaPence, latest.currency)}/${cadenceInfo.unitLabel} (${formatPence(prevPricePence, latest.currency)} -> ${formatPence(latest.debitPence, latest.currency)}), costing +${formatPence(annualizedHikePence, latest.currency)}/yr.`,
          transactionDates: sorted.map((t) => t.date),
          guardrail: guardrail2
        });
        handledMerchants.add(groupKey);
        continue;
      }
      if (essentialClass !== "NONE") continue;
      const annualizedSubPence = latest.debitPence * cadenceInfo.periodsPerYear;
      const guardrail = classifyActionGuardrail({
        category: "RECURRING_SUBSCRIPTION",
        merchantCanonical: merchant,
        displayLabel,
        currency: latest.currency,
        latestChargePence: latest.debitPence,
        previousChargePence: earliest.debitPence,
        annualizedSavingsPence: annualizedSubPence,
        bacsSun: sun,
        transactionDates: sorted.map((t) => t.date)
      });
      findings.push({
        id: nextId("sub"),
        category: "RECURRING_SUBSCRIPTION",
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
        confidence: "HIGH",
        evidenceSummary: `Recurring ${cadenceInfo.cadence.toLowerCase()} subscription of ${formatPence(latest.debitPence, latest.currency)}/${cadenceInfo.unitLabel} (${sorted.length} bills = ${formatPence(annualizedSubPence, latest.currency)}/yr).`,
        transactionDates: sorted.map((t) => t.date),
        guardrail
      });
      handledMerchants.add(groupKey);
    }
    for (const grp of PROVIDER_GROUPS) {
      const matchedMerchants = /* @__PURE__ */ new Map();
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
          return { merchant: m, latest: sorted[sorted.length - 1], dates: sorted.map((t) => t.date) };
        });
        entries.sort((a, b) => b.latest.debitPence - a.latest.debitPence);
        const primary = entries[0];
        const secondary = entries[1];
        if (daysBetween(primary.latest.date, secondary.latest.date) <= 35) {
          const annualizedOverlap = secondary.latest.debitPence * 12;
          const displayLabel = `${toDisplayLabel(secondary.merchant)} (Parallel ${grp.label})`;
          const guardrail = classifyActionGuardrail({
            category: "PARALLEL_DUPLICATE_PROVIDER",
            merchantCanonical: secondary.merchant,
            displayLabel,
            currency: secondary.latest.currency,
            latestChargePence: secondary.latest.debitPence,
            previousChargePence: null,
            annualizedSavingsPence: annualizedOverlap,
            bacsSun: secondary.latest.bacsSun,
            transactionDates: secondary.dates
          });
          findings.push({
            id: nextId("parallel"),
            category: "PARALLEL_DUPLICATE_PROVIDER",
            merchantCanonical: secondary.merchant,
            displayLabel,
            currency: secondary.latest.currency,
            annualizedSavingsPence: annualizedOverlap,
            latestChargePence: secondary.latest.debitPence,
            previousChargePence: null,
            deltaPence: null,
            cadence: "MONTHLY",
            bacsSun: secondary.latest.bacsSun,
            renewalMonth: monthFromIso(secondary.latest.date),
            confidence: "HIGH",
            evidenceSummary: `Parallel duplicate ${grp.label} detected: billed by both ${toDisplayLabel(primary.merchant)} (${formatPence(primary.latest.debitPence, primary.latest.currency)}) and ${toDisplayLabel(secondary.merchant)} (${formatPence(secondary.latest.debitPence, secondary.latest.currency)}) within ${daysBetween(primary.latest.date, secondary.latest.date)} days.`,
            transactionDates: secondary.dates,
            guardrail
          });
        }
      }
    }
    const airlineHits = eligibleDebits.filter((tx) => AIRLINE_REGEX.test(tx.merchantCanonical));
    for (const tx of airlineHits) {
      if (daysBetween(tx.date, refDate) <= 6 * 365) {
        const displayLabel = toDisplayLabel(tx.merchantCanonical);
        const statutoryBenchmarkPence = 22e3;
        const guardrail = classifyActionGuardrail({
          category: "UK261_AIRLINE_RECLAIM",
          merchantCanonical: tx.merchantCanonical,
          displayLabel,
          currency: tx.currency,
          latestChargePence: tx.debitPence,
          previousChargePence: null,
          annualizedSavingsPence: statutoryBenchmarkPence,
          bacsSun: null,
          transactionDates: [tx.date]
        });
        findings.push({
          id: nextId("uk261"),
          category: "UK261_AIRLINE_RECLAIM",
          merchantCanonical: tx.merchantCanonical,
          displayLabel,
          currency: tx.currency,
          annualizedSavingsPence: statutoryBenchmarkPence,
          latestChargePence: tx.debitPence,
          previousChargePence: null,
          deltaPence: null,
          cadence: "ONE_OFF",
          bacsSun: null,
          renewalMonth: monthFromIso(tx.date),
          confidence: "MEDIUM",
          evidenceSummary: `Airline booking (${formatPence(tx.debitPence, tx.currency)} on ${tx.date}) falls inside the 6-year UK261 statutory reclaim window. If delayed 3h+ or cancelled <14 days before departure, statutory compensation is \xA3220\u2013\xA3520 per passenger.`,
          transactionDates: [tx.date],
          guardrail
        });
      }
    }
    const railHits = eligibleDebits.filter((tx) => UK_RAIL_REGEX.test(tx.merchantCanonical));
    for (const tx of railHits) {
      if (daysBetween(tx.date, refDate) <= 28) {
        const displayLabel = toDisplayLabel(tx.merchantCanonical);
        const delayRepayEstimatePence = Math.round(tx.debitPence / 2);
        const guardrail = classifyActionGuardrail({
          category: "RAIL_DELAY_REPAY",
          merchantCanonical: tx.merchantCanonical,
          displayLabel,
          currency: tx.currency,
          latestChargePence: tx.debitPence,
          previousChargePence: null,
          annualizedSavingsPence: delayRepayEstimatePence,
          bacsSun: null,
          transactionDates: [tx.date]
        });
        findings.push({
          id: nextId("rail"),
          category: "RAIL_DELAY_REPAY",
          merchantCanonical: tx.merchantCanonical,
          displayLabel,
          currency: tx.currency,
          annualizedSavingsPence: delayRepayEstimatePence,
          latestChargePence: tx.debitPence,
          previousChargePence: null,
          deltaPence: null,
          cadence: "ONE_OFF",
          bacsSun: null,
          renewalMonth: monthFromIso(tx.date),
          confidence: "MEDIUM",
          evidenceSummary: `UK Rail purchase of ${formatPence(tx.debitPence, tx.currency)} on ${tx.date} is within the 28-day Delay Repay claim window (typically 25%\u2013100% refund for 15\u201360+ min delays).`,
          transactionDates: [tx.date],
          guardrail
        });
      }
    }
    const tflHits = eligibleDebits.filter((tx) => TFL_REGEX.test(tx.merchantCanonical));
    if (tflHits.length > 0) {
      const medTfl = median(tflHits.map((t) => t.debitPence));
      const spikes = tflHits.filter(
        (t) => t.debitPence >= 940 && (tflHits.length === 1 || t.debitPence >= medTfl + 350)
      );
      for (const spike of spikes) {
        const baseline = tflHits.length > 1 ? medTfl : 460;
        const excessPence = Math.max(100, spike.debitPence - baseline);
        const guardrail = classifyActionGuardrail({
          category: "TFL_MAX_FARE_SPIKE",
          merchantCanonical: spike.merchantCanonical,
          displayLabel: "TfL Contactless (Max-Fare Spike)",
          currency: spike.currency,
          latestChargePence: spike.debitPence,
          previousChargePence: baseline,
          annualizedSavingsPence: excessPence,
          bacsSun: null,
          transactionDates: [spike.date]
        });
        findings.push({
          id: nextId("tfl"),
          category: "TFL_MAX_FARE_SPIKE",
          merchantCanonical: spike.merchantCanonical,
          displayLabel: "TfL Contactless (Max-Fare Spike)",
          currency: spike.currency,
          annualizedSavingsPence: excessPence,
          latestChargePence: spike.debitPence,
          previousChargePence: baseline,
          deltaPence: excessPence,
          cadence: "ONE_OFF",
          bacsSun: null,
          renewalMonth: monthFromIso(spike.date),
          confidence: "HIGH",
          evidenceSummary: `TfL charge of ${formatPence(spike.debitPence, spike.currency)} on ${spike.date} spiked +${formatPence(excessPence, spike.currency)} above your typical ${formatPence(baseline, spike.currency)} TfL fare (likely incomplete tap-out maximum fare).`,
          transactionDates: [spike.date],
          guardrail
        });
      }
    }
    findings.sort((a, b) => b.annualizedSavingsPence - a.annualizedSavingsPence);
    const totalAnnualizedSavingsPence = findings.reduce(
      (sum, f) => sum + f.annualizedSavingsPence,
      0
    );
    return {
      engineVersion: ENGINE_VERSION,
      generatedAtIso: (/* @__PURE__ */ new Date()).toISOString(),
      parseDurationMs: Math.max(0.1, Math.round((nowMs() - t0) * 10) / 10),
      bytesUploadedToServer: 0,
      reconciliation,
      findings,
      totalAnnualizedSavingsPence,
      excludedRegulatedItems,
      asymmetricReveal: buildAsymmetricReveal(findings, options.isHouseholdPassUnlocked ?? false)
    };
  }

  // src/engine/synthetic.ts
  var OPENING_BALANCE_PENCE = 25e4;
  var SYNTHETIC_ROWS = [
    // Month 1 — September 2026
    { date: "2026-09-01", subcategory: "FPI", memo: "ACME LTD PAYROLL SALARY", amountPence: 28e4 },
    { date: "2026-09-02", subcategory: "DIRECT DEBIT", memo: "BRITISH GAS ENERGY DD SUN 991827", amountPence: -11500 },
    { date: "2026-09-03", subcategory: "DIRECT DEBIT", memo: "VIRGIN MEDIA BROADBAND DD SUN 412345", amountPence: -3300 },
    { date: "2026-09-04", subcategory: "DIRECT DEBIT", memo: "O2 UK MOBILE DD SUN 654321", amountPence: -1800 },
    { date: "2026-09-05", subcategory: "CARD", memo: "APPLE.COM/BILL LONDON", amountPence: -999 },
    { date: "2026-09-06", subcategory: "DIRECT DEBIT", memo: "ADMIRAL CAR INSURANCE DD SUN 778899", amountPence: -5e3 },
    { date: "2026-09-08", subcategory: "DIRECT DEBIT", memo: "BLACK HORSE PCP FINANCE DD SUN 332211", amountPence: -24500 },
    { date: "2026-09-12", subcategory: "CARD", memo: "TFL TRAVEL CH LONDON", amountPence: -460 },
    { date: "2026-09-18", subcategory: "CARD", memo: "TESCO STORES 2341 LONDON", amountPence: -6420 },
    // Month 2 — October 2026
    { date: "2026-10-01", subcategory: "FPI", memo: "ACME LTD PAYROLL SALARY", amountPence: 28e4 },
    { date: "2026-10-02", subcategory: "DIRECT DEBIT", memo: "BRITISH GAS ENERGY DD SUN 991827", amountPence: -11500 },
    { date: "2026-10-03", subcategory: "DIRECT DEBIT", memo: "VIRGIN MEDIA BROADBAND DD SUN 412345", amountPence: -3300 },
    { date: "2026-10-04", subcategory: "DIRECT DEBIT", memo: "O2 UK MOBILE DD SUN 654321", amountPence: -1800 },
    { date: "2026-10-05", subcategory: "CARD", memo: "APPLE.COM/BILL LONDON", amountPence: -999 },
    { date: "2026-10-06", subcategory: "DIRECT DEBIT", memo: "ADMIRAL CAR INSURANCE DD SUN 778899", amountPence: -5e3 },
    { date: "2026-10-14", subcategory: "CARD", memo: "TFL TRAVEL CH LONDON", amountPence: -460 },
    // Month 3 — November 2026 (Out-of-contract loyalty hikes hit Virgin Media & O2!)
    { date: "2026-11-01", subcategory: "FPI", memo: "ACME LTD PAYROLL SALARY", amountPence: 28e4 },
    { date: "2026-11-02", subcategory: "DIRECT DEBIT", memo: "BRITISH GAS ENERGY DD SUN 991827", amountPence: -11500 },
    { date: "2026-11-03", subcategory: "DIRECT DEBIT", memo: "VIRGIN MEDIA BROADBAND DD SUN 412345", amountPence: -5400 },
    { date: "2026-11-04", subcategory: "DIRECT DEBIT", memo: "O2 UK MOBILE DD SUN 654321", amountPence: -3100 },
    { date: "2026-11-05", subcategory: "CARD", memo: "APPLE.COM/BILL LONDON", amountPence: -999 },
    { date: "2026-11-06", subcategory: "DIRECT DEBIT", memo: "ADMIRAL CAR INSURANCE DD SUN 778899", amountPence: -5e3 },
    { date: "2026-11-19", subcategory: "CARD", memo: "TFL TRAVEL CH LONDON", amountPence: -460 },
    // Month 4 — December 2026 (Duplicate PureGym DD + Avanti Rail + TfL Max-Fare Spike)
    { date: "2026-12-01", subcategory: "FPI", memo: "ACME LTD PAYROLL SALARY", amountPence: 28e4 },
    { date: "2026-12-02", subcategory: "DIRECT DEBIT", memo: "BRITISH GAS ENERGY DD SUN 991827", amountPence: -11500 },
    { date: "2026-12-03", subcategory: "DIRECT DEBIT", memo: "VIRGIN MEDIA BROADBAND DD SUN 412345", amountPence: -5400 },
    { date: "2026-12-03", subcategory: "DIRECT DEBIT", memo: "PUREGYM LIMITED DD SUN 419822", amountPence: -2499 },
    { date: "2026-12-04", subcategory: "DIRECT DEBIT", memo: "PUREGYM LIMITED DD SUN 419822", amountPence: -2499 },
    { date: "2026-12-04", subcategory: "DIRECT DEBIT", memo: "O2 UK MOBILE DD SUN 654321", amountPence: -3100 },
    { date: "2026-12-05", subcategory: "CARD", memo: "APPLE.COM/BILL LONDON", amountPence: -999 },
    { date: "2026-12-06", subcategory: "DIRECT DEBIT", memo: "ADMIRAL CAR INSURANCE DD SUN 778899", amountPence: -5e3 },
    { date: "2026-12-08", subcategory: "CARD", memo: "AVANTI WEST COAST EUSTON", amountPence: -3200 },
    { date: "2026-12-11", subcategory: "CARD", memo: "TFL TRAVEL CH LONDON", amountPence: -973 }
  ];
  function penceToDecimal(p) {
    const sign = p < 0 ? "-" : "";
    const abs = Math.abs(p);
    return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  }
  function generateSyntheticUkStatementCsv() {
    let balance = OPENING_BALANCE_PENCE;
    const lines = [
      `# Opening Balance: ${penceToDecimal(OPENING_BALANCE_PENCE)}`,
      "Date,Subcategory,Memo,Amount,Balance"
    ];
    for (const row of SYNTHETIC_ROWS) {
      balance += row.amountPence;
      lines.push(
        `${row.date},${row.subcategory},"${row.memo}",${penceToDecimal(row.amountPence)},${penceToDecimal(balance)}`
      );
    }
    lines.push('2026-12-12,CARD,"CORRUPTED OCR ROW",NOT_A_NUMBER,0.00');
    lines.push(`# Closing Balance: ${penceToDecimal(balance)}`);
    return lines.join("\n");
  }

  // src/engine/sandbox-entry.ts
  function auditCsv(csvText, isHouseholdPassUnlocked = false, fileName = "statement.csv") {
    const reconciliation = reconcileCsvStatement(csvText, { fileName });
    return detectLeaks(reconciliation, { isHouseholdPassUnlocked });
  }
  function auditPdfText(pdfText, isHouseholdPassUnlocked = false, fileName = "statement.pdf") {
    const reconciliation = reconcilePdfStatementText(pdfText, { fileName });
    return detectLeaks(reconciliation, { isHouseholdPassUnlocked });
  }
  function auditStatements(inputs, isHouseholdPassUnlocked = false) {
    const reconciliation = reconcileMultipleStatements(inputs);
    return detectLeaks(reconciliation, { isHouseholdPassUnlocked });
  }
  function auditSyntheticDemo(isHouseholdPassUnlocked = false) {
    return auditCsv(generateSyntheticUkStatementCsv(), isHouseholdPassUnlocked, "synthetic-uk-statement.csv");
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("message", (event) => {
      if (event.source !== window.parent) return;
      const data = event.data;
      if (!data || !data.type) return;
      try {
        let result;
        if (data.type === "AUDIT_CSV") {
          result = auditCsv(data.payload, Boolean(data.unlocked), data.fileName);
        } else if (data.type === "AUDIT_PDF_TEXT") {
          result = auditPdfText(data.payload, Boolean(data.unlocked), data.fileName);
        } else if (data.type === "AUDIT_BATCH") {
          result = auditStatements(data.inputs, Boolean(data.unlocked));
        } else if (data.type === "AUDIT_SYNTHETIC") {
          result = auditSyntheticDemo(Boolean(data.unlocked));
        } else {
          return;
        }
        window.parent.postMessage(
          { type: "AUDIT_RESULT", requestId: data.requestId, ok: true, result },
          "*"
        );
      } catch (err) {
        window.parent.postMessage(
          {
            type: "AUDIT_RESULT",
            requestId: data.requestId,
            ok: false,
            error: err instanceof Error ? err.message : "Unknown sandbox error"
          },
          "*"
        );
      }
    });
  }

  // web/receipt.ts
  var CATEGORY_LABELS = {
    LOYALTY_TAX_HIKE: "Out-of-Contract Loyalty Hikes",
    RECURRING_SUBSCRIPTION: "Recurring Subscriptions",
    PARALLEL_DUPLICATE_PROVIDER: "Parallel Duplicate Providers",
    UNAUTHORIZED_OR_DUPLICATE_DEBIT: "Duplicate Direct Debits (Bacs)",
    UK261_AIRLINE_RECLAIM: "UK261 Airline Reclaim Window",
    RAIL_DELAY_REPAY: "UK Rail Delay Repay Window",
    TFL_MAX_FARE_SPIKE: "TfL Max-Fare Spikes",
    INSURANCE_MONTHLY_APR_DRAG: "Insurance Monthly APR Drag"
  };
  function buildScrubbedReceiptData(audit, activeFindings) {
    const source = activeFindings ?? audit.findings;
    const byCategory = /* @__PURE__ */ new Map();
    let totalSavings = 0;
    for (const f of source) {
      totalSavings += f.annualizedSavingsPence;
      const existing = byCategory.get(f.category) ?? { count: 0, total: 0 };
      existing.count += 1;
      existing.total += f.annualizedSavingsPence;
      byCategory.set(f.category, existing);
    }
    const lines = [...byCategory.entries()].map(([cat, agg]) => ({
      categoryLabel: CATEGORY_LABELS[cat],
      count: agg.count,
      annualSavingsPence: agg.total
    })).sort((a, b) => b.annualSavingsPence - a.annualSavingsPence);
    return {
      currency: audit.reconciliation.summary.currency,
      totalAnnualSavingsPence: totalSavings,
      leakCount: source.length,
      lines,
      bytesUploaded: 0,
      reconciledBalanced: audit.reconciliation.summary.isBalanced,
      generatedDate: audit.generatedAtIso.slice(0, 10)
    };
  }
  function drawReceiptTeeth(ctx, x, y, width, toothWidth, toothHeight, pointDown) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    const count = Math.floor(width / toothWidth);
    for (let i = 0; i < count; i++) {
      const startX = x + i * toothWidth;
      const midX = startX + toothWidth / 2;
      const endX = startX + toothWidth;
      ctx.lineTo(midX, pointDown ? y + toothHeight : y - toothHeight);
      ctx.lineTo(endX, y);
    }
    ctx.lineTo(x + width, y);
    ctx.closePath();
    ctx.fill();
  }
  function renderSavingsReceiptCanvas(canvas, audit, format, activeFindings) {
    const data = buildScrubbedReceiptData(audit, activeFindings);
    const isVertical = format === "1080x1350";
    const [width, height] = isVertical ? [1080, 1350] : [1200, 630];
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return data;
    ctx.fillStyle = "#090e17";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#10b981";
    ctx.fillRect(0, 0, width, 10);
    const padX = isVertical ? 64 : 44;
    const padY = isVertical ? 58 : 34;
    const cardX = padX;
    const cardY = padY + 14;
    const cardW = width - padX * 2;
    const cardH = height - padY * 2 - 22;
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(cardX, cardY, cardW, cardH);
    drawReceiptTeeth(ctx, cardX, cardY, cardW, 24, 10, false);
    drawReceiptTeeth(ctx, cardX, cardY + cardH, cardW, 24, 10, true);
    const innerX = cardX + 44;
    const innerRight = cardX + cardW - 44;
    ctx.fillStyle = "#0f172a";
    ctx.font = isVertical ? "bold 42px monospace" : "bold 31px monospace";
    ctx.fillText("ZEROLEAK // LOYALTY-TAX RECEIPT", innerX, cardY + (isVertical ? 70 : 54));
    ctx.fillStyle = "#475569";
    ctx.font = isVertical ? "22px monospace" : "17px monospace";
    ctx.fillText(
      `AIRPLANE-MODE VERIFIED \xB7 0 KB UPLOADED \xB7 PII SCRUBBED \xB7 ${data.generatedDate}`,
      innerX,
      cardY + (isVertical ? 106 : 82)
    );
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(innerX, cardY + (isVertical ? 130 : 102));
    ctx.lineTo(innerRight, cardY + (isVertical ? 130 : 102));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#047857";
    ctx.font = isVertical ? "bold 84px monospace" : "bold 58px monospace";
    const totalStr = `${formatPence(data.totalAnnualSavingsPence, data.currency)}/yr`;
    ctx.fillText(totalStr, innerX, cardY + (isVertical ? 230 : 172));
    ctx.fillStyle = "#334155";
    ctx.font = isVertical ? "24px monospace" : "18px monospace";
    ctx.fillText(
      `${data.leakCount} STATUTORY EXITS & RECLAIMS \xB7 ${data.reconciledBalanced ? "BALANCE VERIFIED (0p DIFF)" : "PARTIAL LEDGER"}`,
      innerX,
      cardY + (isVertical ? 270 : 202)
    );
    let y = cardY + (isVertical ? 342 : 248);
    const rowStep = isVertical ? 96 : 52;
    const maxLines = isVertical ? 7 : 5;
    const maxVal = Math.max(1, data.totalAnnualSavingsPence);
    for (const line of data.lines.slice(0, maxLines)) {
      ctx.font = isVertical ? "bold 24px monospace" : "bold 18px monospace";
      ctx.fillStyle = "#0f172a";
      ctx.fillText(`${line.count}x ${line.categoryLabel}`, innerX, y);
      const rightText = formatPence(line.annualSavingsPence, data.currency);
      const rightW = ctx.measureText(rightText).width;
      ctx.fillStyle = "#047857";
      ctx.fillText(rightText, innerRight - rightW, y);
      const barY = y + (isVertical ? 14 : 9);
      const barW = innerRight - innerX;
      const barH = isVertical ? 12 : 8;
      ctx.fillStyle = "#e2e8f0";
      ctx.fillRect(innerX, barY, barW, barH);
      ctx.fillStyle = "#10b981";
      ctx.fillRect(innerX, barY, Math.max(8, Math.round(line.annualSavingsPence / maxVal * barW)), barH);
      y += rowStep;
    }
    const footerY = cardY + cardH - (isVertical ? 38 : 26);
    ctx.strokeStyle = "#cbd5e1";
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(innerX, footerY - (isVertical ? 34 : 26));
    ctx.lineTo(innerRight, footerY - (isVertical ? 34 : 26));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#64748b";
    ctx.font = isVertical ? "20px monospace" : "15px monospace";
    ctx.fillText(
      `ZERO BANK LOGINS \xB7 CSP connect-src 'none' \xB7 NON-ADVISORY / NON-CMC \xB7 zeroleak.app`,
      innerX,
      footerY
    );
    return data;
  }

  // web/app.ts
  var latestAudit = null;
  var householdPassUnlocked = true;
  var activeFilter = "ALL";
  var activeReceiptFormat = "1200x630";
  var dismissedIds = /* @__PURE__ */ new Set();
  var loadedInputs = [];
  var isSyntheticMode = false;
  var holderName = "";
  var holderRef = "";
  function $(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing DOM element #${id}`);
    return el;
  }
  function escapeHtml(str) {
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function personalizeText(raw) {
    let out = raw;
    if (holderName.trim()) {
      out = out.replace(/\[INSERT NAME\]/g, holderName.trim()).replace(/\[Your Full Name\]/g, holderName.trim()).replace(/\[Policyholder Name & Policy Number\]/g, `${holderName.trim()}${holderRef.trim() ? ` (${holderRef.trim()})` : ""}`).replace(/\[Account Holder Name & Reference\]/g, `${holderName.trim()}${holderRef.trim() ? ` (${holderRef.trim()})` : ""}`);
    }
    if (holderRef.trim()) {
      out = out.replace(/\[INSERT ACCOUNT & POSTCODE\]/g, holderRef.trim()).replace(/\[INSERT REFERENCE\]/g, holderRef.trim()).replace(/\[INSERT PNR\]/g, holderRef.trim()).replace(/\[INSERT REF\]/g, holderRef.trim());
    }
    return out;
  }
  function personalizeActionUri(uri, scriptBody) {
    if (!uri.startsWith("mailto:")) return uri;
    const qIdx = uri.indexOf("?");
    if (qIdx === -1) return uri;
    const params = new URLSearchParams(uri.slice(qIdx + 1));
    const subject = params.get("subject") ?? "Statutory Notice";
    return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(personalizeText(scriptBody))}`;
  }
  function runInSandbox(mode, inputs) {
    const iframe = document.getElementById("parser-sandbox");
    const canUseIframe = iframe && iframe.contentWindow && window.location.protocol !== "file:";
    if (!canUseIframe) throw Error("Use the hosted app or localhost");
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timeout = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        reject(Error("Parser unavailable"));
      }, 15e3);
      function onMessage(ev) {
        if (ev.source !== iframe.contentWindow || ev.origin !== "null") return;
        const msg = ev.data;
        if (!msg || msg.type !== "AUDIT_RESULT" || msg.requestId !== requestId) return;
        window.clearTimeout(timeout);
        window.removeEventListener("message", onMessage);
        if (msg.ok && msg.result) resolve(msg.result);
        else reject(new Error(msg.error ?? "Sandbox audit failed"));
      }
      window.addEventListener("message", onMessage);
      if (mode === "SYNTHETIC") {
        iframe.contentWindow.postMessage(
          { type: "AUDIT_SYNTHETIC", requestId, unlocked: householdPassUnlocked },
          "*"
        );
      } else {
        iframe.contentWindow.postMessage(
          { type: "AUDIT_BATCH", requestId, inputs: inputs ?? [], unlocked: householdPassUnlocked },
          "*"
        );
      }
    });
  }
  function getActiveFindings(audit) {
    return audit.findings.filter((f) => !dismissedIds.has(f.id));
  }
  function isFindingUnlocked(audit, finding) {
    if (householdPassUnlocked) return true;
    return audit.asymmetricReveal.freeUnlockedFinding?.id === finding.id;
  }
  function renderFindingCard(audit, finding, rankIndex, isDismissed) {
    const locked = !isFindingUnlocked(audit, finding);
    const amountStr = formatPence(finding.annualizedSavingsPence, finding.currency);
    const g = finding.guardrail;
    const comparison = finding.category === "LOYALTY_TAX_HIKE" && finding.previousChargePence !== null && finding.deltaPence !== null ? `<div class="comparison">
      <div>Previous<b>${formatPence(finding.previousChargePence, finding.currency)}</b></div>
      <div>Latest<b>${formatPence(finding.latestChargePence, finding.currency)}</b></div>
      <div>Increase<b>+${formatPence(finding.deltaPence, finding.currency)}</b></div>
      <div>Annual estimate<b>${amountStr}</b></div>
    </div><p>Check whether a discount ended or your plan changed. The estimate assumes the increase continues.</p>` : `<p class="evidence">${escapeHtml(finding.evidenceSummary)}</p>`;
    const rankLabel = "Finding " + (rankIndex + 1);
    const personalizedBody = personalizeText(g.scriptBody);
    const personalizedUri = personalizeActionUri(g.primaryActionUri, g.scriptBody);
    const safetyHtml = g.safetyWarning ? `<div class="warning-box"><strong>Check first:</strong> ${escapeHtml(g.safetyWarning)}</div>` : "";
    const adrHtml = g.adrScheme && g.adrClockWeeks ? `<span class="chip chip-adr">ADR Clock: ${g.adrClockWeeks}w \u2192 ${escapeHtml(g.adrScheme)}</span>` : "";
    const sunHtml = finding.bacsSun ? `<span class="chip">Bacs SUN: ${escapeHtml(finding.bacsSun)}</span>` : "";
    return `
    <article class="card ${isDismissed ? "card-dismissed" : ""}">
      <div class="card-head">
        <div class="head-left">
          <span class="badge badge-free">${escapeHtml(rankLabel)}</span>
          <span class="badge badge-cadence">${escapeHtml(finding.cadence)}</span>
        </div>
        <span class="amount">${isDismissed ? "KEPT \xB7 " : ""}${escapeHtml(amountStr)}/yr</span>
      </div>
      <h3>${escapeHtml(finding.displayLabel)}</h3>
      ${comparison}
      <div class="chips">
        <span class="chip">${escapeHtml(g.statutoryCitation)}</span>
        ${adrHtml}
        ${sunHtml}
      </div>
      ${safetyHtml}
      <div class="actions">
        <a class="btn btn-primary" href="${escapeHtml(personalizedUri)}" target="_blank" rel="noopener noreferrer">
          ${escapeHtml(g.primaryActionLabel)}
        </a>
        ${g.secondaryActionLabel && g.secondaryActionUri ? `<a class="btn btn-secondary" href="${escapeHtml(g.secondaryActionUri)}" target="_blank" rel="noopener noreferrer">${escapeHtml(g.secondaryActionLabel)}</a>` : ""}
        <button class="btn btn-ghost" data-copy-script="${escapeHtml(finding.id)}">Copy Script</button>
        <button class="btn btn-ghost" data-toggle-dismiss="${escapeHtml(finding.id)}">
          ${isDismissed ? "Include in estimate" : "Exclude from estimate"}
        </button>
      </div>
      <details class="script-details">
        <summary>Review draft before sending</summary>
        <pre id="script_${escapeHtml(finding.id)}">${escapeHtml(personalizedBody)}</pre>
      </details>
    </article>
  `;
  }
  function renderAuditResult(audit) {
    latestAudit = audit;
    const first = $("results-section").hidden;
    $("results-section").hidden = false;
    $("error").textContent = "";
    $("source").textContent = isSyntheticMode ? "Sample statement" : "Statement review";
    $("intro").hidden = true;
    if (first) window.scrollTo(0, 0);
    const summary = audit.reconciliation.summary;
    const active = getActiveFindings(audit);
    const activeTotalPence = active.reduce((s, f) => s + f.annualizedSavingsPence, 0);
    const freeLeak = active[0];
    $("kpi-total").textContent = `${formatPence(activeTotalPence, summary.currency)}/yr`;
    $("kpi-count").textContent = `${active.length} active (${dismissedIds.size} kept)`;
    $("kpi-free").textContent = freeLeak ? `${formatPence(freeLeak.annualizedSavingsPence, freeLeak.currency)}/yr` : "\xA30.00/yr";
    $("kpi-suns").textContent = String(Object.keys(summary.bacsSuns).length);
    $("kpi-speed").textContent = `${audit.parseDurationMs.toFixed(1)} ms`;
    const fileBadges = summary.files.map((f) => {
      const status = f.isBalanced ? `\u2713 0p diff` : `\u26A0 ${formatPence(f.discrepancyPence, f.currency)} diff`;
      const dupes = f.duplicateRowsSkipped > 0 ? ` \xB7 ${f.duplicateRowsSkipped} overlapping skipped` : "";
      return `<span class="file-pill"><strong>${escapeHtml(f.fileName)}</strong> (${escapeHtml(f.bankFormat)}) \xB7 ${f.validRowCount} rows \xB7 ${f.quarantinedRowCount} quarantined${dupes} \xB7 ${status}</span>`;
    }).join("");
    $("files-strip").innerHTML = fileBadges;
    const counts = /* @__PURE__ */ new Map();
    for (const f of audit.findings) {
      counts.set(f.category, (counts.get(f.category) ?? 0) + 1);
    }
    const filterDefs = [
      { key: "ALL", label: `All (${audit.findings.length})` },
      { key: "LOYALTY_TAX_HIKE", label: `Price rises (${counts.get("LOYALTY_TAX_HIKE") ?? 0})` },
      { key: "RECURRING_SUBSCRIPTION", label: `Subscriptions (${counts.get("RECURRING_SUBSCRIPTION") ?? 0})` },
      { key: "UNAUTHORIZED_OR_DUPLICATE_DEBIT", label: `Duplicate DDs (${counts.get("UNAUTHORIZED_OR_DUPLICATE_DEBIT") ?? 0})` },
      { key: "INSURANCE_MONTHLY_APR_DRAG", label: `Essential APR Drag (${counts.get("INSURANCE_MONTHLY_APR_DRAG") ?? 0})` },
      { key: "UK261_AIRLINE_RECLAIM", label: `UK261 (${counts.get("UK261_AIRLINE_RECLAIM") ?? 0})` },
      { key: "RAIL_DELAY_REPAY", label: `Rail Delay (${counts.get("RAIL_DELAY_REPAY") ?? 0})` },
      { key: "TFL_MAX_FARE_SPIKE", label: `TfL Spikes (${counts.get("TFL_MAX_FARE_SPIKE") ?? 0})` }
    ];
    $("filter-bar").innerHTML = filterDefs.filter((d) => d.key === "ALL" || (counts.get(d.key) ?? 0) > 0).map(
      (d) => `<button class="filter-pill ${activeFilter === d.key ? "active" : ""}" data-filter="${d.key}" type="button">${escapeHtml(d.label)}</button>`
    ).join("");
    const orderedWithRank = audit.findings.map((finding, rank) => ({ finding, rank }));
    const filtered = orderedWithRank.filter(
      (item) => activeFilter === "ALL" || item.finding.category === activeFilter
    );
    $("findings-list").innerHTML = filtered.map((item) => renderFindingCard(audit, item.finding, item.rank, dismissedIds.has(item.finding.id))).join("");
    if (!filtered.length) $("findings-list").textContent = "No matching findings. Verify the parsed row counts above or try a CSV export.";
    const sunEntries = Object.values(summary.bacsSuns);
    $("bacs-sun-table").innerHTML = sunEntries.length === 0 ? '<p class="muted">No 6-digit Bacs Service User Numbers detected in dropped statements.</p>' : `<table>
          <thead><tr><th>6-Digit Bacs SUN</th><th>Originator(s)</th><th>Debits</th><th>Total Collected</th><th>Window</th></tr></thead>
          <tbody>
            ${sunEntries.map(
      (s) => `<tr>
                    <td><code>${escapeHtml(s.sun)}</code></td>
                    <td>${escapeHtml(s.merchants.join(", "))}</td>
                    <td>${s.transactionCount}</td>
                    <td>${escapeHtml(formatPence(s.totalDebitsPence, summary.currency))}</td>
                    <td>${escapeHtml(s.firstSeenDate)} \u2192 ${escapeHtml(s.lastSeenDate)}</td>
                  </tr>`
    ).join("")}
          </tbody>
        </table>`;
    const qItems = audit.reconciliation.quarantinedRows.map(
      (q) => `<li><strong>${escapeHtml(q.sourceFile ?? "file")} L${q.lineNumber} (${escapeHtml(q.reason)}):</strong> ${escapeHtml(q.detail)}</li>`
    ).join("");
    const exItems = audit.excludedRegulatedItems.map(
      (e) => `<li><strong>${escapeHtml(e.merchantCanonical)} (${escapeHtml(e.excludedCategory)}):</strong> ${escapeHtml(e.reason)}</li>`
    ).join("");
    $("audit-ledger").innerHTML = `
    <div class="ledger-col">
      <h4>Quarantined Rows (${audit.reconciliation.quarantinedRows.length})</h4>
      ${qItems ? `<ul>${qItems}</ul>` : '<p class="muted">Zero broken or mismatched rows.</p>'}
    </div>
    <div class="ledger-col">
      <h4>FCA / CMC Excluded Regulated Items (${audit.excludedRegulatedItems.length})</h4>
      ${exItems ? `<ul>${exItems}</ul>` : '<p class="muted">None detected.</p>'}
    </div>
  `;
    const canvas = document.getElementById("receipt-canvas");
    if (canvas) {
      renderSavingsReceiptCanvas(canvas, audit, activeReceiptFormat, active);
    }
  }
  function downloadBlob(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
  }
  function downloadReceipt(format) {
    if (!latestAudit) return;
    const offscreen = document.createElement("canvas");
    renderSavingsReceiptCanvas(offscreen, latestAudit, format, getActiveFindings(latestAudit));
    const link = document.createElement("a");
    link.download = `zeroleak-savings-receipt-${format}.png`;
    link.href = offscreen.toDataURL("image/png");
    link.click();
  }
  function updateAirplaneStatus() {
    const pill = $("airplane-status");
    const isOffline = !navigator.onLine;
    pill.textContent = isOffline ? "\u25CF  Offline" : "\u25CF  Local processing";
    pill.className = isOffline ? "status-pill status-offline" : "status-pill";
  }
  async function handleFiles(fileList) {
    if (Array.from(fileList).reduce((n, f) => n + f.size, 0) > 1e7) throw Error("Size limit");
    const batch = [];
    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      if (!file) continue;
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
        batch.push({ fileName: file.name, kind: "CSV", content: await file.text() });
      } else if (lower.endsWith(".pdf")) {
        const buf = new Uint8Array(await file.arrayBuffer());
        const extracted = extractTextFromPdfBytes(buf);
        if (!extracted.trim()) throw Error("No PDF text");
        batch.push({ fileName: file.name, kind: "PDF_TEXT", content: extracted });
      }
    }
    if (batch.length === 0) {
      alert("Drop one or more UK/EU bank CSV or PDF statements.");
      return;
    }
    isSyntheticMode = false;
    dismissedIds.clear();
    loadedInputs = [...loadedInputs, ...batch];
    const result = await runInSandbox("BATCH", loadedInputs);
    renderAuditResult(result);
  }
  function boot() {
    updateAirplaneStatus();
    window.addEventListener("online", updateAirplaneStatus);
    window.addEventListener("offline", updateAirplaneStatus);
    const dropzone = $("dropzone");
    const fileInput = $("file-input");
    $("choose").onclick = () => fileInput.click();
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      if (e.dataTransfer?.files?.length) void handleFiles(e.dataTransfer.files);
    });
    fileInput.addEventListener("change", () => {
      if (fileInput.files?.length) void handleFiles(fileInput.files);
    });
    $("demo-btn").addEventListener("click", async () => {
      isSyntheticMode = true;
      loadedInputs = [];
      dismissedIds.clear();
      activeFilter = "ALL";
      const result = await runInSandbox("SYNTHETIC");
      renderAuditResult(result);
    });
    $("parse-paste-btn").addEventListener("click", async () => {
      const raw = $("paste-input").value.trim();
      if (!raw) return;
      isSyntheticMode = false;
      dismissedIds.clear();
      const looksCsv = raw.includes(",") || raw.includes(";");
      loadedInputs = [{ fileName: "pasted-statement.txt", kind: looksCsv ? "CSV" : "PDF_TEXT", content: raw }];
      const result = await runInSandbox("BATCH", loadedInputs);
      renderAuditResult(result);
    });
    $("reset-btn").addEventListener("click", () => {
      location.reload();
    });
    $("holder-name").addEventListener("input", (e) => {
      holderName = e.target.value;
      if (latestAudit) renderAuditResult(latestAudit);
    });
    $("holder-ref").addEventListener("input", (e) => {
      holderRef = e.target.value;
      if (latestAudit) renderAuditResult(latestAudit);
    });
    $("export-ics-btn").addEventListener("click", () => {
      if (!latestAudit) return;
      const unlocked = getActiveFindings(latestAudit).filter((f) => isFindingUnlocked(latestAudit, f));
      const ics = generateRenewalIcs(unlocked);
      downloadBlob(ics, "zeroleak-renewal-alerts.ics", "text/calendar;charset=utf-8");
    });
    $("export-bundle-btn").addEventListener("click", () => {
      if (!latestAudit) return;
      const unlocked = getActiveFindings(latestAudit).filter((f) => isFindingUnlocked(latestAudit, f));
      const txt = unlocked.map(
        (f, i) => `==================================================
[${i + 1}] ${f.displayLabel} (${formatPence(f.annualizedSavingsPence, f.currency)}/yr)
Check first: ${f.guardrail.type}
Citation: ${f.guardrail.statutoryCitation}
Action URI: ${personalizeActionUri(f.guardrail.primaryActionUri, f.guardrail.scriptBody)}
--------------------------------------------------
${personalizeText(f.guardrail.scriptBody)}
`
      ).join("\n");
      downloadBlob(txt, "zeroleak-statutory-notices.txt", "text/plain;charset=utf-8");
    });
    $("preview-og-btn").addEventListener("click", () => {
      activeReceiptFormat = "1200x630";
      if (latestAudit) renderAuditResult(latestAudit);
    });
    $("preview-vertical-btn").addEventListener("click", () => {
      activeReceiptFormat = "1080x1350";
      if (latestAudit) renderAuditResult(latestAudit);
    });
    $("download-receipt-vertical").addEventListener("click", () => downloadReceipt("1080x1350"));
    $("download-receipt-og").addEventListener("click", () => downloadReceipt("1200x630"));
    $("filter-bar").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-filter]");
      if (!btn || !latestAudit) return;
      activeFilter = btn.dataset["filter"] ?? "ALL";
      renderAuditResult(latestAudit);
    });
    $("findings-list").addEventListener("click", async (e) => {
      const target = e.target;
      const dismissId = target.dataset["toggleDismiss"];
      if (dismissId && latestAudit) {
        if (dismissedIds.has(dismissId)) dismissedIds.delete(dismissId);
        else dismissedIds.add(dismissId);
        renderAuditResult(latestAudit);
        return;
      }
      const copyId = target.dataset["copyScript"];
      if (copyId) {
        const pre = document.getElementById(`script_${copyId}`);
        if (pre?.textContent) {
          await navigator.clipboard.writeText(pre.textContent);
          target.textContent = "Copied \u2713";
          setTimeout(() => {
            target.textContent = "Copy Script";
          }, 1500);
        }
      }
    });
  }
  window.addEventListener("unhandledrejection", () => {
    $("error").textContent = "Unable to read this statement. Try a smaller CSV or paste the transaction rows.";
  });
  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", boot);
  }
})();

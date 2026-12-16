import {
  extractTextFromPdfBytes,
  generateRenewalIcs,
  reconcileCsvStatement,
  reconcileMultipleStatements,
  reconcilePdfStatementText,
} from './reconciler.js';
import { detectLeaks, buildAsymmetricReveal } from './detector.js';
import { generateSyntheticUkStatementCsv } from './synthetic.js';
import { AuditResult, StatementInput } from './types.js';

/**
 * Sandboxed Iframe Entrypoint (`Content-Security-Policy: connect-src 'none'`).
 * Runs 100% offline with zero network capability and communicates solely via postMessage.
 */
export function auditCsv(csvText: string, isHouseholdPassUnlocked = false, fileName = 'statement.csv'): AuditResult {
  const reconciliation = reconcileCsvStatement(csvText, { fileName });
  return detectLeaks(reconciliation, { isHouseholdPassUnlocked });
}

export function auditPdfText(pdfText: string, isHouseholdPassUnlocked = false, fileName = 'statement.pdf'): AuditResult {
  const reconciliation = reconcilePdfStatementText(pdfText, { fileName });
  return detectLeaks(reconciliation, { isHouseholdPassUnlocked });
}

export function auditStatements(inputs: StatementInput[], isHouseholdPassUnlocked = false): AuditResult {
  const reconciliation = reconcileMultipleStatements(inputs);
  return detectLeaks(reconciliation, { isHouseholdPassUnlocked });
}

export function auditSyntheticDemo(isHouseholdPassUnlocked = false): AuditResult {
  return auditCsv(generateSyntheticUkStatementCsv(), isHouseholdPassUnlocked, 'synthetic-uk-statement.csv');
}

export {
  buildAsymmetricReveal,
  extractTextFromPdfBytes,
  generateRenewalIcs,
  generateSyntheticUkStatementCsv,
};

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window.parent) return;
    const data = event.data as
      | { type: 'AUDIT_CSV'; requestId: string; payload: string; fileName?: string; unlocked?: boolean }
      | { type: 'AUDIT_PDF_TEXT'; requestId: string; payload: string; fileName?: string; unlocked?: boolean }
      | { type: 'AUDIT_BATCH'; requestId: string; inputs: StatementInput[]; unlocked?: boolean }
      | { type: 'AUDIT_SYNTHETIC'; requestId: string; unlocked?: boolean }
      | undefined;

    if (!data || !data.type) return;

    try {
      let result: AuditResult;
      if (data.type === 'AUDIT_CSV') {
        result = auditCsv(data.payload, Boolean(data.unlocked), data.fileName);
      } else if (data.type === 'AUDIT_PDF_TEXT') {
        result = auditPdfText(data.payload, Boolean(data.unlocked), data.fileName);
      } else if (data.type === 'AUDIT_BATCH') {
        result = auditStatements(data.inputs, Boolean(data.unlocked));
      } else if (data.type === 'AUDIT_SYNTHETIC') {
        result = auditSyntheticDemo(Boolean(data.unlocked));
      } else {
        return;
      }

      window.parent.postMessage(
        { type: 'AUDIT_RESULT', requestId: data.requestId, ok: true, result },
        '*',
      );
    } catch (err) {
      window.parent.postMessage(
        {
          type: 'AUDIT_RESULT',
          requestId: data.requestId,
          ok: false,
          error: err instanceof Error ? err.message : 'Unknown sandbox error',
        },
        '*',
      );
    }
  });
}

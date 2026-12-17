import { AuditResult, LeakCategory, LeakFinding, StatementInput } from '../src/engine/types.js';
import { formatPence } from '../src/engine/reconciler.js';
import {
  auditStatements,
  auditSyntheticDemo,
  extractTextFromPdfBytes,
  generateRenewalIcs,
} from '../src/engine/sandbox-entry.js';
import { ReceiptFormat, renderSavingsReceiptCanvas } from './receipt.js';

let latestAudit: AuditResult | null = null;
const householdPassUnlocked = true;
let activeFilter: 'ALL' | LeakCategory = 'ALL';
let activeReceiptFormat: ReceiptFormat = '1200x630';
const dismissedIds = new Set<string>();
let loadedInputs: StatementInput[] = [];
let isSyntheticMode = false;

// In-memory only notice personalization (never persisted, never transmitted)
let holderName = '';
let holderRef = '';

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function personalizeText(raw: string): string {
  let out = raw;
  if (holderName.trim()) {
    out = out
      .replace(/\[INSERT NAME\]/g, holderName.trim())
      .replace(/\[Your Full Name\]/g, holderName.trim())
      .replace(/\[Policyholder Name & Policy Number\]/g, `${holderName.trim()}${holderRef.trim() ? ` (${holderRef.trim()})` : ''}`)
      .replace(/\[Account Holder Name & Reference\]/g, `${holderName.trim()}${holderRef.trim() ? ` (${holderRef.trim()})` : ''}`);
  }
  if (holderRef.trim()) {
    out = out
      .replace(/\[INSERT ACCOUNT & POSTCODE\]/g, holderRef.trim())
      .replace(/\[INSERT REFERENCE\]/g, holderRef.trim())
      .replace(/\[INSERT PNR\]/g, holderRef.trim())
      .replace(/\[INSERT REF\]/g, holderRef.trim());
  }
  return out;
}

function personalizeActionUri(uri: string, scriptBody: string): string {
  if (!uri.startsWith('mailto:')) return uri;
  const qIdx = uri.indexOf('?');
  if (qIdx === -1) return uri;
  const params = new URLSearchParams(uri.slice(qIdx + 1));
  const subject = params.get('subject') ?? 'Statutory Notice';
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(personalizeText(scriptBody))}`;
}

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text.trim().toUpperCase());
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

function runInSandbox(
  mode: 'SYNTHETIC' | 'BATCH',
  inputs?: StatementInput[],
): Promise<AuditResult> {
  const iframe = document.getElementById('parser-sandbox') as HTMLIFrameElement | null;
  const canUseIframe =
    iframe && iframe.contentWindow && window.location.protocol !== 'file:';

  if (!canUseIframe) throw Error('Use the hosted app or localhost');
  return new Promise<AuditResult>((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const timeout = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(Error('Parser unavailable'));
    }, 15000);
    function onMessage(ev: MessageEvent) {
      if (ev.source !== iframe!.contentWindow || ev.origin !== "null") return;
      const msg = ev.data as { type?: string; requestId?: string; ok?: boolean; result?: AuditResult; error?: string };
      if (!msg || msg.type !== 'AUDIT_RESULT' || msg.requestId !== requestId) return;
      window.clearTimeout(timeout);
      window.removeEventListener('message', onMessage);
      if (msg.ok && msg.result) resolve(msg.result);
      else reject(new Error(msg.error ?? 'Sandbox audit failed'));
    }

    window.addEventListener('message', onMessage);
    if (mode === 'SYNTHETIC') {
      iframe.contentWindow!.postMessage(
        { type: 'AUDIT_SYNTHETIC', requestId, unlocked: householdPassUnlocked },
        '*',
      );
    } else {
      iframe.contentWindow!.postMessage(
        { type: 'AUDIT_BATCH', requestId, inputs: inputs ?? [], unlocked: householdPassUnlocked },
        '*',
      );
    }
  });
}

function getActiveFindings(audit: AuditResult): LeakFinding[] {
  return audit.findings.filter((f) => !dismissedIds.has(f.id));
}

function isFindingUnlocked(audit: AuditResult, finding: LeakFinding): boolean {
  if (householdPassUnlocked) return true;
  return audit.asymmetricReveal.freeUnlockedFinding?.id === finding.id;
}

function renderFindingCard(
  audit: AuditResult,
  finding: LeakFinding,
  rankIndex: number,
  isDismissed: boolean,
): string {
  const locked = !isFindingUnlocked(audit, finding);
  const amountStr = formatPence(finding.annualizedSavingsPence, finding.currency);
  const g = finding.guardrail;
  const comparison = finding.category === 'LOYALTY_TAX_HIKE' &&
    finding.previousChargePence !== null && finding.deltaPence !== null
    ? `<div class="comparison">
      <div>Previous<b>${formatPence(finding.previousChargePence, finding.currency)}</b></div>
      <div>Latest<b>${formatPence(finding.latestChargePence, finding.currency)}</b></div>
      <div>Increase<b>+${formatPence(finding.deltaPence, finding.currency)}</b></div>
      <div>Annual estimate<b>${amountStr}</b></div>
    </div><p>Check whether a discount ended or your plan changed. The estimate assumes the increase continues.</p>`
    : `<p class="evidence">${escapeHtml(finding.evidenceSummary)}</p>`;
  const rankLabel = 'Finding ' + (rankIndex + 1);
  const personalizedBody = personalizeText(g.scriptBody);
  const personalizedUri = personalizeActionUri(g.primaryActionUri, g.scriptBody);
  const safetyHtml = g.safetyWarning
    ? `<div class="warning-box"><strong>Check first:</strong> ${escapeHtml(g.safetyWarning)}</div>`
    : '';
  const adrHtml =
    g.adrScheme && g.adrClockWeeks
      ? `<span class="chip chip-adr">ADR Clock: ${g.adrClockWeeks}w → ${escapeHtml(g.adrScheme)}</span>`
      : '';
  const sunHtml = finding.bacsSun
    ? `<span class="chip">Bacs SUN: ${escapeHtml(finding.bacsSun)}</span>`
    : '';

  return `
    <article class="card ${isDismissed ? 'card-dismissed' : ''}">
      <div class="card-head">
        <div class="head-left">
          <span class="badge badge-free">${escapeHtml(rankLabel)}</span>
          <span class="badge badge-cadence">${escapeHtml(finding.cadence)}</span>
        </div>
        <span class="amount">${isDismissed ? 'KEPT · ' : ''}${escapeHtml(amountStr)}${g.type === 'PAYMENT_ENQUIRY' ? ' to check' : '/yr'}</span>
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
        ${
          g.secondaryActionLabel && g.secondaryActionUri
            ? `<a class="btn btn-secondary" href="${escapeHtml(g.secondaryActionUri)}" target="_blank" rel="noopener noreferrer">${escapeHtml(g.secondaryActionLabel)}</a>`
            : ''
        }
        <button class="btn btn-ghost" data-copy-script="${escapeHtml(finding.id)}">Copy Script</button>
        <button class="btn btn-ghost" data-toggle-dismiss="${escapeHtml(finding.id)}">
          ${isDismissed ? 'Include in estimate' : 'Exclude from estimate'}
        </button>
      </div>
      <details class="script-details">
        <summary>Review draft before sending</summary>
        <pre id="script_${escapeHtml(finding.id)}">${escapeHtml(personalizedBody)}</pre>
      </details>
    </article>
  `;
}

function renderAuditResult(audit: AuditResult): void {
  latestAudit = audit;
  const first = $('results-section').hidden;
  $('results-section').hidden = false;
  $('error').textContent = '';
  $('source').textContent = isSyntheticMode ? 'Sample statement' : 'Statement review';
  $('intro').hidden = true;
  if(first) window.scrollTo(0,0);


  const summary = audit.reconciliation.summary;
  const active = getActiveFindings(audit);
  const activeTotalPence = active.reduce((s, f) => s + f.annualizedSavingsPence, 0);
  const freeLeak = active[0];

  // KPI Strip
  $('kpi-total').textContent = `${formatPence(activeTotalPence, summary.currency)}/yr`;
  $('kpi-count').textContent = `${active.length} active (${dismissedIds.size} kept)`;
  $('kpi-free').textContent = freeLeak
    ? `${formatPence(freeLeak.annualizedSavingsPence, freeLeak.currency)}/yr`
    : '£0.00/yr';
  $('kpi-suns').textContent = String(Object.keys(summary.bacsSuns).length);
  $('kpi-speed').textContent = `${audit.parseDurationMs.toFixed(1)} ms`;

  // Per-file reconciliation strip
  const fileBadges = summary.files
    .map((f) => {
      const status = f.isBalanced
        ? `✓ 0p diff`
        : `⚠ ${formatPence(f.discrepancyPence, f.currency)} diff`;
      const dupes = f.duplicateRowsSkipped > 0 ? ` · ${f.duplicateRowsSkipped} overlapping skipped` : '';
      return `<span class="file-pill"><strong>${escapeHtml(f.fileName)}</strong> (${escapeHtml(f.bankFormat)}) · ${f.validRowCount} rows · ${f.quarantinedRowCount} quarantined${dupes} · ${status}</span>`;
    })
    .join('');
  $('files-strip').innerHTML = fileBadges;

  // Filter Pills
  const counts = new Map<string, number>();
  for (const f of audit.findings) {
    counts.set(f.category, (counts.get(f.category) ?? 0) + 1);
  }
  const filterDefs: Array<{ key: 'ALL' | LeakCategory; label: string }> = [
    { key: 'ALL', label: `All (${audit.findings.length})` },
    { key: 'LOYALTY_TAX_HIKE', label: `Price rises (${counts.get('LOYALTY_TAX_HIKE') ?? 0})` },
    { key: 'RECURRING_SUBSCRIPTION', label: `Subscriptions (${counts.get('RECURRING_SUBSCRIPTION') ?? 0})` },
    { key: 'UNAUTHORIZED_OR_DUPLICATE_DEBIT', label: `Possible duplicates (${counts.get('UNAUTHORIZED_OR_DUPLICATE_DEBIT') ?? 0})` },
    { key: 'INSURANCE_MONTHLY_APR_DRAG', label: `Essential APR Drag (${counts.get('INSURANCE_MONTHLY_APR_DRAG') ?? 0})` },
    { key: 'UK261_AIRLINE_RECLAIM', label: `UK261 (${counts.get('UK261_AIRLINE_RECLAIM') ?? 0})` },
    { key: 'RAIL_DELAY_REPAY', label: `Rail Delay (${counts.get('RAIL_DELAY_REPAY') ?? 0})` },
    { key: 'TFL_MAX_FARE_SPIKE', label: `TfL Spikes (${counts.get('TFL_MAX_FARE_SPIKE') ?? 0})` },
  ];
  $('filter-bar').innerHTML = filterDefs
    .filter((d) => d.key === 'ALL' || (counts.get(d.key) ?? 0) > 0)
    .map(
      (d) =>
        `<button class="filter-pill ${activeFilter === d.key ? 'active' : ''}" data-filter="${d.key}" type="button">${escapeHtml(d.label)}</button>`,
    )
    .join('');

  const orderedWithRank = audit.findings.map((finding, rank) => ({ finding, rank }));

  const filtered = orderedWithRank.filter(
    (item) => activeFilter === 'ALL' || item.finding.category === activeFilter,
  );
  $('findings-list').innerHTML = filtered
    .map((item) => renderFindingCard(audit, item.finding, item.rank, dismissedIds.has(item.finding.id)))
    .join('');

  if (!filtered.length) $('findings-list').textContent = "No matching findings. Verify the parsed row counts above or try a CSV export."; 
  // Bacs SUN Ledger Table
  const sunEntries = Object.values(summary.bacsSuns);
  $('bacs-sun-table').innerHTML =
    sunEntries.length === 0
      ? '<p class="muted">No 6-digit Bacs Service User Numbers detected in dropped statements.</p>'
      : `<table>
          <thead><tr><th>6-Digit Bacs SUN</th><th>Originator(s)</th><th>Debits</th><th>Total Collected</th><th>Window</th></tr></thead>
          <tbody>
            ${sunEntries
              .map(
                (s) =>
                  `<tr>
                    <td><code>${escapeHtml(s.sun)}</code></td>
                    <td>${escapeHtml(s.merchants.join(', '))}</td>
                    <td>${s.transactionCount}</td>
                    <td>${escapeHtml(formatPence(s.totalDebitsPence, summary.currency))}</td>
                    <td>${escapeHtml(s.firstSeenDate)} → ${escapeHtml(s.lastSeenDate)}</td>
                  </tr>`,
              )
              .join('')}
          </tbody>
        </table>`;

  // Quarantined & FCA/CMC Exclusions
  const qItems = audit.reconciliation.quarantinedRows
    .map(
      (q) =>
        `<li><strong>${escapeHtml(q.sourceFile ?? 'file')} L${q.lineNumber} (${escapeHtml(q.reason)}):</strong> ${escapeHtml(q.detail)}</li>`,
    )
    .join('');
  const exItems = audit.excludedRegulatedItems
    .map(
      (e) =>
        `<li><strong>${escapeHtml(e.merchantCanonical)} (${escapeHtml(e.excludedCategory)}):</strong> ${escapeHtml(e.reason)}</li>`,
    )
    .join('');

  $('audit-ledger').innerHTML = `
    <div class="ledger-col">
      <h4>Quarantined Rows (${audit.reconciliation.quarantinedRows.length})</h4>
      ${qItems ? `<ul>${qItems}</ul>` : '<p class="muted">Zero broken or mismatched rows.</p>'}
    </div>
    <div class="ledger-col">
      <h4>FCA / CMC Excluded Regulated Items (${audit.excludedRegulatedItems.length})</h4>
      ${exItems ? `<ul>${exItems}</ul>` : '<p class="muted">None detected.</p>'}
    </div>
  `;

  // Render live Canvas receipt preview
  const canvas = document.getElementById('receipt-canvas') as HTMLCanvasElement | null;
  if (canvas) {
    renderSavingsReceiptCanvas(canvas, audit, activeReceiptFormat, active);
  }
}

function downloadBlob(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadReceipt(format: ReceiptFormat): void {
  if (!latestAudit) return;
  const offscreen = document.createElement('canvas');
  renderSavingsReceiptCanvas(offscreen, latestAudit, format, getActiveFindings(latestAudit));
  const link = document.createElement('a');
  link.download = `zeroleak-savings-receipt-${format}.png`;
  link.href = offscreen.toDataURL('image/png');
  link.click();
}

function updateAirplaneStatus(): void {
  const pill = $('airplane-status');
  const isOffline = !navigator.onLine;
  pill.textContent = isOffline ? '●  Offline' : '●  Local processing';
  pill.className = isOffline ? 'status-pill status-offline' : 'status-pill';
}

async function handleFiles(fileList: FileList): Promise<void> {
  if(Array.from(fileList).reduce((n,f)=>n+f.size,0)>10000000) throw Error('Size limit');
  const batch: StatementInput[] = [];
  for (let i = 0; i < fileList.length; i++) {
    const file = fileList[i];
    if (!file) continue;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
      batch.push({ fileName: file.name, kind: 'CSV', content: await file.text() });
    } else if (lower.endsWith('.pdf')) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const extracted = extractTextFromPdfBytes(buf);
      if (!extracted.trim()) throw Error('No PDF text');
      batch.push({ fileName: file.name, kind: 'PDF_TEXT', content: extracted });
    }
  }
  if (batch.length === 0) {
    alert('Drop one or more UK/EU bank CSV or PDF statements.');
    return;
  }
  isSyntheticMode = false;
  dismissedIds.clear();
  loadedInputs = [...loadedInputs, ...batch];
  const result = await runInSandbox('BATCH', loadedInputs);
  renderAuditResult(result);
}

function boot(): void {
  updateAirplaneStatus();
  window.addEventListener('online', updateAirplaneStatus);
  window.addEventListener('offline', updateAirplaneStatus);

  const dropzone = $('dropzone');
  const fileInput = $('file-input') as HTMLInputElement;

  $('choose').onclick = () => fileInput.click();
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) void handleFiles(e.dataTransfer.files);
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files?.length) void handleFiles(fileInput.files);
  });

  // Synthetic £640/yr UK Demo
  $('demo-btn').addEventListener('click', async () => {
    isSyntheticMode = true;
    loadedInputs = [];
    dismissedIds.clear();
    activeFilter = 'ALL';
    const result = await runInSandbox('SYNTHETIC');
    renderAuditResult(result);
  });

  // Paste Raw CSV / PDF Text
  $('parse-paste-btn').addEventListener('click', async () => {
    const raw = ($('paste-input') as HTMLTextAreaElement).value.trim();
    if (!raw) return;
    isSyntheticMode = false;
    dismissedIds.clear();
    const looksCsv = raw.includes(',') || raw.includes(';');
    loadedInputs = [{ fileName: 'pasted-statement.txt', kind: looksCsv ? 'CSV' : 'PDF_TEXT', content: raw }];
    const result = await runInSandbox('BATCH', loadedInputs);
    renderAuditResult(result);
  });

  // Reset workspace
  $('reset-btn').addEventListener('click', () => {
    location.reload();
  });

  // In-memory Notice Personalizer
  $('holder-name').addEventListener('input', (e) => {
    holderName = (e.target as HTMLInputElement).value;
    if (latestAudit) renderAuditResult(latestAudit);
  });
  $('holder-ref').addEventListener('input', (e) => {
    holderRef = (e.target as HTMLInputElement).value;
    if (latestAudit) renderAuditResult(latestAudit);
  });

  // Offline .ics Calendar Export & Bulk Unlocked Notice Bundle Export
  $('export-ics-btn').addEventListener('click', () => {
    if (!latestAudit) return;
    const unlocked = getActiveFindings(latestAudit).filter((f) => isFindingUnlocked(latestAudit!, f));
    const ics = generateRenewalIcs(unlocked);
    downloadBlob(ics, 'zeroleak-renewal-alerts.ics', 'text/calendar;charset=utf-8');
  });

  $('export-bundle-btn').addEventListener('click', () => {
    if (!latestAudit) return;
    const unlocked = getActiveFindings(latestAudit).filter((f) => isFindingUnlocked(latestAudit!, f));
    const txt = unlocked
      .map(
        (f, i) =>
          `==================================================\n[${i + 1}] ${f.displayLabel} (${formatPence(f.annualizedSavingsPence, f.currency)}${f.guardrail.type === 'PAYMENT_ENQUIRY' ? ' to check' : '/yr'})\nCheck first: ${f.guardrail.type}\nReview: ${f.guardrail.statutoryCitation}\nAction URI: ${personalizeActionUri(f.guardrail.primaryActionUri, f.guardrail.scriptBody)}\n--------------------------------------------------\n${personalizeText(f.guardrail.scriptBody)}\n`,
      )
      .join('\n');
    downloadBlob(txt, 'zeroleak-drafts.txt', 'text/plain;charset=utf-8');
  });

  // Receipt preview format toggles & downloads
  $('preview-og-btn').addEventListener('click', () => {
    activeReceiptFormat = '1200x630';
    if (latestAudit) renderAuditResult(latestAudit);
  });
  $('preview-vertical-btn').addEventListener('click', () => {
    activeReceiptFormat = '1080x1350';
    if (latestAudit) renderAuditResult(latestAudit);
  });
  $('download-receipt-vertical').addEventListener('click', () => downloadReceipt('1080x1350'));
  $('download-receipt-og').addEventListener('click', () => downloadReceipt('1200x630'));

  // Category filter delegation
  $('filter-bar').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button[data-filter]') as HTMLButtonElement | null;
    if (!btn || !latestAudit) return;
    activeFilter = (btn.dataset['filter'] as 'ALL' | LeakCategory) ?? 'ALL';
    renderAuditResult(latestAudit);
  });

  // Findings action delegation (Unlock Pass, Copy Script, Keep/Restore toggle)
  $('findings-list').addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;
    const dismissId = target.dataset['toggleDismiss'];
    if (dismissId && latestAudit) {
      if (dismissedIds.has(dismissId)) dismissedIds.delete(dismissId);
      else dismissedIds.add(dismissId);
      renderAuditResult(latestAudit);
      return;
    }
    const copyId = target.dataset['copyScript'];
    if (copyId) {
      const pre = document.getElementById(`script_${copyId}`);
      if (pre?.textContent) {
        await navigator.clipboard.writeText(pre.textContent);
        target.textContent = 'Copied ✓';
        setTimeout(() => {
          target.textContent = 'Copy Script';
        }, 1500);
      }
    }
  });

  // Zero-PII Quarterly Calendar Reminder Opt-In
}
window.addEventListener('unhandledrejection', () => {
  $('error').textContent = 'Unable to read this statement. Try a smaller CSV or paste the transaction rows.';
});
if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', boot);
}

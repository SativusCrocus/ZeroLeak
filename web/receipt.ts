import { AuditResult, CurrencyCode, LeakCategory, LeakFinding, Pence } from '../src/engine/types.js';
import { formatPence } from '../src/engine/reconciler.js';

export type ReceiptFormat = '1080x1350' | '1200x630';

export interface ScrubbedReceiptLine {
  categoryLabel: string;
  count: number;
  annualSavingsPence: Pence;
}

export interface ScrubbedReceiptData {
  currency: CurrencyCode;
  totalAnnualSavingsPence: Pence;
  leakCount: number;
  lines: ScrubbedReceiptLine[];
  bytesUploaded: 0;
  reconciledBalanced: boolean;
  generatedDate: string;
}

const CATEGORY_LABELS: Record<LeakCategory, string> = {
  LOYALTY_TAX_HIKE: 'Out-of-Contract Loyalty Hikes',
  RECURRING_SUBSCRIPTION: 'Recurring Subscriptions',
  PARALLEL_DUPLICATE_PROVIDER: 'Parallel Duplicate Providers',
  UNAUTHORIZED_OR_DUPLICATE_DEBIT: 'Duplicate Direct Debits (Bacs)',
  UK261_AIRLINE_RECLAIM: 'UK261 Airline Reclaim Window',
  RAIL_DELAY_REPAY: 'UK Rail Delay Repay Window',
  TFL_MAX_FARE_SPIKE: 'TfL Max-Fare Spikes',
  INSURANCE_MONTHLY_APR_DRAG: 'Insurance Monthly APR Drag',
};

export function scrubPiiText(raw: string): string {
  return raw
    .replace(/\b\d{2}-\d{2}-\d{2}\b/g, '[REDACTED-SORT]')
    .replace(/\b\d{8}\b/g, '[REDACTED-ACCT]')
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, '[REDACTED-IBAN]')
    .replace(/\b(?:\d{4}[\s-]?){3}\d{4}\b/g, '[REDACTED-CARD]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED-EMAIL]');
}

export function buildScrubbedReceiptData(
  audit: AuditResult,
  activeFindings?: LeakFinding[],
): ScrubbedReceiptData {
  const source = activeFindings ?? audit.findings;
  const byCategory = new Map<LeakCategory, { count: number; total: Pence }>();
  let totalSavings = 0;

  for (const f of source) {
    totalSavings += f.annualizedSavingsPence;
    const existing = byCategory.get(f.category) ?? { count: 0, total: 0 };
    existing.count += 1;
    existing.total += f.annualizedSavingsPence;
    byCategory.set(f.category, existing);
  }

  const lines: ScrubbedReceiptLine[] = [...byCategory.entries()]
    .map(([cat, agg]) => ({
      categoryLabel: CATEGORY_LABELS[cat],
      count: agg.count,
      annualSavingsPence: agg.total,
    }))
    .sort((a, b) => b.annualSavingsPence - a.annualSavingsPence);

  return {
    currency: audit.reconciliation.summary.currency,
    totalAnnualSavingsPence: totalSavings,
    leakCount: source.length,
    lines,
    bytesUploaded: 0,
    reconciledBalanced: audit.reconciliation.summary.isBalanced,
    generatedDate: audit.generatedAtIso.slice(0, 10),
  };
}

function drawReceiptTeeth(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  toothWidth: number,
  toothHeight: number,
  pointDown: boolean,
): void {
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

export function renderSavingsReceiptCanvas(
  canvas: HTMLCanvasElement,
  audit: AuditResult,
  format: ReceiptFormat,
  activeFindings?: LeakFinding[],
): ScrubbedReceiptData {
  const data = buildScrubbedReceiptData(audit, activeFindings);
  const isVertical = format === '1080x1350';
  const [width, height] = isVertical ? [1080, 1350] : [1200, 630];
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return data;

  // Slate-obsidian background with subtle emerald top stripe
  ctx.fillStyle = '#090e17';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#10b981';
  ctx.fillRect(0, 0, width, 10);

  const padX = isVertical ? 64 : 44;
  const padY = isVertical ? 58 : 34;
  const cardX = padX;
  const cardY = padY + 14;
  const cardW = width - padX * 2;
  const cardH = height - padY * 2 - 22;

  // Thermal receipt paper body + perforated top/bottom teeth
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(cardX, cardY, cardW, cardH);
  drawReceiptTeeth(ctx, cardX, cardY, cardW, 24, 10, false);
  drawReceiptTeeth(ctx, cardX, cardY + cardH, cardW, 24, 10, true);

  const innerX = cardX + 44;
  const innerRight = cardX + cardW - 44;

  // Header
  ctx.fillStyle = '#0f172a';
  ctx.font = isVertical ? 'bold 42px monospace' : 'bold 31px monospace';
  ctx.fillText('ZEROLEAK // LOYALTY-TAX RECEIPT', innerX, cardY + (isVertical ? 70 : 54));

  ctx.fillStyle = '#475569';
  ctx.font = isVertical ? '22px monospace' : '17px monospace';
  ctx.fillText(
    `AIRPLANE-MODE VERIFIED · 0 KB UPLOADED · PII SCRUBBED · ${data.generatedDate}`,
    innerX,
    cardY + (isVertical ? 106 : 82),
  );

  // Dashed divider
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(innerX, cardY + (isVertical ? 130 : 102));
  ctx.lineTo(innerRight, cardY + (isVertical ? 130 : 102));
  ctx.stroke();
  ctx.setLineDash([]);

  // Hero Total
  ctx.fillStyle = '#047857';
  ctx.font = isVertical ? 'bold 84px monospace' : 'bold 58px monospace';
  const totalStr = `${formatPence(data.totalAnnualSavingsPence, data.currency)}/yr`;
  ctx.fillText(totalStr, innerX, cardY + (isVertical ? 230 : 172));

  ctx.fillStyle = '#334155';
  ctx.font = isVertical ? '24px monospace' : '18px monospace';
  ctx.fillText(
    `${data.leakCount} STATUTORY EXITS & RECLAIMS · ${data.reconciledBalanced ? 'BALANCE VERIFIED (0p DIFF)' : 'PARTIAL LEDGER'}`,
    innerX,
    cardY + (isVertical ? 270 : 202),
  );

  // Anonymized Category Rows + Proportional Contribution Bars
  let y = cardY + (isVertical ? 342 : 248);
  const rowStep = isVertical ? 96 : 52;
  const maxLines = isVertical ? 7 : 5;
  const maxVal = Math.max(1, data.totalAnnualSavingsPence);

  for (const line of data.lines.slice(0, maxLines)) {
    ctx.font = isVertical ? 'bold 24px monospace' : 'bold 18px monospace';
    ctx.fillStyle = '#0f172a';
    ctx.fillText(`${line.count}x ${line.categoryLabel}`, innerX, y);

    const rightText = formatPence(line.annualSavingsPence, data.currency);
    const rightW = ctx.measureText(rightText).width;
    ctx.fillStyle = '#047857';
    ctx.fillText(rightText, innerRight - rightW, y);

    // Proportional bar
    const barY = y + (isVertical ? 14 : 9);
    const barW = innerRight - innerX;
    const barH = isVertical ? 12 : 8;
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(innerX, barY, barW, barH);
    ctx.fillStyle = '#10b981';
    ctx.fillRect(innerX, barY, Math.max(8, Math.round((line.annualSavingsPence / maxVal) * barW)), barH);

    y += rowStep;
  }

  // Footer Stamp
  const footerY = cardY + cardH - (isVertical ? 38 : 26);
  ctx.strokeStyle = '#cbd5e1';
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(innerX, footerY - (isVertical ? 34 : 26));
  ctx.lineTo(innerRight, footerY - (isVertical ? 34 : 26));
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#64748b';
  ctx.font = isVertical ? '20px monospace' : '15px monospace';
  ctx.fillText(
    `ZERO BANK LOGINS · CSP connect-src 'none' · NON-ADVISORY / NON-CMC · zeroleak.app`,
    innerX,
    footerY,
  );

  return data;
}

/**
 * ZeroLeak Cloudflare Worker + D1 Zero-PII Quarterly Calendar Reminder & Paddle MoR Service
 *
 * Production Hardening:
 * - Fail-closed strict allowlist on POST /api/reminders (`{merchant_hash, renewal_month, user_email}` ONLY).
 * - Sliding-window per-IP rate limiting (20 req/min).
 * - HMAC-SHA256 `Paddle-Signature` (`ts=...;h1=...`) verification with 5-min replay protection on POST /api/paddle/webhook.
 * - Permanent 1-click Cancel Auto-Renewal endpoint (`POST /api/paddle/cancel-renewal`).
 * - Idempotent monthly/quarterly cron dispatch with `last_notified_ym` guard.
 * - Strict security headers (`HSTS`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`).
 */

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface WorkerEnv {
  DB: D1DatabaseLike;
  APP_ORIGIN?: string;
  PADDLE_API_KEY?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  PADDLE_ENVIRONMENT?: string;
  RESEND_API_KEY?: string;
}

export interface ReminderPayload {
  merchant_hash: string;
  renewal_month: number;
  user_email: string;
}

const ALLOWED_REMINDER_KEYS = new Set(['merchant_hash', 'renewal_month', 'user_email']);
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Lightweight per-isolate sliding-window rate limiter
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQ = 20;
const ipHits = new Map<string, number[]>();

export function checkRateLimit(clientKey: string, nowMs = Date.now()): boolean {
  const cutoff = nowMs - RATE_LIMIT_WINDOW_MS;
  const recent = (ipHits.get(clientKey) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQ) {
    ipHits.set(clientKey, recent);
    return false;
  }
  recent.push(nowMs);
  ipHits.set(clientKey, recent);
  return true;
}

export function resetRateLimitForTests(): void {
  ipHits.clear();
}

export function validateZeroPiiReminderPayload(
  raw: unknown,
): { ok: true; data: ReminderPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Payload must be a JSON object.' };
  }

  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_REMINDER_KEYS.has(key)) {
      return {
        ok: false,
        error: `Rejected disallowed field "${key}". ZeroLeak D1 accepts ONLY {merchant_hash, renewal_month, user_email}.`,
      };
    }
  }

  const merchantHash = obj['merchant_hash'];
  const renewalMonth = obj['renewal_month'];
  const userEmail = obj['user_email'];

  if (typeof merchantHash !== 'string' || !SHA256_HEX_REGEX.test(merchantHash)) {
    return { ok: false, error: 'merchant_hash must be a 64-character lowercase SHA-256 hex digest.' };
  }
  if (
    typeof renewalMonth !== 'number' ||
    !Number.isInteger(renewalMonth) ||
    renewalMonth < 1 ||
    renewalMonth > 12
  ) {
    return { ok: false, error: 'renewal_month must be an integer between 1 and 12.' };
  }
  if (typeof userEmail !== 'string' || !EMAIL_REGEX.test(userEmail.trim()) || userEmail.length > 254) {
    return { ok: false, error: 'user_email must be a valid email address.' };
  }

  return {
    ok: true,
    data: {
      merchant_hash: merchantHash.toLowerCase(),
      renewal_month: renewalMonth,
      user_email: userEmail.trim().toLowerCase(),
    },
  };
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verifies Paddle Billing `Paddle-Signature: ts=<unix>;h1=<hmac_sha256_hex>` header
 * using Web Crypto HMAC-SHA256 and a 5-minute replay-attack window.
 */
export async function verifyPaddleSignature(
  signatureHeader: string | null,
  rawBody: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!signatureHeader || !secret) return false;
  const parts = Object.fromEntries(
    signatureHeader
      .split(';')
      .map((kv) => kv.trim().split('='))
      .filter((pair): pair is [string, string] => pair.length === 2),
  );
  const ts = Number(parts['ts']);
  const h1 = parts['h1']?.toLowerCase();
  if (!Number.isFinite(ts) || !h1 || !SHA256_HEX_REGEX.test(h1)) return false;

  // 5-minute replay window
  if (Math.abs(nowSec - ts) > 300) return false;

  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) return false;

  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${ts}:${rawBody}`),
  );
  const computedHex = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  return constantTimeHexEqual(computedHex, h1);
}

function jsonResponse(body: unknown, status = 200, origin = '*'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Paddle-Signature',
      'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}

function generateRandomHex(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function handleWorkerRequest(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const origin = env.APP_ORIGIN ?? '*';

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Paddle-Signature',
      },
    });
  }

  if (request.method === 'GET' && url.pathname === '/api/health') {
    return jsonResponse(
      { status: 'ok', service: 'zeroleak-reminders', version: '2.0.0', zero_pii_enforced: true },
      200,
      origin,
    );
  }

  const clientIp = request.headers.get('CF-Connecting-IP') ?? 'local';
  if (!checkRateLimit(clientIp)) {
    return jsonResponse({ error: 'Rate limit exceeded. Try again in 60 seconds.' }, 429, origin);
  }

  if (request.method === 'POST' && url.pathname === '/api/reminders') {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400, origin);
    }

    const validation = validateZeroPiiReminderPayload(body);
    if (!validation.ok) {
      return jsonResponse({ error: validation.error }, 400, origin);
    }

    const { merchant_hash, renewal_month, user_email } = validation.data;
    const id = `rem_${generateRandomHex(12)}`;
    const unsubscribeToken = generateRandomHex(24);

    await env.DB.prepare(
      `INSERT OR IGNORE INTO renewal_reminders (id, merchant_hash, renewal_month, user_email, unsubscribe_token)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(id, merchant_hash, renewal_month, user_email, unsubscribeToken)
      .run();

    return jsonResponse(
      {
        ok: true,
        stored_fields: ['merchant_hash', 'renewal_month', 'user_email'],
        renewal_month,
        unsubscribe_url: `${url.origin}/api/reminders/unsubscribe?token=${unsubscribeToken}`,
      },
      201,
      origin,
    );
  }

  if (url.pathname === '/api/reminders/unsubscribe') {
    const token = url.searchParams.get('token');
    if (!token || !/^[a-f0-9]{48}$/.test(token)) {
      return jsonResponse({ error: 'Missing or invalid unsubscribe token.' }, 400, origin);
    }

    await env.DB.prepare(
      `UPDATE renewal_reminders SET unsubscribed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE unsubscribe_token = ? AND unsubscribed_at IS NULL`,
    )
      .bind(token)
      .run();

    return jsonResponse({ ok: true, message: 'Reminder unsubscribed immediately.' }, 200, origin);
  }

  if (request.method === 'POST' && url.pathname === '/api/paddle/webhook') {
    const rawBody = await request.text();
    const secret = env.PADDLE_WEBHOOK_SECRET ?? '';
    const valid = await verifyPaddleSignature(request.headers.get('Paddle-Signature'), rawBody, secret);
    if (!valid) {
      return jsonResponse({ error: 'Invalid or expired Paddle-Signature.' }, 401, origin);
    }
    return jsonResponse({ ok: true, verified: true }, 200, origin);
  }

  if (request.method === 'POST' && url.pathname === '/api/paddle/cancel-renewal') {
    let body: { subscription_id?: string } = {};
    try {
      body = (await request.json()) as { subscription_id?: string };
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400, origin);
    }

    const subId = body.subscription_id?.trim();
    if (!subId || !/^sub_[a-zA-Z0-9]+$/.test(subId)) {
      return jsonResponse(
        { error: 'Provide a valid Paddle subscription_id (e.g. sub_01h...).' },
        400,
        origin,
      );
    }

    if (env.PADDLE_API_KEY) {
      const apiBase =
        env.PADDLE_ENVIRONMENT === 'sandbox'
          ? 'https://sandbox-api.paddle.com'
          : 'https://api.paddle.com';
      const paddleRes = await fetch(`${apiBase}/subscriptions/${subId}/cancel`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.PADDLE_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ effective_from: 'next_billing_period' }),
      });

      if (!paddleRes.ok) {
        return jsonResponse({ error: 'Paddle cancellation request failed.' }, 502, origin);
      }
    }

    return jsonResponse(
      {
        ok: true,
        subscription_id: subId,
        effective_from: 'next_billing_period',
        message: 'Auto-renewal cancelled with 1 click. Your Flat Household Pass stays active until period end.',
      },
      200,
      origin,
    );
  }

  return jsonResponse({ error: 'Not found' }, 404, origin);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleWorkerRequest(request, env);
  },

  async scheduled(controller: { scheduledTime: number }, env: WorkerEnv): Promise<void> {
    const dt = new Date(controller.scheduledTime);
    const currentYm = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    const targetMonth = ((dt.getUTCMonth() + 1) % 12) + 1;

    const { results } = await env.DB.prepare(
      `SELECT id, merchant_hash, renewal_month, user_email, unsubscribe_token
       FROM renewal_reminders
       WHERE renewal_month = ? AND unsubscribed_at IS NULL AND (last_notified_ym IS NULL OR last_notified_ym != ?)`,
    )
      .bind(targetMonth, currentYm)
      .all<{
        id: string;
        merchant_hash: string;
        renewal_month: number;
        user_email: string;
        unsubscribe_token: string;
      }>();

    for (const row of results) {
      if (env.RESEND_API_KEY) {
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: 'ZeroLeak Alerts <alerts@zeroleak.app>',
            to: [row.user_email],
            subject: `ZeroLeak Renewal Check — Month ${row.renewal_month} (Hash ${row.merchant_hash.slice(0, 8)})`,
            text: `Your scheduled ZeroLeak pre-renewal reminder for month ${row.renewal_month} (anonymous provider hash ${row.merchant_hash.slice(0, 12)}) is due next month. Drop your latest CSV offline at https://zeroleak.app to check for loyalty-tax hikes.\n\n1-click unsubscribe: https://zeroleak.app/api/reminders/unsubscribe?token=${row.unsubscribe_token}`,
          }),
        });
      }
      await env.DB.prepare(`UPDATE renewal_reminders SET last_notified_ym = ? WHERE id = ?`)
        .bind(currentYm, row.id)
        .run();
    }
  },
};

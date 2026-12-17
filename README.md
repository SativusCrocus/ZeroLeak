# Ø ZeroLeak

**Same bill. New price?** Review recurring payments, compare price changes and prepare your next step in a private browser session.

[Watch the 45-second walkthrough](web/tour.mp4) · [Run locally](#run-locally) · [Data handling](#data-handling)

![ZeroLeak statement workspace](preview.jpg)

## Try a statement in three steps

1. Choose **Try the sample** to explore 33 synthetic rows. The example flags seven items with a combined annual estimate of £640. One row is quarantined.
2. Check the reconciliation strip, then filter **Price rises**. Broadband went from £33 to £54 a month. If that £21 increase lasts a year, it costs an extra £252.
3. If the change was intentional, choose **Exclude from estimate**. The total drops to £388. Choose **Include in estimate** to reverse it.
4. Open **Personalise drafts & export reminders** to save reminders or a text bundle. Check details before sharing or sending anything.

### Possible duplicates

Two equal direct debits to the same merchant within five days can cover separate purchases. ZeroLeak flags the pair for review and counts one payment in the estimate. The draft asks for both references. It makes no refund or cancellation request. SEPA direct debits stay separate from the Bacs ledger. Exclude valid pairs to remove them from the estimate and draft export.

## How the audit works

![Animated path from statement text through the sandbox to local exports](web/flow.svg)

| Stage | Implementation | Responsibility |
| --- | --- | --- |
| Read | [Browser interface](web/app.ts) | Read local files and extract supported PDF text. |
| Isolate | [Sandbox](web/sandbox.html) | Run the engine in a scripts-only iframe. The interface checks the message source and request ID. |
| Reconcile | [Reconciler](src/engine/reconciler.ts) | Compare balances in integer minor units, flag broken rows and check overlap. |
| Detect | [Detector](src/engine/detector.ts) | Group payments, estimate annual impact and flag patterns for review. |
| Act | [Guardrails](src/engine/guardrails.ts) | Select draft wording and warnings by payment category. |

## Data handling

The static site serves the interface and browser bundles. The audit needs no bank credentials, remote parser or account. Production policy blocks fetch connections. Hosting requests still expose ordinary connection metadata. External actions can open another service or populate an email or SMS. Review the recipient and content first.

Reset reloads the page. Downloads, copied text and drafts in other applications remain outside the session. Use synthetic examples in issues and pull requests.

## Limits

- Prefer CSV. The lightweight PDF reader handles some uncompressed text only. Scans and many bank PDFs require another export. Use one currency per session.
- Review quarantined rows and totals against the original statement. A matching balance cannot prove complete extraction.
- Estimates can overlap. A transaction alone cannot establish an overcharge, entitlement, cancellation right or delay. Verify contract terms, dates, eligibility and draft references independently.
- All findings are accessible in this build. Billing and hosted reminders are disabled. The optional Worker and Rust sources are separate from the deployed browser engine.

## Run locally

Use Node.js 22 or 24 and Python 3.

```sh
npm ci
npm test
npm run build
python3 -m http.server 8080 --bind 127.0.0.1 --directory web
```

Open [localhost](http://localhost:8080). Direct file URLs are unsupported. Rebuild and commit both browser bundles after source changes. Vercel publishes the allowlisted static assets using [vercel.json](vercel.json).

# ZeroLeak Launch Playbook (UK & EU Consumer FinOps)

## 1. Core Positioning & Trust Hook
- **One-liner:** *"Drop your UK/EU bank CSV or PDF statement in Airplane Mode -> compile 1-click Ofcom switch, payment enquiries, EU Art. 11a, or UK261 notices in <10 seconds. Zero logins. 0 KB uploaded."*
- **Killer Proof Asset:** A 15-second screen recording showing:
  1. Opening `zeroleak.app`, opening DevTools Network tab (0 requests).
  2. Toggling Wi-Fi **OFF (Airplane Mode)**.
  3. Dropping a Barclays/Monzo CSV (or clicking **"Test with Synthetic UK Statement (£640/yr Found)"**).
  4. Watching the #2 largest leak unlock completely free with `sms:65075?body=PAC` and exporting the PII-scrubbed `1080x1350` Savings Receipt PNG.

## 2. Primary Distribution Channels & Timing

### A. `r/UKPersonalFinance` (High-Trust, Anti-Affiliate Audience)
- **Why it wins here:** `r/UKPersonalFinance` deeply distrusts Open Banking scrapers (Plaid/TrueLayer credential sharing) and affiliate-driven comparison sites. ZeroLeak takes **£0 affiliate commissions**, requires **zero bank logins**, and runs offline in a `CSP: connect-src 'none'` iframe.
- **Submission Format:** Technical "I built a 100% offline CSV/PDF loyalty-tax auditor because I hated giving Open Banking access" post (respecting subreddit self-promotion / mod pre-approval rules).
- **Mandatory Disclosures in Post:**
  - Open-source / inspectable `sandbox.html` CSP header (`connect-src 'none'`).
  - Explicit non-advisory / non-CMC boundary (no car finance/PCP, no PPI, no packaged accounts, no mortgage/insurance advice).
  - Asymmetric pricing transparency: **#2 largest leak is 100% free**; $29/yr Flat Household Pass on Paddle MoR unlocks #1 + quarterly alerts, with a permanent 1-click *"Cancel Auto-Renewal"* button in the footer.

### B. MoneySavingExpert (MSE) Forums
- **Target Boards:** *Broadband, TV & Mobile*, *Bank Accounts*, *Travel & Flight Delays (UK261)*, and *Debt-Free Wannabe / Budgeting*.
- **Angle:** Share the free statutory notice templates and the offline **Bill-Diff** method for spotting mid-contract / out-of-contract broadband & mobile hikes (`Delta P = P_t - P_{t-1}`), verifying 6-digit Bacs SUNs, and triggering Ofcom GC C1 + 6-week CISAS / Communications Ombudsman ADR clocks without paying a CMC 30% cut.

### C. Event-Driven Acquisition Spikes (Jan 2027 DMCC Act & Ofgem Cap Waves)
1. **Jan 2027 DMCC Act Subscription Rules Rollout (UK):**
   - The Digital Markets, Competition and Consumers (DMCC) Act 2024 subscription contract regime (reminder notices, easy exit, cooling-off renewal rights) drives a massive wave of UK press around "subscription traps" and auto-renewal friction.
   - **Campaign:** Launch *"The Jan 2027 DMCC Subscription Trap Audit"* — 1-click offline scan + PII-scrubbed `1200x630` Reddit/X Savings Receipt card.
2. **Quarterly Ofgem Energy Price Cap Announcements (Jan / Apr / Jul / Oct):**
   - Every Ofgem cap change triggers 48–72 hours of peak UK household bill-checking behavior.
   - **Campaign:** Highlight ZeroLeak's **Essential Accounts Guardrail (`REPRICE_OR_DISPUTE_ONLY`)** — showing households how to spot energy/insurance monthly APR drag and out-of-contract broadband/mobile hikes *without* ever accidentally cancelling an essential Direct Debit.
3. **EU Directive (EU) 2023/2673 Article 11a Enforcement (June 2026+):**
   - Target `r/Finanzen` (DE), `r/vosfinances` (FR), and `r/eupersonalfinance` with EUR CSV/PDF parsing + 1-click Article 11a electronic withdrawal notices.

## 3. Viral Loop: PII-Scrubbed Savings Receipt PNG
- Every user who runs an audit (even on the free tier) can export a thermal-receipt-style PNG in `1080x1350` (TikTok/Instagram Stories/Threads) or `1200x630` (X/Reddit/MSE).
- **Zero PII Guarantee:** Strips names, sort codes, account numbers, IBANs, card digits, and individual merchant names — displaying only anonymized category totals (e.g., `2x Out-of-Contract Loyalty Hikes: £408.00`), total annual savings, and the `AIRPLANE-MODE VERIFIED · 0 KB UPLOADED` stamp.

## 4. Pricing, Unit Economics & Anti-Dark-Pattern Moat
- **Free Tier (Asymmetric Reveal):** Full reconciliation, broken-row quarantine, Bacs SUN ledger, PII-scrubbed receipt PNG, and **#2 largest leak unlocked 100% free** with full statutory notice / SMS PAC / ADR script.
- **Paid Tier:** **$29/year Flat Household Pass** via Paddle Merchant of Record (handles UK/EU VAT automatically, zero affiliate conflict). Unlocks #1 largest leak, all remaining leaks, and unlimited zero-PII quarterly renewal reminders on Cloudflare D1.
- **Anti-Dark-Pattern Guarantee:** Permanent 1-click *"Cancel Auto-Renewal"* button in the site footer wired directly to `/api/paddle/cancel-renewal` (`effective_from: next_billing_period`).

## 5. Pre-Launch Legal & Compliance Checklist
- [ ] Verify `web/sandbox.html` ships with `Content-Security-Policy: connect-src 'none'` both as `<meta>` and HTTP response header on Cloudflare Pages.
- [ ] Verify zero regulated financial-product claims (car finance/PCP/DCA, PPI, packaged bank accounts) ever emit a claim notice — all routed to `excludedRegulatedItems`.
- [ ] Verify essential accounts (`MORTGAGE`, `ENERGY`, `INSURANCE`, `COUNCIL_TAX`, `RENT`) have `allowRawDirectDebitCancel === false` in CI Vitest suite.
- [ ] Verify Cloudflare D1 `POST /api/reminders` rejects any payload key outside `{merchant_hash, renewal_month, user_email}` with HTTP 400.

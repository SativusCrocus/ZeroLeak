import {
  ActionGuardrail,
  AdrScheme,
  CurrencyCode,
  EssentialAccountClass,
  LeakCategory,
  Pence,
} from './types.js';
import { formatPence } from './reconciler.js';

export interface GuardrailInput {
  category: LeakCategory;
  merchantCanonical: string;
  displayLabel: string;
  currency: CurrencyCode;
  latestChargePence: Pence;
  previousChargePence: Pence | null;
  annualizedSavingsPence: Pence;
  bacsSun: string | null;
  transactionDates: string[];
}

const ESSENTIAL_PATTERNS: Array<{ cls: EssentialAccountClass; regex: RegExp }> = [
  {
    cls: 'MORTGAGE',
    regex: /\b(MORTGAGE|NATIONWIDE\s+MTG|HALIFAX\s+MTG|SANTANDER\s+MTG|NATWEST\s+MTG|BARCLAYS\s+MTG|HSBC\s+MTG|YORKSHIRE\s+BS|COVENTRY\s+BS)\b/i,
  },
  {
    cls: 'ENERGY',
    regex: /\b(BRITISH\s+GAS|OCTOPUS\s+ENERGY|EDF\s+ENERGY|E\.?ON\s+NEXT|OVO\s+ENERGY|SCOTTISH\s*POWER|UTILITA|SO\s+ENERGY|BULB|SHELL\s+ENERGY)\b/i,
  },
  {
    cls: 'INSURANCE',
    regex: /\b(ADMIRAL|HASTINGS\s+DIRECT|DIRECT\s+LINE|AVIVA|LV=|CHURCHILL|AXA\s+INS|ESURE|MORE\s+THAN|CLOSE\s+BROTHERS\s+PF|PREMIUM\s+CREDIT|PETPLAN|MANY\s*PETS|BUPA)\b/i,
  },
  {
    cls: 'COUNCIL_TAX',
    regex: /\b(COUNCIL\s+TAX|BOROUGH\s+COUNCIL|CITY\s+COUNCIL|LONDON\s+BOROUGH|ROYAL\s+BOROUGH|LAMBETH\s+COUNCIL|WESTMINSTER\s+CC)\b/i,
  },
  {
    cls: 'RENT',
    regex: /\b(RENT|LETTINGS|FOXTONS|SAVILLS\s+RES|OPENRENT|DEXTERS|HOUSING\s+ASSOC|CLARION\s+HOUSING|PEABODY)\b/i,
  },
];

const UK_MOBILE_REGEX =
  /\b(O2\s*(UK)?|TELEFONICA|EE\s+LIMITED|EE\s+MOBILE|VODAFONE\s*(LTD|UK)?|HUTCHISON\s*3G|THREE\s+UK|GIFFGAFF|TESCO\s+MOBILE|SKY\s+MOBILE|ID\s+MOBILE|LEBARA|SMARTY|VOXI)\b/i;

const UK_BROADBAND_CISAS_REGEX =
  /\b(VIRGIN\s+MEDIA|TALKTALK|HYPEROPTIC|COMMUNITY\s+FIBRE|ZEN\s+INTERNET|GIGACLEAR|TOOB)\b/i;

const UK_BROADBAND_OMBUDSMAN_REGEX =
  /\b(BT\s+BROADBAND|BT\s+GROUP|BT\s+PLC|SKY\s+BROADBAND|SKY\s+UK|PLUSNET|EE\s+BROADBAND|VODAFONE\s+BROADBAND|NOW\s+BROADBAND|SHELL\s+BROADBAND)\b/i;

const EU_SUBSCRIPTION_REGEX =
  /\b(DEUTSCHE\s+TELEKOM|ORANGE\s+FR|FREE\s+MOBILE|ZALANDO\s+PLUS|BILD\s+PLUS|DEEPL|PROTON\s+AG|STRATO|HETZNER|RTL\+|VIAPAY|KLARNA\s+PLUS)\b/i;

function encodeMailto(to: string, subject: string, body: string): string {
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function detectEssentialAccountClass(merchantCanonical: string): EssentialAccountClass {
  for (const item of ESSENTIAL_PATTERNS) {
    if (item.regex.test(merchantCanonical)) {
      return item.cls;
    }
  }
  return 'NONE';
}

export function resolveBroadbandAdr(merchantCanonical: string): {
  isBroadband: boolean;
  scheme: AdrScheme;
  schemeName: string;
  portalUrl: string;
} {
  if (UK_BROADBAND_CISAS_REGEX.test(merchantCanonical)) {
    return {
      isBroadband: true,
      scheme: 'CISAS',
      schemeName: 'CISAS (Centre for Effective Dispute Resolution)',
      portalUrl: 'https://www.cedr.com/consumer/cisas/',
    };
  }
  if (UK_BROADBAND_OMBUDSMAN_REGEX.test(merchantCanonical)) {
    return {
      isBroadband: true,
      scheme: 'COMMUNICATIONS_OMBUDSMAN',
      schemeName: 'Communications Ombudsman',
      portalUrl: 'https://www.commsombudsman.org/',
    };
  }
  return { isBroadband: false, scheme: null, schemeName: '', portalUrl: '' };
}

/**
 * Classifies the statutory exit / reclaim action guardrail for a detected leak.
 *
 * Hard Safety Invariants:
 * 1. Essential accounts (MORTGAGE, ENERGY, INSURANCE, COUNCIL_TAX, RENT) NEVER
 *    emit a raw Direct Debit cancellation — always `REPRICE_OR_DISPUTE_ONLY`.
 * 2. Platform intermediaries (APPLE.COM/BILL, PayPal, Google Play) route to official
 *    subscription management deep links to avoid account lockouts.
 * 3. UK Mobile routes to Ofcom Text-to-Switch `sms:65075?body=PAC`.
 * 4. UK Broadband routes to Ofcom GC C1 / OTS + 6-week ADR clock (`CISAS` / `Communications Ombudsman`).
 * 5. EU online subscriptions route to Directive (EU) 2023/2673 Art. 11a withdrawal button.
 * 6. Unauthorized / duplicate Direct Debits generate a Bacs Direct Debit Guarantee Indemnity script.
 * 7. All notices launch from the user's own email (`mailto:`) or native SMS so the user remains legal principal.
 */
export function classifyActionGuardrail(input: GuardrailInput): ActionGuardrail {
  const m = input.merchantCanonical.toUpperCase();
  const latestFormatted = formatPence(input.latestChargePence, input.currency);
  const prevFormatted =
    input.previousChargePence !== null
      ? formatPence(input.previousChargePence, input.currency)
      : null;
  const sunClause = input.bacsSun ? ` (Bacs SUN: ${input.bacsSun})` : '';
  const latestDate = input.transactionDates[input.transactionDates.length - 1] ?? 'recent billing date';

  // 1. Unauthorized or Duplicate Direct Debit -> Bacs Direct Debit Guarantee Indemnity Script
  // (Checked before generic subscription rules; still respects essential-account warning if applicable)
  if (input.category === 'UNAUTHORIZED_OR_DUPLICATE_DEBIT') {
    const essentialClass = detectEssentialAccountClass(m);
    const scriptBody = [
      `BACS DIRECT DEBIT GUARANTEE — IMMEDIATE INDEMNITY CLAIM`,
      ``,
      `To: My Bank's Direct Debit Indemnity Team`,
      `Originator: ${input.displayLabel}${sunClause}`,
      `Disputed Debit Amount: ${latestFormatted}`,
      `Date of Disputed Debit: ${latestDate}`,
      ``,
      `Under the Bacs Direct Debit Guarantee, if an error is made in the payment of my Direct Debit by the organisation or my bank/building society, I am entitled to a full and immediate refund of the amount paid from my bank or building society.`,
      ``,
      `Please process an immediate Direct Debit Indemnity Claim refund of ${latestFormatted} for the duplicate/unauthorised debit referenced above${input.bacsSun ? ` (Service User Number ${input.bacsSun})` : ''}.`,
      essentialClass !== 'NONE'
        ? `NOTE: Do NOT cancel the underlying ${essentialClass} Direct Debit mandate while the account remains active — refund only the duplicate/erroneous debit.`
        : `Please also confirm whether the Direct Debit mandate should be cancelled after the indemnity refund is credited.`,
      ``,
      `Sent directly by account holder (legal principal).`,
    ].join('\n');

    return {
      type: 'BACS_DD_GUARANTEE_INDEMNITY',
      essentialClass,
      allowRawDirectDebitCancel: essentialClass === 'NONE',
      statutoryCitation: 'Bacs Direct Debit Guarantee (Immediate Full Refund Indemnity)',
      adrScheme: null,
      adrClockWeeks: null,
      primaryActionLabel: 'Draft Bacs Indemnity Claim (Email Bank)',
      primaryActionUri: encodeMailto(
        '',
        `Bacs Direct Debit Guarantee Indemnity Claim — ${input.displayLabel} (${latestFormatted})`,
        scriptBody,
      ),
      scriptBody,
      safetyWarning:
        essentialClass !== 'NONE'
          ? `Essential ${essentialClass} account detected: request a Bacs Indemnity refund for the duplicate debit only; do NOT cancel the active mandate.`
          : null,
    };
  }

  // 2. Hard Essential Accounts Protection (MORTGAGE, ENERGY, INSURANCE, COUNCIL_TAX, RENT)
  const essentialClass = detectEssentialAccountClass(m);
  if (essentialClass !== 'NONE' || input.category === 'INSURANCE_MONTHLY_APR_DRAG') {
    const effectiveClass: EssentialAccountClass =
      essentialClass !== 'NONE' ? essentialClass : 'INSURANCE';

    const scriptBody =
      input.category === 'INSURANCE_MONTHLY_APR_DRAG'
        ? [
            `Subject: Request for Annual Lump-Sum Reprice / Renewal Breakdown — ${input.displayLabel}`,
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
            `[Policyholder Name & Policy Number]`,
          ].join('\n')
        : [
            `Subject: Formal Rate Review / Billing Query — ${input.displayLabel}`,
            ``,
            `Hello ${input.displayLabel} Billing Team,`,
            ``,
            `My statement shows a ${effectiveClass.toLowerCase().replace('_', ' ')} charge of ${latestFormatted}${prevFormatted ? ` (up from ${prevFormatted})` : ''}${sunClause}.`,
            `Please confirm my current tariff/rate, contract end date, and whether I have rolled onto a standard variable / out-of-contract rate.`,
            ``,
            `I am NOT cancelling my Direct Debit so my account remains in good standing while we resolve this billing query.`,
            ``,
            `Regards,`,
            `[Account Holder Name & Reference]`,
          ].join('\n');

    return {
      type: 'REPRICE_OR_DISPUTE_ONLY',
      essentialClass: effectiveClass,
      allowRawDirectDebitCancel: false,
      statutoryCitation:
        effectiveClass === 'ENERGY'
          ? 'Ofgem Standard Licence Conditions (Tariff Transparency & Direct Debit Adequacy)'
          : effectiveClass === 'INSURANCE'
            ? 'FCA ICOBS / Consumer Duty Renewal Price Transparency (Factual Cost Query Only — Non-Advisory)'
            : 'Essential Service Continuity Guardrail (Reprice or Formal Dispute Only)',
      adrScheme: null,
      adrClockWeeks: null,
      primaryActionLabel: `Draft ${effectiveClass.replace('_', ' ')} Reprice / Billing Query`,
      primaryActionUri: encodeMailto(
        '',
        `Billing & Rate Review Query — ${input.displayLabel}${sunClause}`,
        scriptBody,
      ),
      scriptBody,
      safetyWarning: `GUARDRAIL ACTIVE: ${effectiveClass.replace('_', ' ')} is a protected essential account. Never cancel the raw Direct Debit — doing so can trigger arrears, credit-file defaults, or voided insurance cover. Use reprice or formal dispute only.`,
    };
  }

  // 3. Platform Billing Intermediaries (APPLE.COM/BILL, PayPal, Google Play)
  if (/\b(APPLE\.COM\/BILL|ITUNES|APP\s*STORE)\b/i.test(m)) {
    const url = 'https://apps.apple.com/account/subscriptions';
    return {
      type: 'PLATFORM_DEEP_LINK',
      essentialClass: 'NONE',
      allowRawDirectDebitCancel: false,
      statutoryCitation: 'Apple Media Services Subscription Management (Direct Platform Cancellation)',
      adrScheme: null,
      adrClockWeeks: null,
      primaryActionLabel: 'Open Apple Subscriptions Deep Link',
      primaryActionUri: url,
      scriptBody: `Open ${url} on your Apple device to cancel the recurring ${latestFormatted} charge directly. Never chargeback or block APPLE.COM/BILL at your bank, as this can lock your Apple ID.`,
      safetyWarning:
        'Platform intermediary detected: cancel inside Apple Subscriptions rather than blocking at your bank to avoid an Apple ID lockout.',
    };
  }

  if (/\b(PAYPAL|PP\*)\b/i.test(m)) {
    const url = 'https://www.paypal.com/myaccount/autopay/';
    return {
      type: 'PLATFORM_DEEP_LINK',
      essentialClass: 'NONE',
      allowRawDirectDebitCancel: false,
      statutoryCitation: 'PayPal Automatic Payments (Billing Agreement Revocation)',
      adrScheme: null,
      adrClockWeeks: null,
      primaryActionLabel: 'Open PayPal Autopay Deep Link',
      primaryActionUri: url,
      scriptBody: `Open ${url} to revoke the underlying PayPal Automatic Payment (${latestFormatted}). Cancelling the PayPal bank Direct Debit directly without revoking Autopay can leave a negative PayPal balance.`,
      safetyWarning:
        'Platform intermediary detected: cancel the specific merchant billing agreement inside PayPal Autopay rather than cancelling your PayPal bank mandate.',
    };
  }

  if (/\b(GOOGLE\s*\*?\s*PLAY|GOOGLE\s+STORAGE|GOOGLE\s+ONE)\b/i.test(m)) {
    const url = 'https://play.google.com/store/account/subscriptions';
    return {
      type: 'PLATFORM_DEEP_LINK',
      essentialClass: 'NONE',
      allowRawDirectDebitCancel: false,
      statutoryCitation: 'Google Play Subscription Management',
      adrScheme: null,
      adrClockWeeks: null,
      primaryActionLabel: 'Open Google Play Subscriptions',
      primaryActionUri: url,
      scriptBody: `Open ${url} to cancel the recurring ${latestFormatted} subscription directly inside Google Play.`,
      safetyWarning: 'Cancel inside Google Play Subscriptions to avoid Google account billing restrictions.',
    };
  }

  // 4. Statutory Reclaim Triggers: UK261 Airline, UK Rail Delay Repay, TfL Max-Fare Spike
  if (input.category === 'UK261_AIRLINE_RECLAIM') {
    const scriptBody = [
      `Subject: Statutory Compensation Claim under UK261 / Regulation (EC) No 261/2004`,
      ``,
      `Dear ${input.displayLabel} Customer Relations,`,
      ``,
      `I am writing as the passenger and legal principal regarding my booking paid on ${latestDate} (${latestFormatted}).`,
      `If my flight arrived 3+ hours late, was cancelled with less than 14 days' notice, or involved denied boarding within the 6-year statutory limitation window (England, Wales & NI; 5 years in Scotland), I am submitting a direct claim for fixed statutory compensation (£220 / £350 / £520 depending on flight distance) under UK261 / EC261.`,
      ``,
      `Booking Reference: [INSERT PNR]`,
      `Flight Number & Date: [INSERT FLIGHT]`,
      `Passenger Name(s): [INSERT NAME]`,
      ``,
      `Please confirm receipt and remit payment directly to my bank account. Note that I am claiming directly without a claims management company.`,
      ``,
      `Yours faithfully,`,
      `[Your Full Name]`,
    ].join('\n');

    return {
      type: 'UK261_AIRLINE_CLAIM',
      essentialClass: 'NONE',
      allowRawDirectDebitCancel: false,
      statutoryCitation: 'UK261 (Retained Regulation (EC) No 261/2004) — 6-Year Statutory Window (England/Wales/NI)',
      adrScheme: null,
      adrClockWeeks: 8,
      primaryActionLabel: 'Draft UK261 Airline Reclaim Email',
      primaryActionUri: encodeMailto(
        '',
        `UK261 Statutory Flight Delay/Cancellation Claim — ${input.displayLabel}`,
        scriptBody,
      ),
      scriptBody,
      safetyWarning: null,
    };
  }

  if (input.category === 'RAIL_DELAY_REPAY') {
    const scriptBody = [
      `Subject: UK Rail Delay Repay Claim — ${input.displayLabel} (${latestDate})`,
      ``,
      `Hello ${input.displayLabel} Delay Repay Team,`,
      ``,
      `I purchased a rail ticket on ${latestDate} (${latestFormatted}). If my journey was delayed by 15+ or 30+ minutes (per the operator's Passenger's Charter), I am submitting a direct Delay Repay claim within the 28-day statutory claim window.`,
      ``,
      `Ticket / Booking Reference: [INSERT REF]`,
      `Journey Date & Route: [INSERT ROUTE]`,
      `Scheduled vs Actual Arrival: [INSERT TIMES]`,
      ``,
      `Please process compensation directly to my original payment method.`,
    ].join('\n');

    return {
      type: 'RAIL_DELAY_REPAY_CLAIM',
      essentialClass: 'NONE',
      allowRawDirectDebitCancel: false,
      statutoryCitation: 'National Rail Conditions of Travel — Delay Repay (28-Day Claim Window)',
      adrScheme: null,
      adrClockWeeks: null,
      primaryActionLabel: 'Draft Rail Delay Repay Claim',
      primaryActionUri: encodeMailto(
        '',
        `Delay Repay Statutory Claim — ${input.displayLabel} (${latestDate})`,
        scriptBody,
      ),
      scriptBody,
      safetyWarning: 'Delay Repay claims generally must be submitted within 28 days of the delayed journey.',
    };
  }

  if (input.category === 'TFL_MAX_FARE_SPIKE') {
    const tflUrl = 'https://contactless.tfl.gov.uk/';
    const scriptBody = [
      `TfL Incomplete Journey / Maximum Fare Refund Check`,
      ``,
      `Statement shows a TfL charge of ${latestFormatted} on ${latestDate}, which exceeds your typical daily TfL fare and indicates a likely incomplete tap-in/tap-out maximum fare.`,
      `Sign in to your official TfL Contactless & Oyster account (${tflUrl}) within 8 weeks of travel to request an automatic incomplete-journey refund.`,
    ].join('\n');

    return {
      type: 'TFL_MAX_FARE_REFUND',
      essentialClass: 'NONE',
      allowRawDirectDebitCancel: false,
      statutoryCitation: 'TfL Conditions of Carriage — Incomplete Journey Maximum Fare Refund (8-Week Window)',
      adrScheme: null,
      adrClockWeeks: null,
      primaryActionLabel: 'Open TfL Contactless Refund Portal',
      primaryActionUri: tflUrl,
      scriptBody,
      safetyWarning: null,
    };
  }

  // 5. UK Mobile -> Ofcom Text-to-Switch `sms:65075?body=PAC`
  if (UK_MOBILE_REGEX.test(m)) {
    const smsUri = 'sms:65075?body=PAC';
    const scriptBody = [
      `OFCOM TEXT-TO-SWITCH (UK MOBILE)`,
      ``,
      `1. Text "PAC" free to 65075 from your ${input.displayLabel} SIM (keeps your number).`,
      `   - Or text "STAC" to 75075 if you want a new number.`,
      `   - Or text "INFO" to 85075 to check early termination fees without triggering a switch.`,
      `2. By Ofcom regulation, ${input.displayLabel} must reply within 1 minute with your 9-digit switching code (valid 30 days) and exact £0/exit fee status.`,
      `3. Give the PAC to your new SIM-only provider — your old contract cancels automatically on port-out with zero overlapping double-billing.`,
    ].join('\n');

    return {
      type: 'OFCOM_TEXT_TO_SWITCH',
      essentialClass: 'NONE',
      allowRawDirectDebitCancel: false,
      statutoryCitation: 'Ofcom General Condition C7 — Auto-Switch / Text-to-Switch (65075 PAC)',
      adrScheme: null,
      adrClockWeeks: null,
      primaryActionLabel: 'Text PAC to 65075 (1-Tap SMS)',
      primaryActionUri: smsUri,
      secondaryActionLabel: 'Check Exit Fee (Text INFO to 85075)',
      secondaryActionUri: 'sms:85075?body=INFO',
      scriptBody,
      safetyWarning: 'Do not cancel your mobile Direct Debit manually before porting — use PAC via 65075 so your number is preserved and billing stops cleanly.',
    };
  }

  // 6. UK Broadband -> Ofcom GC C1 / OTS + 6-Week ADR Clock (CISAS / Communications Ombudsman)
  const broadband = resolveBroadbandAdr(m);
  if (broadband.isBroadband) {
    const scriptBody = [
      `Subject: Out-of-Contract Price Hike Dispute & Ofcom GC C1 / OTS Notice — ${input.displayLabel}`,
      ``,
      `Dear ${input.displayLabel} Retentions & Complaints Team,`,
      ``,
      `My statement shows my broadband bill increased${prevFormatted ? ` from ${prevFormatted}` : ''} to ${latestFormatted}/month${sunClause}.`,
      ``,
      `Under Ofcom General Condition C1 (End-of-Contract & Annual Best Tariff Notifications) and One Touch Switch (OTS), please:`,
      `1. Confirm whether my minimum term has ended and provide your best available renewal tariff matching new-customer pricing.`,
      `2. If we cannot agree a revised tariff or smooth OTS switch, treat this email as a formal complaint starting the statutory ADR clock.`,
      `3. If unresolved within 6 weeks (or upon issuing a Deadlock Letter / at 8 weeks maximum), I will escalate this complaint free of charge to ${broadband.schemeName} (${broadband.portalUrl}).`,
      ``,
      `Account Holder: [INSERT NAME]`,
      `Account Number & Postcode: [INSERT ACCOUNT & POSTCODE]`,
    ].join('\n');

    return {
      type: 'OFCOM_GC_C1_AND_ADR',
      essentialClass: 'NONE',
      allowRawDirectDebitCancel: false,
      statutoryCitation: `Ofcom General Condition C1 (ECN/ABTN) + 6-Week ADR Escalation Clock (${broadband.scheme})`,
      adrScheme: broadband.scheme,
      adrClockWeeks: 6,
      primaryActionLabel: `Draft Ofcom GC C1 + ${broadband.scheme} Notice`,
      primaryActionUri: encodeMailto(
        '',
        `Formal Tariff Notice & Ofcom GC C1 / ${broadband.scheme} Clock — ${input.displayLabel}`,
        scriptBody,
      ),
      secondaryActionLabel: `Open ${broadband.scheme} ADR Portal`,
      secondaryActionUri: broadband.portalUrl,
      scriptBody,
      safetyWarning: 'Switch broadband via Ofcom One Touch Switch (your new ISP handles termination) rather than cancelling your Direct Debit first.',
    };
  }

  // 7. EU Online Subscriptions -> Directive (EU) 2023/2673 Article 11a Withdrawal Button
  if (input.currency === 'EUR' || EU_SUBSCRIPTION_REGEX.test(m)) {
    const scriptBody = [
      `Subject: Electronic Contract Withdrawal / Cancellation — Directive (EU) 2023/2673 Art. 11a`,
      ``,
      `To ${input.displayLabel} Customer Support,`,
      ``,
      `I am exercising my statutory right to terminate / withdraw from my recurring online subscription (${latestFormatted}) effective immediately at the end of the current paid period.`,
      `Under Directive (EU) 2023/2673 (Article 11a electronic withdrawal function) and applicable EU consumer protection law, please confirm cancellation in writing on a durable medium (email) and cease all future recurring charges.`,
      ``,
      `Subscriber Email / Account ID: [INSERT ACCOUNT EMAIL]`,
    ].join('\n');

    return {
      type: 'EU_2023_2673_ART_11A',
      essentialClass: 'NONE',
      allowRawDirectDebitCancel: true,
      statutoryCitation: 'Directive (EU) 2023/2673 Article 11a (Mandatory Electronic Withdrawal Button)',
      adrScheme: null,
      adrClockWeeks: null,
      primaryActionLabel: 'Draft EU Art. 11a Withdrawal Notice',
      primaryActionUri: encodeMailto(
        '',
        `Statutory Subscription Termination (Directive (EU) 2023/2673 Art. 11a) — ${input.displayLabel}`,
        scriptBody,
      ),
      scriptBody,
      safetyWarning: null,
    };
  }

  // 8. Default Standard Cancelable Subscription -> Statutory Mailto Notice (User as Legal Principal)
  const scriptBody = [
    `Subject: Statutory Subscription Cancellation Notice — ${input.displayLabel}`,
    ``,
    `To ${input.displayLabel} Customer Support,`,
    ``,
    `Please cancel my recurring subscription (${latestFormatted}${prevFormatted ? `, previously ${prevFormatted}` : ''}${sunClause}) with immediate effect at the end of the current billing cycle and revoke authority for any further recurring card or Direct Debit collections.`,
    ``,
    `Please send written confirmation of cancellation and the final billing date to this email address.`,
    ``,
    `Account Holder: [INSERT NAME]`,
    `Account Email / Reference: [INSERT REFERENCE]`,
  ].join('\n');

  return {
    type: 'STATUTORY_MAILTO_CANCEL',
    essentialClass: 'NONE',
    allowRawDirectDebitCancel: true,
    statutoryCitation: 'UK Consumer Rights Act 2015 / DMCC Act 2024 Subscription Cancellation Notice',
    adrScheme: null,
    adrClockWeeks: null,
    primaryActionLabel: 'Draft 1-Click Cancellation Email',
    primaryActionUri: encodeMailto(
      '',
      `Subscription Cancellation Notice — ${input.displayLabel}`,
      scriptBody,
    ),
    scriptBody,
    safetyWarning: null,
  };
}

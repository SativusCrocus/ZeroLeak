//! ZeroLeak Rust/WASM Integer-Pence Reconciliation Kernel
//!
//! Designed to execute inside a `Content-Security-Policy: connect-src 'none'`
//! sandboxed browser iframe or Web Worker with zero network access and zero
//! floating-point arithmetic.

#![deny(unsafe_op_in_unsafe_fn)]

/// Verifies the hard running-balance invariant in integer pence:
/// `opening_pence + total_credits_pence - total_debits_pence == closing_pence`.
/// Returns 0 on exact match, or the non-zero discrepancy in pence.
#[no_mangle]
pub extern "C" fn verify_running_balance(
    opening_pence: i64,
    total_credits_pence: i64,
    total_debits_pence: i64,
    closing_pence: i64,
) -> i64 {
    let computed = opening_pence
        .saturating_add(total_credits_pence)
        .saturating_sub(total_debits_pence);
    computed.saturating_sub(closing_pence)
}

/// Computes the integer-pence Bill-Diff price hike delta:
/// `delta_p = current_pence - previous_pence`.
/// Returns positive pence for a loyalty-tax price hike, 0 if unchanged, negative if reduced.
#[no_mangle]
pub extern "C" fn compute_bill_diff_delta(current_pence: i64, previous_pence: i64) -> i64 {
    current_pence.saturating_sub(previous_pence)
}

/// Extracts a 6-digit Bacs Service User Number (SUN) from a statement memo line.
/// Matches patterns like `SUN 412345`, `SUN:412345`, `BACS 412345`, or `DD 412345`.
pub fn extract_bacs_sun(memo: &str) -> Option<String> {
    let upper = memo.to_ascii_uppercase();
    let bytes = upper.as_bytes();
    let prefixes = ["SUN ", "SUN:", "SUN#", "BACS ", "BACS:", "DD REF ", "DD "];

    for prefix in prefixes {
        if let Some(idx) = upper.find(prefix) {
            let start = idx + prefix.len();
            let rest = &bytes[start..];
            let mut digits = String::with_capacity(6);
            for &b in rest {
                if b.is_ascii_digit() {
                    digits.push(b as char);
                    if digits.len() == 6 {
                        return Some(digits);
                    }
                } else if !digits.is_empty() {
                    break;
                }
            }
        }
    }
    None
}

/// Parses a decimal currency string (e.g. "£1,234.56", "-42.50", "€19,99") into exact integer pence/cents.
pub fn parse_integer_pence(raw: &str) -> Option<i64> {
    let cleaned = raw
        .trim()
        .replace('£', "")
        .replace('€', "")
        .replace('$', "")
        .replace("GBP", "")
        .replace("EUR", "")
        .replace(' ', "");

    if cleaned.is_empty() {
        return None;
    }

    let (neg, body) = if let Some(stripped) = cleaned.strip_prefix('-') {
        (true, stripped)
    } else if let Some(stripped) = cleaned.strip_prefix('+') {
        (false, stripped)
    } else if cleaned.starts_with('(') && cleaned.ends_with(')') {
        (true, &cleaned[1..cleaned.len() - 1])
    } else {
        (false, cleaned.as_str())
    };

    // Detect EU decimal comma ("19,99" or "1.234,56") vs UK/US decimal dot ("1,234.56")
    let normalized = if body.contains(',') && !body.contains('.') {
        let parts: Vec<&str> = body.split(',').collect();
        if parts.len() == 2 && parts[1].len() <= 2 {
            body.replace(',', ".")
        } else {
            body.replace(',', "")
        }
    } else if body.contains('.') && body.contains(',') {
        let last_dot = body.rfind('.').unwrap_or(0);
        let last_comma = body.rfind(',').unwrap_or(0);
        if last_comma > last_dot {
            body.replace('.', "").replace(',', ".")
        } else {
            body.replace(',', "")
        }
    } else {
        body.to_string()
    };

    let mut split = normalized.split('.');
    let whole_str = split.next()?;
    let frac_str = split.next();
    if split.next().is_some() {
        return None;
    }

    let whole: i64 = if whole_str.is_empty() {
        0
    } else {
        whole_str.parse().ok()?
    };

    let frac: i64 = match frac_str {
        None | Some("") => 0,
        Some(f) if f.len() == 1 => f.parse::<i64>().ok()? * 10,
        Some(f) if f.len() == 2 => f.parse::<i64>().ok()?,
        Some(f) if f.len() > 2 => f[..2].parse::<i64>().ok()?,
        _ => return None,
    };

    let total = whole.checked_mul(100)?.checked_add(frac)?;
    Some(if neg { -total } else { total })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_running_balance_invariant() {
        assert_eq!(verify_running_balance(100_000, 50_000, 25_000, 125_000), 0);
        assert_eq!(verify_running_balance(100_000, 50_000, 25_000, 124_999), 1);
    }

    #[test]
    fn test_extract_bacs_sun() {
        assert_eq!(
            extract_bacs_sun("VIRGIN MEDIA DD SUN 412345 REF 9981"),
            Some("412345".to_string())
        );
        assert_eq!(
            extract_bacs_sun("BRITISH GAS BACS:991827"),
            Some("991827".to_string())
        );
        assert_eq!(extract_bacs_sun("PRET A MANGER LONDON"), None);
    }

    #[test]
    fn test_parse_integer_pence() {
        assert_eq!(parse_integer_pence("£1,234.56"), Some(123456));
        assert_eq!(parse_integer_pence("-42.50"), Some(-4250));
        assert_eq!(parse_integer_pence("€19,99"), Some(1999));
        assert_eq!(parse_integer_pence("(12.05)"), Some(-1205));
    }
}

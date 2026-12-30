use serde_json::Value;

pub const SYSTEMS: [&str; 5] = ["macos", "windows", "linux", "android", "ios"];

pub const FAILURE_REASONS: [&str; 9] = [
    "connection_lost",
    "timeout",
    "disk_full",
    "permission_denied",
    "file_not_found",
    "device_unavailable",
    "incompatible_version",
    "invalid_data",
    "other",
];

pub const ROUTES: [&str; 3] = ["local", "direct", "relay"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DailyReport {
    pub version: String,
    pub system: String,
    pub first_of_month: bool,
    pub found_device: bool,
    pub completed: u32,
    pub canceled: u32,
    pub failed: Vec<(String, u32)>,
    pub routes: Vec<(String, u32)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UsageRow {
    pub day: String,
    pub name: String,
    pub value: String,
    pub count: i64,
}

/// The report in the body, or `None` when it is not exactly what the app sends.
///
/// A single leading UTF-8 byte order mark is stripped, matching the
/// TypeScript `TextDecoder("utf-8")` behaviour that accepted it.
pub fn read_report(bytes: &[u8]) -> Option<DailyReport> {
    let stripped = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes);
    let value: Value = serde_json::from_slice(stripped).ok()?;
    validate_report(&value)
}

pub fn validate_report(value: &Value) -> Option<DailyReport> {
    let object = value.as_object()?;
    if !has_exactly_keys(
        object,
        &[
            "list",
            "version",
            "system",
            "first_of_month",
            "found_device",
            "transfers",
            "routes",
        ],
    ) {
        return None;
    }
    if !is_one(&object["list"]) {
        return None;
    }
    let version = object["version"].as_str()?;
    if !is_version(version) {
        return None;
    }
    let system = object["system"].as_str()?;
    if !SYSTEMS.contains(&system) {
        return None;
    }
    let first_of_month = object["first_of_month"].as_bool()?;
    let found_device = object["found_device"].as_bool()?;

    let transfers = object["transfers"].as_object()?;
    if !has_exactly_keys(transfers, &["completed", "canceled", "failed"]) {
        return None;
    }
    let completed = is_count(&transfers["completed"])?;
    let canceled = is_count(&transfers["canceled"])?;
    let failed_object = transfers["failed"].as_object()?;
    let mut failed: Vec<(String, u32)> = Vec::new();
    for (key, count_value) in failed_object {
        if !FAILURE_REASONS.contains(&key.as_str()) {
            return None;
        }
        failed.push((key.clone(), is_count(count_value)?));
    }

    let routes_object = object["routes"].as_object()?;
    if !has_exactly_keys(routes_object, &["local", "direct", "relay"]) {
        return None;
    }
    let mut routes: Vec<(String, u32)> = Vec::new();
    for route in ROUTES {
        routes.push((route.to_owned(), is_count(&routes_object[route])?));
    }

    Some(DailyReport {
        version: version.to_owned(),
        system: system.to_owned(),
        first_of_month,
        found_device,
        completed,
        canceled,
        failed,
        routes,
    })
}

fn has_exactly_keys(object: &serde_json::Map<String, Value>, keys: &[&str]) -> bool {
    if object.len() != keys.len() {
        return false;
    }
    keys.iter().all(|key| object.contains_key(*key))
}

fn is_one(value: &Value) -> bool {
    if let Some(number) = value.as_number() {
        if let Some(one) = number.as_u64() {
            return one == 1;
        }
        if let Some(one) = number.as_i64() {
            return one == 1;
        }
        if let Some(one) = number.as_f64() {
            return one == 1.0;
        }
    }
    false
}

/// Counts are JSON numbers whose value is an integer in `0..=1000`.
/// Fractions, exponents and `-0` follow the TypeScript `Number` value:
/// `1.0`, `1e2` and `-0` are integers in range, `1.5` and `1e999` are not.
fn is_count(value: &Value) -> Option<u32> {
    let number = value.as_number()?;
    if let Some(value) = number.as_u64() {
        return if value <= 1000 {
            Some(value as u32)
        } else {
            None
        };
    }
    if let Some(value) = number.as_i64() {
        return if (0..=1000).contains(&value) {
            Some(value as u32)
        } else {
            None
        };
    }
    let value = number.as_f64()?;
    if value.is_finite() && value.fract() == 0.0 && (0.0..=1000.0).contains(&value) {
        Some(value as u32)
    } else {
        None
    }
}

/// Three numbers of up to 3 digits, each written in one way only.
fn is_version(version: &str) -> bool {
    let parts: Vec<&str> = version.split('.').collect();
    if parts.len() != 3 {
        return false;
    }
    parts.iter().all(|part| {
        !part.is_empty()
            && part.len() <= 3
            && part.bytes().all(|byte| byte.is_ascii_digit())
            && (part.len() == 1 || !part.starts_with('0'))
    })
}

/// Rows for a report, excluding the `version` row. The version row goes
/// through a separate statement that enforces the per-day distinct-version
/// cap atomically; see `db.rs`. Rows whose count is 0 are not produced.
pub fn build_rows(report: &DailyReport, day: &str) -> Vec<UsageRow> {
    let mut rows = vec![
        row(day, "system", &report.system, 1),
        row(day, "day_use", "all", 1),
    ];
    if report.first_of_month {
        rows.push(row(day, "month_use", "all", 1));
    }
    rows.push(row(
        day,
        "found_device",
        if report.found_device { "yes" } else { "no" },
        1,
    ));
    if report.completed > 0 {
        rows.push(row(
            day,
            "transfers",
            "completed",
            i64::from(report.completed),
        ));
    }
    if report.canceled > 0 {
        rows.push(row(
            day,
            "transfers",
            "canceled",
            i64::from(report.canceled),
        ));
    }
    for reason in FAILURE_REASONS {
        if let Some((_, count)) = report.failed.iter().find(|(key, _)| key.as_str() == reason) {
            if *count > 0 {
                rows.push(row(day, "failure", reason, i64::from(*count)));
            }
        }
    }
    for route in ROUTES {
        if let Some((_, count)) = report.routes.iter().find(|(key, _)| key.as_str() == route) {
            if *count > 0 {
                rows.push(row(day, "route", route, i64::from(*count)));
            }
        }
    }
    rows
}

fn row(day: &str, name: &str, value: &str, count: i64) -> UsageRow {
    UsageRow {
        day: day.to_owned(),
        name: name.to_owned(),
        value: value.to_owned(),
        count,
    }
}

#[cfg(test)]
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let yoe = year - era * 400;
    let mp: i64 = if month > 2 {
        i64::from(month - 3)
    } else {
        i64::from(month + 9)
    };
    let doy = (153 * mp + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719_468
}

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if month <= 2 { year + 1 } else { year }, month, day)
}

fn pad2(value: u32) -> String {
    format!("{value:02}")
}

pub fn utc_day(now_unix: u64) -> String {
    let (year, month, day) = civil_from_days(i64::try_from(now_unix / 86_400).unwrap_or(i64::MAX));
    format!("{year:04}-{}-{}", pad2(month), pad2(day))
}

/// First day that is older than 24 months: rows with `day < retention_cutoff_day(now)`
/// are deleted. A row dated exactly 24 months before `now` is kept.
pub fn retention_cutoff_day(now_unix: u64) -> String {
    let (year, month, day) = civil_from_days(i64::try_from(now_unix / 86_400).unwrap_or(i64::MAX));
    let year = year - 2;
    let last_day = days_in_month(year, month);
    let day = day.min(last_day);
    format!("{year:04}-{}-{}", pad2(month), pad2(day))
}

fn days_in_month(year: i64, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) {
                29
            } else {
                28
            }
        }
        _ => 30,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_798_545_600; // 2026-12-29T12:00:00Z

    fn valid_json() -> String {
        r#"{"list":1,"version":"0.4.0","system":"macos","first_of_month":true,"found_device":true,"transfers":{"completed":3,"canceled":1,"failed":{"connection_lost":1}},"routes":{"local":3,"direct":1,"relay":0}}"#.to_owned()
    }

    fn valid_report() -> DailyReport {
        read_report(valid_json().as_bytes()).expect("fixture should validate")
    }

    fn read(text: &str) -> Option<DailyReport> {
        read_report(text.as_bytes())
    }

    #[test]
    fn reads_the_example() {
        assert_eq!(read(&valid_json()), Some(valid_report()));
    }

    #[test]
    fn refuses_text_that_is_not_one_json_object() {
        for text in ["", "{", "{} {}", "null", "1", "[]"] {
            assert_eq!(read(text), None, "input {text:?}");
        }
        assert_eq!(
            read(&format!("{}{}", "[".repeat(900), "]".repeat(900))),
            None
        );
        let mut bytes = valid_json().into_bytes();
        let index = bytes
            .iter()
            .position(|byte| *byte == b'm')
            .expect("fixture has m");
        bytes[index] = 0xff;
        assert_eq!(read_report(&bytes), None);
    }

    #[test]
    fn bom_is_stripped_once_like_the_typescript_decoder() {
        assert_eq!(
            read(&("\u{feff}".to_owned() + &valid_json())),
            Some(valid_report())
        );
        assert_eq!(read(&("\u{feff}\u{feff}".to_owned() + &valid_json())), None);
    }

    #[test]
    fn trailing_space_is_ok_but_trailing_data_is_not() {
        assert_eq!(read(&(valid_json() + " ")), Some(valid_report()));
        assert_eq!(read(&(valid_json() + "{}")), None);
        assert_eq!(read(&(valid_json() + "x")), None);
    }

    #[test]
    fn repeated_key_keeps_only_its_last_value() {
        assert_eq!(
            read(&valid_json().replace("\"list\":1", "\"list\":2,\"list\":1")),
            Some(valid_report())
        );
        assert_eq!(
            read(&valid_json().replace("\"list\":1", "\"list\":1,\"list\":2")),
            None
        );
        let changed =
            read(&valid_json().replace("\"completed\":3", "\"completed\":3,\"completed\":5"));
        assert_eq!(
            changed.expect("duplicate count should validate").completed,
            5
        );
    }

    #[test]
    fn refuses_the_names_of_the_prototype_as_fields() {
        for name in ["__proto__", "constructor", "toString"] {
            assert_eq!(
                read(&valid_json().replace("\"list\":1", &format!("\"list\":1,\"{name}\":{{}}"))),
                None
            );
            assert_eq!(
                read(&valid_json().replace("\"connection_lost\":1", &format!("\"{name}\":1"))),
                None
            );
        }
    }

    #[test]
    fn numbers_follow_the_typescript_number_value() {
        assert_eq!(
            read(&valid_json().replace("\"completed\":3", "\"completed\":1.5")),
            None
        );
        assert_eq!(
            read(&valid_json().replace("\"completed\":3", "\"completed\":1.0"))
                .map(|report| report.completed),
            Some(1)
        );
        assert_eq!(
            read(&valid_json().replace("\"completed\":3", "\"completed\":1e2"))
                .map(|report| report.completed),
            Some(100)
        );
        assert_eq!(
            read(&valid_json().replace("\"completed\":3", "\"completed\":1E2"))
                .map(|report| report.completed),
            Some(100)
        );
        assert_eq!(
            read(&valid_json().replace("\"list\":1", "\"list\":1.0")),
            Some(valid_report())
        );
        assert_eq!(
            read(&valid_json().replace("\"list\":1", "\"list\":1e0")),
            Some(valid_report())
        );
        assert_eq!(
            read(&valid_json().replace("\"local\":3", "\"local\":-1")),
            None
        );
        assert_eq!(
            read(&valid_json().replace("\"local\":3", "\"local\":-0")).and_then(|report| report
                .routes
                .into_iter()
                .find(|(key, _)| key == "local")
                .map(|(_, count)| count)),
            Some(0)
        );
        assert!(read(&valid_json().replace("\"local\":3", "\"local\":1000")).is_some());
        assert_eq!(
            read(&valid_json().replace("\"local\":3", "\"local\":1e3")).and_then(|report| report
                .routes
                .into_iter()
                .find(|(key, _)| key == "local")
                .map(|(_, count)| count)),
            Some(1000)
        );
        assert_eq!(
            read(&valid_json().replace("\"local\":3", "\"local\":1.001e3")),
            None
        );
        assert_eq!(
            read(&valid_json().replace("\"local\":3", "\"local\":1001")),
            None
        );
        assert_eq!(
            read(&valid_json().replace("\"local\":3", "\"local\":1e999")),
            None
        );
        assert_eq!(
            read(&valid_json().replace("\"local\":3", "\"local\":999999999999999999999")),
            None
        );
    }

    #[test]
    fn validate_report_rejects_shape_changes() {
        let value = serde_json::from_str::<Value>(&valid_json()).unwrap();
        assert!(validate_report(&value).is_some());
        let mut value = value.clone();
        value["extra"] = Value::from(1);
        assert_eq!(validate_report(&value), None);
        let mut value = value.clone();
        value.as_object_mut().unwrap().remove("routes");
        assert_eq!(validate_report(&value), None);
        let mut value = serde_json::from_str::<Value>(&valid_json()).unwrap();
        value["transfers"]["extra"] = Value::from(1);
        assert_eq!(validate_report(&value), None);
        let mut value = serde_json::from_str::<Value>(&valid_json()).unwrap();
        value["transfers"]["completed"] = Value::from("3");
        assert_eq!(validate_report(&value), None);
        let mut value = serde_json::from_str::<Value>(&valid_json()).unwrap();
        value["list"] = Value::from(2);
        assert_eq!(validate_report(&value), None);
        for version in [
            "1.0", "1.0.0.0", "1000.0.0", "v1.0.0", "1.0.x", "", "01.0.0", "1.0.0\n", "00.4.0",
        ] {
            let mut value = serde_json::from_str::<Value>(&valid_json()).unwrap();
            value["version"] = Value::from(version);
            assert_eq!(validate_report(&value), None, "version {version:?}");
        }
        let mut value = serde_json::from_str::<Value>(&valid_json()).unwrap();
        value["version"] = Value::from("999.999.999");
        value["transfers"]["failed"] = Value::Object(Default::default());
        assert_eq!(
            validate_report(&value).map(|report| report.version),
            Some("999.999.999".to_owned())
        );
        let mut value = serde_json::from_str::<Value>(&valid_json()).unwrap();
        value["system"] = Value::from("beos");
        assert_eq!(validate_report(&value), None);
        let mut value = serde_json::from_str::<Value>(&valid_json()).unwrap();
        value["transfers"]["failed"] = serde_json::json!({ "mystery": 1 });
        assert_eq!(validate_report(&value), None);
        let mut value = serde_json::from_str::<Value>(&valid_json()).unwrap();
        value["transfers"] = Value::Array(vec![]);
        assert_eq!(validate_report(&value), None);
        let mut value = serde_json::from_str::<Value>(&valid_json()).unwrap();
        value["first_of_month"] = Value::from("true");
        assert_eq!(validate_report(&value), None);
        assert_eq!(validate_report(&Value::Null), None);
        assert_eq!(validate_report(&Value::Array(vec![])), None);
    }

    #[test]
    fn build_rows_keeps_every_dimension_and_skips_zeros() {
        let report = valid_report();
        assert_eq!(
            build_rows(&report, "2026-12-29"),
            vec![
                UsageRow {
                    day: "2026-12-29".into(),
                    name: "system".into(),
                    value: "macos".into(),
                    count: 1
                },
                UsageRow {
                    day: "2026-12-29".into(),
                    name: "day_use".into(),
                    value: "all".into(),
                    count: 1
                },
                UsageRow {
                    day: "2026-12-29".into(),
                    name: "month_use".into(),
                    value: "all".into(),
                    count: 1
                },
                UsageRow {
                    day: "2026-12-29".into(),
                    name: "found_device".into(),
                    value: "yes".into(),
                    count: 1
                },
                UsageRow {
                    day: "2026-12-29".into(),
                    name: "transfers".into(),
                    value: "completed".into(),
                    count: 3
                },
                UsageRow {
                    day: "2026-12-29".into(),
                    name: "transfers".into(),
                    value: "canceled".into(),
                    count: 1
                },
                UsageRow {
                    day: "2026-12-29".into(),
                    name: "failure".into(),
                    value: "connection_lost".into(),
                    count: 1
                },
                UsageRow {
                    day: "2026-12-29".into(),
                    name: "route".into(),
                    value: "local".into(),
                    count: 3
                },
                UsageRow {
                    day: "2026-12-29".into(),
                    name: "route".into(),
                    value: "direct".into(),
                    count: 1
                },
            ]
        );
        let mut report = valid_report();
        report.first_of_month = false;
        report.found_device = false;
        report.completed = 0;
        report.canceled = 0;
        report.failed = vec![("timeout".to_owned(), 0)];
        report.routes = vec![
            ("local".to_owned(), 0),
            ("direct".to_owned(), 0),
            ("relay".to_owned(), 0),
        ];
        let rows = build_rows(&report, "2026-12-29");
        assert!(!rows.iter().any(|row| row.name == "month_use"));
        assert_eq!(
            rows.iter().find(|row| row.name == "found_device"),
            Some(&UsageRow {
                day: "2026-12-29".into(),
                name: "found_device".into(),
                value: "no".into(),
                count: 1,
            })
        );
        // system, day_use and found_device only: month_use is off and
        // every counted row is zero.
        assert_eq!(rows.len(), 3);
    }

    #[test]
    fn dates_use_the_utc_day() {
        assert_eq!(utc_day(1_798_588_799), "2026-12-29"); // 2026-12-29T23:59:59Z
        assert_eq!(utc_day(1_767_225_600), "2026-01-01");
        assert_eq!(retention_cutoff_day(NOW), "2024-12-29");
        assert_eq!(retention_cutoff_day(1_709_208_000), "2022-02-28"); // 2024-02-29T12:00:00Z
        assert_eq!(days_from_civil(2026, 12, 29), (NOW / 86_400) as i64);
    }
}

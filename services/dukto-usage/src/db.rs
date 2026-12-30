use std::sync::{Arc, Mutex};

use rusqlite::{params, Connection};
use thiserror::Error;

use crate::validate::{build_rows, retention_cutoff_day, DailyReport, UsageRow};

pub const MAX_DISTINCT_VERSIONS: u32 = 40;

const UPSERT_SQL: &str = "INSERT INTO usage (day, name, value, count) VALUES (?, ?, ?, ?)
ON CONFLICT(day, name, value) DO UPDATE SET count = count + excluded.count";

// One statement, so the cap is decided under the write lock: an existing
// version is incremented, a new version is inserted while fewer than 40
// distinct versions exist for the day, and any further new version is
// counted under "other". "other" can never be a real version, because a
// version is three numbers.
const VERSION_SQL: &str = "INSERT INTO usage (day, name, value, count)
SELECT ?, 'version',
CASE WHEN EXISTS (SELECT 1 FROM usage WHERE day = ? AND name = 'version' AND value = ?) THEN ?
WHEN (SELECT COUNT(*) FROM usage WHERE day = ? AND name = 'version' AND value <> 'other') < 40 THEN ?
ELSE 'other' END, 1
ON CONFLICT(day, name, value) DO UPDATE SET count = count + 1";

const PURGE_SQL: &str = "DELETE FROM usage WHERE day < ?";

const CREATE_TABLE_SQL: &str = "CREATE TABLE IF NOT EXISTS usage (
  day TEXT NOT NULL,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, name, value)
) WITHOUT ROWID";

#[derive(Debug, Error)]
pub enum DbError {
    #[error("sqlite error")]
    Sqlite(#[from] rusqlite::Error),
    #[error("database user_version {0} is newer than this program supports")]
    UnsupportedVersion(u32),
}

/// Fixed, non-sensitive name for a storage failure, for logs only.
/// The SQLite message itself is never logged.
pub fn storage_error_kind(error: &rusqlite::Error) -> &'static str {
    match error {
        rusqlite::Error::SqliteFailure(_, _) => "sqlite",
        rusqlite::Error::SqliteSingleThreadedMode => "sqlite",
        rusqlite::Error::FromSqlConversionFailure(_, _, _) => "conversion",
        rusqlite::Error::IntegralValueOutOfRange(_, _) => "range",
        rusqlite::Error::Utf8Error(_, _) => "utf8",
        rusqlite::Error::NulError(_) => "nul",
        rusqlite::Error::InvalidParameterName(_) => "parameters",
        rusqlite::Error::InvalidPath(_) => "path",
        rusqlite::Error::ExecuteReturnedResults => "execute-results",
        rusqlite::Error::QueryReturnedNoRows => "no-rows",
        rusqlite::Error::QueryReturnedMoreThanOneRow => "rows",
        rusqlite::Error::InvalidColumnIndex(_) => "column",
        rusqlite::Error::InvalidColumnName(_) => "column",
        rusqlite::Error::InvalidColumnType(_, _, _) => "column-type",
        rusqlite::Error::StatementChangedRows(_) => "rows",
        rusqlite::Error::ToSqlConversionFailure(_) => "conversion",
        rusqlite::Error::Empty => "empty",
        rusqlite::Error::InvalidQuery => "query",
        rusqlite::Error::MultipleStatement => "query",
        rusqlite::Error::InvalidParameterCount(_, _) => "parameters",
        rusqlite::Error::SqlInputError { .. } => "sql-input",
        _ => "other",
    }
}

pub struct Store {
    conn: Arc<Mutex<Connection>>,
}

impl std::fmt::Debug for Store {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.debug_struct("Store").finish_non_exhaustive()
    }
}

impl Store {
    pub fn open(path: &str) -> Result<Self, DbError> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA busy_timeout = 5000;
             PRAGMA synchronous = FULL;",
        )?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version > 1 {
            return Err(DbError::UnsupportedVersion(version as u32));
        }
        conn.execute_batch(CREATE_TABLE_SQL)?;
        if version == 0 {
            conn.execute_batch("PRAGMA user_version = 1;")?;
        }
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// One report is one transaction: all rows or none.
    pub fn insert_report(&self, report: &DailyReport, day: &str) -> Result<(), rusqlite::Error> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        tx.execute(
            VERSION_SQL,
            params![
                day,
                day,
                &report.version,
                &report.version,
                day,
                &report.version
            ],
        )?;
        for row in build_rows(report, day) {
            tx.execute(UPSERT_SQL, params![row.day, row.name, row.value, row.count])?;
        }
        tx.commit()
    }

    pub fn purge(&self, now_unix: u64) -> Result<(), rusqlite::Error> {
        let conn = self.lock();
        conn.execute(PURGE_SQL, params![retention_cutoff_day(now_unix)])?;
        Ok(())
    }

    /// Read every row, ordered by name then value. Used by tests only;
    /// the service never reads its own totals over HTTP.
    pub fn all_rows(&self) -> Result<Vec<UsageRow>, rusqlite::Error> {
        let conn = self.lock();
        let mut statement =
            conn.prepare("SELECT day, name, value, count FROM usage ORDER BY name, value")?;
        let rows = statement
            .query_map([], |row| {
                Ok(UsageRow {
                    day: row.get(0)?,
                    name: row.get(1)?,
                    value: row.get(2)?,
                    count: row.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>();
        rows
    }

    /// Test-only: make every insert of a `direct` route row fail, so the
    /// handler test can exercise the storage-failure answer.
    #[cfg(test)]
    pub(crate) fn install_failing_trigger(&self) -> Result<(), rusqlite::Error> {
        self.lock().execute_batch(
            "CREATE TRIGGER fail_last BEFORE INSERT ON usage \
             WHEN NEW.name = 'route' AND NEW.value = 'direct' \
             BEGIN SELECT RAISE(ABORT, 'full'); END",
        )
    }

    #[cfg(test)]
    fn open_in_memory() -> Result<Self, DbError> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;")?;
        conn.execute_batch(CREATE_TABLE_SQL)?;
        conn.execute_batch("PRAGMA user_version = 1;")?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::validate::validate_report;
    use serde_json::Value;

    const NOW: u64 = 1_798_545_600; // 2026-12-29T12:00:00Z

    fn report_for(version: &str) -> DailyReport {
        let text = format!(
            r#"{{"list":1,"version":"{version}","system":"macos","first_of_month":true,"found_device":true,"transfers":{{"completed":3,"canceled":1,"failed":{{"connection_lost":1}}}},"routes":{{"local":3,"direct":1,"relay":0}}}}"#
        );
        validate_report(&serde_json::from_str::<Value>(&text).unwrap()).expect("fixture validates")
    }

    #[test]
    fn open_creates_one_without_rowid_table_and_version_1() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("usage.db");
        let store = Store::open(path.to_str().unwrap()).unwrap();
        let conn = store.lock();
        let journal_mode: String = conn
            .query_row("PRAGMA journal_mode", [], |row| row.get(0))
            .unwrap();
        assert_eq!(journal_mode.to_ascii_lowercase(), "wal");
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 1);
        let sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'usage'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(sql.contains("WITHOUT ROWID"), "sql: {sql}");
        assert!(sql.contains("PRIMARY KEY (day, name, value)"), "sql: {sql}");
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);
    }

    #[test]
    fn open_refuses_a_newer_user_version() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("usage.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch("PRAGMA user_version = 2;").unwrap();
        }
        assert!(matches!(
            Store::open(path.to_str().unwrap()),
            Err(DbError::UnsupportedVersion(2))
        ));
    }

    #[test]
    fn version_cap_puts_the_41st_new_version_under_other() {
        let store = Store::open_in_memory().unwrap();
        for index in 0..45 {
            store
                .insert_report(&report_for(&format!("1.0.{index}")), "2026-12-29")
                .unwrap();
        }
        let rows = store.all_rows().unwrap();
        let versions: Vec<_> = rows.iter().filter(|row| row.name == "version").collect();
        assert_eq!(versions.len(), 41);
        assert_eq!(
            versions.iter().filter(|row| row.value != "other").count(),
            40
        );
        assert_eq!(
            versions
                .iter()
                .find(|row| row.value == "other")
                .map(|row| row.count),
            Some(5)
        );
    }

    #[test]
    fn known_version_after_the_40th_increments_and_new_goes_to_other() {
        let store = Store::open_in_memory().unwrap();
        for index in 0..40 {
            store
                .insert_report(&report_for(&format!("1.0.{index}")), "2026-12-29")
                .unwrap();
        }
        store
            .insert_report(&report_for("1.0.0"), "2026-12-29")
            .unwrap();
        store
            .insert_report(&report_for("2.0.0"), "2026-12-29")
            .unwrap();
        let rows = store.all_rows().unwrap();
        assert_eq!(
            rows.iter()
                .find(|row| row.name == "version" && row.value == "1.0.0")
                .map(|row| row.count),
            Some(2)
        );
        assert_eq!(
            rows.iter()
                .find(|row| row.name == "version" && row.value == "other")
                .map(|row| row.count),
            Some(1)
        );
        assert!(!rows.iter().any(|row| row.value == "2.0.0"));
    }

    #[test]
    fn version_cap_is_per_day_and_counts_accumulate() {
        let store = Store::open_in_memory().unwrap();
        for index in 0..40 {
            store
                .insert_report(&report_for(&format!("1.0.{index}")), "2026-12-28")
                .unwrap();
        }
        store
            .insert_report(&report_for("9.9.9"), "2026-12-29")
            .unwrap();
        store
            .insert_report(&report_for("9.9.9"), "2026-12-29")
            .unwrap();
        let rows = store.all_rows().unwrap();
        let day_rows: Vec<_> = rows
            .iter()
            .filter(|row| row.day == "2026-12-29" && row.name == "version")
            .collect();
        assert_eq!(day_rows.len(), 1);
        assert_eq!(day_rows[0].count, 2);
    }

    #[test]
    fn a_failing_row_writes_none_of_the_report() {
        let store = Store::open_in_memory().unwrap();
        {
            let conn = store.lock();
            conn.execute_batch(
                "CREATE TRIGGER fail_last BEFORE INSERT ON usage \
                 WHEN NEW.name = 'route' AND NEW.value = 'direct' \
                 BEGIN SELECT RAISE(ABORT, 'full'); END",
            )
            .unwrap();
        }
        assert!(store
            .insert_report(&report_for("0.4.0"), "2026-12-29")
            .is_err());
        assert_eq!(store.all_rows().unwrap(), Vec::<UsageRow>::new());
    }

    #[test]
    fn purge_keeps_the_day_exactly_24_months_old() {
        let store = Store::open_in_memory().unwrap();
        let insert = |day: &str| {
            store
                .lock()
                .execute(UPSERT_SQL, params![day, "day_use", "all", 1])
                .unwrap();
        };
        insert("2024-12-28");
        insert("2024-12-29");
        insert("2026-12-29");
        store.purge(NOW).unwrap();
        let days: Vec<_> = store
            .all_rows()
            .unwrap()
            .into_iter()
            .map(|row| row.day)
            .collect();
        assert_eq!(days, vec!["2024-12-29", "2026-12-29"]);
    }

    #[test]
    fn storage_error_kind_is_a_fixed_name() {
        let store = Store::open_in_memory().unwrap();
        {
            let conn = store.lock();
            conn.execute_batch("DROP TABLE usage").unwrap();
        }
        let error = store.purge(NOW).unwrap_err();
        assert_eq!(storage_error_kind(&error), "sqlite");
        assert!(!error.to_string().contains("2026"));
    }
}

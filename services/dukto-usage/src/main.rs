use std::{net::SocketAddr, path::Path, sync::Arc};

use dukto_usage::{
    db::{storage_error_kind, DbError, Store},
    log_filter,
    ratelimit::spawn_sweep_task,
    spawn_daily_purge_task, validate_bind, Clock, MonotonicClock, RateLimiter, SystemClock,
    SystemMonotonicClock, UsageState, SHUTDOWN_TIMEOUT,
};

fn fail<T>(message: impl Into<String>) -> Result<T, Box<dyn std::error::Error>> {
    Err(Box::<dyn std::error::Error>::from(message.into()))
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(log_filter())
        .init();

    let bind: SocketAddr = match std::env::var("DUKTO_USAGE_BIND")
        .unwrap_or_else(|_| "127.0.0.1:8091".to_owned())
        .parse()
    {
        Ok(bind) => bind,
        Err(_) => return fail("DUKTO_USAGE_BIND is not a socket address"),
    };
    let allow_proxy_bind = matches!(
        std::env::var("DUKTO_USAGE_ALLOW_PROXY_BIND").as_deref(),
        Ok("1" | "true")
    );
    if let Err(message) = validate_bind(bind, allow_proxy_bind) {
        return fail(format!("DUKTO_USAGE_BIND: {message}"));
    }

    let database = match std::env::var("DUKTO_USAGE_DATABASE") {
        Ok(database) => database,
        Err(_) => return fail("DUKTO_USAGE_DATABASE is required"),
    };
    if let Some(parent) = Path::new(&database).parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            return fail(format!(
                "DUKTO_USAGE_DATABASE folder does not exist: {}",
                parent.display()
            ));
        }
    }
    let store = match Store::open(&database) {
        Ok(store) => Arc::new(store),
        Err(DbError::UnsupportedVersion(version)) => {
            return fail(format!(
                "database user_version {version} is newer than this program supports"
            ));
        }
        Err(DbError::Sqlite(_)) => return fail("cannot open the database"),
    };
    let clock: Arc<dyn Clock> = Arc::new(SystemClock);

    // Purge at startup; a failure does not stop the program.
    let startup_purged_day = {
        let store = Arc::clone(&store);
        let now = clock.now_unix();
        match tokio::task::spawn_blocking(move || store.purge(now)).await {
            Ok(Ok(())) => Some(dukto_usage::validate::utc_day(now)),
            Ok(Err(error)) => {
                tracing::error!(kind = storage_error_kind(&error), "usage purge failed");
                None
            }
            Err(_) => {
                tracing::error!(kind = "join", "usage purge failed");
                None
            }
        }
    };

    // The limiter uses only a monotonic clock; the wall clock above
    // is for the report day and the purge only.
    let monotonic: Arc<dyn MonotonicClock> = Arc::new(SystemMonotonicClock::new());
    let limiter = Arc::new(RateLimiter::new(monotonic));
    let _sweep_task = spawn_sweep_task(limiter.clone());
    let _purge_task = spawn_daily_purge_task(Arc::clone(&store), clock.clone(), startup_purged_day);
    let state = UsageState::new(store, limiter, clock);

    let listener = tokio::net::TcpListener::bind(bind).await?;
    tracing::info!(%bind, "dukto usage listening");
    dukto_usage::serve(listener, state, shutdown_signal(), SHUTDOWN_TIMEOUT).await?;
    tracing::info!("dukto usage stopped");
    Ok(())
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        let mut sigterm =
            match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
                Ok(signal) => signal,
                Err(_) => {
                    let _ = tokio::signal::ctrl_c().await;
                    return;
                }
            };
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = sigterm.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

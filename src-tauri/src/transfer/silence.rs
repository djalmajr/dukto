use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};
use tokio::time::Instant;

const CHECK_EVERY: Duration = Duration::from_secs(1);
/// Each device sends a packet at least every five seconds and confirms the ones it gets, also while
/// it writes a file to the disk. Two of them can get lost before the other device counts as silent.
const SILENT_AFTER: Duration = Duration::from_secs(12);

#[derive(Clone, Serialize)]
struct Silence {
    transfer_id: String,
    silent: bool,
}

/// Tells the interface when the other device of a transfer goes silent and when it is back.
/// The connection only fails after a longer time, because Wi-Fi can stall and then recover.
pub(crate) struct SilenceWatch(tauri::async_runtime::JoinHandle<()>);

impl SilenceWatch {
    /// `received` counts the packets that came from the other device.
    pub(crate) fn start<R: Runtime>(
        app: &AppHandle<R>,
        transfer_id: &str,
        received: impl Fn() -> u64 + Send + 'static,
    ) -> Self {
        let app = app.clone();
        let transfer_id = transfer_id.to_owned();
        Self(tauri::async_runtime::spawn(watch(
            received,
            CHECK_EVERY,
            SILENT_AFTER,
            move |silent| {
                let transfer_id = transfer_id.clone();
                let _ = app.emit(
                    "transfer:silent",
                    Silence {
                        transfer_id,
                        silent,
                    },
                );
            },
        )))
    }
}

impl Drop for SilenceWatch {
    fn drop(&mut self) {
        self.0.abort();
    }
}

async fn watch(
    received: impl Fn() -> u64,
    check_every: Duration,
    silent_after: Duration,
    report: impl Fn(bool),
) {
    let mut count = received();
    let mut heard = Instant::now();
    let mut silent = false;
    loop {
        let checked = Instant::now();
        tokio::time::sleep(check_every).await;
        // This device was paused, so it could not hear the other one.
        let paused = checked.elapsed() > check_every * 3;
        let current = received();
        if current != count || paused {
            count = current;
            heard = Instant::now();
        }
        if silent != (heard.elapsed() >= silent_after) {
            silent = !silent;
            report(silent);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

    use super::*;
    use crate::transfer::quic::create_endpoint;

    /// A phone pauses an app that leaves the screen. The time that it slept is not a silence.
    #[tokio::test]
    async fn a_pause_of_this_device_is_not_a_silence_of_the_other_one() {
        let (report, reports) = mpsc::channel();
        let watch = tokio::spawn(watch(
            || 0,
            Duration::from_millis(50),
            Duration::from_millis(1_000),
            move |silent| report.send(silent).unwrap(),
        ));
        tokio::time::sleep(Duration::from_millis(100)).await;

        // The test runs on one thread, so this stops the watch as well.
        std::thread::sleep(Duration::from_millis(1_500));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(reports.try_recv().is_err());

        tokio::time::sleep(Duration::from_millis(1_500)).await;
        assert_eq!(reports.try_recv(), Ok(true));
        watch.abort();
    }

    /// The other device stops for some seconds, as when it sleeps or leaves the network. A thread
    /// that is blocked answers nothing, so its connection is as silent as a real one.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_connection_without_data_is_not_silent_but_a_stopped_device_is() {
        let (address_sender, address) = mpsc::channel();
        let (stop, stopped) = mpsc::channel::<Duration>();
        std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            runtime.block_on(async {
                let endpoint = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();
                address_sender.send(endpoint.local_addr().unwrap()).unwrap();
                let _connection = endpoint.accept().await.unwrap().await.unwrap();
                loop {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                    match stopped.try_recv() {
                        Ok(time) => std::thread::sleep(time),
                        Err(mpsc::TryRecvError::Empty) => {}
                        Err(mpsc::TryRecvError::Disconnected) => return,
                    }
                }
            });
        });
        let endpoint = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();
        let connection = endpoint
            .connect(address.recv().unwrap(), "localhost")
            .unwrap()
            .await
            .unwrap();
        let (report, reports) = mpsc::channel();
        let watched = connection.clone();
        let silent_after = Duration::from_secs(7);
        let watch = tokio::spawn(watch(
            move || watched.stats().udp_rx.datagrams,
            Duration::from_millis(100),
            silent_after,
            move |silent| report.send(silent).unwrap(),
        ));

        // No data at all, only the packets that keep the connection alive.
        tokio::time::sleep(Duration::from_secs(9)).await;
        assert!(reports.try_recv().is_err());

        stop.send(Duration::from_secs(14)).unwrap();
        let next = |limit| {
            tokio::task::block_in_place(|| reports.recv_timeout(Duration::from_secs(limit)))
        };
        assert_eq!(next(13), Ok(true));
        assert_eq!(next(20), Ok(false));
        assert!(connection.close_reason().is_none());
        watch.abort();
    }
}

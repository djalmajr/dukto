use std::collections::HashMap;
use std::net::{IpAddr, ToSocketAddrs};
use std::os::fd::RawFd;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use tokio::sync::broadcast;

use crate::state::device::DeviceIdentity;

use super::dns_sd::{
    self, BrowseEvent, DnsSdError, Operation, Reply, ResolvedService, ServiceInstance,
};
use super::types::*;

#[derive(Debug, Clone)]
pub enum DiscoveryEvent {
    PeerFound(PeerInfo),
    PeerRemoved(String),
    /// Whether iOS keeps Dukto out of the local network. Sent only when it changes.
    LocalNetworkDenied(bool),
}

const SERVICE_REGTYPE: &str = "_dukto._tcp";
const PEER_REMOVAL_GRACE: Duration = Duration::from_secs(5);
const EVENT_LOOP_POLL_INTERVAL: Duration = Duration::from_millis(200);
const RESTART_DELAY: Duration = Duration::from_secs(1);
/// iOS refuses a new browse at once and says nothing when it allows one.
const REFUSAL_WAIT: Duration = Duration::from_secs(2);
/// The first refusal can belong to the browse that makes iOS ask, before the person answers.
const REFUSALS_TO_WARN: u32 = 2;

struct PendingRemoval {
    fullname: String,
    deadline: Instant,
}

#[derive(Default)]
struct DiscoveryState {
    active_services: HashMap<ServiceInstance, String>,
    pending_removals: HashMap<String, PendingRemoval>,
}

impl DiscoveryState {
    fn add(&mut self, instance: ServiceInstance, device_id: String) {
        self.pending_removals.remove(&device_id);
        self.active_services.insert(instance, device_id);
    }

    /// Removes the device after a grace period, unless another service still announces it.
    fn remove(&mut self, instance: &ServiceInstance, now: Instant) {
        let Some(device_id) = self.active_services.remove(instance) else {
            return;
        };
        if self.active_services.values().any(|id| id == &device_id) {
            return;
        }
        self.pending_removals.insert(
            device_id,
            PendingRemoval {
                fullname: service_fullname(instance),
                deadline: now + PEER_REMOVAL_GRACE,
            },
        );
    }

    fn remove_all(&mut self, now: Instant) {
        let instances: Vec<_> = self.active_services.keys().cloned().collect();
        for instance in instances {
            self.remove(&instance, now);
        }
    }

    /// Returns the full service name of each device whose grace period ended.
    fn take_expired(&mut self, now: Instant) -> Vec<String> {
        let mut expired = Vec::new();
        self.pending_removals.retain(|_, removal| {
            let keep = removal.deadline > now;
            if !keep {
                expired.push(removal.fullname.clone());
            }
            keep
        });
        expired
    }
}

struct NativeWorker {
    stop: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
}

impl NativeWorker {
    /// Calls `poll` on a new thread until the worker stops.
    fn spawn(name: &str, mut poll: impl FnMut() + Send + 'static) -> std::io::Result<Self> {
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = stop.clone();
        let join = std::thread::Builder::new()
            .name(name.into())
            .spawn(move || {
                while !thread_stop.load(Ordering::Acquire) {
                    poll();
                }
            })?;
        Ok(Self {
            stop,
            join: Some(join),
        })
    }

    fn shutdown(mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

impl Drop for NativeWorker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

pub struct MdnsDiscovery {
    own_device_id: String,
    port: u16,
    regtype: String,
    registration: Mutex<Option<NativeWorker>>,
    browser: Mutex<Option<NativeWorker>>,
    event_tx: broadcast::Sender<DiscoveryEvent>,
}

pub struct DiscoveryHandle {
    inner: Mutex<Option<MdnsDiscovery>>,
}

impl DiscoveryHandle {
    pub fn new(discovery: MdnsDiscovery) -> Self {
        Self {
            inner: Mutex::new(Some(discovery)),
        }
    }

    pub fn shutdown(&self) {
        if let Some(discovery) = self.inner.lock().unwrap().take() {
            discovery.shutdown();
        }
    }

    pub fn update_identity(
        &self,
        device: &DeviceIdentity,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let mut guard = self.inner.lock().unwrap();
        let discovery = guard.as_mut().ok_or("Discovery is not running")?;
        discovery.update_identity(device)
    }
}

impl Drop for DiscoveryHandle {
    fn drop(&mut self) {
        self.shutdown();
    }
}

impl MdnsDiscovery {
    pub fn new(
        device: &DeviceIdentity,
        port: u16,
    ) -> Result<(Self, broadcast::Receiver<DiscoveryEvent>), Box<dyn std::error::Error>> {
        Self::with_regtype(device, port, SERVICE_REGTYPE)
    }

    fn with_regtype(
        device: &DeviceIdentity,
        port: u16,
        regtype: &str,
    ) -> Result<(Self, broadcast::Receiver<DiscoveryEvent>), Box<dyn std::error::Error>> {
        let (event_tx, event_rx) = broadcast::channel(64);
        let registration = start_registration(device, port, regtype)?;

        tracing::info!(
            service_type = regtype,
            instance = %device.device_id,
            port,
            "Native Bonjour service registered"
        );

        Ok((
            Self {
                own_device_id: device.device_id.clone(),
                port,
                regtype: regtype.into(),
                registration: Mutex::new(Some(registration)),
                browser: Mutex::new(None),
                event_tx,
            },
            event_rx,
        ))
    }

    /// `app_is_active` runs on the thread of the search each time that the search starts.
    pub fn start_browsing(
        &self,
        app_is_active: impl Fn() -> bool + Send + 'static,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let mut browser_guard = self.browser.lock().unwrap();
        if browser_guard.is_some() {
            return Ok(());
        }

        let mut browser = Browser::new(
            self.regtype.clone(),
            self.own_device_id.clone(),
            self.event_tx.clone(),
            app_is_active,
        )?;
        *browser_guard = Some(NativeWorker::spawn(
            "dukto-ios-bonjour-browser",
            move || browser.poll(EVENT_LOOP_POLL_INTERVAL),
        )?);
        tracing::debug!(service_type = %self.regtype, "Native Bonjour browse started");
        Ok(())
    }

    fn update_identity(
        &mut self,
        device: &DeviceIdentity,
    ) -> Result<(), Box<dyn std::error::Error>> {
        if device.device_id != self.own_device_id {
            return Err("Cannot replace the discovery device id".into());
        }

        let new_registration = start_registration(device, self.port, &self.regtype)?;
        let old_registration = self.registration.lock().unwrap().replace(new_registration);
        if let Some(worker) = old_registration {
            worker.shutdown();
        }
        tracing::info!(display_name = %device.display_name, "Native Bonjour identity updated");
        Ok(())
    }

    pub fn shutdown(self) {
        if let Some(worker) = self.browser.into_inner().unwrap() {
            worker.shutdown();
        }
        if let Some(worker) = self.registration.into_inner().unwrap() {
            worker.shutdown();
        }
        tracing::info!("Native Bonjour discovery stopped");
    }
}

fn start_registration(
    device: &DeviceIdentity,
    port: u16,
    regtype: &str,
) -> Result<NativeWorker, Box<dyn std::error::Error>> {
    let mut registration = Registration::new(device, port, regtype)?;
    Ok(NativeWorker::spawn(
        "dukto-ios-bonjour-register",
        move || registration.poll(EVENT_LOOP_POLL_INTERVAL),
    )?)
}

/// Announces this device.
struct Registration {
    name: String,
    regtype: String,
    port: u16,
    txt: Vec<(String, String)>,
    operation: Option<Operation<String>>,
    restart_at: Instant,
    /// iOS never starts again a request that it refused, so this one is repeated.
    denied: bool,
}

impl Registration {
    fn new(device: &DeviceIdentity, port: u16, regtype: &str) -> Result<Self, DnsSdError> {
        let mut registration = Self {
            name: device.device_id.clone(),
            regtype: regtype.into(),
            port,
            txt: PeerInfo {
                device_id: device.device_id.clone(),
                display_name: device.display_name.clone(),
                hostname: device.hostname.clone(),
                platform: device.platform.clone(),
                addresses: Vec::new(),
                port,
                protocol_version: PROTOCOL_VERSION.into(),
            }
            .to_txt_properties(),
            operation: None,
            restart_at: Instant::now(),
            denied: false,
        };
        registration.start()?;
        Ok(registration)
    }

    fn start(&mut self) -> Result<(), DnsSdError> {
        match dns_sd::register(&self.name, &self.regtype, self.port, &self.txt) {
            Ok(operation) => self.operation = Some(operation),
            Err(error) if error.is_permission_denied() => self.refused(),
            Err(error) => return Err(error),
        }
        Ok(())
    }

    fn stop(&mut self) {
        self.operation = None;
        self.restart_at = Instant::now() + RESTART_DELAY;
    }

    fn refused(&mut self) {
        self.stop();
        if !std::mem::replace(&mut self.denied, true) {
            tracing::warn!("iOS does not let Dukto announce itself on the local network");
        }
    }

    fn poll(&mut self, timeout: Duration) {
        let Some(operation) = &self.operation else {
            // Whoever stops this thread waits for it, so it never sleeps longer than `timeout`.
            let left = self.restart_at.saturating_duration_since(Instant::now());
            if !left.is_zero() {
                std::thread::sleep(left.min(timeout));
                return;
            }
            match self.start() {
                Ok(()) if self.denied => {}
                Ok(()) => tracing::info!("Native Bonjour registration restarted"),
                Err(error) => {
                    tracing::warn!(%error, "Could not restart the Bonjour registration");
                    self.restart_at = Instant::now() + RESTART_DELAY;
                }
            }
            return;
        };
        if !wait_readable(&[operation.socket()], timeout)[0] {
            return;
        }
        match operation.read() {
            Ok(replies) => {
                for reply in replies {
                    match reply {
                        Ok(name) => {
                            self.denied = false;
                            tracing::debug!(%name, "Native Bonjour registration confirmed")
                        }
                        Err(error) if error.is_permission_denied() => return self.refused(),
                        Err(error) => {
                            tracing::warn!(%error, "Native Bonjour registration failed")
                        }
                    }
                }
            }
            Err(error) if error.is_permission_denied() => self.refused(),
            Err(error) => {
                tracing::warn!(%error, "Native Bonjour registration stopped");
                self.stop();
            }
        }
    }
}

/// Finds services and resolves each one in its own operation. A service that never answers, such
/// as the entry of a device that disappeared, therefore cannot delay the others.
struct Browser {
    regtype: String,
    own_device_id: String,
    event_tx: broadcast::Sender<DiscoveryEvent>,
    app_is_active: Box<dyn Fn() -> bool + Send>,
    state: Arc<Mutex<DiscoveryState>>,
    browse: Option<Operation<BrowseEvent>>,
    restart_at: Instant,
    started_at: Instant,
    started_active: bool,
    /// iOS refused the last browse. The person may not have answered the question yet.
    refused: bool,
    /// Refusals in a row of browses that started with the app active.
    active_refusals: u32,
    /// The person did not allow the local network.
    denied: bool,
    resolving: HashMap<ServiceInstance, Operation<ResolvedService>>,
}

impl Browser {
    fn new(
        regtype: String,
        own_device_id: String,
        event_tx: broadcast::Sender<DiscoveryEvent>,
        app_is_active: impl Fn() -> bool + Send + 'static,
    ) -> Result<Self, DnsSdError> {
        let mut browser = Self {
            browse: None,
            regtype,
            own_device_id,
            event_tx,
            app_is_active: Box::new(app_is_active),
            state: Arc::default(),
            restart_at: Instant::now(),
            started_at: Instant::now(),
            started_active: false,
            refused: false,
            active_refusals: 0,
            denied: false,
            resolving: HashMap::new(),
        };
        browser.start()?;
        Ok(browser)
    }

    fn start(&mut self) -> Result<(), DnsSdError> {
        self.started_active = (self.app_is_active)();
        if !self.started_active {
            self.active_refusals = 0;
        }
        match dns_sd::browse(&self.regtype) {
            Ok(browse) => {
                self.browse = Some(browse);
                self.started_at = Instant::now();
            }
            Err(error) if error.is_permission_denied() => self.refused(),
            Err(error) => return Err(error),
        }
        Ok(())
    }

    fn stop(&mut self) {
        self.browse = None;
        self.restart_at = Instant::now() + RESTART_DELAY;
        self.resolving.clear();
        // The new browse reports the devices that are still there.
        self.state.lock().unwrap().remove_all(Instant::now());
    }

    /// iOS never starts again a browse that it refused, not even after the person allows it in
    /// Settings, so the browse is repeated until iOS accepts one.
    ///
    /// iOS may also refuse while its question is still open. The question makes the app inactive,
    /// so only a browse that started with the app active says what the person chose. The browse that
    /// opens the question can start before it, so one refusal is not enough.
    fn refused(&mut self) {
        if !std::mem::replace(&mut self.refused, true) {
            tracing::info!(
                app_active = self.started_active,
                "iOS refused the search on the local network"
            );
        }
        if self.started_active {
            self.active_refusals = self.active_refusals.saturating_add(1);
        }
        if self.active_refusals >= REFUSALS_TO_WARN {
            self.set_denied(true);
        }
        self.stop();
    }

    fn allowed(&mut self) {
        self.refused = false;
        self.active_refusals = 0;
        self.set_denied(false);
    }

    fn set_denied(&mut self, denied: bool) {
        if self.denied == denied {
            return;
        }
        self.denied = denied;
        if denied {
            tracing::warn!("iOS does not let Dukto find devices on the local network");
        } else {
            tracing::info!("iOS lets Dukto find devices on the local network again");
        }
        let _ = self
            .event_tx
            .send(DiscoveryEvent::LocalNetworkDenied(denied));
    }

    fn poll(&mut self, timeout: Duration) {
        self.restart_if_stopped();

        let resolving: Vec<ServiceInstance> = self.resolving.keys().cloned().collect();
        let sockets: Vec<RawFd> = resolving
            .iter()
            .map(|instance| self.resolving[instance].socket())
            .chain(self.browse.as_ref().map(Operation::socket))
            .collect();
        let readable = wait_readable(&sockets, timeout);

        for (instance, _) in resolving.iter().zip(&readable).filter(|(_, ready)| **ready) {
            self.read_resolve(instance);
        }
        if self.browse.is_some() && readable.last() == Some(&true) {
            self.read_browse();
        } else if self.browse.is_some() && self.started_at.elapsed() >= REFUSAL_WAIT {
            self.allowed();
        }

        for fullname in self.state.lock().unwrap().take_expired(Instant::now()) {
            tracing::info!(%fullname, "Peer removed after native Bonjour grace period");
            let _ = self.event_tx.send(DiscoveryEvent::PeerRemoved(fullname));
        }
    }

    /// The system closes the connection when it suspends the app or restarts its DNS service.
    fn restart_if_stopped(&mut self) {
        if self.browse.is_some() || Instant::now() < self.restart_at {
            return;
        }
        match self.start() {
            // Said once, by `refused`.
            Ok(()) if self.refused => {}
            Ok(()) => tracing::info!("Native Bonjour browse restarted"),
            Err(error) => {
                tracing::warn!(%error, "Could not restart the Bonjour browse");
                self.restart_at = Instant::now() + RESTART_DELAY;
            }
        }
    }

    fn read_browse(&mut self) {
        let Some(browse) = &self.browse else {
            return;
        };
        let replies = match browse.read() {
            Ok(replies) => replies,
            Err(error) if error.is_permission_denied() => return self.refused(),
            Err(error) => {
                tracing::warn!(%error, "Native Bonjour browse stopped");
                return self.stop();
            }
        };
        let refused =
            |reply: &Reply<_>| matches!(reply, Err(error) if error.is_permission_denied());
        if replies.iter().any(refused) {
            return self.refused();
        }
        if replies.iter().any(Result::is_ok) {
            self.allowed();
        }
        for reply in replies {
            match reply {
                Ok(BrowseEvent::Added(instance)) => match dns_sd::resolve(&instance) {
                    Ok(operation) => {
                        self.resolving.insert(instance, operation);
                    }
                    Err(error) => {
                        tracing::warn!(%error, name = %instance.name, "Could not resolve Bonjour service")
                    }
                },
                Ok(BrowseEvent::Removed(instance)) => {
                    self.resolving.remove(&instance);
                    self.state.lock().unwrap().remove(&instance, Instant::now());
                }
                Err(error) => tracing::warn!(%error, "Native Bonjour browse failed"),
            }
        }
    }

    fn read_resolve(&mut self, instance: &ServiceInstance) {
        let Some(operation) = self.resolving.get(instance) else {
            return;
        };
        let reply = match operation.read() {
            Ok(replies) => match replies.into_iter().next() {
                Some(reply) => reply,
                None => return,
            },
            Err(error) => Err(error),
        };
        self.resolving.remove(instance);
        match reply {
            Ok(service) => self.add_service(instance, service),
            Err(error) => {
                tracing::warn!(%error, name = %instance.name, "Could not resolve Bonjour service")
            }
        }
    }

    fn add_service(&self, instance: &ServiceInstance, service: ResolvedService) {
        let Some(mut peer) = PeerInfo::from_txt_records(&service.txt, Vec::new(), service.port)
        else {
            tracing::warn!(name = %instance.name, "Ignoring incomplete Bonjour service");
            return;
        };
        if peer.device_id == self.own_device_id {
            tracing::debug!("Skipping own device in native Bonjour discovery");
            return;
        }
        self.state
            .lock()
            .unwrap()
            .add(instance.clone(), peer.device_id.clone());

        let instance = instance.clone();
        let hostname = service.host;
        let state = Arc::clone(&self.state);
        let event_tx = self.event_tx.clone();
        // Looking up the host can take several seconds, so it runs outside this thread. The QUIC
        // endpoint only uses IPv4.
        tauri::async_runtime::spawn_blocking(move || {
            let addresses = match (hostname.as_str(), peer.port).to_socket_addrs() {
                Ok(addresses) => addresses
                    .map(|address| address.ip())
                    .filter(IpAddr::is_ipv4)
                    .collect::<Vec<_>>(),
                Err(error) => {
                    tracing::warn!(%error, %hostname, "Could not resolve Bonjour peer IPv4 address");
                    return;
                }
            };
            if preferred_ipv4_address(&addresses).is_none() {
                tracing::warn!(%hostname, "Bonjour peer has no usable IPv4 address");
                return;
            }
            peer.addresses = addresses;

            // Hold the lock while sending, so that a removal cannot come before this event.
            let state = state.lock().unwrap();
            if state.active_services.get(&instance) != Some(&peer.device_id) {
                return;
            }
            tracing::info!(
                device_id = %peer.device_id,
                display_name = %peer.display_name,
                fullname = %service_fullname(&instance),
                ipv4 = ?preferred_ipv4_address(&peer.addresses),
                "Peer found through native Bonjour"
            );
            let _ = event_tx.send(DiscoveryEvent::PeerFound(peer));
        });
    }
}

fn wait_readable(sockets: &[RawFd], timeout: Duration) -> Vec<bool> {
    dns_sd::wait_readable(sockets, timeout).unwrap_or_else(|error| {
        tracing::warn!(%error, "Could not wait for Bonjour events");
        std::thread::sleep(timeout);
        vec![false; sockets.len()]
    })
}

fn service_fullname(instance: &ServiceInstance) -> String {
    format!(
        "{}.{}.{}.",
        instance.name,
        instance.regtype.trim_matches('.'),
        instance.domain.trim_matches('.')
    )
}

#[cfg(test)]
mod tests {
    use super::super::dns_sd::test_support::{advertise_stale_entry, Denial, DENIAL};
    use super::*;

    const WAIT: Duration = Duration::from_secs(15);

    /// Each test uses its own service type, so it never sees real devices or another test.
    fn regtype(test: &str) -> String {
        format!("_dk{test}{}._tcp", std::process::id())
    }

    fn device(id: &str) -> DeviceIdentity {
        DeviceIdentity {
            device_id: id.into(),
            display_name: format!("Name of {id}"),
            hostname: format!("host-{id}"),
            platform: "macos".into(),
        }
    }

    fn start(id: &str, regtype: &str) -> (MdnsDiscovery, broadcast::Receiver<DiscoveryEvent>) {
        MdnsDiscovery::with_regtype(&device(id), 4242, regtype).unwrap()
    }

    fn start_on_another_thread(
        id: &'static str,
        regtype: &str,
    ) -> (MdnsDiscovery, broadcast::Receiver<DiscoveryEvent>) {
        let regtype = regtype.to_owned();
        std::thread::spawn(move || start(id, &regtype))
            .join()
            .unwrap()
    }

    /// Waits until a separate browse lists the entry, so that it comes first for the discovery.
    fn wait_until_listed(name: &str, regtype: &str) {
        let browse = dns_sd::browse(regtype).unwrap();
        let deadline = Instant::now() + WAIT;
        while Instant::now() < deadline {
            if !wait_readable(&[browse.socket()], EVENT_LOOP_POLL_INTERVAL)[0] {
                continue;
            }
            for event in browse.read().unwrap() {
                if matches!(event.unwrap(), BrowseEvent::Added(found) if found.name == name) {
                    return;
                }
            }
        }
        panic!("{name} was not listed");
    }

    async fn next_event(events: &mut broadcast::Receiver<DiscoveryEvent>) -> DiscoveryEvent {
        tokio::time::timeout(WAIT, events.recv())
            .await
            .expect("no discovery event")
            .unwrap()
    }

    async fn wait_until_found(events: &mut broadcast::Receiver<DiscoveryEvent>, id: &str) {
        match next_event(events).await {
            DiscoveryEvent::PeerFound(peer) => {
                assert_eq!(peer.device_id, id);
                assert_eq!(peer.display_name, format!("Name of {id}"));
                assert_eq!(peer.port, 4242);
                assert!(preferred_ipv4_address(&peer.addresses).is_some());
            }
            event => panic!("unexpected event: {event:?}"),
        }
    }

    #[tokio::test]
    async fn stale_entry_does_not_hide_other_devices() {
        let regtype = regtype("a");
        let _stale = advertise_stale_entry("stale", &regtype);
        wait_until_listed("stale", &regtype);

        let (discovery, mut events) = start("phone", &regtype);
        discovery.start_browsing(|| true).unwrap();
        // The stale entry is already being resolved when the other device appears.
        tokio::time::sleep(Duration::from_secs(1)).await;
        let _laptop = start("laptop", &regtype);

        wait_until_found(&mut events, "laptop").await;
    }

    #[tokio::test]
    async fn device_behind_a_stale_entry_is_found_when_it_returns() {
        let regtype = regtype("b");
        let _stale = advertise_stale_entry("laptop", &regtype);
        wait_until_listed("laptop", &regtype);

        let (discovery, mut events) = start("phone", &regtype);
        discovery.start_browsing(|| true).unwrap();
        tokio::time::sleep(Duration::from_secs(1)).await;
        let _laptop = start("laptop", &regtype);

        wait_until_found(&mut events, "laptop").await;
    }

    #[tokio::test]
    async fn device_is_removed_when_it_leaves_and_found_when_it_returns() {
        let regtype = regtype("c");
        let (discovery, mut events) = start("phone", &regtype);
        discovery.start_browsing(|| true).unwrap();

        let (laptop, _) = start("laptop", &regtype);
        wait_until_found(&mut events, "laptop").await;

        laptop.shutdown();
        loop {
            match next_event(&mut events).await {
                // The Mac may announce the device on more than one network interface.
                DiscoveryEvent::PeerFound(peer) => assert_eq!(peer.device_id, "laptop"),
                DiscoveryEvent::PeerRemoved(fullname) => {
                    assert_eq!(fullname, format!("laptop.{regtype}.local."));
                    break;
                }
                event => panic!("unexpected event: {event:?}"),
            }
        }

        let _laptop = start("laptop", &regtype);
        wait_until_found(&mut events, "laptop").await;
    }

    /// Simulates iOS closing the connection to its DNS service, as when it suspends the app.
    fn close_connection<T>(operation: &Option<Operation<T>>) {
        let socket = operation.as_ref().unwrap().socket();
        assert_eq!(unsafe { libc::shutdown(socket, libc::SHUT_RDWR) }, 0);
    }

    fn poll_until_active(browser: &mut Browser, laptop: &mut Registration) {
        let deadline = Instant::now() + WAIT;
        while browser.state.lock().unwrap().active_services.is_empty() {
            assert!(Instant::now() < deadline, "laptop was not found");
            laptop.poll(Duration::from_millis(20));
            browser.poll(Duration::from_millis(20));
        }
    }

    #[test]
    fn discovery_recovers_after_the_system_closes_its_connections() {
        let regtype = regtype("d");
        let (event_tx, _events) = broadcast::channel(64);
        let mut browser = Browser::new(regtype.clone(), "phone".into(), event_tx, || true).unwrap();
        let mut laptop = Registration::new(&device("laptop"), 4242, &regtype).unwrap();
        poll_until_active(&mut browser, &mut laptop);

        close_connection(&browser.browse);
        close_connection(&laptop.operation);
        browser.poll(EVENT_LOOP_POLL_INTERVAL);
        laptop.poll(EVENT_LOOP_POLL_INTERVAL);
        assert!(browser.browse.is_none() && laptop.operation.is_none());
        assert!(browser.state.lock().unwrap().active_services.is_empty());

        poll_until_active(&mut browser, &mut laptop);
        assert!(browser.state.lock().unwrap().pending_removals.is_empty());
    }

    /// What was sent about the permission since the last call.
    fn permission_events(events: &mut broadcast::Receiver<DiscoveryEvent>) -> Vec<bool> {
        std::iter::from_fn(|| events.try_recv().ok())
            .filter_map(|event| match event {
                DiscoveryEvent::LocalNetworkDenied(denied) => Some(denied),
                _ => None,
            })
            .collect()
    }

    fn poll_for(browser: &mut Browser, duration: Duration) {
        let deadline = Instant::now() + duration;
        while Instant::now() < deadline {
            browser.poll(Duration::from_millis(20));
        }
    }

    #[test]
    fn devices_come_back_when_the_person_allows_the_local_network() {
        for (test, denial) in [("e", Denial::AtStart), ("f", Denial::InReply)] {
            let regtype = regtype(test);
            // Another thread announces it, so the refusal does not reach it. Its answer is what
            // makes the refused browse readable.
            let (laptop, _) = start_on_another_thread("laptop", &regtype);
            wait_until_listed("laptop", &regtype);
            let (event_tx, mut events) = broadcast::channel(64);

            DENIAL.set(Some(denial));
            let mut browser =
                Browser::new(regtype.clone(), "phone".into(), event_tx, || true).unwrap();
            poll_for(&mut browser, RESTART_DELAY * 4);
            // It was refused several times, and said once.
            assert_eq!(permission_events(&mut events), [true]);
            assert!(browser.state.lock().unwrap().active_services.is_empty());

            DENIAL.set(None);
            let deadline = Instant::now() + WAIT;
            while browser.state.lock().unwrap().active_services.is_empty() {
                assert!(Instant::now() < deadline, "laptop was not found");
                browser.poll(Duration::from_millis(20));
            }
            assert_eq!(permission_events(&mut events), [false]);
            laptop.shutdown();
        }
    }

    #[test]
    fn the_warning_leaves_without_any_device_on_the_network() {
        let (event_tx, mut events) = broadcast::channel(64);
        DENIAL.set(Some(Denial::AtStart));
        let mut browser = Browser::new(regtype("g"), "phone".into(), event_tx, || true).unwrap();
        poll_for(&mut browser, RESTART_DELAY * 2);
        assert_eq!(permission_events(&mut events), [true]);

        DENIAL.set(None);
        // A refusal could still come right after the browse starts again.
        poll_for(&mut browser, RESTART_DELAY + REFUSAL_WAIT / 4);
        assert!(browser.browse.is_some());
        assert!(permission_events(&mut events).is_empty());
        poll_for(&mut browser, REFUSAL_WAIT);
        assert_eq!(permission_events(&mut events), [false]);
    }

    #[test]
    fn an_empty_network_or_another_failure_is_not_a_refusal() {
        let regtype = regtype("h");
        let (event_tx, mut events) = broadcast::channel(64);
        let mut browser = Browser::new(regtype, "phone".into(), event_tx, || true).unwrap();
        poll_for(&mut browser, REFUSAL_WAIT + RESTART_DELAY);
        close_connection(&browser.browse);
        browser.poll(EVENT_LOOP_POLL_INTERVAL);
        assert!(browser.browse.is_none());
        poll_for(&mut browser, REFUSAL_WAIT + RESTART_DELAY * 2);
        assert!(browser.browse.is_some());
        assert!(permission_events(&mut events).is_empty());
    }

    #[test]
    fn devices_leave_when_the_person_takes_the_permission_back() {
        let regtype = regtype("i");
        let (event_tx, mut events) = broadcast::channel(64);
        let mut browser = Browser::new(regtype.clone(), "phone".into(), event_tx, || true).unwrap();
        let mut laptop = Registration::new(&device("laptop"), 4242, &regtype).unwrap();
        poll_until_active(&mut browser, &mut laptop);

        DENIAL.set(Some(Denial::AtStart));
        close_connection(&browser.browse);
        poll_for(&mut browser, RESTART_DELAY * 3);
        assert_eq!(permission_events(&mut events), [true]);
        assert!(browser.state.lock().unwrap().active_services.is_empty());
        DENIAL.set(None);
    }

    #[test]
    fn this_device_is_announced_when_the_person_allows_the_local_network() {
        for (test, denial) in [("j", Denial::AtStart), ("k", Denial::InReply)] {
            let regtype = regtype(test);
            DENIAL.set(Some(denial));
            let mut phone = Registration::new(&device("phone"), 4242, &regtype).unwrap();
            let deadline = Instant::now() + WAIT;
            while !(phone.denied && phone.operation.is_none()) {
                assert!(Instant::now() < deadline, "the refusal was not seen");
                phone.poll(Duration::from_millis(20));
            }

            DENIAL.set(None);
            while phone.denied {
                assert!(Instant::now() < deadline, "the phone was not announced");
                phone.poll(Duration::from_millis(20));
            }
            wait_until_listed("phone", &regtype);
        }
    }

    /// The system asks, and iOS refuses the browse until the person answers. The first browse starts
    /// with the app active or not, and the question is open from then on.
    fn answer_the_question(test: &str, denial: Denial, starts_active: bool, allows: bool) {
        let regtype = regtype(test);
        let (laptop, _) = start_on_another_thread("laptop", &regtype);
        wait_until_listed("laptop", &regtype);
        let (event_tx, mut events) = broadcast::channel(64);
        let active = Arc::new(AtomicBool::new(starts_active));
        let app_is_active = {
            let active = active.clone();
            move || active.load(Ordering::Acquire)
        };

        DENIAL.set(Some(denial));
        let mut browser = Browser::new(regtype, "phone".into(), event_tx, app_is_active).unwrap();
        active.store(false, Ordering::Release);
        poll_for(&mut browser, RESTART_DELAY * 3);
        assert!(browser.refused);
        assert!(permission_events(&mut events).is_empty());

        if allows {
            DENIAL.set(None);
        }
        active.store(true, Ordering::Release);
        if !allows {
            let deadline = Instant::now() + WAIT;
            while !(browser.started_active && browser.browse.is_none()) {
                assert!(Instant::now() < deadline, "the refusal was not seen");
                browser.poll(Duration::from_millis(20));
            }
            // The refusals from before the answer do not count.
            assert!(permission_events(&mut events).is_empty());
        }
        poll_for(&mut browser, RESTART_DELAY * 2 + REFUSAL_WAIT);
        let expected = if allows { vec![] } else { vec![true] };
        assert_eq!(permission_events(&mut events), expected);
        let found = !browser.state.lock().unwrap().active_services.is_empty();
        assert_eq!(found, allows);
        laptop.shutdown();
    }

    #[test]
    fn the_open_question_of_the_system_is_not_a_refusal() {
        std::thread::scope(|scope| {
            scope.spawn(|| answer_the_question("l", Denial::AtStart, false, false));
            scope.spawn(|| answer_the_question("m", Denial::InReply, false, false));
            scope.spawn(|| answer_the_question("n", Denial::AtStart, false, true));
            scope.spawn(|| answer_the_question("o", Denial::InReply, false, true));
        });
    }

    #[test]
    fn a_search_that_opens_the_question_says_nothing_when_the_person_allows() {
        std::thread::scope(|scope| {
            scope.spawn(|| answer_the_question("r", Denial::AtStart, true, true));
            scope.spawn(|| answer_the_question("s", Denial::InReply, true, true));
        });
    }

    #[test]
    fn a_search_that_opens_the_question_leads_to_the_warning_when_the_person_refuses() {
        std::thread::scope(|scope| {
            scope.spawn(|| answer_the_question("t", Denial::AtStart, true, false));
            scope.spawn(|| answer_the_question("u", Denial::InReply, true, false));
        });
    }

    #[test]
    fn with_the_app_active_the_second_refusal_in_a_row_shows_the_warning() {
        for (test, denial) in [("v", Denial::AtStart), ("w", Denial::InReply)] {
            let regtype = regtype(test);
            let (laptop, _) = start_on_another_thread("laptop", &regtype);
            wait_until_listed("laptop", &regtype);
            let (event_tx, mut events) = broadcast::channel(64);
            DENIAL.set(Some(denial));
            let mut browser = Browser::new(regtype, "phone".into(), event_tx, || true).unwrap();
            let deadline = Instant::now() + WAIT;
            while !browser.refused {
                assert!(Instant::now() < deadline, "the refusal was not seen");
                browser.poll(Duration::from_millis(20));
            }
            poll_for(&mut browser, RESTART_DELAY / 2);
            assert!(permission_events(&mut events).is_empty());
            poll_for(&mut browser, RESTART_DELAY);
            assert_eq!(permission_events(&mut events), [true]);
            DENIAL.set(None);
            laptop.shutdown();
        }
    }

    #[test]
    fn an_accepted_search_starts_the_count_of_refusals_again() {
        let (event_tx, mut events) = broadcast::channel(64);
        DENIAL.set(Some(Denial::AtStart));
        let mut browser = Browser::new(regtype("x"), "phone".into(), event_tx, || true).unwrap();
        assert!(browser.refused);

        DENIAL.set(None);
        poll_for(&mut browser, RESTART_DELAY * 2 + REFUSAL_WAIT);
        assert!(browser.browse.is_some() && !browser.refused);

        DENIAL.set(Some(Denial::AtStart));
        close_connection(&browser.browse);
        let deadline = Instant::now() + WAIT;
        while !browser.refused {
            assert!(Instant::now() < deadline, "the refusal was not seen");
            browser.poll(Duration::from_millis(20));
        }
        assert!(permission_events(&mut events).is_empty());
        poll_for(&mut browser, RESTART_DELAY * 3 / 2);
        assert_eq!(permission_events(&mut events), [true]);
        DENIAL.set(None);
    }

    #[test]
    fn a_refusal_that_arrives_after_the_question_closes_does_not_count() {
        let regtype = regtype("p");
        let (laptop, _) = start_on_another_thread("laptop", &regtype);
        wait_until_listed("laptop", &regtype);
        let (event_tx, mut events) = broadcast::channel(64);
        let active = Arc::new(AtomicBool::new(false));
        let app_is_active = {
            let active = active.clone();
            move || active.load(Ordering::Acquire)
        };

        DENIAL.set(Some(Denial::InReply));
        let mut browser = Browser::new(regtype, "phone".into(), event_tx, app_is_active).unwrap();
        // The person allows it before the app reads the refusal.
        DENIAL.set(None);
        active.store(true, Ordering::Release);
        let deadline = Instant::now() + WAIT;
        while browser.state.lock().unwrap().active_services.is_empty() {
            assert!(Instant::now() < deadline, "laptop was not found");
            browser.poll(Duration::from_millis(20));
        }
        assert!(permission_events(&mut events).is_empty());
        laptop.shutdown();
    }

    #[test]
    fn a_new_name_does_not_wait_for_the_next_try_of_a_refused_announcement() {
        DENIAL.set(Some(Denial::AtStart));
        let (mut discovery, _events) = start("phone", &regtype("q"));
        DENIAL.set(None);
        let started = Instant::now();
        discovery.update_identity(&device("phone")).unwrap();
        assert!(started.elapsed() < RESTART_DELAY * 3 / 4);
        discovery.shutdown();
    }

    #[test]
    fn device_stays_while_another_service_announces_it() {
        let instance = |name: &str, interface_index| ServiceInstance {
            interface_index,
            name: name.into(),
            regtype: "_dukto._tcp.".into(),
            domain: "local.".into(),
        };
        let now = Instant::now();
        let later = now + PEER_REMOVAL_GRACE;
        let mut state = DiscoveryState::default();

        // A device that changes its name registers `laptop (2)` before it removes `laptop`.
        state.add(instance("laptop", 1), "laptop".into());
        state.add(instance("laptop (2)", 1), "laptop".into());
        state.remove(&instance("laptop", 1), now);
        assert!(state.take_expired(later).is_empty());

        // It leaves one network but is still on another one.
        state.add(instance("laptop (2)", 2), "laptop".into());
        state.remove(&instance("laptop (2)", 1), now);
        assert!(state.take_expired(later).is_empty());

        // It leaves and returns during the grace period.
        state.remove(&instance("laptop (2)", 2), now);
        state.add(instance("laptop", 1), "laptop".into());
        assert!(state.take_expired(later).is_empty());

        state.remove_all(now);
        assert!(state.take_expired(now).is_empty());
        assert_eq!(state.take_expired(later), ["laptop._dukto._tcp.local."]);
    }
}

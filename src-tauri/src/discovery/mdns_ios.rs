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

use super::dns_sd::{self, BrowseEvent, DnsSdError, Operation, ResolvedService, ServiceInstance};
use super::types::*;

#[derive(Debug, Clone)]
pub enum DiscoveryEvent {
    PeerFound(PeerInfo),
    PeerRemoved(String),
}

const SERVICE_REGTYPE: &str = "_dukto._tcp";
const PEER_REMOVAL_GRACE: Duration = Duration::from_secs(5);
const EVENT_LOOP_POLL_INTERVAL: Duration = Duration::from_millis(200);
const RESTART_DELAY: Duration = Duration::from_secs(1);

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

    pub fn start_browsing(&self) -> Result<(), Box<dyn std::error::Error>> {
        let mut browser_guard = self.browser.lock().unwrap();
        if browser_guard.is_some() {
            return Ok(());
        }

        let mut browser = Browser::new(
            self.regtype.clone(),
            self.own_device_id.clone(),
            self.event_tx.clone(),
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
        };
        registration.start()?;
        Ok(registration)
    }

    fn start(&mut self) -> Result<(), DnsSdError> {
        self.operation = Some(dns_sd::register(
            &self.name,
            &self.regtype,
            self.port,
            &self.txt,
        )?);
        Ok(())
    }

    fn poll(&mut self, timeout: Duration) {
        let Some(operation) = &self.operation else {
            std::thread::sleep(RESTART_DELAY);
            match self.start() {
                Ok(()) => tracing::info!("Native Bonjour registration restarted"),
                Err(error) => {
                    tracing::warn!(%error, "Could not restart the Bonjour registration")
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
                            tracing::debug!(%name, "Native Bonjour registration confirmed")
                        }
                        Err(error) => {
                            tracing::warn!(%error, "Native Bonjour registration failed")
                        }
                    }
                }
            }
            Err(error) => {
                tracing::warn!(%error, "Native Bonjour registration stopped");
                self.operation = None;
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
    state: Arc<Mutex<DiscoveryState>>,
    browse: Option<Operation<BrowseEvent>>,
    restart_at: Instant,
    resolving: HashMap<ServiceInstance, Operation<ResolvedService>>,
}

impl Browser {
    fn new(
        regtype: String,
        own_device_id: String,
        event_tx: broadcast::Sender<DiscoveryEvent>,
    ) -> Result<Self, DnsSdError> {
        Ok(Self {
            browse: Some(dns_sd::browse(&regtype)?),
            regtype,
            own_device_id,
            event_tx,
            state: Arc::default(),
            restart_at: Instant::now(),
            resolving: HashMap::new(),
        })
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
        match dns_sd::browse(&self.regtype) {
            Ok(browse) => {
                tracing::info!("Native Bonjour browse restarted");
                self.browse = Some(browse);
            }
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
            Err(error) => {
                tracing::warn!(%error, "Native Bonjour browse stopped");
                self.browse = None;
                self.restart_at = Instant::now() + RESTART_DELAY;
                self.resolving.clear();
                // The new browse reports the devices that are still there.
                self.state.lock().unwrap().remove_all(Instant::now());
                return;
            }
        };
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
    use super::super::dns_sd::test_support::advertise_stale_entry;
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
        discovery.start_browsing().unwrap();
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
        discovery.start_browsing().unwrap();
        tokio::time::sleep(Duration::from_secs(1)).await;
        let _laptop = start("laptop", &regtype);

        wait_until_found(&mut events, "laptop").await;
    }

    #[tokio::test]
    async fn device_is_removed_when_it_leaves_and_found_when_it_returns() {
        let regtype = regtype("c");
        let (discovery, mut events) = start("phone", &regtype);
        discovery.start_browsing().unwrap();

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
        let mut browser = Browser::new(regtype.clone(), "phone".into(), event_tx).unwrap();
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

//! Safe wrapper for the part of Apple's DNS-SD API (`dns_sd.h`, in libSystem) that discovery uses.
//!
//! Every operation is independent: its replies arrive on its own socket, so an operation without
//! an answer never delays another one.

use std::collections::HashMap;
use std::ffi::{c_char, c_int, c_uchar, c_void, CStr, CString};
use std::io;
use std::sync::{Arc, Mutex};
use std::time::Duration;

type RawRef = *mut c_void;
type ErrorCode = i32;

const NO_ERROR: ErrorCode = 0;
/// `kDNSServiceErr_PolicyDenied`
const POLICY_DENIED: ErrorCode = -65570;
const FLAG_ADD: u32 = 0x2;
const ANY_INTERFACE: u32 = 0;

type BrowseReply = unsafe extern "C" fn(
    RawRef,
    u32,
    u32,
    ErrorCode,
    *const c_char,
    *const c_char,
    *const c_char,
    *mut c_void,
);
type ResolveReply = unsafe extern "C" fn(
    RawRef,
    u32,
    u32,
    ErrorCode,
    *const c_char,
    *const c_char,
    u16,
    u16,
    *const c_uchar,
    *mut c_void,
);
type RegisterReply = unsafe extern "C" fn(
    RawRef,
    u32,
    ErrorCode,
    *const c_char,
    *const c_char,
    *const c_char,
    *mut c_void,
);

extern "C" {
    fn DNSServiceBrowse(
        sd_ref: *mut RawRef,
        flags: u32,
        interface_index: u32,
        regtype: *const c_char,
        domain: *const c_char,
        callback: BrowseReply,
        context: *mut c_void,
    ) -> ErrorCode;
    fn DNSServiceResolve(
        sd_ref: *mut RawRef,
        flags: u32,
        interface_index: u32,
        name: *const c_char,
        regtype: *const c_char,
        domain: *const c_char,
        callback: ResolveReply,
        context: *mut c_void,
    ) -> ErrorCode;
    fn DNSServiceRegister(
        sd_ref: *mut RawRef,
        flags: u32,
        interface_index: u32,
        name: *const c_char,
        regtype: *const c_char,
        domain: *const c_char,
        host: *const c_char,
        port: u16,
        txt_len: u16,
        txt_record: *const c_void,
        callback: RegisterReply,
        context: *mut c_void,
    ) -> ErrorCode;
    fn DNSServiceRefSockFD(sd_ref: RawRef) -> c_int;
    fn DNSServiceProcessResult(sd_ref: RawRef) -> ErrorCode;
    fn DNSServiceRefDeallocate(sd_ref: RawRef);
}

#[derive(Debug, Clone, thiserror::Error)]
pub enum DnsSdError {
    #[error("DNS-SD error {0}")]
    Code(ErrorCode),
    #[error("invalid DNS-SD value: {0}")]
    InvalidValue(&'static str),
}

impl DnsSdError {
    /// Whether the person did not let the app use the local network.
    pub fn is_permission_denied(&self) -> bool {
        matches!(self, Self::Code(POLICY_DENIED))
    }
}

pub type Reply<T> = Result<T, DnsSdError>;

fn check(code: ErrorCode) -> Reply<()> {
    if code == NO_ERROR {
        Ok(())
    } else {
        Err(DnsSdError::Code(code))
    }
}

/// One advertised service on one network interface.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ServiceInstance {
    pub interface_index: u32,
    pub name: String,
    pub regtype: String,
    pub domain: String,
}

#[derive(Debug)]
pub enum BrowseEvent {
    Added(ServiceInstance),
    Removed(ServiceInstance),
}

#[derive(Debug)]
pub struct ResolvedService {
    pub host: String,
    pub port: u16,
    pub txt: HashMap<String, String>,
}

/// A running DNS-SD request. Dropping it cancels the request.
pub struct Operation<T> {
    sd_ref: RawRef,
    replies: Arc<Mutex<Vec<Reply<T>>>>,
}

// SAFETY: a `DNSServiceRef` may move between threads. `Operation` is not `Sync`, so only one
// thread uses it at a time.
unsafe impl<T: Send> Send for Operation<T> {}

impl<T> Operation<T> {
    fn start(run: impl FnOnce(*mut RawRef, *mut c_void) -> ErrorCode) -> Reply<Self> {
        let replies = Arc::new(Mutex::new(Vec::new()));
        let mut sd_ref = std::ptr::null_mut();
        let context = Arc::as_ptr(&replies) as *mut c_void;
        #[cfg(test)]
        test_support::deny(&replies)?;
        check(run(&mut sd_ref, context))?;
        Ok(Self { sd_ref, replies })
    }

    pub fn socket(&self) -> c_int {
        // SAFETY: `sd_ref` is valid until `drop`.
        unsafe { DNSServiceRefSockFD(self.sd_ref) }
    }

    /// Reads the replies that are waiting. Blocks if there are none, so call it only when
    /// `wait_readable` reports data. After an error, the operation is dead.
    pub fn read(&self) -> Reply<Vec<Reply<T>>> {
        // SAFETY: `sd_ref` is valid, and the callback context (`replies`) outlives it.
        check(unsafe { DNSServiceProcessResult(self.sd_ref) })?;
        Ok(std::mem::take(&mut *self.replies.lock().unwrap()))
    }
}

impl<T> Drop for Operation<T> {
    fn drop(&mut self) {
        // SAFETY: `sd_ref` is valid and is not used again.
        unsafe { DNSServiceRefDeallocate(self.sd_ref) }
    }
}

/// Waits until a socket has data and returns, in the same order, which ones do.
pub fn wait_readable(sockets: &[c_int], timeout: Duration) -> io::Result<Vec<bool>> {
    let mut polled: Vec<libc::pollfd> = sockets
        .iter()
        .map(|&fd| libc::pollfd {
            fd,
            events: libc::POLLIN,
            revents: 0,
        })
        .collect();
    let timeout = c_int::try_from(timeout.as_millis()).unwrap_or(c_int::MAX);
    // SAFETY: `polled` is a valid array with the given length.
    let ready = unsafe { libc::poll(polled.as_mut_ptr(), polled.len() as libc::nfds_t, timeout) };
    if ready < 0 {
        let error = io::Error::last_os_error();
        if error.kind() != io::ErrorKind::Interrupted {
            return Err(error);
        }
        return Ok(vec![false; sockets.len()]);
    }
    Ok(polled.iter().map(|entry| entry.revents != 0).collect())
}

pub fn browse(regtype: &str) -> Reply<Operation<BrowseEvent>> {
    let regtype = c_string(regtype)?;
    Operation::start(|sd_ref, context| {
        // SAFETY: the strings live during the call, and `browse_reply` matches the context type.
        unsafe {
            DNSServiceBrowse(
                sd_ref,
                0,
                ANY_INTERFACE,
                regtype.as_ptr(),
                std::ptr::null(),
                browse_reply,
                context,
            )
        }
    })
}

pub fn resolve(instance: &ServiceInstance) -> Reply<Operation<ResolvedService>> {
    let name = c_string(&instance.name)?;
    let regtype = c_string(&instance.regtype)?;
    let domain = c_string(&instance.domain)?;
    Operation::start(|sd_ref, context| {
        // SAFETY: the strings live during the call, and `resolve_reply` matches the context type.
        unsafe {
            DNSServiceResolve(
                sd_ref,
                0,
                instance.interface_index,
                name.as_ptr(),
                regtype.as_ptr(),
                domain.as_ptr(),
                resolve_reply,
                context,
            )
        }
    })
}

/// Advertises a service. The reply is the final name, which changes if the name is in use.
pub fn register(
    name: &str,
    regtype: &str,
    port: u16,
    txt: &[(String, String)],
) -> Reply<Operation<String>> {
    let name = c_string(name)?;
    let regtype = c_string(regtype)?;
    let txt = encode_txt(txt)?;
    let txt_len = u16::try_from(txt.len()).map_err(|_| DnsSdError::InvalidValue("TXT record"))?;
    Operation::start(|sd_ref, context| {
        // SAFETY: the strings and the TXT record live during the call, and `register_reply`
        // matches the context type.
        unsafe {
            DNSServiceRegister(
                sd_ref,
                0,
                ANY_INTERFACE,
                name.as_ptr(),
                regtype.as_ptr(),
                c"local.".as_ptr(),
                std::ptr::null(),
                port.to_be(),
                txt_len,
                txt.as_ptr().cast(),
                register_reply,
                context,
            )
        }
    })
}

/// SAFETY: `context` must be the one that `Operation<T>::start` gave.
unsafe fn push_reply<T>(context: *mut c_void, reply: Reply<T>) {
    let replies = &*(context as *const Mutex<Vec<Reply<T>>>);
    replies.lock().unwrap().push(reply);
}

unsafe extern "C" fn browse_reply(
    _sd_ref: RawRef,
    flags: u32,
    interface_index: u32,
    error: ErrorCode,
    name: *const c_char,
    regtype: *const c_char,
    domain: *const c_char,
    context: *mut c_void,
) {
    let reply = check(error).map(|()| {
        let instance = ServiceInstance {
            interface_index,
            name: string(name),
            regtype: string(regtype),
            domain: string(domain),
        };
        if flags & FLAG_ADD != 0 {
            BrowseEvent::Added(instance)
        } else {
            BrowseEvent::Removed(instance)
        }
    });
    push_reply(context, reply);
}

unsafe extern "C" fn resolve_reply(
    _sd_ref: RawRef,
    _flags: u32,
    _interface_index: u32,
    error: ErrorCode,
    _fullname: *const c_char,
    host: *const c_char,
    port: u16,
    txt_len: u16,
    txt: *const c_uchar,
    context: *mut c_void,
) {
    let reply = check(error).map(|()| ResolvedService {
        host: string(host),
        port: u16::from_be(port),
        txt: if txt.is_null() {
            HashMap::new()
        } else {
            decode_txt(std::slice::from_raw_parts(txt, txt_len.into()))
        },
    });
    push_reply(context, reply);
}

unsafe extern "C" fn register_reply(
    _sd_ref: RawRef,
    _flags: u32,
    error: ErrorCode,
    name: *const c_char,
    _regtype: *const c_char,
    _domain: *const c_char,
    context: *mut c_void,
) {
    push_reply(context, check(error).map(|()| string(name)));
}

unsafe fn string(value: *const c_char) -> String {
    CStr::from_ptr(value).to_string_lossy().into_owned()
}

fn c_string(value: &str) -> Reply<CString> {
    CString::new(value).map_err(|_| DnsSdError::InvalidValue("text with a null byte"))
}

/// A TXT record is a list of `key=value` entries, each with its length in the first byte.
fn encode_txt(properties: &[(String, String)]) -> Reply<Vec<u8>> {
    let mut record = Vec::new();
    for (key, value) in properties {
        let entry = format!("{key}={value}");
        let length =
            u8::try_from(entry.len()).map_err(|_| DnsSdError::InvalidValue("long TXT entry"))?;
        record.push(length);
        record.extend_from_slice(entry.as_bytes());
    }
    Ok(record)
}

fn decode_txt(mut record: &[u8]) -> HashMap<String, String> {
    let mut properties = HashMap::new();
    while let Some((&length, rest)) = record.split_first() {
        let Some((entry, rest)) = rest.split_at_checked(length.into()) else {
            break;
        };
        let entry = String::from_utf8_lossy(entry);
        if let Some((key, value)) = entry.split_once('=') {
            // The first entry for a key wins (RFC 6763, section 6.4).
            properties
                .entry(key.to_string())
                .or_insert_with(|| value.to_string());
        }
        record = rest;
    }
    properties
}

#[cfg(test)]
pub mod test_support {
    use std::cell::Cell;

    use super::*;

    /// How the system refuses the local network. The app gets the same code either way.
    #[derive(Clone, Copy, PartialEq)]
    pub enum Denial {
        AtStart,
        InReply,
    }

    thread_local! {
        /// What the operations that this thread starts get. A Mac does not ask a test.
        pub static DENIAL: Cell<Option<Denial>> = const { Cell::new(None) };
    }

    pub(super) fn deny<T>(replies: &Mutex<Vec<Reply<T>>>) -> Reply<()> {
        match DENIAL.get() {
            None => Ok(()),
            Some(Denial::AtStart) => check(-65570),
            Some(Denial::InReply) => {
                replies.lock().unwrap().push(Err(DnsSdError::Code(-65570)));
                Ok(())
            }
        }
    }

    type RecordReply = unsafe extern "C" fn(RawRef, *mut c_void, u32, ErrorCode, *mut c_void);

    extern "C" {
        fn DNSServiceCreateConnection(sd_ref: *mut RawRef) -> ErrorCode;
        fn DNSServiceRegisterRecord(
            sd_ref: RawRef,
            record_ref: *mut *mut c_void,
            flags: u32,
            interface_index: u32,
            fullname: *const c_char,
            rrtype: u16,
            rrclass: u16,
            rdlen: u16,
            rdata: *const c_void,
            ttl: u32,
            callback: RecordReply,
            context: *mut c_void,
        ) -> ErrorCode;
    }

    const FLAG_SHARED: u32 = 0x10;
    const TYPE_PTR: u16 = 12;
    const CLASS_IN: u16 = 1;

    unsafe extern "C" fn record_reply(
        _sd_ref: RawRef,
        _record_ref: *mut c_void,
        _flags: u32,
        error: ErrorCode,
        context: *mut c_void,
    ) {
        push_reply(context, check(error));
    }

    /// Lists a service without its address, like the entry that a device leaves in the cache
    /// when it disappears: browsing finds it, but it never resolves.
    pub fn advertise_stale_entry(name: &str, regtype: &str) -> Operation<()> {
        let list = c_string(&format!("{regtype}.local.")).unwrap();
        let mut target = Vec::new();
        for label in std::iter::once(name)
            .chain(regtype.split('.'))
            .chain(["local"])
        {
            target.push(u8::try_from(label.len()).unwrap());
            target.extend_from_slice(label.as_bytes());
        }
        target.push(0);

        let operation = Operation::start(|sd_ref, context| unsafe {
            let code = DNSServiceCreateConnection(sd_ref);
            if code != NO_ERROR {
                return code;
            }
            let mut record = std::ptr::null_mut();
            DNSServiceRegisterRecord(
                *sd_ref,
                &mut record,
                FLAG_SHARED,
                ANY_INTERFACE,
                list.as_ptr(),
                TYPE_PTR,
                CLASS_IN,
                target.len() as u16,
                target.as_ptr().cast(),
                120,
                record_reply,
                context,
            )
        })
        .unwrap();
        for reply in operation.read().unwrap() {
            reply.unwrap();
        }
        operation
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn txt_record_survives_a_round_trip() {
        let properties = vec![
            ("display_name".to_string(), "Zoé = MacBook 🦆".to_string()),
            ("empty".to_string(), String::new()),
        ];
        let decoded = decode_txt(&encode_txt(&properties).unwrap());
        assert_eq!(decoded, properties.into_iter().collect());
    }

    #[test]
    fn txt_record_rejects_an_entry_longer_than_its_length_byte() {
        let properties = [("key".to_string(), "x".repeat(255))];
        assert!(encode_txt(&properties).is_err());
    }

    #[test]
    fn txt_record_ignores_broken_entries() {
        assert_eq!(
            decode_txt(b"\x03a=1\x00\x04flag\x03a=2\x09b=cut"),
            HashMap::from([("a".to_string(), "1".to_string())])
        );
    }
}

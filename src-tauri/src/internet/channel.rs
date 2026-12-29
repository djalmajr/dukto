use std::future::Future;

use iroh::endpoint::{Connection, ConnectionError, RecvStream, SendStream};

use crate::transfer::channel::{AuthenticatedChannel, ChannelCloseReason, ChannelError, RouteKind};

#[derive(Clone)]
pub struct IrohAuthenticatedChannel {
    connection: Connection,
    peer_id: String,
}

impl IrohAuthenticatedChannel {
    pub(crate) fn new(connection: Connection) -> Self {
        Self {
            peer_id: connection.remote_id().to_string(),
            connection,
        }
    }

    /// How many packets came from the other device.
    #[cfg(any(feature = "app-common", test))]
    pub(crate) fn received_packets(&self) -> u64 {
        self.connection.stats().udp_rx.datagrams
    }

    pub async fn closed(&self) {
        self.connection.closed().await;
    }

    /// Whether the other device closed the connection, and for this reason.
    pub(crate) fn closed_by_peer_for(&self, reason: ChannelCloseReason) -> bool {
        matches!(
            self.connection.close_reason(),
            Some(ConnectionError::ApplicationClosed(close))
                if close.error_code == reason.code().into()
                    && close.reason.as_ref() == reason.reason()
        )
    }
}

impl AuthenticatedChannel for IrohAuthenticatedChannel {
    type SendStream = SendStream;
    type ReceiveStream = RecvStream;

    fn peer_id(&self) -> &str {
        &self.peer_id
    }

    fn route_kind(&self) -> RouteKind {
        if self
            .connection
            .paths()
            .iter()
            .any(|path| path.is_selected() && path.is_relay())
        {
            RouteKind::Relay
        } else {
            RouteKind::Direct
        }
    }

    fn open_bi(
        &self,
    ) -> impl Future<Output = Result<(Self::SendStream, Self::ReceiveStream), ChannelError>> + Send
    {
        let connection = self.connection.clone();
        async move {
            connection
                .open_bi()
                .await
                .map_err(|_| ChannelError::OpenStream { transport: "iroh" })
        }
    }

    fn accept_bi(
        &self,
    ) -> impl Future<Output = Result<(Self::SendStream, Self::ReceiveStream), ChannelError>> + Send
    {
        let connection = self.connection.clone();
        async move {
            connection
                .accept_bi()
                .await
                .map_err(|_| ChannelError::AcceptStream { transport: "iroh" })
        }
    }

    fn close(&self, reason: ChannelCloseReason) {
        // Closing again replaces the reason that the other device gave. A transfer that fails
        // because the person there disconnected gets here before anyone reads that reason.
        if self.connection.close_reason().is_some() {
            return;
        }
        self.connection.close(reason.code().into(), reason.reason());
    }
}

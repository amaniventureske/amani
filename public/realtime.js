// Lightweight Supabase Realtime Phoenix WebSocket client (zero external dependencies)
// Subscribes to postgres_changes on staff_messages and staff_conversations using
// the authenticated user's JWT + public anon/publishable key.

export function startRealtimeMessages({ url, anonKey, accessToken, onEvent }) {
  let ws = null;
  let heartbeatTimer = null;
  let pollTimer = null;
  let stopped = false;
  let refCounter = 1;

  function startFallbackPoll() {
    if (pollTimer) return;
    pollTimer = setInterval(() => {
      if (!stopped) onEvent({ type: 'poll' });
    }, 10000);
  }

  if (!url || !anonKey || !accessToken || typeof WebSocket === 'undefined') {
    startFallbackPoll();
    return () => {
      stopped = true;
      if (pollTimer) clearInterval(pollTimer);
    };
  }

  const wsUrl = url.replace(/^http/i, 'ws').replace(/\/+$/, '') +
    `/realtime/v1/websocket?apikey=${encodeURIComponent(anonKey)}&vsn=1.0.0`;

  try {
    ws = new WebSocket(wsUrl);
  } catch {
    startFallbackPoll();
    return () => {
      stopped = true;
      if (pollTimer) clearInterval(pollTimer);
    };
  }

  ws.addEventListener('open', () => {
    const joinRef = String(refCounter++);
    ws.send(JSON.stringify({
      topic: 'realtime:public:staff_messages',
      event: 'phx_join',
      payload: {
        config: {
          broadcast: { self: false },
          presence: { key: '' },
          postgres_changes: [
            { event: 'INSERT', schema: 'public', table: 'staff_messages' },
            { event: '*', schema: 'public', table: 'staff_conversations' }
          ]
        },
        access_token: accessToken
      },
      ref: joinRef,
      join_ref: joinRef
    }));

    heartbeatTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          topic: 'phoenix',
          event: 'heartbeat',
          payload: {},
          ref: String(refCounter++)
        }));
      }
    }, 25000);
  });

  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.event === 'postgres_changes') {
        onEvent({ type: 'postgres_changes', payload: msg.payload });
      }
    } catch {
      // Ignore malformed frames
    }
  });

  ws.addEventListener('error', () => startFallbackPoll());
  ws.addEventListener('close', () => {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (!stopped) startFallbackPoll();
  });

  return () => {
    stopped = true;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (pollTimer) clearInterval(pollTimer);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
  };
}

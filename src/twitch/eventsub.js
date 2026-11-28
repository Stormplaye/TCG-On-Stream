import WebSocket from 'ws';
import { log } from '../log.js';

const WS_URL = 'wss://eventsub.wss.twitch.tv/ws';

// Minimal EventSub WebSocket client.
// Twitch message shapes: { metadata: { message_type, ... }, payload: {...} }
export class EventSubClient {
  constructor({ onNotification, onRevocation, onReady } = {}) {
    this.onNotification = onNotification;
    this.onRevocation = onRevocation;
    this.onReady = onReady;
    this.sessionId = null;
    this._readyFired = false;
    this._readyPromise = null;
    this._readyResolve = null;
  }

  start() {
    this._readyPromise = new Promise((resolve) => {
      this._readyResolve = resolve;
    });
    this._connect(WS_URL);
    return this._readyPromise; // resolves with session id on first session_welcome
  }

  _connect(url) {
    const ws = new WebSocket(url);
    ws.on('message', (raw) => this._handle(raw).catch((e) => log.error('handler error', e.message)));
    ws.on('error', (err) => log.error('EventSub ws error', err.message));
    ws.on('close', () => log.warn('EventSub ws closed'));
  }

  async _handle(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const type = msg.metadata?.message_type;
    const payload = msg.payload ?? {};
    switch (type) {
      case 'session_welcome': {
        this.sessionId = payload.session?.id ?? null;
        log.info('EventSub session_welcome', this.sessionId);
        if (!this._readyFired) {
          this._readyFired = true;
          await this.onReady?.(this.sessionId);
          this._readyResolve?.(this.sessionId);
        }
        break;
      }
      case 'session_keepalive':
        break;
      case 'notification':
        await this.onNotification?.(payload);
        break;
      case 'session_reconnect': {
        const reconnectUrl = payload.session?.reconnect_url;
        log.warn('EventSub session_reconnect', reconnectUrl);
        if (reconnectUrl) this._connect(reconnectUrl); // subs carry over; don't re-subscribe
        break;
      }
      case 'revocation':
        await this.onRevocation?.(payload);
        break;
      default:
        break;
    }
  }
}

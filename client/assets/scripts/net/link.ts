import { SERVER, token } from './session';

/** Close code the server uses when the same player opens another page. */
const REPLACED = 4100;
const JOIN_TIMEOUT = 6000;
const PING_EVERY = 4000;
const PONG_TIMEOUT = 3000;
const MESSAGES = [
  'hand', 'reveal', 'compareResult', 'compared', 'settle', 'finalResult',
  'emoji', 'chat', 'gift', 'rematch', 'kicked', 'error',
];

export interface LinkEvents {
  joined(): void;
  state(state: any): void;
  message(type: string, payload: any): void;
  offline(): void;
  /** The connection is over for good. */
  closed(reason: 'replaced' | 'gone' | 'full' | 'unauthorized'): void;
}

/** One room connection that rejoins with the same token until the room is gone. */
export class Link {
  private room: any = null;
  /** Bumped to ignore callbacks of abandoned connections. */
  private generation = 0;
  private attempts = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private pong: ReturnType<typeof setTimeout> | null = null;
  private readonly heartbeat = setInterval(() => this.check(), PING_EVERY);
  private readonly onVisible = () => {
    if (document.visibilityState === 'visible') this.check();
  };
  private readonly onOnline = () => this.check();
  private closed = false;

  constructor(
    private readonly roomId: string,
    private readonly events: LinkEvents,
  ) {
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onOnline);
    void this.join();
  }

  get online() {
    return this.room !== null;
  }

  send(type: string, payload: object = {}) {
    this.room?.send(type, payload);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.generation++;
    clearInterval(this.heartbeat);
    if (this.retry) clearTimeout(this.retry);
    if (this.pong) clearTimeout(this.pong);
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onOnline);
    void this.room?.leave();
    this.room = null;
  }

  /** Retries at once when offline; otherwise verifies the socket still answers. */
  check() {
    if (this.closed) return;
    if (!this.room) {
      if (this.retry) {
        clearTimeout(this.retry);
        this.retry = null;
        void this.join();
      }
      return;
    }
    if (this.pong) return;
    const generation = this.generation;
    this.pong = setTimeout(() => this.lost(generation), PONG_TIMEOUT);
    this.room.ping(() => {
      if (this.pong) clearTimeout(this.pong);
      this.pong = null;
    });
  }

  private async join() {
    const generation = ++this.generation;
    const client = new Colyseus.Client(SERVER);
    client.auth.token = token();
    try {
      const pending = client.joinById(this.roomId);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const room = await Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            // A join that completes late must not keep a second connection open.
            pending.then((late: any) => late.leave(), () => {});
            reject(new Error('timeout'));
          }, JOIN_TIMEOUT);
        }),
      ]);
      clearTimeout(timer);
      if (generation !== this.generation) return void room.leave();
      this.attach(room, generation);
    } catch (error) {
      if (generation !== this.generation) return;
      const message = String((error as Error).message);
      if (/not found|disposed/i.test(message)) this.finish('gone');
      else if (message.includes('ROOM_FULL')) this.finish('full');
      else if (message.includes('UNAUTHORIZED')) this.finish('unauthorized');
      else this.schedule();
    }
  }

  private attach(room: any, generation: number) {
    this.room = room;
    this.attempts = 0;
    // Rejoining by token covers refreshes too, so the SDK's own retry is not used.
    room.reconnection.enabled = false;
    this.events.joined();
    const current = () => generation === this.generation;
    for (const type of MESSAGES) {
      room.onMessage(type, (payload: any) => current() && this.events.message(type, payload));
    }
    room.onStateChange((state: any) => current() && this.events.state(state.toJSON()));
    room.onLeave((code: number) => {
      if (!current()) return;
      if (code === REPLACED) this.finish('replaced');
      else this.lost(generation);
    });
  }

  private lost(generation: number) {
    if (generation !== this.generation || this.closed) return;
    this.generation++;
    if (this.pong) clearTimeout(this.pong);
    this.pong = null;
    this.room?.connection.close();
    this.room = null;
    this.events.offline();
    this.schedule();
  }

  private schedule() {
    const delay = Math.min(500 * 2 ** this.attempts++, 3000);
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.join();
    }, delay);
  }

  private finish(reason: Parameters<LinkEvents['closed']>[0]) {
    this.close();
    this.events.closed(reason);
  }
}

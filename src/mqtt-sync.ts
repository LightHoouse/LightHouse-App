import mqtt, { type MqttClient } from "mqtt";
import { allowedMqttUrl, type MqttGrant } from "./sync-store.js";
import type { Session } from "./schemas.js";

export type MqttSyncDeps = {
  getSession: () => Session | undefined;
  isQuitting: () => boolean;
  saveSession: () => void;
  fetchGrant: () => Promise<{ mqtt?: MqttGrant; unsupported?: boolean } | null>;
  onConnect: () => void;
  onMessage: (topic: string, raw: Buffer, grant: MqttGrant) => void;
};

export class MqttSyncController {
  private client: MqttClient | undefined;
  private connected = false;
  private grant: MqttGrant | undefined;
  private connectInFlight = false;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private nextRetryAt = 0;
  private failures = 0;

  constructor(private deps: MqttSyncDeps) {}

  isConnected(): boolean {
    return this.connected;
  }

  isIdle(): boolean {
    return !this.client && !this.connectInFlight;
  }

  getNextRetryAt(): number {
    return this.nextRetryAt;
  }

  reset() {
    this.stop();
    this.grant = undefined;
    this.nextRetryAt = 0;
    this.failures = 0;
  }

  stop() {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    const client = this.client;
    this.client = undefined;
    this.connected = false;
    if (client) {
      try {
        client.end(true);
      } catch {}
    }
  }

  private scheduleBackoff(ms?: number) {
    this.nextRetryAt =
      Date.now() +
      (ms ?? Math.min(60_000, 4000 * 2 ** Math.min(this.failures++, 4)));
  }

  async start() {
    const owner = this.deps.getSession();
    if (
      this.connectInFlight ||
      this.client ||
      this.deps.isQuitting() ||
      owner?.role !== "student"
    )
      return;
    this.connectInFlight = true;
    try {
      if (!this.grant && owner.mqtt) this.grant = owner.mqtt;
      if (!this.grant || this.grant.expiresAt - Date.now() < 60_000) {
        const res = await this.deps.fetchGrant();
        if (this.deps.getSession() !== owner || this.deps.isQuitting()) return;
        if (res?.unsupported) {
          this.scheduleBackoff(600_000);
          return;
        }
        if (!res?.mqtt) {
          this.scheduleBackoff();
          return;
        }
        this.grant = res.mqtt;
        owner.mqtt = this.grant;
        this.deps.saveSession();
      }
      const grant = this.grant;
      const brokerUrl = allowedMqttUrl(grant.url);
      if (!brokerUrl) {
        this.grant = undefined;
        this.scheduleBackoff(600_000);
        return;
      }
      const client = mqtt.connect(brokerUrl, {
        clientId: grant.clientId,
        username: grant.username,
        password: grant.token,
        rejectUnauthorized: true,
        ca: grant.ca || undefined,
        reconnectPeriod: 4000,
        connectTimeout: 10000,
        clean: true,
        resubscribe: true,
      });
      this.client = client;
      client.on("connect", () => {
        if (this.client !== client || this.deps.getSession() !== owner) return;
        this.connected = true;
        this.failures = 0;
        this.nextRetryAt = 0;
        client.subscribe(Object.values(grant.topics), { qos: 1 });
        this.deps.onConnect();
      });
      client.on("close", () => {
        if (this.client === client) this.connected = false;
      });
      client.on("offline", () => {
        if (this.client === client) this.connected = false;
      });
      client.on("error", (error: Error) => {
        if (this.client !== client) return;
        this.connected = false;
        if (
          /not authorized|bad username|bad password|unauthorized|expired/i.test(
            String(error?.message || ""),
          )
        ) {
          this.grant = undefined;
          if (this.deps.getSession() === owner) {
            delete owner.mqtt;
            this.deps.saveSession();
          }
          this.stop();
          this.scheduleBackoff();
        }
      });
      client.on("message", (topic: string, payload: Buffer) => {
        if (
          this.client === client &&
          this.deps.getSession() === owner &&
          payload.length <= 524_288
        ) {
          this.deps.onMessage(topic, payload, grant);
        }
      });
      this.refreshTimer = setTimeout(
        () => {
          if (this.client === client && this.deps.getSession() === owner) {
            this.grant = undefined;
            this.stop();
            void this.start();
          }
        },
        Math.max(30_000, grant.expiresAt - Date.now() - 300_000),
      );
      this.refreshTimer.unref();
    } finally {
      this.connectInFlight = false;
    }
  }
}

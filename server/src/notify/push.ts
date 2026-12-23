import { sendNotification } from 'web-push';

// Web Push (docs/design.md 11): VAPID keys from the settings (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT);
// without them the server sends no push and the app says the channel is not set up. A message is encrypted for the
// device (RFC 8291), so the browser's push service carries it without reading it. One sender per process, set at
// start; tests put their own.

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** A device's subscription as the browser gives it (PushSubscription.toJSON()) */
export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** What the service worker shows: the text in the reader's language and the app's own path to open */
export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/** The browsers' push services (Chrome and Android, Firefox, Safari, Edge): the only hosts the server sends to */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

/**
 * Whether an endpoint is a browser's push service: https on the default port, a known host, no user or password. Any
 * other address is refused, so a signed-in person cannot make the server send requests into the home network.
 */
export function pushEndpointAllowed(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    !url.username &&
    !url.password &&
    PUSH_HOSTS.some((host) => host.test(url.hostname))
  );
}

/** sent; gone: the device dropped the subscription (404, 410), so the channel is removed; failed: try next time */
export type PushResult = 'sent' | 'gone' | 'failed';

export interface PushSender {
  publicKey: string;
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

/** The VAPID settings, or null when any is missing (push is optional) */
export function readPushConfig(env: NodeJS.ProcessEnv = process.env): PushConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? '';
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = env.VAPID_SUBJECT?.trim() ?? '';
  if (!publicKey || !privateKey || !/^(mailto:|https:\/\/)/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

/** How long a push service keeps a message for a device that is off: a day, after that it is stale */
const TTL_SECONDS = 24 * 3600;

export function createPushSender(config: PushConfig): PushSender {
  return {
    publicKey: config.publicKey,
    async send(target, message) {
      try {
        await sendNotification(target, JSON.stringify(message), {
          vapidDetails: config,
          TTL: TTL_SECONDS,
          timeout: 10_000,
        });
        return 'sent';
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        return status === 404 || status === 410 ? 'gone' : 'failed';
      }
    },
  };
}

let current: PushSender | null = null;

/** Sets the process's sender (serve.ts at start, tests); null turns push off */
export function configurePush(sender: PushSender | null): void {
  current = sender;
}

export function pushSender(): PushSender | null {
  return current;
}

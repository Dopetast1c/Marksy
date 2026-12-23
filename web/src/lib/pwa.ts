import { create } from 'zustand';
import { API_CACHE, STORED_AT } from '../sw-rules';
import { BASE } from './base';

// The installed app (build-plan M8, docs/design.md 14 "Offline"): the service worker (sw.ts) in a production build,
// the data it stores emptied whenever who is signed in changes, the browser's offer to install the app, and how old the
// data on screen is when it came from the device instead of the server.

/** Registers the service worker of a production build; development and tests run without one */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`${BASE}/sw.js`, { scope: `${BASE}/` }).catch(() => {
      // no worker (a private window, plain http on another address): the app works as before, only not offline
    });
  });
}

/**
 * Empties the answers of the API stored on this device: they belong to whoever was signed in (a shared tablet, a
 * child's phone a parent signed in on). Called when anyone signs in or out and when the session ends.
 */
export async function forgetOfflineData() {
  useOffline.getState().online();
  if (typeof caches === 'undefined') return;
  await caches.delete(API_CACHE).catch(() => false);
}

interface OfflineState {
  /** When the oldest answer on screen that came from the device was stored (ISO), or null while the server answers */
  storedAt: string | null;
  /** An answer served from the device, stored at that time */
  served: (at: string) => void;
  /** An answer from the server */
  online: () => void;
}

export const useOffline = create<OfflineState>()((set, get) => ({
  storedAt: null,
  served: (at) => {
    const now = get().storedAt;
    if (!now || at < now) set({ storedAt: at });
  },
  online: () => {
    if (get().storedAt) set({ storedAt: null });
  },
}));

/** Notes where an answer came from: the device (the worker's stamp) or the server */
export function noteAnswer(response: Response) {
  const at = response.headers.get(STORED_AT);
  if (at) useOffline.getState().served(at);
  else if (response.ok) useOffline.getState().online();
}

/** The browser's install offer (Chromium's `beforeinstallprompt`), kept until the person uses it */
interface InstallOffer extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const useInstall = create<{ offer: InstallOffer | null; install: () => Promise<void> }>()((set, get) => ({
  offer: null,
  install: async () => {
    const offer = get().offer;
    if (!offer) return;
    await offer.prompt();
    await offer.userChoice.catch(() => null);
    // an offer is used once; the browser makes a new one if the app is still not installed
    set({ offer: null });
  },
}));

/** Listens for the browser's install offer; an installed app gets none */
export function listenForInstall() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (event) => {
    // the app shows its own row (More, app.install) instead of the browser's banner
    event.preventDefault();
    useInstall.setState({ offer: event as InstallOffer });
  });
  window.addEventListener('appinstalled', () => useInstall.setState({ offer: null }));
}

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  OFFLINE_CHANGE_EVENT,
  getOfflineSyncState,
  type OfflineSyncState,
} from '../lib/offlineStore';
import { syncPendingOfflineChanges, supabase } from '../lib/supabase';
import {
  ensureWebPushSubscribed,
  getCurrentWebPushStatus,
  isWebPushSupported,
  unsubscribeWebPush,
  type PushSyncResult,
} from '../lib/webPushClient';

export interface PwaContextType {
  isOnline: boolean;
  isInstallable: boolean;
  isInstalled: boolean;
  hasUpdate: boolean;
  promptInstall: () => Promise<boolean>;
  applyUpdate: () => void;
  recentlyReconnected: boolean;
  pendingSyncCount: number;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  syncNow: () => Promise<void>;
  pushSupported: boolean;
  pushPermission: NotificationPermission | 'unsupported';
  pushSubscribed: boolean;
  pushOptedOut: boolean;
  enableBackgroundPush: () => Promise<PushSyncResult>;
  disableBackgroundPush: () => Promise<boolean>;
  refreshPushStatus: () => Promise<void>;
}

const PUSH_OPT_OUT_KEY = 'alpasfarm_push_opt_out';
const PUSH_AUTO_PROMPTED_SESSION_KEY = 'alpasfarm_push_auto_prompted';

const PwaContext = createContext<PwaContextType>({
  isOnline: true,
  isInstallable: false,
  isInstalled: false,
  hasUpdate: false,
  promptInstall: async () => false,
  applyUpdate: () => {},
  recentlyReconnected: false,
  pendingSyncCount: 0,
  isSyncing: false,
  lastSyncedAt: null,
  syncNow: async () => {},
  pushSupported: false,
  pushPermission: 'unsupported',
  pushSubscribed: false,
  pushOptedOut: false,
  enableBackgroundPush: async () => ({ ok: false, reason: 'unsupported' }),
  disableBackgroundPush: async () => false,
  refreshPushStatus: async () => {},
});

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [recentlyReconnected, setRecentlyReconnected] = useState<boolean>(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isInstallable, setIsInstallable] = useState<boolean>(false);
  const [isInstalled, setIsInstalled] = useState<boolean>(false);
  const [hasUpdate, setHasUpdate] = useState<boolean>(false);
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pushSupported] = useState<boolean>(() => isWebPushSupported());
  const [pushPermission, setPushPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );
  const [pushSubscribed, setPushSubscribed] = useState<boolean>(false);
  const [pushOptedOut, setPushOptedOut] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && localStorage.getItem(PUSH_OPT_OUT_KEY) === '1';
    } catch {
      return false;
    }
  });

  const refreshPushStatus = useCallback(async () => {
    const status = await getCurrentWebPushStatus();
    setPushPermission(status.permission);
    setPushSubscribed(status.subscribed);
  }, []);

  const enableBackgroundPush = useCallback(async (): Promise<PushSyncResult> => {
    try {
      localStorage.removeItem(PUSH_OPT_OUT_KEY);
    } catch {
      // ignore storage errors
    }
    setPushOptedOut(false);
    const res = await ensureWebPushSubscribed(true);
    await refreshPushStatus();
    return res;
  }, [refreshPushStatus]);

  const disableBackgroundPush = useCallback(async (): Promise<boolean> => {
    try {
      localStorage.setItem(PUSH_OPT_OUT_KEY, '1');
    } catch {
      // ignore storage errors
    }
    setPushOptedOut(true);
    const ok = await unsubscribeWebPush();
    await refreshPushStatus();
    return ok;
  }, [refreshPushStatus]);

  const syncNow = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    await syncPendingOfflineChanges().catch(() => {});
  }, []);

  // 1. Standalone & Installed Detection
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const checkStandalone = () => {
      const isStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as any).standalone === true ||
        document.referrer.includes('android-app://');
      if (isStandalone) {
        setIsInstalled(true);
      }
    };

    checkStandalone();

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsInstalled(true);
        setIsInstallable(false);
      }
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleDisplayChange);
    } else {
      mediaQuery.addListener(handleDisplayChange);
    }

    return () => {
      if (mediaQuery.removeEventListener) {
        mediaQuery.removeEventListener('change', handleDisplayChange);
      } else {
        mediaQuery.removeListener(handleDisplayChange);
      }
    };
  }, []);

  // 2. BeforeInstallPrompt Listener
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setIsInstallable(true);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setIsInstallable(false);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  // 3. Online / Offline Network Listeners + Auto-Sync
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let timer: any = null;

    const handleOnline = () => {
      setIsOnline(true);
      setRecentlyReconnected(true);
      void syncPendingOfflineChanges().catch(() => {});
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setRecentlyReconnected(false);
      }, 4500);
    };

    const handleOffline = () => {
      setIsOnline(false);
      setRecentlyReconnected(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (timer) clearTimeout(timer);
    };
  }, []);

  // 3b. Offline Queue & Sync Status Subscription
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const applyState = (state: OfflineSyncState) => {
      setPendingSyncCount(state.pendingCount);
      setIsSyncing(state.isSyncing);
      setLastSyncedAt(state.lastSyncedAt);
    };

    void getOfflineSyncState().then(applyState);

    const handleOfflineChange = (event: Event) => {
      const detail = (event as CustomEvent<OfflineSyncState>).detail;
      if (detail) applyState(detail);
      else void getOfflineSyncState().then(applyState);
    };

    window.addEventListener(OFFLINE_CHANGE_EVENT, handleOfflineChange);
    return () => {
      window.removeEventListener(OFFLINE_CHANGE_EVENT, handleOfflineChange);
    };
  }, []);

  // 4. Service Worker Registration & Update Detection
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    // Register Service Worker
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        setRegistration(reg);

        // Sync existing granted Web Push subscription once SW is active (respecting opt-out)
        if (!pushOptedOut) {
          void ensureWebPushSubscribed(false)
            .then(() => refreshPushStatus())
            .catch(() => {});
        }

        // Check if there is already a waiting service worker
        if (reg.waiting) {
          setHasUpdate(true);
        }

        // Detect new worker updates
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;

          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              setHasUpdate(true);
            }
          });
        });
      })
      .catch((err) => {
        console.warn('[PWA] Service worker registration error:', err);
      });
  }, [pushOptedOut, refreshPushStatus]);

  // 4b. Automatic Background Web Push Activation (zero-click on granted/auto-prompt browsers + 1st gesture fallback)
  useEffect(() => {
    if (typeof window === 'undefined' || !pushSupported) return;

    let cancelled = false;
    let gestureAttached = false;
    let permissionStatus: PermissionStatus | null = null;

    const detachGesture = () => {
      if (!gestureAttached) return;
      gestureAttached = false;
      window.removeEventListener('pointerdown', handleFirstGesture, true);
      window.removeEventListener('keydown', handleFirstGesture, true);
    };

    const handleFirstGesture = () => {
      detachGesture();
      if (cancelled) return;
      try {
        if (localStorage.getItem(PUSH_OPT_OUT_KEY) === '1') return;
      } catch {
        // ignore storage errors
      }
      void ensureWebPushSubscribed(true)
        .then(() => refreshPushStatus())
        .catch(() => {});
    };

    const autoActivatePush = async (allowPrompt: boolean) => {
      if (cancelled) return;
      try {
        if (localStorage.getItem(PUSH_OPT_OUT_KEY) === '1') {
          await refreshPushStatus();
          return;
        }
      } catch {
        // ignore storage errors
      }

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        await ensureWebPushSubscribed(false).catch(() => {});
        await refreshPushStatus();
        return;
      }

      if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
        await refreshPushStatus();
        return;
      }

      if (!allowPrompt) {
        await refreshPushStatus();
        return;
      }

      const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (!data?.session?.access_token || cancelled) return;

      let alreadyAutoPrompted = false;
      try {
        alreadyAutoPrompted = sessionStorage.getItem(PUSH_AUTO_PROMPTED_SESSION_KEY) === '1';
        if (!alreadyAutoPrompted) {
          sessionStorage.setItem(PUSH_AUTO_PROMPTED_SESSION_KEY, '1');
        }
      } catch {
        // ignore storage errors
      }

      if (!alreadyAutoPrompted) {
        const res = await ensureWebPushSubscribed(true).catch(() => null);
        await refreshPushStatus();
        if (res?.ok) return;
      }

      // If browser still holds permission at 'default' (e.g. requires a direct user gesture like Safari/Firefox/mobile),
      // automatically activate on the user's very next click/tap anywhere inside the app.
      if (typeof Notification !== 'undefined' && Notification.permission === 'default' && !gestureAttached && !cancelled) {
        gestureAttached = true;
        window.addEventListener('pointerdown', handleFirstGesture, { once: true, capture: true });
        window.addEventListener('keydown', handleFirstGesture, { once: true, capture: true });
      }
    };

    void autoActivatePush(true);

    const { data: authListener } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
        void autoActivatePush(true);
      } else if (event === 'SIGNED_OUT') {
        detachGesture();
        setPushSubscribed(false);
      }
    });

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'PUSH_SUBSCRIPTION_ROTATED') {
        void autoActivatePush(false);
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    // Also auto-subscribe immediately if user grants notification permission in browser settings
    if ('permissions' in navigator && typeof navigator.permissions.query === 'function') {
      void navigator.permissions
        .query({ name: 'notifications' as PermissionName })
        .then((status) => {
          if (cancelled) return;
          permissionStatus = status;
          permissionStatus.onchange = () => {
            if (status.state === 'granted') {
              void autoActivatePush(false);
            } else {
              void refreshPushStatus();
            }
          };
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      detachGesture();
      authListener?.subscription?.unsubscribe();
      if (permissionStatus) {
        permissionStatus.onchange = null;
      }
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [pushOptedOut, pushSupported, refreshPushStatus]);

  // Trigger Install Dialog
  const promptInstall = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt) {
      return false;
    }
    try {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        setIsInstallable(false);
        setDeferredPrompt(null);
        return true;
      }
      return false;
    } catch (err) {
      console.warn('[PWA] Installation prompt error:', err);
      return false;
    }
  }, [deferredPrompt]);

  // Apply Service Worker Update
  const applyUpdate = useCallback(() => {
    if (registration && registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        window.location.reload();
      }, { once: true });
    }

    // Safety fallback reload
    setTimeout(() => {
      window.location.reload();
    }, 1200);
  }, [registration]);

  return (
    <PwaContext.Provider
      value={{
        isOnline,
        isInstallable,
        isInstalled,
        hasUpdate,
        promptInstall,
        applyUpdate,
        recentlyReconnected,
        pendingSyncCount,
        isSyncing,
        lastSyncedAt,
        syncNow,
        pushSupported,
        pushPermission,
        pushSubscribed,
        pushOptedOut,
        enableBackgroundPush,
        disableBackgroundPush,
        refreshPushStatus,
      }}
    >
      {children}
    </PwaContext.Provider>
  );
}

export function usePwa() {
  return useContext(PwaContext);
}

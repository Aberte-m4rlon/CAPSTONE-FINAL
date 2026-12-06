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
  enableBackgroundPush: () => Promise<PushSyncResult>;
  disableBackgroundPush: () => Promise<boolean>;
  refreshPushStatus: () => Promise<void>;
}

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

  const refreshPushStatus = useCallback(async () => {
    const status = await getCurrentWebPushStatus();
    setPushPermission(status.permission);
    setPushSubscribed(status.subscribed);
  }, []);

  const enableBackgroundPush = useCallback(async (): Promise<PushSyncResult> => {
    const res = await ensureWebPushSubscribed(true);
    await refreshPushStatus();
    return res;
  }, [refreshPushStatus]);

  const disableBackgroundPush = useCallback(async (): Promise<boolean> => {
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

        // Sync existing granted Web Push subscription once SW is active
        void ensureWebPushSubscribed(false)
          .then(() => refreshPushStatus())
          .catch(() => {});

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
  }, [refreshPushStatus]);

  // 4b. Background Web Push Auto-Sync (on auth state changes & SW pushsubscriptionchange rotation)
  useEffect(() => {
    if (typeof window === 'undefined' || !pushSupported) return;

    void ensureWebPushSubscribed(false)
      .then(() => refreshPushStatus())
      .catch(() => {});

    const { data: authListener } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
        void ensureWebPushSubscribed(false)
          .then(() => refreshPushStatus())
          .catch(() => {});
      } else if (event === 'SIGNED_OUT') {
        setPushSubscribed(false);
      }
    });

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'PUSH_SUBSCRIPTION_ROTATED') {
        void ensureWebPushSubscribed(false)
          .then(() => refreshPushStatus())
          .catch(() => {});
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      authListener?.subscription?.unsubscribe();
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [pushSupported, refreshPushStatus]);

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

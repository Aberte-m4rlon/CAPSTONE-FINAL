import React from 'react';
import { WifiOff, Wifi, RefreshCw } from 'lucide-react';
import { usePwa } from '../../context/PwaContext';

export function OfflineIndicator() {
  const { isOnline, recentlyReconnected, pendingSyncCount, isSyncing, syncNow } = usePwa();

  if (isOnline && !recentlyReconnected && !isSyncing && pendingSyncCount === 0) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="pwa-network-banner-container"
      style={{
        position: 'fixed',
        top: 'calc(12px + env(safe-area-inset-top, 0px))',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 99999,
        pointerEvents: isOnline && pendingSyncCount > 0 && !isSyncing ? 'auto' : 'none',
        width: 'auto',
        maxWidth: '92vw',
        animation: 'pwaSlideDown 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      {!isOnline ? (
        <div
          className="pwa-offline-pill"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 16px',
            borderRadius: 9999,
            background: 'rgba(180, 83, 9, 0.95)',
            color: '#FFFFFF',
            boxShadow: '0 8px 24px rgba(180, 83, 9, 0.32)',
            backdropFilter: 'blur(12px)',
            fontSize: 13,
            fontWeight: 600,
            letterSpacing: '0.01em',
            whiteSpace: 'nowrap',
          }}
        >
          <WifiOff size={15} strokeWidth={2.4} />
          <span>
            {pendingSyncCount > 0
              ? `Offline Mode · ${pendingSyncCount} naghihintay i-sync`
              : 'Offline Mode · Naka-save sa device'}
          </span>
        </div>
      ) : isSyncing ? (
        <div
          className="pwa-syncing-pill"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 16px',
            borderRadius: 9999,
            background: 'rgba(29, 78, 216, 0.95)',
            color: '#FFFFFF',
            boxShadow: '0 8px 24px rgba(29, 78, 216, 0.3)',
            backdropFilter: 'blur(12px)',
            fontSize: 13,
            fontWeight: 600,
            letterSpacing: '0.01em',
          }}
        >
          <RefreshCw size={15} strokeWidth={2.4} style={{ animation: 'spin 1s linear infinite' }} />
          <span>{`Nagsi-sync ng ${pendingSyncCount || ''} record…`}</span>
        </div>
      ) : pendingSyncCount > 0 ? (
        <button
          type="button"
          onClick={() => { void syncNow(); }}
          className="pwa-sync-pending-pill"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 16px',
            borderRadius: 9999,
            border: 0,
            cursor: 'pointer',
            background: 'rgba(29, 78, 216, 0.95)',
            color: '#FFFFFF',
            boxShadow: '0 8px 24px rgba(29, 78, 216, 0.3)',
            backdropFilter: 'blur(12px)',
            fontSize: 13,
            fontWeight: 600,
            letterSpacing: '0.01em',
          }}
        >
          <RefreshCw size={15} strokeWidth={2.4} />
          <span>{`May ${pendingSyncCount} hindi pa na-sync · I-sync`}</span>
        </button>
      ) : recentlyReconnected ? (
        <div
          className="pwa-online-pill"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 16px',
            borderRadius: 9999,
            background: 'rgba(35, 139, 69, 0.95)',
            color: '#FFFFFF',
            boxShadow: '0 8px 24px rgba(35, 139, 69, 0.3)',
            backdropFilter: 'blur(12px)',
            fontSize: 13,
            fontWeight: 600,
            letterSpacing: '0.01em',
          }}
        >
          <Wifi size={16} strokeWidth={2.4} />
          <span>Online na ulit · Na-sync na ang datos</span>
        </div>
      ) : null}
    </div>
  );
}

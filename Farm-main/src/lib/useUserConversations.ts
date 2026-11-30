import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from './auth';
import {
  clearLegacyConversations,
  deleteRemoteConversation,
  loadConversations,
  loadRemoteConversations,
  mergeConversations,
  saveConversations,
  saveRemoteConversation,
  type MyAIConversation,
} from './myai';

/**
 * Keeps AI conversations isolated per authenticated Supabase user.
 * Local storage is the instant cache; the private server store is synced in
 * the background and becomes the source of truth on the next sign-in.
 */
export function useUserConversations() {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [conversations, setConversations] = useState<MyAIConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const persistedAtRef = useRef(new Map<string, number>());

  useEffect(() => {
    let cancelled = false;
    setReady(false);

    // The old browser-global key mixed accounts together; discard it.
    clearLegacyConversations();

    const cached = loadConversations(userId);
    // Treat cached data as unsynced so a first sign-in migrates it to the
    // private server store. The remote load below replaces this map with the
    // authoritative timestamps once it succeeds.
    persistedAtRef.current = new Map();
    setConversations(cached);
    setActiveId(cached[0]?.id ?? null);
    setReady(true);

    if (!userId) return () => { cancelled = true; };

    void loadRemoteConversations()
      .then((remote) => {
        if (cancelled) return;
        const merged = mergeConversations(cached, remote);
        // Only the server copy counts as already synced. Local-only or newer
        // cached conversations are uploaded by the persist effect below.
        persistedAtRef.current = new Map(remote.map((conv) => [conv.id, conv.updatedAt]));
        setConversations(merged);
        setActiveId((current) => (
          current && merged.some((conv) => conv.id === current)
            ? current
            : merged[0]?.id ?? null
        ));
      })
      .catch((error) => {
        if (!cancelled) console.warn('[AlpasFarm AI] conversation sync skipped:', error);
      });

    return () => { cancelled = true; };
  }, [userId]);

  useEffect(() => {
    if (!ready || !userId) return;
    saveConversations(conversations, userId);

    for (const conv of conversations) {
      if (conv.messages.length === 0) continue;
      const savedAt = persistedAtRef.current.get(conv.id) ?? 0;
      if (conv.updatedAt <= savedAt) continue;
      persistedAtRef.current.set(conv.id, conv.updatedAt);
      void saveRemoteConversation(conv).catch((error) => {
        console.warn('[AlpasFarm AI] conversation save skipped:', error);
        persistedAtRef.current.delete(conv.id);
      });
    }
  }, [conversations, userId, ready]);

  const removeConversation = useCallback((id: string) => {
    const remaining = conversations.filter((conv) => conv.id !== id);
    setConversations(remaining);
    if (activeId === id) setActiveId(remaining[0]?.id ?? null);
    persistedAtRef.current.delete(id);
    if (userId) {
      void deleteRemoteConversation(id).catch((error) => {
        console.warn('[AlpasFarm AI] conversation delete skipped:', error);
      });
    }
  }, [activeId, conversations, userId]);

  return {
    userId,
    conversations,
    setConversations,
    activeId,
    setActiveId,
    ready,
    removeConversation,
  };
}

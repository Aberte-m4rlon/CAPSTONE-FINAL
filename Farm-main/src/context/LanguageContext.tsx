import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  isAppLanguage,
  LANGUAGE_STORAGE_KEY,
  translateUiText,
  type AppLanguage,
} from '../lib/i18n';

interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (next: AppLanguage) => void;
  t: (text: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: 'tl',
  setLanguage: () => {},
  t: (text: string) => text,
});

const SKIP_TEXT_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'SVG']);
const SKIP_ATTR_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'SVG']);
const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label'] as const;

const textNodeStore = new WeakMap<Text, { source: string; applied: string }>();
const attrStore = new WeakMap<Element, Partial<Record<(typeof TRANSLATABLE_ATTRS)[number], { source: string; applied: string }>>>();

function isInsideSkippedElement(node: Node | null, forAttributes = false): boolean {
  const skipSet = forAttributes ? SKIP_ATTR_TAGS : SKIP_TEXT_TAGS;
  let current: Node | null = node;
  while (current) {
    if (current.nodeType === Node.ELEMENT_NODE) {
      const el = current as HTMLElement;
      if (skipSet.has(el.tagName)) return true;
      if (el.dataset?.noTranslate === 'true' || el.getAttribute('data-no-translate') === 'true') return true;
      if (el.isContentEditable) return true;
    }
    current = current.parentNode;
  }
  return false;
}

function syncTextNode(node: Text, lang: AppLanguage): void {
  const currentVal = node.nodeValue ?? '';
  if (!currentVal.trim()) return;
  if (isInsideSkippedElement(node.parentNode, false)) return;

  let record = textNodeStore.get(node);
  if (!record) {
    record = { source: currentVal, applied: currentVal };
    textNodeStore.set(node, record);
  } else if (currentVal !== record.applied) {
    // React updated this text node with new source content
    record.source = currentVal;
    record.applied = currentVal;
  }

  const nextVal = lang === 'tl' ? record.source : translateUiText(record.source, lang);
  if (nextVal !== currentVal) {
    record.applied = nextVal;
    node.nodeValue = nextVal;
  }
}

function syncElementAttributes(el: Element, lang: AppLanguage): void {
  if (isInsideSkippedElement(el, true)) return;
  let stored = attrStore.get(el);

  for (const attr of TRANSLATABLE_ATTRS) {
    const currentVal = el.getAttribute(attr);
    if (currentVal === null || !currentVal.trim()) continue;

    if (!stored) {
      stored = {};
      attrStore.set(el, stored);
    }
    let rec = stored[attr];
    if (!rec) {
      rec = { source: currentVal, applied: currentVal };
      stored[attr] = rec;
    } else if (currentVal !== rec.applied) {
      rec.source = currentVal;
      rec.applied = currentVal;
    }

    const nextVal = lang === 'tl' ? rec.source : translateUiText(rec.source, lang);
    if (nextVal !== currentVal) {
      rec.applied = nextVal;
      el.setAttribute(attr, nextVal);
    }
  }
}

function translateSubtree(root: Node, lang: AppLanguage): void {
  if (root.nodeType === Node.TEXT_NODE) {
    syncTextNode(root as Text, lang);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root.nodeType === Node.ELEMENT_NODE && isInsideSkippedElement(root, true)) return;

  if (root.nodeType === Node.ELEMENT_NODE) {
    syncElementAttributes(root as Element, lang);
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let current: Node | null = walker.nextNode();
  while (current) {
    if (current.nodeType === Node.TEXT_NODE) {
      syncTextNode(current as Text, lang);
    } else if (current.nodeType === Node.ELEMENT_NODE) {
      syncElementAttributes(current as Element, lang);
    }
    current = walker.nextNode();
  }
}

function readInitialLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'tl';
  try {
    const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isAppLanguage(saved)) return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'tl';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>(readInitialLanguage);

  const setLanguage = useCallback((next: AppLanguage) => {
    setLanguageState(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
      } catch {
        // Ignore storage write errors
      }
    }
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = language === 'tl' ? 'tl' : language === 'ceb' ? 'ceb' : 'en';
    document.documentElement.dataset.lang = language;

    const root = document.body;
    if (!root) return;

    let rafId: number | null = null;
    const pendingNodes = new Set<Node>();
    let isMutating = false;

    const applyPending = () => {
      rafId = null;
      isMutating = true;
      try {
        if (pendingNodes.size === 0) {
          translateSubtree(root, language);
        } else {
          pendingNodes.forEach((node) => {
            if (node.isConnected) {
              translateSubtree(node, language);
            }
          });
          pendingNodes.clear();
        }
      } finally {
        isMutating = false;
      }
    };

    // Initial full-tree pass on language switch
    isMutating = true;
    try {
      translateSubtree(root, language);
    } finally {
      isMutating = false;
    }

    // When Tagalog (canonical) is active, no live observer is needed after restoration
    if (language === 'tl') return;

    const observer = new MutationObserver((mutations) => {
      if (isMutating) return;
      for (const m of mutations) {
        if (m.type === 'characterData') {
          pendingNodes.add(m.target);
        } else if (m.type === 'attributes') {
          pendingNodes.add(m.target);
        } else if (m.type === 'childList') {
          m.addedNodes.forEach((n) => pendingNodes.add(n));
        }
      }
      if (pendingNodes.size > 0 && rafId === null) {
        rafId = window.requestAnimationFrame(applyPending);
      }
    });

    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRS],
    });

    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [language]);

  const t = useCallback((text: string) => translateUiText(text, language), [language]);

  const value = useMemo(() => ({ language, setLanguage, t }), [language, setLanguage, t]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}

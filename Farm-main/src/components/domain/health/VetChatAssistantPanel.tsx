import React, { useState, useRef, useEffect } from 'react';
import { Bot, Send, Sparkles, AlertCircle, RefreshCw, User, Stethoscope, ChevronRight } from 'lucide-react';
import { useAuth } from '../../../lib/auth';
import type { Animal } from '../../../types';
import { Button } from '../../ui/Button';

export interface VetChatAssistantPanelProps {
  selectedAnimal?: Animal | null;
  initialPrompt?: string;
  onClearInitialPrompt?: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

const QUICK_QUESTIONS = [
  'Anong sintomas ang nakita sa pinakahuling scan?',
  'Bakit high risk ang alagang ito?',
  'Ano ang dapat kong gawin habang naghihintay ng beterinaryo?',
  'Kailan ko dapat muling i-scan ang alaga?',
  'May pagbabago ba kumpara sa dating scan?',
  'Aling mga alaga sa bukid ang kailangan ng agarang atensyon?',
];

function buildWelcomeMessage(selectedAnimal?: Animal | null): ChatMessage {
  return {
    id: `welcome-${selectedAnimal?.id || 'general'}`,
    role: 'assistant',
    content: selectedAnimal
      ? `Kumusta! Ako ang inyong AI Veterinary Assistant para kay **${selectedAnimal.name}** (${selectedAnimal.species === 'Sheep' ? 'Tupa' : 'Kambing'}). Maaari mo akong tanungin tungkol sa mga nakitang sintomas, risk assessment, gabay sa pagsubaybay, o paunang lunas bago dumating ang beterinaryo.`
      : `Kumusta! Ako ang inyong AI Veterinary Assistant para sa mga Kambing at Tupa ng ALPASFARM. Pumili ng hayop o magtanong tungkol sa kalusugan ng inyong mga alaga.`,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };
}

function renderInlineBold(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

export function VetChatAssistantPanel({
  selectedAnimal,
  initialPrompt,
  onClearInitialPrompt,
}: VetChatAssistantPanelProps) {
  const { session } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>(() => [buildWelcomeMessage(selectedAnimal)]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const prevAnimalIdRef = useRef<string | undefined>(selectedAnimal?.id);

  // Reset conversation when switching animals
  useEffect(() => {
    if (prevAnimalIdRef.current !== selectedAnimal?.id) {
      prevAnimalIdRef.current = selectedAnimal?.id;
      abortRef.current?.abort();
      setLoading(false);
      setError('');
      setMessages([buildWelcomeMessage(selectedAnimal)]);
    }
  }, [selectedAnimal]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, loading]);

  const sendMessage = async (textToSend?: string) => {
    const question = (textToSend || input).trim();
    if (!question || loading) return;

    setError('');
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: question,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const historySnapshot = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 25_000);

    try {
      const response = await fetch('/api/health/vet-assistant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          animalId: selectedAnimal?.id || null,
          question,
          conversationHistory: historySnapshot,
        }),
      });

      if (!response.ok) {
        const errPayload = await response.json().catch(() => ({}));
        throw new Error(errPayload.error || 'Hindi maabot ang AI Vet Assistant. Pakisubukan muli.');
      }

      const payload = await response.json();
      const assistantMsg: ChatMessage = {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        content: payload.answer || 'Walang tugon mula sa AI.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Nag-timeout ang koneksyon sa AI Vet Assistant. Pakisubukan muli.');
      } else {
        setError(err instanceof Error ? err.message : 'Nagkaroon ng problema.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      setLoading(false);
    }
  };

  // Handle auto-triggering prompt from outside
  useEffect(() => {
    if (initialPrompt) {
      void sendMessage(initialPrompt);
      if (onClearInitialPrompt) onClearInitialPrompt();
    }
  }, [initialPrompt]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '620px',
        maxHeight: '80vh',
        background: 'var(--alpafarm-surface, var(--surface, #ffffff))',
        border: '1px solid var(--alpafarm-border, rgba(0,0,0,0.08))',
        borderRadius: 16,
        overflow: 'hidden',
        boxShadow: '0 8px 30px rgba(0,0,0,0.05)',
      }}
    >
      {/* ── Chat Header ── */}
      <div
        style={{
          padding: '14px 18px',
          background: 'rgba(35,139,69,0.08)',
          borderBottom: '1px solid var(--alpafarm-border, rgba(0,0,0,0.08))',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: '#238b45',
              color: '#ffffff',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <Stethoscope size={20} />
          </span>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--alpafarm-text, #1e293b)' }}>
              AI Veterinary Assistant
            </h3>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--alpafarm-text-secondary, #64748b)' }}>
              {selectedAnimal
                ? `Pagsusuri para kay: ${selectedAnimal.name} (${selectedAnimal.species === 'Sheep' ? 'Tupa' : 'Kambing'})`
                : 'Pangkalahatang konsultasyon sa kalusugan ng Kambing at Tupa'}
            </p>
          </div>
        </div>
      </div>

      {/* ── Messages List ── */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={msg.id}
              style={{
                display: 'flex',
                gap: 10,
                alignSelf: isUser ? 'flex-end' : 'flex-start',
                maxWidth: '85%',
              }}
            >
              {!isUser && (
                <span
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 10,
                    background: '#238b45',
                    color: '#ffffff',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                    marginTop: 4,
                  }}
                >
                  <Bot size={16} />
                </span>
              )}

              <div
                style={{
                  padding: '12px 16px',
                  borderRadius: isUser ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                  background: isUser ? '#238b45' : 'var(--alpafarm-surface-soft, rgba(0,0,0,0.04))',
                  color: isUser ? '#ffffff' : 'var(--alpafarm-text, #1e293b)',
                  border: isUser ? 'none' : '1px solid var(--alpafarm-border, rgba(0,0,0,0.08))',
                  fontSize: 14,
                  lineHeight: 1.5,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {renderInlineBold(msg.content)}
                <div
                  style={{
                    fontSize: 10,
                    color: isUser ? 'rgba(255,255,255,0.75)' : 'var(--alpafarm-text-secondary, #64748b)',
                    textAlign: isUser ? 'right' : 'left',
                    marginTop: 6,
                  }}
                >
                  {msg.timestamp}
                </div>
              </div>

              {isUser && (
                <span
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 10,
                    background: 'var(--alpafarm-surface-soft, rgba(0,0,0,0.08))',
                    color: 'var(--alpafarm-text)',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                    marginTop: 4,
                  }}
                >
                  <User size={16} />
                </span>
              )}
            </div>
          );
        })}

        {loading && (
          <div style={{ display: 'flex', gap: 10, alignSelf: 'flex-start', maxWidth: '85%' }}>
            <span
              style={{
                width: 30,
                height: 30,
                borderRadius: 10,
                background: '#238b45',
                color: '#ffffff',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <Bot size={16} />
            </span>
            <div
              style={{
                padding: '12px 16px',
                borderRadius: '16px 16px 16px 4px',
                background: 'var(--alpafarm-surface-soft, rgba(0,0,0,0.04))',
                color: 'var(--alpafarm-text-secondary, #64748b)',
                fontSize: 13,
                fontStyle: 'italic',
              }}
            >
              Sinusuri ang rekord ng alaga at inihahanda ang sagot…
            </div>
          </div>
        )}

        {error && (
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--alpafarm-danger-soft, rgba(239,68,68,0.1))', color: 'var(--alpafarm-danger, #dc2626)', fontSize: 13 }}>
            {error}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* ── Quick Prompts ── */}
      <div
        style={{
          padding: '8px 14px',
          background: 'var(--alpafarm-surface-soft, rgba(0,0,0,0.02))',
          borderTop: '1px solid var(--alpafarm-border, rgba(0,0,0,0.06))',
          display: 'flex',
          gap: 6,
          overflowX: 'auto',
          whiteSpace: 'nowrap',
        }}
      >
        {QUICK_QUESTIONS.map((q, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => void sendMessage(q)}
            disabled={loading}
            style={{
              padding: '6px 12px',
              borderRadius: 20,
              border: '1px solid var(--alpafarm-border, rgba(0,0,0,0.1))',
              background: 'var(--alpafarm-surface, #ffffff)',
              fontSize: 12,
              color: 'var(--alpafarm-text, #1e293b)',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            {q}
          </button>
        ))}
      </div>

      {/* ── Chat Input ── */}
      <div
        style={{
          padding: '12px 16px',
          borderTop: '1px solid var(--alpafarm-border, rgba(0,0,0,0.08))',
          background: 'var(--alpafarm-surface, #ffffff)',
          display: 'flex',
          gap: 8,
          alignItems: 'center',
        }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void sendMessage();
          }}
          placeholder="Magtanong tungkol sa kalusugan, sintomas, o gabay ng hayop…"
          disabled={loading}
          style={{
            flex: 1,
            padding: '10px 14px',
            borderRadius: 10,
            border: '1px solid var(--input-border, var(--alpafarm-border, rgba(0,0,0,0.15)))',
            background: 'var(--input-bg, var(--alpafarm-surface-soft, #ffffff))',
            color: 'var(--alpafarm-text, #1e293b)',
            fontSize: 16,
            outline: 'none',
          }}
        />
        <Button
          type="button"
          variant="primary"
          onClick={() => void sendMessage()}
          disabled={loading || !input.trim()}
          loading={loading}
        >
          <Send size={16} />
        </Button>
      </div>
    </div>
  );
}

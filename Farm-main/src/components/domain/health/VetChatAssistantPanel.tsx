import { useState, useRef, useEffect } from 'react';
import { Bot, Send, AlertCircle, User, Stethoscope, Copy, Check } from 'lucide-react';
import { useAuth } from '../../../lib/auth';
import type { Animal } from '../../../types';
import { Button } from '../../ui/Button';
import { AIMessageRenderer } from '../../ai/AIMessageRenderer';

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

function VetCopyBtn({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
      className={`alpas-ai-copy-btn ${copied ? 'is-copied' : ''}`}
      title="Kopyahin ang sagot"
      aria-label="Kopyahin ang sagot"
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span>{copied ? 'Nakopya' : 'Kopyahin'}</span>
    </button>
  );
}

export function VetChatAssistantPanel({
  selectedAnimal,
  initialPrompt,
  onClearInitialPrompt,
}: VetChatAssistantPanelProps) {
  const { session } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: selectedAnimal
        ? `Kumusta! Ako ang inyong AI Veterinary Assistant para kay **${selectedAnimal.name}** (${selectedAnimal.species === 'Sheep' ? 'Tupa' : 'Kambing'}). Maaari mo akong tanungin tungkol sa mga nakitang sintomas, risk assessment, gabay sa pagsubaybay, o paunang lunas bago dumating ang beterinaryo.`
        : `Kumusta! Ako ang inyong AI Veterinary Assistant para sa mga Kambing at Tupa ng ALPASFARM. Pumili ng hayop o magtanong tungkol sa kalusugan ng inyong mga alaga.`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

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

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const response = await fetch('/api/health/vet-assistant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          animalId: selectedAnimal?.id || null,
          question,
          conversationHistory: messages.map((m) => ({ role: m.role, content: m.content })),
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
      setError(err instanceof Error ? err.message : 'Nagkaroon ng problema.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialPrompt) {
      void sendMessage(initialPrompt);
      if (onClearInitialPrompt) onClearInitialPrompt();
    }
  }, [initialPrompt]);

  return (
    <div className="alpas-vet-chat-panel">
      {/* ── Chat Header ── */}
      <div className="alpas-ai-header">
        <div className="alpas-ai-header-left">
          <div className="alpas-ai-brand-avatar">
            <Stethoscope size={19} />
            <span className="alpas-ai-status-dot is-online" aria-hidden="true" />
          </div>
          <div className="alpas-ai-brand-text">
            <h3 className="alpas-ai-brand-title" style={{ margin: 0 }}>
              AI Veterinary Assistant
            </h3>
            <p className="alpas-ai-brand-sub" style={{ margin: 0 }}>
              {selectedAnimal
                ? `Pagsusuri para kay: ${selectedAnimal.name} (${selectedAnimal.species === 'Sheep' ? 'Tupa' : 'Kambing'})`
                : 'Pangkalahatang konsultasyon sa kalusugan ng Kambing at Tupa'}
            </p>
          </div>
        </div>
      </div>

      {/* ── Messages List ── */}
      <div className="alpas-ai-feed">
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div key={msg.id} className={`alpas-ai-msg-row ${isUser ? 'is-user' : 'is-assistant'}`}>
              {!isUser && (
                <div className="alpas-ai-msg-meta">
                  <span className="alpas-ai-mini-avatar is-bot" aria-hidden="true">
                    <Bot size={13} />
                  </span>
                  <span className="alpas-ai-sender-name">AI Vet Assistant</span>
                  <span className="alpas-ai-time">{msg.timestamp}</span>
                </div>
              )}

              <div className={`alpas-ai-msg-shell ${isUser ? 'is-user' : 'is-assistant'}`}>
                <div className={`alpas-ai-bubble ${isUser ? 'is-user' : 'is-assistant'}`}>
                  {isUser ? (
                    <div className="alpas-ai-user-text">{msg.content}</div>
                  ) : (
                    <AIMessageRenderer content={msg.content} />
                  )}
                </div>
                {isUser && (
                  <span className="alpas-ai-mini-avatar is-user" aria-hidden="true">
                    <User size={13} />
                  </span>
                )}
              </div>

              {isUser ? (
                <div className="alpas-ai-msg-footer is-user">
                  <span className="alpas-ai-time">{msg.timestamp}</span>
                </div>
              ) : (
                <div className="alpas-ai-msg-footer is-assistant">
                  <VetCopyBtn text={msg.content} />
                </div>
              )}
            </div>
          );
        })}

        {loading && (
          <div className="alpas-ai-msg-row is-assistant">
            <div className="alpas-ai-msg-meta">
              <span className="alpas-ai-mini-avatar is-bot" aria-hidden="true">
                <Bot size={13} />
              </span>
              <span className="alpas-ai-sender-name">AI Vet Assistant</span>
              <span className="alpas-ai-typing-pill">Sumasagot…</span>
            </div>
            <div className="alpas-ai-bubble is-assistant">
              <div className="alpas-ai-typing-dots" aria-label="Inihahanda ang sagot">
                <span /><span /><span />
                <small>Sinusuri ang rekord ng alaga…</small>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="alpas-ai-offline-banner" role="alert">
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* ── Quick Prompts Strip ── */}
      <div className="alpas-vet-quick-strip">
        {QUICK_QUESTIONS.map((q, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => void sendMessage(q)}
            disabled={loading}
            className="alpas-vet-quick-chip"
          >
            {q}
          </button>
        ))}
      </div>

      {/* ── Chat Input ── */}
      <div className="alpas-ai-composer">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void sendMessage();
          }}
          placeholder="Magtanong tungkol sa kalusugan, sintomas, o gabay ng hayop…"
          disabled={loading}
          className="alpas-ai-textarea"
          style={{ minHeight: 40 }}
        />
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => void sendMessage()}
          disabled={loading || !input.trim()}
          loading={loading}
          className="alpas-ai-send-btn"
          aria-label="Ipadala ang tanong"
        >
          <Send size={15} />
        </Button>
      </div>
    </div>
  );
}

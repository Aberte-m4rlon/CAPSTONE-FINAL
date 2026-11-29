import { useState, useEffect, useRef, useCallback, type ReactNode } from 'react';
import {
  Send, Square, RefreshCw, AlertCircle,
  Copy, Check, Plus, Trash2, Bot, Sparkles, MessageSquare,
  Image as ImageIcon, X, CornerDownLeft, Info,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { useFarmData } from '../lib/useFarmData';
import { useGateMonitoringSummary } from '../lib/useGateMonitoringSummary';
import {
  type MyAIConversation, type MyAIMessage, type AIStatus,
  checkAIStatus, buildFarmContext, streamChat,
  loadConversations, saveConversations, newConversation,
  compressImageFile,
} from '../lib/myai';

function fmt(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('**') && p.endsWith('**') ? (
          <strong key={i} style={{ color: 'var(--color-text-primary, #0F172A)' }}>
            {p.slice(2, -2)}
          </strong>
        ) : (
          <span key={i}>{p}</span>
        )
      )}
    </>
  );
}

function renderMessageContent(text: string): ReactNode[] {
  const lines = text.split('\n');
  return lines.map((line, idx) => {
    const t = line.trim();
    if (!t) return <div key={idx} style={{ height: 6 }} />;
    if (t.startsWith('## ') || t.startsWith('# ')) {
      return (
        <div key={idx} style={{ fontWeight: 800, fontSize: 15, margin: '8px 0 4px', color: 'var(--brand-primary, #174B2A)' }}>
          {fmt(t.replace(/^#+\s*/, ''))}
        </div>
      );
    }
    if (t.startsWith('- ') || t.startsWith('* ')) {
      return (
        <div key={idx} style={{ display: 'flex', gap: 6, margin: '2px 0 2px 8px' }}>
          <span style={{ color: 'var(--brand-primary, #238B45)' }}>•</span>
          <span>{fmt(t.slice(2))}</span>
        </div>
      );
    }
    return <p key={idx} style={{ margin: '2px 0', lineHeight: 1.5 }}>{fmt(line)}</p>;
  });
}

const DEFAULT_QUICK_PROMPTS = [
  'Ilan ang aktibong kambing at tupa sa bukid ngayon?',
  'Sino-sinong inahin ang malapit nang manganak?',
  'May paubos ba o expired na gamot sa inventory?',
  'Ipakita ang kasalukuyang bilang sa CCTV Gate.',
  'Ano ang paunang lunas kapag matamlay ang alaga?',
];

export function MyAIPage() {
  const farmData = useFarmData();
  const gateMonitoring = useGateMonitoringSummary();

  const [aiStatus, setAiStatus] = useState<AIStatus>('checking');
  const [conversations, setConversations] = useState<MyAIConversation[]>(() => loadConversations());
  const [activeId, setActiveId] = useState<string | null>(() => {
    const list = loadConversations();
    return list.length > 0 ? list[0].id : null;
  });

  const [input, setInput] = useState('');
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const checkStatus = useCallback(async () => {
    setAiStatus('checking');
    try {
      const s = await checkAIStatus();
      setAiStatus(s);
    } catch {
      setAiStatus('unavailable');
    }
  }, []);

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

  const activeConv = conversations.find((c) => c.id === activeId) ?? null;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConv?.messages, streamingText]);

  const handleNewChat = () => {
    const conv = newConversation();
    setConversations((prev) => [conv, ...prev]);
    setActiveId(conv.id);
    setInput('');
    setAttachedImage(null);
  };

  const handleDeleteChat = (id: string) => {
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (activeId === id) {
        setActiveId(remaining.length > 0 ? remaining[0].id : null);
      }
      return remaining;
    });
  };

  const handleSend = async (textToSend?: string) => {
    const query = (textToSend ?? input).trim();
    if (!query && !attachedImage) return;
    if (streaming) return;

    let targetConv = activeConv;
    if (!targetConv) {
      targetConv = newConversation(query || 'Bagong Larawan');
      setConversations((prev) => [targetConv!, ...prev]);
      setActiveId(targetConv.id);
    }

    const userMessage: MyAIMessage = {
      id: 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      role: 'user',
      content: query,
      image: attachedImage || undefined,
      timestamp: Date.now(),
    };

    const updatedMessages = [...targetConv.messages, userMessage];
    const updatedTitle = targetConv.messages.length === 0 && query
      ? (query.length > 30 ? query.slice(0, 30) + '…' : query)
      : targetConv.title;

    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConv!.id
          ? { ...c, title: updatedTitle, messages: updatedMessages, updatedAt: Date.now() }
          : c
      )
    );

    setInput('');
    setAttachedImage(null);
    setStreaming(true);
    setStreamingText('');

    abortRef.current = new AbortController();

    const farmContext = buildFarmContext({ ...farmData, gateMonitoring }, query);
    const apiMessages: Array<{ role: string; content: string; image?: string }> = [
      { role: 'system', content: farmContext },
      ...updatedMessages.map((m) => ({
        role: m.role,
        content: m.content,
        image: m.image,
      })),
    ];

    let fullResponse = '';
    try {
      for await (const _ of streamChat(
        apiMessages,
        (token) => {
          fullResponse += token;
          setStreamingText(fullResponse);
        },
        abortRef.current.signal,
      )) {
        // Stream completed
      }

      if (fullResponse) {
        const assistantMessage: MyAIMessage = {
          id: 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
          role: 'assistant',
          content: fullResponse,
          timestamp: Date.now(),
        };
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConv!.id
              ? { ...c, messages: [...c.messages, assistantMessage], updatedAt: Date.now() }
              : c
          )
        );
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        const errorMsg: MyAIMessage = {
          id: 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
          role: 'assistant',
          content: 'Paumanhin, nagkaroon ng aberya sa koneksyon sa AI. Pakisubukang muli o i-check ang server.',
          timestamp: Date.now(),
        };
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConv!.id
              ? { ...c, messages: [...c.messages, errorMsg], updatedAt: Date.now() }
              : c
          )
        );
      }
    } finally {
      setStreaming(false);
      setStreamingText('');
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const b64 = await compressImageFile(file);
      setAttachedImage(b64);
    } catch (err) {
      console.error('Image compression failed:', err);
    } finally {
      e.target.value = '';
    }
  };

  const handleCopy = (text: string, idx: number) => {
    navigator.clipboard.writeText(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 2000);
  };

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      height: 'calc(100vh - 84px)',
      maxWidth: 1200,
      margin: '0 auto',
      padding: '16px 20px',
      gap: 16,
      boxSizing: 'border-box',
    }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '14px 20px',
        background: 'var(--alpafarm-surface, #ffffff)',
        borderRadius: 16,
        border: '1px solid var(--glass-border, #e2e8f0)',
        boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: 'linear-gradient(135deg, #176B35, #238B45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 4px 14px rgba(35, 139, 69, 0.3)',
          }}>
            <Bot size={24} color="#ffffff" />
          </div>
          <div>
            <h1 style={{ fontSize: 18, fontWeight: 800, margin: 0, color: 'var(--color-text-primary, #0F172A)' }}>
              Katulong sa Bukid (AI Farm Assistant)
            </h1>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginTop: 2 }}>
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontWeight: 700,
                color: aiStatus === 'production' || aiStatus === 'online' ? '#166534' : aiStatus === 'checking' ? '#854d0e' : '#991b1b',
              }}>
                <span style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: aiStatus === 'production' || aiStatus === 'online' ? '#22c55e' : aiStatus === 'checking' ? '#eab308' : '#ef4444',
                }} />
                {aiStatus === 'production' || aiStatus === 'online' ? 'Online & Handa' : aiStatus === 'checking' ? 'Sinusuri ang AI...' : 'Hindi Available'}
              </span>
              <span style={{ color: 'var(--color-text-secondary, #64748b)' }}>•</span>
              <span style={{ color: 'var(--color-text-secondary, #64748b)' }}>
                May buong access sa iyong talaan ng mga alaga, gamot, breeding, at CCTV.
              </span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Button
            variant="outline"
            size="sm"
            onClick={checkStatus}
            title="I-refresh ang status ng AI"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <RefreshCw size={14} className={aiStatus === 'checking' ? 'animate-spin' : ''} />
            <span>Status</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleNewChat}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}
          >
            <Plus size={16} />
            <span>Bagong Usapan</span>
          </Button>
        </div>
      </div>

      {/* Main Workspace Layout */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: '260px 1fr',
        gap: 16,
        flex: 1,
        minHeight: 0,
      }}>
        {/* Conversations History Sidebar */}
        <div style={{
          background: 'var(--alpafarm-surface, #ffffff)',
          borderRadius: 16,
          border: '1px solid var(--glass-border, #e2e8f0)',
          display: 'flex',
          flexDirection: 'column',
          padding: 12,
          gap: 8,
          overflowY: 'auto',
        }}>
          <span style={{ fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px', color: 'var(--color-text-secondary, #64748b)', padding: '4px 8px' }}>
            Mga Nakaraang Usapan
          </span>
          {conversations.length === 0 ? (
            <div style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--color-text-secondary, #64748b)', fontSize: 13 }}>
              Wala pang usapan. Magsimula ng bago!
            </div>
          ) : (
            conversations.map((c) => {
              const active = c.id === activeId;
              return (
                <div
                  key={c.id}
                  onClick={() => setActiveId(c.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: 10,
                    cursor: 'pointer',
                    background: active ? 'var(--brand-primary-light, #eaf6ed)' : 'transparent',
                    color: active ? 'var(--brand-primary, #176B35)' : 'var(--color-text-primary, #0F172A)',
                    fontWeight: active ? 700 : 500,
                    fontSize: 13,
                    transition: 'background 0.15s',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <MessageSquare size={14} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.title}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteChat(c.id);
                    }}
                    style={{
                      border: 'none',
                      background: 'none',
                      cursor: 'pointer',
                      padding: 4,
                      color: 'var(--color-text-secondary, #94a3b8)',
                    }}
                    title="Burahin ang usapang ito"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Chat Feed & Input */}
        <div style={{
          background: 'var(--alpafarm-surface, #ffffff)',
          borderRadius: 16,
          border: '1px solid var(--glass-border, #e2e8f0)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 2px 10px rgba(0,0,0,0.02)',
        }}>
          {/* Messages Area */}
          <div style={{
            flex: 1,
            overflowY: 'auto',
            padding: '20px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}>
            {(!activeConv || activeConv.messages.length === 0) && (
              <div style={{
                margin: 'auto',
                maxWidth: 580,
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 16,
                padding: '40px 20px',
              }}>
                <div style={{
                  width: 60,
                  height: 60,
                  borderRadius: 20,
                  background: 'linear-gradient(135deg, #EAF6ED, #DCFCE7)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 4px 18px rgba(35, 139, 69, 0.15)',
                }}>
                  <Sparkles size={28} color="#176B35" />
                </div>
                <div>
                  <h2 style={{ fontSize: 20, fontWeight: 800, margin: '0 0 6px', color: 'var(--color-text-primary, #0F172A)' }}>
                    Kumusta! Ako si Katulong sa Bukid.
                  </h2>
                  <p style={{ fontSize: 14, color: 'var(--color-text-secondary, #64748b)', margin: 0, lineHeight: 1.5 }}>
                    Maaari mo akong tanungin tungkol sa kalusugan ng mga kambing at tupa, iskedyul ng bakuna, pagbubuntis, imbentaryo ng gamot, o bilang ng pumasok sa CCTV.
                  </p>
                </div>

                <div style={{ width: '100%', marginTop: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-secondary, #64748b)', marginBottom: 8, display: 'block' }}>
                    Mga mungkahing tanong:
                  </span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {DEFAULT_QUICK_PROMPTS.map((prompt, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleSend(prompt)}
                        style={{
                          padding: '10px 16px',
                          borderRadius: 10,
                          border: '1px solid var(--glass-border, #e2e8f0)',
                          background: 'var(--alpafarm-surface-soft, #f8fafc)',
                          fontSize: 13,
                          fontWeight: 600,
                          color: 'var(--brand-primary, #176B35)',
                          textAlign: 'left',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <span>{prompt}</span>
                        <CornerDownLeft size={14} color="#94a3b8" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeConv && activeConv.messages.map((m, idx) => {
              const isUser = m.role === 'user';
              return (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: isUser ? 'flex-end' : 'flex-start',
                    gap: 4,
                  }}
                >
                  <div style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    maxWidth: '82%',
                    flexDirection: isUser ? 'row-reverse' : 'row',
                  }}>
                    {!isUser && (
                      <div style={{
                        width: 32,
                        height: 32,
                        borderRadius: 10,
                        background: 'linear-gradient(135deg, #176B35, #238B45)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        marginTop: 2,
                      }}>
                        <Bot size={18} color="#ffffff" />
                      </div>
                    )}
                    <div style={{
                      padding: '12px 16px',
                      borderRadius: 14,
                      background: isUser ? 'var(--brand-primary, #1b4d3e)' : 'var(--alpafarm-surface-soft, #f8fafc)',
                      color: isUser ? '#ffffff' : 'var(--color-text-primary, #0F172A)',
                      border: isUser ? 'none' : '1px solid var(--glass-border, #e2e8f0)',
                      fontSize: 14,
                      lineHeight: 1.6,
                      wordBreak: 'break-word',
                      boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
                    }}>
                      {m.image && (
                        <div style={{ marginBottom: 10 }}>
                          <img
                            src={m.image}
                            alt="Attached"
                            style={{ maxWidth: 240, maxHeight: 180, borderRadius: 8, objectFit: 'cover' }}
                          />
                        </div>
                      )}
                      <div>
                        {isUser ? m.content : renderMessageContent(m.content)}
                      </div>
                      {!isUser && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
                          <button
                            type="button"
                            onClick={() => handleCopy(m.content, idx)}
                            style={{
                              background: 'none',
                              border: 'none',
                              cursor: 'pointer',
                              color: 'var(--color-text-secondary, #94a3b8)',
                              padding: 4,
                            }}
                            title="Kopyahin ang sagot"
                          >
                            {copiedIdx === idx ? <Check size={14} color="#16a34a" /> : <Copy size={14} />}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  <span style={{ fontSize: 10, color: 'var(--color-text-secondary, #94a3b8)', padding: '0 6px' }}>
                    {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              );
            })}

            {streaming && (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, maxWidth: '82%' }}>
                <div style={{
                  width: 32,
                  height: 32,
                  borderRadius: 10,
                  background: 'linear-gradient(135deg, #176B35, #238B45)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  marginTop: 2,
                }}>
                  <Bot size={18} color="#ffffff" />
                </div>
                <div style={{
                  padding: '12px 16px',
                  borderRadius: 14,
                  background: 'var(--alpafarm-surface-soft, #f8fafc)',
                  color: 'var(--color-text-primary, #0F172A)',
                  border: '1px solid var(--glass-border, #e2e8f0)',
                  fontSize: 14,
                  lineHeight: 1.6,
                }}>
                  {streamingText ? renderMessageContent(streamingText) : (
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#64748b' }}>
                      <span className="animate-spin"><RefreshCw size={14} /></span>
                      <span>Nag-iisip ng sagot...</span>
                    </div>
                  )}
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Attached Image Bar */}
          {attachedImage && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 16px',
              borderTop: '1px solid var(--alpafarm-border, #e2e8f0)',
              background: 'var(--neu-surface-soft, #f8fafc)',
            }}>
              <img src={attachedImage} alt="Attachment" style={{ width: 40, height: 40, borderRadius: 6, objectFit: 'cover' }} />
              <span style={{ fontSize: 12, color: 'var(--alpafarm-text-secondary, #475569)' }}>Kalakip na larawan para sa pagsusuri</span>
              <button
                type="button"
                onClick={() => setAttachedImage(null)}
                style={{ border: 'none', background: 'none', cursor: 'pointer', marginLeft: 'auto', color: 'var(--alpafarm-text-muted, #94a3b8)' }}
              >
                <X size={16} />
              </button>
            </div>
          )}

          {/* Input Bar */}
          <div style={{
            padding: '14px 18px',
            borderTop: '1px solid var(--glass-border, #e2e8f0)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            background: 'var(--alpafarm-surface, #ffffff)',
          }}>
            <input
              type="file"
              ref={fileInputRef}
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleImagePick}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              style={{
                width: 40,
                height: 40,
                borderRadius: 10,
                border: '1px solid var(--alpafarm-border, #cbd5e1)',
                background: 'var(--neu-surface-raised, #ffffff)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: 'var(--alpafarm-text-secondary, #475569)',
              }}
              title="Maglakip ng larawan ng hayop o gamot"
            >
              <ImageIcon size={18} />
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Magtanong tungkol sa mga kambing, tupa, gamot, breeding, o CCTV…"
              disabled={streaming}
              style={{
                flex: 1,
                minHeight: 42,
                padding: '0 16px',
                borderRadius: 12,
                border: '1px solid var(--glass-border, #cbd5e1)',
                fontSize: 14,
                outline: 'none',
                background: 'var(--alpafarm-surface-soft, #f8fafc)',
                color: 'var(--color-text-primary, #0F172A)',
              }}
            />

            {streaming ? (
              <Button
                variant="outline"
                onClick={handleStop}
                style={{
                  minHeight: 42,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  color: '#dc2626',
                  borderColor: '#fca5a5',
                }}
              >
                <Square size={16} />
                <span>Ihinto</span>
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => void handleSend()}
                disabled={!input.trim() && !attachedImage}
                style={{
                  minHeight: 42,
                  padding: '0 18px',
                  borderRadius: 12,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontWeight: 700,
                }}
              >
                <Send size={16} />
                <span>Ipadala</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

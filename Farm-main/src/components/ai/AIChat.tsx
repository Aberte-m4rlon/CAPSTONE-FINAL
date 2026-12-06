import { useState, useRef, useEffect } from 'react';
import {
  Send, Square, X, RefreshCw, AlertCircle,
  Copy, Check, Plus, Trash2, Bot, Sparkles, MessageSquare,
  Image as ImageIcon, Eye, ChevronRight, User,
} from 'lucide-react';
import { Button } from '../ui/Button';
import {
  type MyAIConversation, type MyAIMessage, type AIStatus,
  compressImageFile,
} from '../../lib/myai';
import { loadCorner } from './AIFloatingButton';
import { AIMessageRenderer } from './AIMessageRenderer';

const PANEL_W = 440;
const PANEL_H = 640;
const BTN_SIZE = 48;
const MARGIN = 16;

export interface AIChatProps {
  open: boolean;
  onClose: () => void;
  aiStatus: AIStatus;
  conversations: MyAIConversation[];
  activeId: string | null;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (id: string) => void;
  onSendMessage: (text: string, image?: string) => void;
  onStopStreaming: () => void;
  onRetryStatus: () => void;
  streaming: boolean;
  streamingText: string;
  quickPrompts?: string[];
}

function CopyBtn({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      title="Kopyahin ang sagot"
      aria-label="Kopyahin ang sagot"
      className={`alpas-ai-copy-btn ${copied ? 'is-copied' : ''}`}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span>{copied ? 'Nakopya' : 'Kopyahin'}</span>
    </button>
  );
}

function formatMessageTime(ts?: number): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function AIChat({
  open,
  onClose,
  aiStatus,
  conversations,
  activeId,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onSendMessage,
  onStopStreaming,
  onRetryStatus,
  streaming,
  streamingText,
  quickPrompts = [
    'Goat and Sheep Status (Katayuan ng Kambing at Tupa)',
    'Mga alagang kailangan ng atensyon',
    'Lampas na sa schedule na bakuna',
    'Mga buntis na inahin',
    'Mababa na ang stock sa inventory',
    'Mga paalala sa kalusugan',
  ],
}: AIChatProps) {
  const [input, setInput] = useState('');
  const [showSidebar, setShowSidebar] = useState(false);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string | null>(null);
  const [previewModalImage, setPreviewModalImage] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeConv = conversations?.find((c) => c.id === activeId);
  const messages: MyAIMessage[] = activeConv?.messages ?? [];

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, messages.length, streamingText]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(110, Math.max(38, el.scrollHeight))}px`;
  }, [input]);

  if (!open) return null;

  const isOffline = aiStatus === 'offline' || aiStatus === 'no_model' || aiStatus === 'unavailable';
  const statusLabel = isOffline
    ? 'Offline — i-retry ang koneksyon'
    : aiStatus === 'checking'
      ? 'Sinusuri ang AI…'
      : 'Online · Handang tumulong';

  const handleSend = () => {
    if ((!input.trim() && !selectedImage) || streaming || isOffline) return;
    onSendMessage(input.trim(), selectedImage || undefined);
    setInput('');
    setSelectedImage(null);
    setImageName(null);
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      try {
        const compressed = await compressImageFile(file);
        setSelectedImage(compressed);
        setImageName(file.name);
      } catch (err) {
        console.error('Image compression error:', err);
      }
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          try {
            const compressed = await compressImageFile(file);
            setSelectedImage(compressed);
            setImageName('Pasted Screenshot');
          } catch (err) {
            console.error('Failed to parse pasted image:', err);
          }
          break;
        }
      }
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      try {
        const compressed = await compressImageFile(file);
        setSelectedImage(compressed);
        setImageName(file.name);
      } catch (err) {
        console.error('Dropped image processing failed:', err);
      }
    }
  };

  const corner = loadCorner();
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 640;

  const getPanelStyles = (): React.CSSProperties => {
    if (isMobile) {
      return {
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100dvh',
        borderRadius: 0,
        zIndex: 9999,
      };
    }

    const offset = BTN_SIZE + MARGIN * 2;
    const maxW = typeof window !== 'undefined' ? window.innerWidth - MARGIN * 2 : PANEL_W;
    const maxH = typeof window !== 'undefined' ? window.innerHeight - offset - MARGIN : PANEL_H;
    const pw = Math.min(PANEL_W, maxW);
    const ph = Math.min(PANEL_H, maxH);

    const base: React.CSSProperties = {
      position: 'fixed',
      width: pw,
      height: ph,
      borderRadius: 24,
      zIndex: 9999,
    };

    switch (corner) {
      case 'tl': return { ...base, left: MARGIN, top: offset };
      case 'tr': return { ...base, right: MARGIN, top: offset };
      case 'bl': return { ...base, left: MARGIN, bottom: offset };
      case 'br': return { ...base, right: MARGIN, bottom: offset };
    }
  };

  return (
    <>
      {isMobile && (
        <div
          onClick={onClose}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(6, 18, 32, 0.65)',
            backdropFilter: 'blur(4px)',
            zIndex: 9998,
          }}
        />
      )}

      {previewModalImage && (
        <div
          onClick={() => setPreviewModalImage(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.84)',
            backdropFilter: 'blur(6px)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'relative',
              maxWidth: '92vw',
              maxHeight: '88vh',
              borderRadius: 18,
              overflow: 'hidden',
              boxShadow: '0 24px 64px rgba(0,0,0,0.5)',
              background: '#111827',
            }}
          >
            <img
              src={previewModalImage}
              alt="Expanded preview"
              style={{
                display: 'block',
                maxWidth: '100%',
                maxHeight: '84vh',
                objectFit: 'contain',
              }}
            />
            <button
              type="button"
              onClick={() => setPreviewModalImage(null)}
              aria-label="Close image preview"
              style={{
                position: 'absolute',
                top: 12,
                right: 12,
                background: 'rgba(0, 0, 0, 0.68)',
                color: '#FFFFFF',
                border: '1px solid rgba(255, 255, 255, 0.24)',
                borderRadius: '50%',
                width: 36,
                height: 36,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}

      <div
        className={`alpas-ai-chat-panel ${isDragging ? 'is-dragging' : ''} ${isMobile ? 'is-mobile' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={getPanelStyles()}
        role="dialog"
        aria-label="AlpasFarm AI Assistant"
      >
        {/* ── Panel Header ── */}
        <header className="alpas-ai-header">
          <div className="alpas-ai-header-left">
            <button
              type="button"
              onClick={() => setShowSidebar(!showSidebar)}
              title="Mga Pag-uusap"
              aria-label="Mga Pag-uusap"
              className={`alpas-ai-icon-btn ${showSidebar ? 'is-active' : ''}`}
            >
              <MessageSquare size={17} />
              {conversations.length > 0 && (
                <span className="alpas-ai-conv-count">{conversations.length}</span>
              )}
            </button>

            <div className="alpas-ai-brand">
              <div className="alpas-ai-brand-avatar">
                <Bot size={18} />
                <span
                  className={`alpas-ai-status-dot ${isOffline ? 'is-offline' : aiStatus === 'checking' ? 'is-checking' : 'is-online'}`}
                  aria-hidden="true"
                />
              </div>
              <div className="alpas-ai-brand-text">
                <div className="alpas-ai-brand-title">AlpasFarm AI</div>
                <div className="alpas-ai-brand-sub">{statusLabel}</div>
              </div>
            </div>
          </div>

          <div className="alpas-ai-header-actions">
            <button
              type="button"
              onClick={() => {
                onNewConversation();
                setShowSidebar(false);
              }}
              title="Bagong Pag-uusap"
              aria-label="Bagong Pag-uusap"
              className="alpas-ai-new-btn"
            >
              <Plus size={14} />
              <span>Bago</span>
            </button>
            <button
              type="button"
              onClick={onRetryStatus}
              title="I-refresh ang status"
              aria-label="I-refresh ang status"
              className="alpas-ai-icon-btn"
            >
              <RefreshCw size={14} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Isara ang chat"
              title="Isara ang chat"
              className="alpas-ai-icon-btn"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* ── Conversations Drawer ── */}
        {showSidebar && (
          <div className="alpas-ai-drawer">
            <div className="alpas-ai-drawer-head">
              <span>Mga Nakaraang Pag-uusap ({conversations.length})</span>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  onNewConversation();
                  setShowSidebar(false);
                }}
                leftIcon={<Plus size={12} />}
                style={{ padding: '4px 10px', fontSize: '11px', minHeight: 28 }}
              >
                Bagong Chat
              </Button>
            </div>
            {conversations.length === 0 ? (
              <div style={{ padding: '10px 4px', fontSize: 12, color: 'var(--alpafarm-text-muted)' }}>
                Wala pang naka-save na pag-uusap.
              </div>
            ) : (
              <div className="alpas-ai-drawer-list">
                {conversations.map((c) => (
                  <div
                    key={c.id}
                    onClick={() => {
                      onSelectConversation(c.id);
                      setShowSidebar(false);
                    }}
                    className={`alpas-ai-drawer-item ${c.id === activeId ? 'is-active' : ''}`}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="alpas-ai-drawer-title">{c.title || 'Bagong Pag-uusap'}</div>
                      <div className="alpas-ai-drawer-meta">{c.messages.length} mensahe</div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteConversation(c.id);
                      }}
                      aria-label="Burahin ang chat"
                      className="alpas-ai-drawer-del"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Offline Notice ── */}
        {isOffline && (
          <div className="alpas-ai-offline-banner" role="alert">
            <AlertCircle size={15} />
            <span>Kasalukuyang offline ang AI service.</span>
            <button type="button" onClick={onRetryStatus}>Subukan muli</button>
          </div>
        )}

        {/* ── Message Feed ── */}
        <div className="alpas-ai-feed">
          {messages.length === 0 && !streaming && (
            <div className="alpas-ai-welcome">
              <div className="alpas-ai-welcome-hero">
                <div className="alpas-ai-welcome-badge">
                  <Sparkles size={20} />
                </div>
                <h4>Kamusta! Ako ang Katulong mo sa Bukid</h4>
                <p>
                  Magtanong tungkol sa kalagayan ng kambing at tupa, camera gate, gamot, bakuna, breeding, imbentaryo, o benta.
                </p>
              </div>

              <div className="alpas-ai-prompt-heading">Mabilisang Tanong</div>
              <div className="alpas-ai-prompt-grid">
                {quickPrompts.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className="alpas-ai-prompt-card"
                    onClick={() => onSendMessage(q)}
                    disabled={isOffline}
                  >
                    <span>{q}</span>
                    <ChevronRight size={14} className="alpas-ai-prompt-arrow" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => {
            const isUser = m.role === 'user';
            const timeLabel = formatMessageTime(m.timestamp);
            return (
              <div
                key={m.id}
                className={`alpas-ai-msg-row ${isUser ? 'is-user' : 'is-assistant'}`}
              >
                {!isUser && (
                  <div className="alpas-ai-msg-meta">
                    <span className="alpas-ai-mini-avatar is-bot" aria-hidden="true">
                      <Bot size={13} />
                    </span>
                    <span className="alpas-ai-sender-name">AlpasFarm AI</span>
                    {timeLabel && <span className="alpas-ai-time">{timeLabel}</span>}
                  </div>
                )}

                <div className={`alpas-ai-msg-shell ${isUser ? 'is-user' : 'is-assistant'}`}>
                  <div
                    className={`alpas-ai-bubble ${isUser ? 'is-user' : 'is-assistant'} ${m.image && !m.content ? 'is-image-only' : ''}`}
                  >
                    {m.image && (
                      <div
                        onClick={() => setPreviewModalImage(m.image!)}
                        className="alpas-ai-img-wrap"
                        title="I-click para i-zoom ang litrato"
                      >
                        <img
                          src={m.image}
                          alt="Attached livestock observation"
                        />
                        <span className="alpas-ai-img-zoom">
                          <Eye size={11} /> Zoom
                        </span>
                      </div>
                    )}

                    {m.content && (
                      isUser ? (
                        <div className="alpas-ai-user-text">{m.content}</div>
                      ) : (
                        <AIMessageRenderer content={m.content} />
                      )
                    )}
                  </div>

                  {isUser && (
                    <span className="alpas-ai-mini-avatar is-user" aria-hidden="true">
                      <User size={13} />
                    </span>
                  )}
                </div>

                {isUser && timeLabel && (
                  <div className="alpas-ai-msg-footer is-user">
                    <span className="alpas-ai-time">{timeLabel}</span>
                  </div>
                )}

                {!isUser && m.content && (
                  <div className="alpas-ai-msg-footer is-assistant">
                    <CopyBtn text={m.content} />
                  </div>
                )}
              </div>
            );
          })}

          {/* Streaming response */}
          {streaming && (
            <div className="alpas-ai-msg-row is-assistant">
              <div className="alpas-ai-msg-meta">
                <span className="alpas-ai-mini-avatar is-bot" aria-hidden="true">
                  <Bot size={13} />
                </span>
                <span className="alpas-ai-sender-name">AlpasFarm AI</span>
                <span className="alpas-ai-typing-pill">Sumasagot…</span>
              </div>
              <div className="alpas-ai-bubble is-assistant">
                {streamingText ? (
                  <AIMessageRenderer content={streamingText} />
                ) : (
                  <div className="alpas-ai-typing-dots" aria-label="Nag-iisip ang AI">
                    <span /><span /><span />
                    <small>Sinusuri ang tala ng bukid…</small>
                  </div>
                )}
              </div>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* ── Selected Image Attachment Chip ── */}
        {selectedImage && (
          <div className="alpas-ai-attach-preview">
            <div className="alpas-ai-attach-info">
              <img src={selectedImage} alt="Selected preview" />
              <div style={{ minWidth: 0 }}>
                <div className="alpas-ai-attach-name">{imageName || 'Nakalakip na Litrato'}</div>
                <div className="alpas-ai-attach-sub">Handa para sa AI Analysis</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedImage(null);
                setImageName(null);
              }}
              className="alpas-ai-icon-btn"
              aria-label="Alisin ang litrato"
              title="Alisin ang litrato"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* ── Composer Input Bar ── */}
        <div className="alpas-ai-composer">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handleFileInputChange}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Maglakip ng litrato ng kambing o tupa"
            aria-label="Maglakip ng litrato ng kambing o tupa"
            className={`alpas-ai-attach-btn ${selectedImage ? 'has-image' : ''}`}
          >
            <ImageIcon size={18} />
          </button>

          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={selectedImage ? 'Maglagay ng tanong tungkol sa litrato…' : 'Magtanong sa AlpasFarm AI…'}
            className="alpas-ai-textarea"
          />

          {streaming ? (
            <Button
              variant="danger"
              size="sm"
              onClick={onStopStreaming}
              aria-label="Itigil ang pagsagot"
              title="Itigil ang pagsagot"
              className="alpas-ai-send-btn"
            >
              <Square size={14} />
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={handleSend}
              disabled={(!input.trim() && !selectedImage) || isOffline}
              aria-label="Ipadala ang mensahe"
              title="Ipadala ang mensahe"
              className="alpas-ai-send-btn"
            >
              <Send size={15} />
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

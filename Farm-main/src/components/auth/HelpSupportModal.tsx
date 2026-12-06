import React, { useState, useEffect } from 'react';
import {
  X,
  Mail,
  Phone,
  HelpCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  UserPlus,
  LogIn,
  Layers,
  Send,
  MessageSquare,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { SUPER_ADMIN_EMAILS_FALLBACK } from '../../lib/auth';

export interface HelpSupportModalProps {
  open: boolean;
  onClose: () => void;
  onSelectForgotPassword: () => void;
  onSelectVerifyHelp?: () => void;
  adminEmail?: string;
  adminPhone?: string;
  senderDefaults?: {
    name?: string;
    email?: string;
    phone?: string;
    farmName?: string;
  };
}

interface FaqItem {
  id: string;
  question: string;
  answer: React.ReactNode;
}

const SUPPORT_CATEGORIES = [
  'Account / Login',
  'Password Reset',
  'Camera sa Gate',
  'Health Scan / Hayop',
  'Benta / Records',
  'Iba Pa',
];

export function HelpSupportModal({
  open,
  onClose,
  onSelectForgotPassword,
  adminEmail = '',
  adminPhone = '',
  senderDefaults,
}: HelpSupportModalProps) {
  const defaultFallbackEmail = (adminEmail || SUPER_ADMIN_EMAILS_FALLBACK[0] || 'admin@alpasfarm.com').trim();
  const [liveContact, setLiveContact] = useState({
    name: 'ALPASFARM Administrator',
    email: defaultFallbackEmail,
    phone: adminPhone.trim(),
  });
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [expandedFaq, setExpandedFaq] = useState<string | null>(null);

  // Direct inquiry form state
  const [showMessageForm, setShowMessageForm] = useState(true);
  const [senderName, setSenderName] = useState('');
  const [senderEmail, setSenderEmail] = useState('');
  const [senderPhone, setSenderPhone] = useState('');
  const [farmName, setFarmName] = useState('');
  const [category, setCategory] = useState(SUPPORT_CATEGORIES[0]);
  const [messageText, setMessageText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sentTicket, setSentTicket] = useState<{ referenceCode: string; adminEmail: string; emailSent: boolean } | null>(null);

  useEffect(() => {
    setLiveContact({
      name: 'ALPASFARM Administrator',
      email: defaultFallbackEmail,
      phone: adminPhone.trim(),
    });
  }, [defaultFallbackEmail, adminPhone]);

  useEffect(() => {
    if (!open) return;
    setSubmitError(null);
    setSentTicket(null);
    setSenderName((prev) => prev || senderDefaults?.name || '');
    setSenderEmail((prev) => prev || senderDefaults?.email || '');
    setSenderPhone((prev) => prev || senderDefaults?.phone || '');
    setFarmName((prev) => prev || senderDefaults?.farmName || '');

    let active = true;
    fetch('/api/support', { method: 'GET', cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (!active || !payload?.contact) return;
        setLiveContact({
          name: String(payload.contact.name || 'ALPASFARM Administrator'),
          email: String(payload.contact.email || defaultFallbackEmail),
          phone: String(payload.contact.phone || adminPhone || '').trim(),
        });
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [open, defaultFallbackEmail, adminPhone, senderDefaults?.name, senderDefaults?.email, senderDefaults?.phone, senderDefaults?.farmName]);

  // Handle ESC key to close
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  // Lock body scroll when open
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open) return null;

  const activeAdminEmail = liveContact.email || defaultFallbackEmail;
  const activeAdminPhone = liveContact.phone;

  const handleCopyEmail = () => {
    if (!activeAdminEmail) return;
    navigator.clipboard.writeText(activeAdminEmail);
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 2500);
  };

  const toggleFaq = (id: string) => {
    setExpandedFaq((prev) => (prev === id ? null : id));
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);

    if (senderName.trim().length < 2) {
      setSubmitError('Pakilagay ang iyong buong pangalan.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail.trim())) {
      setSubmitError('Pakilagay ang wastong Email o Gmail address para masagot ka ng Admin.');
      return;
    }
    if (messageText.trim().length < 5) {
      setSubmitError('Pakilarawan ang iyong tanong o problema (hindi bababa sa 5 karakter).');
      return;
    }

    setSubmitting(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (sessionData?.session?.access_token) {
        headers.Authorization = `Bearer ${sessionData.session.access_token}`;
      }

      const res = await fetch('/api/support', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: senderName.trim(),
          email: senderEmail.trim(),
          phone: senderPhone.trim(),
          farmName: farmName.trim(),
          category,
          subject: `${category} — ${senderName.trim()}`,
          message: messageText.trim(),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error || 'Hindi naipadala ang mensahe sa Admin. Subukan muli.');
      }

      setSentTicket({
        referenceCode: String(payload.referenceCode || 'SUP'),
        adminEmail: String(payload.adminEmail || activeAdminEmail),
        emailSent: Boolean(payload.emailSent),
      });
      setMessageText('');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Hindi naipadala ang mensahe sa Admin.');
    } finally {
      setSubmitting(false);
    }
  };

  const faqs: FaqItem[] = [
    {
      id: 'faq-signin',
      question: 'Paano mag-sign in?',
      answer: (
        <div>
          <p style={{ margin: '0 0 6px' }}>May dalawang mabilis na paraan upang makapasok sa ALPASFARM:</p>
          <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <li><strong>Email at Password:</strong> I-type ang iyong rehistradong email at password sa sign-in form.</li>
            <li><strong>Google Sign-In:</strong> Pindutin ang <em>"Magpatuloy gamit ang Google"</em> para sa mabilis at ligtas na one-click login gamit ang iyong Gmail account.</li>
          </ol>
        </div>
      ),
    },
    {
      id: 'faq-password',
      question: 'Paano mag-reset ng password?',
      answer: (
        <div>
          <p style={{ margin: '0 0 8px' }}>
            Nakalimutan mo ba ang iyong password? Madali itong ma-recover:
          </p>
          <div style={{
            background: 'var(--alpafarm-success-soft, #F4FAF5)',
            border: '1px solid var(--alpafarm-border, rgba(35, 139, 69, 0.18))',
            borderRadius: 10,
            padding: '10px 12px',
            marginBottom: 10,
            fontSize: 12.5,
          }}>
            Pindutin ang <strong>"Problema sa Password"</strong> sa ibaba o ang <em>"Nakalimutan ang Password?"</em> link sa ilalim ng password box, ilagay ang iyong email, at magpapadala kami ng secure password reset link.
          </div>
          <button
            type="button"
            onClick={() => {
              onClose();
              onSelectForgotPassword();
            }}
            style={{
              padding: '6px 14px',
              borderRadius: 9999,
              background: '#238B45',
              color: '#FFFFFF',
              border: 'none',
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <KeyRound size={13} /> Buksan ang Forgot Password Form
          </button>
        </div>
      ),
    },
    {
      id: 'faq-reset-link',
      question: 'Hindi ko natatanggap ang password reset link.',
      answer: (
        <div>
          <p style={{ margin: '0 0 6px' }}>Kung hindi agad dumarating ang password reset email sa iyong inbox:</p>
          <ul style={{ margin: '0 0 10px', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <li><strong>Spam / Junk folder:</strong> Siguraduhing tingnan ang Spam, Promotions, o Updates folder sa iyong email.</li>
            <li><strong>Maling Email:</strong> Tiyaking tama ang baybay ng iyong rehistradong email address sa ALPASFARM.</li>
            <li><strong>Muling Paghiling:</strong> Maghintay ng ilang sandali bago muling magsumite ng kahilingan sa pag-reset.</li>
          </ul>
        </div>
      ),
    },
    {
      id: 'faq-google',
      question: 'Hindi gumagana ang Google Sign-In.',
      answer: (
        <div>
          <p style={{ margin: 0 }}>
            Tiyaking pinapayagan ng iyong browser ang third-party cookies at pop-up windows para sa Google authentication. Kung gumagamit ka ng Private/Incognito browser o may ad-blocker, pansamantalang i-disable ito o gamitin ang regular na Email at Password sign-in.
          </p>
        </div>
      ),
    },
    {
      id: 'faq-account',
      question: 'May problema sa account ko.',
      answer: (
        <div>
          <p style={{ margin: '0 0 6px' }}>
            Kung naka-lock ang iyong account, hindi ma-access ang iyong farm records, o kailangan ng pagbabago sa iyong account, gamitin ang form sa itaas o i-email ang Admin.
          </p>
          <p style={{ margin: 0, fontWeight: 700, color: 'var(--alpafarm-primary, #176B35)' }}>
            Direktang mapupunta sa Admin Support Inbox at Email ng Administrator ang iyong mensahe.
          </p>
        </div>
      ),
    },
  ];

  const systemServices = [
    { title: 'Account Registration', desc: 'Humingi ng tulong kung hindi makapag-register ng account.', icon: UserPlus },
    { title: 'Sign In', desc: 'Tulong sa pag-log in gamit ang email at password.', icon: LogIn },
    { title: 'Google Sign-In', desc: 'Mabilis na one-click sign in gamit ang Gmail.', icon: ShieldCheck },
    { title: 'Password Reset', desc: 'I-reset ang password kung nakalimutan mo ito.', icon: KeyRound },
    { title: 'Account Access', desc: 'Tulong kung naka-lock o may limitasyon ang account.', icon: ShieldCheck },
    { title: 'Farm Data Access', desc: 'Makipag-ugnayan sa admin kung may problema sa farm records.', icon: Layers },
  ];

  const surfaceBg = 'var(--alpafarm-surface, #FFFFFF)';
  const softBg = 'var(--alpafarm-surface-soft, #F4FAF5)';
  const textPrimary = 'var(--alpafarm-text, #174B2A)';
  const textSecondary = 'var(--alpafarm-text-secondary, #50645A)';
  const borderColor = 'var(--alpafarm-border, rgba(35, 139, 69, 0.20))';

  const inputStyle: React.CSSProperties = {
    width: '100%',
    height: 40,
    padding: '0 12px',
    borderRadius: 10,
    border: `1px solid ${borderColor}`,
    background: surfaceBg,
    color: textPrimary,
    fontSize: 13,
    boxSizing: 'border-box',
    outline: 'none',
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-modal-title"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(10, 24, 16, 0.68)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        animation: 'alpasFadeIn 0.2s ease-out',
        boxSizing: 'border-box',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '610px',
          maxHeight: 'calc(100dvh - 24px)',
          background: surfaceBg,
          border: `1px solid ${borderColor}`,
          borderRadius: '24px',
          boxShadow: '0 24px 60px rgba(10, 35, 20, 0.28)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          animation: 'alpasSlideUp 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
          boxSizing: 'border-box',
          color: textPrimary,
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '18px 22px 14px',
            borderBottom: `1px solid ${borderColor}`,
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 14,
            background: surfaceBg,
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 13,
                background: 'linear-gradient(135deg, #238B45 0%, #176B35 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#FFFFFF',
                boxShadow: '0 4px 12px rgba(23, 107, 53, 0.22)',
                flexShrink: 0,
              }}
            >
              <HelpCircle size={22} />
            </div>
            <div>
              <h2
                id="help-modal-title"
                style={{ margin: 0, fontSize: 18, fontWeight: 800, color: textPrimary, letterSpacing: '-0.3px' }}
              >
                Makipag-ugnayan sa Admin &amp; Tulong
              </h2>
              <p style={{ margin: '3px 0 0', fontSize: 12.5, color: textSecondary, lineHeight: 1.4 }}>
                Direktang kontakin o magpadala ng mensahe sa {liveContact.name}.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Isara"
            style={{
              width: 34,
              height: 34,
              borderRadius: '50%',
              border: `1px solid ${borderColor}`,
              background: softBg,
              color: textSecondary,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div
          style={{
            padding: '18px 22px max(22px, env(safe-area-inset-bottom, 22px))',
            overflowY: 'auto',
            overflowX: 'hidden',
            WebkitOverflowScrolling: 'touch',
            overscrollBehavior: 'contain',
            flex: '1 1 auto',
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
            fontSize: 13.5,
          }}
        >
          {/* SECTION 1: LIVE ADMIN CONTACT + DIRECT MESSAGE */}
          <div
            style={{
              background: softBg,
              border: `1.5px solid ${borderColor}`,
              borderRadius: 18,
              padding: '16px 18px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 8,
                    background: '#238B45',
                    color: '#FFFFFF',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <ShieldCheck size={16} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 800, color: textPrimary }}>
                    {liveContact.name}
                  </h3>
                  <span style={{ fontSize: 11.5, color: textSecondary }}>
                    Aktibong suporta para sa mga magsasaka
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowMessageForm((v) => !v)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 999,
                  border: `1px solid ${borderColor}`,
                  background: showMessageForm ? '#238B45' : surfaceBg,
                  color: showMessageForm ? '#FFFFFF' : textPrimary,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <MessageSquare size={13} />
                {showMessageForm ? 'Itago ang Form' : 'Mag-message'}
              </button>
            </div>

            {/* Direct Contact Channels (Email & Phone) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: surfaceBg,
                  border: `1px solid ${borderColor}`,
                  borderRadius: 12,
                  padding: '8px 12px',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <Mail size={15} color="#20B86A" />
                  <span style={{ fontSize: 13, fontWeight: 700, color: textPrimary, wordBreak: 'break-all' }}>
                    {activeAdminEmail}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleCopyEmail}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: copiedEmail ? '#20B86A' : textSecondary,
                    fontSize: 12,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '4px 8px',
                    borderRadius: 6,
                  }}
                >
                  {copiedEmail ? (
                    <>
                      <CheckCircle2 size={14} color="#20B86A" /> Nakopya!
                    </>
                  ) : (
                    <>
                      <Copy size={14} /> Kopyahin
                    </>
                  )}
                </button>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <a
                  href={`mailto:${activeAdminEmail}?subject=ALPASFARM%20Tulong%20sa%20Account`}
                  style={{
                    flex: 1,
                    minWidth: 150,
                    height: 40,
                    padding: '0 16px',
                    background: '#238B45',
                    color: '#FFFFFF',
                    borderRadius: 9999,
                    textDecoration: 'none',
                    fontWeight: 700,
                    fontSize: 13,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 7,
                  }}
                >
                  <Mail size={15} /> Email ang Admin
                </a>

                {activeAdminPhone && (
                  <a
                    href={`tel:${activeAdminPhone}`}
                    style={{
                      flex: 1,
                      minWidth: 150,
                      height: 40,
                      padding: '0 16px',
                      background: surfaceBg,
                      color: textPrimary,
                      border: `1.5px solid ${borderColor}`,
                      borderRadius: 9999,
                      textDecoration: 'none',
                      fontWeight: 700,
                      fontSize: 13,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 7,
                    }}
                  >
                    <Phone size={15} color="#20B86A" /> {activeAdminPhone}
                  </a>
                )}
              </div>
            </div>

            {/* In-App Direct Contact Form */}
            {showMessageForm && (
              sentTicket ? (
                <div
                  style={{
                    background: surfaceBg,
                    border: '1.5px solid rgba(32, 184, 106, 0.45)',
                    borderRadius: 14,
                    padding: '14px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#20B86A', fontWeight: 800, fontSize: 14 }}>
                    <CheckCircle2 size={18} />
                    Naipadala na ang iyong mensahe (#{sentTicket.referenceCode})
                  </div>
                  <p style={{ margin: 0, fontSize: 12.5, color: textSecondary, lineHeight: 1.5 }}>
                    Natanggap na ito ng Admin Console Inbox{sentTicket.emailSent ? ` at naipadala rin sa ${sentTicket.adminEmail}` : ''}. Sasagutin ka ng Administrator sa iyong email.
                  </p>
                  <div>
                    <button
                      type="button"
                      onClick={() => setSentTicket(null)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 999,
                        border: `1px solid ${borderColor}`,
                        background: softBg,
                        color: textPrimary,
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      Magpadala ng Isa Pang Mensahe
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handleSendMessage}
                  style={{
                    background: surfaceBg,
                    border: `1px solid ${borderColor}`,
                    borderRadius: 14,
                    padding: '14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: textPrimary }}>
                    Magpadala ng Direktang Mensahe sa Admin Inbox
                  </div>

                  {submitError && (
                    <div
                      role="alert"
                      style={{
                        padding: '8px 12px',
                        borderRadius: 10,
                        background: 'rgba(239, 68, 68, 0.12)',
                        border: '1px solid rgba(239, 68, 68, 0.32)',
                        color: '#EF4444',
                        fontSize: 12,
                        fontWeight: 700,
                      }}
                    >
                      {submitError}
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
                    <input
                      type="text"
                      value={senderName}
                      onChange={(e) => setSenderName(e.target.value)}
                      placeholder="Iyong Pangalan *"
                      aria-label="Iyong Pangalan"
                      style={inputStyle}
                      required
                    />
                    <input
                      type="email"
                      value={senderEmail}
                      onChange={(e) => setSenderEmail(e.target.value)}
                      placeholder="Iyong Email / Gmail *"
                      aria-label="Iyong Email o Gmail"
                      style={inputStyle}
                      required
                    />
                    <input
                      type="tel"
                      value={senderPhone}
                      onChange={(e) => setSenderPhone(e.target.value)}
                      placeholder="Numero (opsyonal)"
                      aria-label="Numero ng Telepono"
                      style={inputStyle}
                    />
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      aria-label="Paksa ng Mensahe"
                      style={inputStyle}
                    >
                      {SUPPORT_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>

                  <textarea
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    placeholder="Isulat ang iyong katanungan, problema sa account, o hiling sa Admin..."
                    aria-label="Mensahe para sa Admin"
                    rows={3}
                    maxLength={2000}
                    required
                    style={{
                      ...inputStyle,
                      height: 'auto',
                      padding: '10px 12px',
                      resize: 'vertical',
                      minHeight: 74,
                      fontFamily: 'inherit',
                    }}
                  />

                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="submit"
                      disabled={submitting}
                      style={{
                        height: 38,
                        padding: '0 18px',
                        borderRadius: 999,
                        border: 'none',
                        background: 'linear-gradient(135deg, #20B86A 0%, #158A50 100%)',
                        color: '#FFFFFF',
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: submitting ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 7,
                        opacity: submitting ? 0.7 : 1,
                      }}
                    >
                      <Send size={14} />
                      {submitting ? 'Ipinapadala...' : 'Ipadala sa Admin'}
                    </button>
                  </div>
                </form>
              )
            )}
          </div>

          {/* SECTION 2: ACCOUNT HELP ACTIONS */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
              <KeyRound size={17} color="#20B86A" />
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 800, color: textPrimary }}>
                Tulong sa Account
              </h3>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 10 }}>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSelectForgotPassword();
                }}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 14,
                  background: surfaceBg,
                  border: `1px solid ${borderColor}`,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: textPrimary }}>
                    Problema sa Password
                  </span>
                  <ExternalLink size={13} color="#20B86A" />
                </div>
                <span style={{ fontSize: 11.5, color: textSecondary, lineHeight: 1.35 }}>
                  Buksan ang Password Reset o Profile Settings.
                </span>
              </button>

              <button
                type="button"
                onClick={() => toggleFaq('faq-reset-link')}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 14,
                  background: surfaceBg,
                  border: `1px solid ${borderColor}`,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: textPrimary }}>
                    Walang Natanggap na Link
                  </span>
                  <ChevronDown size={14} color="#20B86A" />
                </div>
                <span style={{ fontSize: 11.5, color: textSecondary, lineHeight: 1.35 }}>
                  Tulong kung hindi dumarating ang email link.
                </span>
              </button>

              <button
                type="button"
                onClick={() => toggleFaq('faq-signin')}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 14,
                  background: surfaceBg,
                  border: `1px solid ${borderColor}`,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: textPrimary }}>
                    Problema sa Sign In
                  </span>
                  <ChevronDown size={14} color="#20B86A" />
                </div>
                <span style={{ fontSize: 11.5, color: textSecondary, lineHeight: 1.35 }}>
                  Mga tagubilin sa Email/Password at Google Sign-In.
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowMessageForm(true)}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 14,
                  background: surfaceBg,
                  border: `1px solid ${borderColor}`,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: textPrimary }}>
                    Problema sa Account / Access
                  </span>
                  <MessageSquare size={13} color="#20B86A" />
                </div>
                <span style={{ fontSize: 11.5, color: textSecondary, lineHeight: 1.35 }}>
                  Gamitin ang direct message form sa itaas para makausap ang Admin.
                </span>
              </button>
            </div>
          </div>

          {/* SECTION 3: SYSTEM SERVICES */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
              <Layers size={17} color="#20B86A" />
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 800, color: textPrimary }}>
                Mga Serbisyo
              </h3>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 8 }}>
              {systemServices.map((svc, idx) => {
                const Icon = svc.icon;
                return (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: '10px 12px',
                      background: surfaceBg,
                      border: `1px solid ${borderColor}`,
                      borderRadius: 12,
                    }}
                  >
                    <div
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 8,
                        background: softBg,
                        color: '#20B86A',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Icon size={15} />
                    </div>
                    <div>
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: textPrimary }}>{svc.title}</div>
                      <div style={{ fontSize: 11, color: textSecondary, marginTop: 2, lineHeight: 1.3 }}>{svc.desc}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* SECTION 4: FAQ / QUICK HELP */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
              <HelpCircle size={17} color="#20B86A" />
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 800, color: textPrimary }}>
                Mabilis na Tulong (FAQ)
              </h3>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {faqs.map((faq) => {
                const isExpanded = expandedFaq === faq.id;
                return (
                  <div
                    key={faq.id}
                    style={{
                      border: `1px solid ${isExpanded ? '#20B86A' : borderColor}`,
                      borderRadius: 12,
                      background: isExpanded ? softBg : surfaceBg,
                      overflow: 'hidden',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => toggleFaq(faq.id)}
                      style={{
                        width: '100%',
                        padding: '12px 14px',
                        background: 'none',
                        border: 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        cursor: 'pointer',
                        textAlign: 'left',
                        gap: 12,
                      }}
                    >
                      <span style={{ fontSize: 13, fontWeight: 700, color: textPrimary }}>{faq.question}</span>
                      {isExpanded ? <ChevronUp size={16} color="#20B86A" /> : <ChevronDown size={16} color={textSecondary} />}
                    </button>

                    {isExpanded && (
                      <div
                        style={{
                          padding: '10px 14px 14px',
                          fontSize: 12.5,
                          color: textSecondary,
                          lineHeight: 1.5,
                          borderTop: `1px solid ${borderColor}`,
                        }}
                      >
                        {faq.answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: '12px 22px',
            borderTop: `1px solid ${borderColor}`,
            display: 'flex',
            justifyContent: 'flex-end',
            background: surfaceBg,
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '9px 22px',
              borderRadius: 9999,
              background: softBg,
              color: textPrimary,
              border: `1px solid ${borderColor}`,
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Isara
          </button>
        </div>
      </div>

      <style>{`
        @keyframes alpasFadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes alpasSlideUp {
          from { opacity: 0; transform: translateY(12px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
    </div>
  );
}

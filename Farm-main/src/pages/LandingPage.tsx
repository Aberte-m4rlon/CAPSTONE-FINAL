import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useTheme } from '../context/ThemeContext';
import { GoatIcon } from '../components/layout/GoatIcon';
import {
  ArrowRight,
  BarChart3,
  Bell,
  Camera,
  CheckCircle2,
  Heart,
  Menu,
  Moon,
  Package,
  QrCode,
  ShieldCheck,
  Smartphone,
  Stethoscope,
  Sun,
  Syringe,
  X,
} from 'lucide-react';

export function LandingPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (user) {
    navigate('/dashboard', { replace: true });
    return null;
  }

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div
      style={{
        minHeight: '100dvh',
        background: 'transparent',
        color: 'var(--alpafarm-text)',
        overflowX: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <style>{`
        @media (max-width: 767px) {
          .landing-main {
            padding: 12px 12px 24px !important;
            gap: 14px !important;
          }
          .landing-hero-card {
            padding: 0 !important;
            min-height: auto !important;
            border-radius: 20px !important;
            background: url('/farm-bg.jpg') 68% 72% / cover no-repeat !important;
          }
          .landing-hero-card::before,
          .landing-hero-card::after {
            display: none !important;
            content: none !important;
          }
          .landing-hero-card .dash-hero-content {
            max-width: 100% !important;
            background: linear-gradient(
              180deg,
              rgba(255, 255, 255, 0) 0%,
              rgba(255, 255, 255, 0.08) 40%,
              rgba(244, 251, 245, 0.90) 56%,
              rgba(244, 251, 245, 0.97) 100%
            );
            padding: 132px 16px 16px;
            border-radius: 20px;
          }
          [data-theme="dark"] .landing-hero-card .dash-hero-content {
            background: linear-gradient(
              180deg,
              rgba(13, 30, 22, 0) 0%,
              rgba(13, 30, 22, 0.22) 36%,
              rgba(13, 30, 22, 0.88) 56%,
              rgba(16, 38, 28, 0.96) 100%
            );
          }
          .landing-hero-card h1 {
            font-size: 1.38rem !important;
            line-height: 1.16 !important;
            margin-bottom: 6px !important;
          }
          .landing-hero-card p {
            font-size: 0.85rem !important;
            line-height: 1.4 !important;
            margin-bottom: 14px !important;
          }
          .landing-hero-actions,
          .landing-cta-actions {
            display: grid !important;
            grid-template-columns: 1fr 1fr;
            gap: 8px !important;
            width: 100%;
          }
          .landing-hero-actions button,
          .landing-cta-actions button {
            width: 100%;
            justify-content: center;
            padding: 10px 10px !important;
            font-size: 12.5px !important;
            white-space: nowrap;
          }
          .landing-features-grid {
            grid-template-columns: repeat(2, 1fr) !important;
            gap: 10px !important;
          }
          .landing-feature-card {
            padding: 13px !important;
            gap: 6px !important;
          }
          .landing-feature-card strong {
            font-size: 13.5px !important;
            line-height: 1.25;
          }
          .landing-feature-card span:last-child {
            font-size: 12px !important;
            line-height: 1.4 !important;
          }
          .landing-footer {
            flex-direction: column !important;
            align-items: center !important;
            text-align: center !important;
            gap: 6px !important;
            padding: 14px 16px !important;
            font-size: 12px !important;
          }
        }
      `}</style>
      {/* ── 1. Compact Frosted Navbar ── */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 100,
          background: 'var(--alpafarm-surface-raised)',
          backdropFilter: 'blur(18px) saturate(140%)',
          WebkitBackdropFilter: 'blur(18px) saturate(140%)',
          borderBottom: '1px solid var(--alpafarm-border)',
          boxShadow: 'var(--alpafarm-shadow-soft)',
        }}
      >
        <div
          style={{
            maxWidth: 1240,
            margin: '0 auto',
            padding: '10px 18px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          {/* Brand */}
          <button
            type="button"
            onClick={() => navigate('/')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              background: 'none',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              textAlign: 'left',
              flexShrink: 0,
            }}
          >
            <img
              src="/icons/icon-192.png?v=3"
              alt="ALPAS FARM"
              style={{
                width: 40,
                height: 40,
                borderRadius: 10,
                objectFit: 'contain',
                display: 'block',
                flexShrink: 0,
                boxShadow: '0 4px 12px rgba(7, 91, 53, 0.22)',
              }}
            />
            <span>
              <strong style={{ display: 'block', fontSize: 15, fontWeight: 850, letterSpacing: '0.04em', color: 'var(--alpafarm-text)', lineHeight: 1.1 }}>
                ALPAS FARM
              </strong>
              <span style={{ display: 'block', fontSize: 10.5, fontWeight: 600, color: 'var(--alpafarm-text-secondary)' }}>
                Smart Livestock System
              </span>
            </span>
          </button>

          {/* Desktop Links (Single-line) */}
          <nav
            className="landing-desktop-nav"
            aria-label="Landing Navigation"
            style={{ display: 'flex', alignItems: 'center', gap: 20 }}
          >
            {[
              { id: 'tampok', label: 'Mga Tampok' },
              { id: 'ai-camera', label: 'AI & Camera' },
              { id: 'qr-mobile', label: 'QR & Mobile' },
              { id: 'bakit-alpas', label: 'Para sa Bukid' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: '6px 4px',
                  fontSize: 13.5,
                  fontWeight: 650,
                  color: 'var(--alpafarm-text)',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Actions */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              className="topbar-icon-btn"
              onClick={toggleTheme}
              aria-label={darkMode ? 'Light mode' : 'Dark mode'}
              style={{ width: 36, height: 36 }}
            >
              {darkMode ? <Sun size={17} /> : <Moon size={17} />}
            </button>

            <button
              type="button"
              onClick={() => navigate('/login')}
              className="alpas-btn alpas-btn-secondary landing-desktop-nav"
              style={{ padding: '7px 14px', fontSize: 13 }}
            >
              Mag-sign In
            </button>

            <button
              type="button"
              onClick={() => navigate('/login?view=signup')}
              className="alpas-btn alpas-btn-primary landing-desktop-nav"
              style={{ padding: '8px 16px', fontSize: 13 }}
            >
              Magsimula
            </button>

            <button
              type="button"
              className="topbar-icon-btn landing-mobile-menu-btn"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Menu"
              style={{ width: 36, height: 36 }}
            >
              {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div
            style={{
              padding: '10px 18px 14px',
              borderTop: '1px solid var(--alpafarm-border)',
              display: 'grid',
              gap: 8,
              background: 'var(--alpafarm-surface-raised)',
            }}
          >
            {[
              { id: 'tampok', label: 'Mga Tampok' },
              { id: 'ai-camera', label: 'AI & Camera' },
              { id: 'qr-mobile', label: 'QR & Mobile' },
              { id: 'bakit-alpas', label: 'Para sa Bukid' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                style={{
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 10,
                  border: 'none',
                  background: 'var(--alpafarm-surface-soft)',
                  color: 'var(--alpafarm-text)',
                  fontWeight: 650,
                  fontSize: 13.5,
                }}
              >
                {item.label}
              </button>
            ))}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="alpas-btn alpas-btn-secondary"
                style={{ padding: '9px 12px', fontSize: 13 }}
              >
                Mag-sign In
              </button>
              <button
                type="button"
                onClick={() => navigate('/login?view=signup')}
                className="alpas-btn alpas-btn-primary"
                style={{ padding: '9px 12px', fontSize: 13 }}
              >
                Magsimula
              </button>
            </div>
          </div>
        )}
      </header>

      {/* ── 2. Main Content ── */}
      <main className="landing-main" style={{ flex: 1, maxWidth: 1180, width: '100%', margin: '0 auto', padding: '18px 16px 32px', display: 'grid', gap: 18 }}>
        {/* Hero Glass Card */}
        <section
          className="dash-hero-card landing-hero-card"
          style={{
            minHeight: 280,
            padding: 'clamp(22px, 4vw, 38px)',
            borderRadius: 24,
          }}
        >
          <div className="dash-hero-content" style={{ maxWidth: 580 }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 12px',
                borderRadius: 9999,
                background: '#DCFCE7',
                color: '#075B35',
                fontSize: 12,
                fontWeight: 750,
                marginBottom: 12,
              }}
            >
              <ShieldCheck size={14} />
              Matalinong Pamamahala ng Bukid
            </span>

            <h1 style={{ fontSize: 'clamp(1.65rem, 3.2vw, 2.5rem)', lineHeight: 1.12, marginBottom: 10 }}>
              Mas Maayos na Bukid. Mas Madaling Pamamahala.
            </h1>

            <p style={{ fontSize: 'clamp(0.9rem, 1.3vw, 1.02rem)', marginBottom: 20 }}>
              Smart livestock system para sa kambing at tupa — kalusugan, AI scanner, bakuna, benta, at mga ulat.
            </p>

            <div className="landing-hero-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <button
                type="button"
                className="dash-hero-cta"
                onClick={() => navigate('/login?view=signup')}
                style={{ padding: '11px 22px', fontSize: 14 }}
              >
                <span>Magsimula Ngayon</span>
                <ArrowRight size={16} />
              </button>
              <button
                type="button"
                className="alpas-btn alpas-btn-secondary"
                onClick={() => navigate('/login')}
                style={{ padding: '11px 20px', fontSize: 14 }}
              >
                Mag-sign In
              </button>
            </div>
          </div>
        </section>

        {/* 4 Core Features Grid */}
        <section id="tampok">
          <div
            className="alpas-card"
            style={{
              marginBottom: 12,
              padding: '12px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--alpafarm-text)' }}>
              Mga Pangunahing Tampok
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--alpafarm-text-secondary)' }}>
              Lahat ng kailangan mo para sa mabilis at organisadong pag-aalaga ng kambing at tupa.
            </p>
          </div>

          <div
            className="landing-features-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
              gap: 12,
            }}
          >
            {[
              {
                icon: <GoatIcon size={22} color="#075B35" />,
                title: 'Kambing at Tupa',
                desc: 'Kumpletong profile ng bawat alaga, eartag, lahi, timbang, at kasaysayan.',
              },
              {
                icon: <Stethoscope size={22} color="#075B35" />,
                title: 'AI Health Scanner',
                desc: 'Mabilisang screening gamit ang camera at AI para sa maagang pagsusuri ng sintomas.',
              },
              {
                icon: <Camera size={22} color="#075B35" />,
                title: 'Camera sa Gate',
                desc: 'Automated pagbilang at pag-monitor ng pagdaan ng mga hayop sa kulungan.',
              },
              {
                icon: <BarChart3 size={22} color="#075B35" />,
                title: 'Mga Ulat & Benta',
                desc: 'Real-time buod ng kalusugan, benta, gastos, at na-e-export na CSV/Print reports.',
              },
            ].map((feat) => (
              <div
                key={feat.title}
                className="alpas-card landing-feature-card"
                style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <span
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 12,
                    background: '#DCFCE7',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {feat.icon}
                </span>
                <strong style={{ fontSize: 15, color: 'var(--alpafarm-text)' }}>{feat.title}</strong>
                <span style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--alpafarm-text-secondary)' }}>
                  {feat.desc}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* AI, Records & QR Showcase */}
        <section
          id="ai-camera"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: 12,
          }}
        >
          <div className="alpas-card" style={{ padding: 18, display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Syringe size={18} color="#16A34A" />
              <strong style={{ fontSize: 15 }}>Kalusugan, Bakuna & Pagpaparami</strong>
            </div>
            <div style={{ display: 'grid', gap: 8, fontSize: 13, color: 'var(--alpafarm-text-secondary)' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <CheckCircle2 size={15} color="#16A34A" /> Iskedyul ng bakuna at awtomatikong paalala
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Heart size={15} color="#16A34A" /> Pagsubaybay ng pagbubuntis at inaasahang panganganak
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Package size={15} color="#16A34A" /> Imbentaryo ng gamot, suplay, at gamit sa bukid
              </span>
            </div>
          </div>

          <div id="qr-mobile" className="alpas-card" style={{ padding: 18, display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <QrCode size={18} color="#16A34A" />
              <strong style={{ fontSize: 15 }}>QR Profile, Paalala & Mobile Ready</strong>
            </div>
            <div style={{ display: 'grid', gap: 8, fontSize: 13, color: 'var(--alpafarm-text-secondary)' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <QrCode size={15} color="#16A34A" /> Natatanging QR code para sa bawat kambing at tupa
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Bell size={15} color="#16A34A" /> Pang-araw-araw na alerto sa bakuna, timbang, at stock
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Smartphone size={15} color="#16A34A" /> Maaaring i-install sa mobile phone bilang app (PWA)
              </span>
            </div>
          </div>
        </section>

        {/* Bottom CTA */}
        <section
          id="bakit-alpas"
          className="alpas-card"
          style={{
            padding: '18px 22px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <strong style={{ display: 'block', fontSize: 16, color: 'var(--alpafarm-text)' }}>
              Handa ka na bang gawing mas matalino ang iyong bukid?
            </strong>
            <span style={{ fontSize: 13, color: 'var(--alpafarm-text-secondary)' }}>
              Gumawa ng libreng account o mag-sign in para simulan ang pag-manage ng iyong mga alaga.
            </span>
          </div>
          <div className="landing-cta-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => navigate('/login?view=signup')}
              className="alpas-btn alpas-btn-primary"
              style={{ padding: '9px 18px', fontSize: 13 }}
            >
              Gumawa ng Account
            </button>
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="alpas-btn alpas-btn-secondary"
              style={{ padding: '9px 16px', fontSize: 13 }}
            >
              Mag-sign In
            </button>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="alpas-desktop-footer landing-footer" style={{ display: 'flex', padding: '12px 24px' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <img
            src="/icons/icon-192.png?v=3"
            alt="ALPAS FARM"
            style={{ width: 22, height: 22, borderRadius: 6, objectFit: 'contain', display: 'block' }}
          />
          <strong>ALPAS FARM</strong>
          <span style={{ opacity: 0.7 }}>|</span>
          <span>Smart Livestock Management System</span>
        </span>
        <span>Mas Ligtas na Bukid. Mas Masaganang Bukas.</span>
      </footer>

      <style>{`
        .landing-mobile-menu-btn { display: none !important; }
        @media (max-width: 767px) {
          .landing-desktop-nav { display: none !important; }
          .landing-mobile-menu-btn { display: inline-flex !important; }
        }
      `}</style>
    </div>
  );
}

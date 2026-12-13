import { useState } from 'react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { Brand } from './PublicPagesShared.jsx';
import './public-site-chrome.css';

const copyrightYear = new Date().getFullYear();

const links = [
  ['Features', '/#features', 'features'],
  ['How it works', '/#how-it-works', 'how'],
  ['About', '/about', 'about'],
  ['Pricing', '/pricing', 'pricing'],
  ['Contact', '/contact', 'contact'],
];

export function PublicSiteHeader({ active } = {}) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="public-site-header">
      <div className="public-site-header-inner">
        <Brand />
        <button
          type="button"
          className="public-site-menu-toggle"
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={menuOpen}
          aria-controls="public-site-navigation"
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <nav id="public-site-navigation" className={`public-site-navigation${menuOpen ? ' is-open' : ''}`} aria-label="Main navigation">
          {links.map(([label, href, id]) => (
            <a key={id} href={href} aria-current={active === id ? 'page' : undefined} onClick={() => setMenuOpen(false)}>{label}</a>
          ))}
          <a className="public-site-signin" href="/login" onClick={() => setMenuOpen(false)}>Sign in</a>
          <a className="public-site-cta" href="/register" onClick={() => setMenuOpen(false)}>Get started <ArrowUpRight size={15} /></a>
        </nav>
      </div>
    </header>
  );
}

export function PublicSiteFooter() {
  return (
    <footer className="public-site-footer">
      <div className="public-site-footer-main">
        <div className="public-site-footer-about">
          <Brand />
          <p>Sales, stock and business records—together in one clear workspace.</p>
        </div>
        <div className="public-site-footer-links">
          <div><span>EXPLORE</span><a href="/#features">Features</a><a href="/#how-it-works">How it works</a><a href="/about">About</a></div>
          <div><span>GET STARTED</span><a href="/pricing">Pricing</a><a href="/contact">Contact</a><a href="/login">Sign in</a></div>
        </div>
      </div>
      <div className="public-site-footer-bottom">
        <span>© {copyrightYear} POS.IMARA</span>
        <span>Running a business should feel easier.</span>
        <div><a href="/privacy">Privacy</a><a href="/terms">Terms</a></div>
      </div>
    </footer>
  );
}

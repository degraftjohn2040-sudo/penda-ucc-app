import React from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useAuth } from './auth';
import { statusClass } from './api';

export function Logo({ small }: { small?: boolean }) {
  return (
    <Link to="/" className="brand" aria-label="PENDA home">
      <span className="brand-mark" aria-hidden>P</span>
      <span>
        PENDA
        {!small && <small>Find • Book • Stay</small>}
      </span>
    </Link>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`status ${statusClass(status)}`}>{status}</span>;
}

export function Badge({ tone = 'grey', children }: { tone?: string; children: React.ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Alert({ tone = 'info', children }: { tone?: 'error' | 'success' | 'info' | 'gold'; children: React.ReactNode }) {
  return <div className={`alert alert-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}

export function DirectPaymentNotice({ compact }: { compact?: boolean }) {
  return (
    <div className="notice" role="note">
      <span aria-hidden>⚠️</span>
      <span>
        {compact
          ? 'PENDA never collects accommodation money. Pay the verified manager directly.'
          : 'PENDA never collects, holds or transfers accommodation rent or deposits. Pay the verified manager directly, outside PENDA. PENDA collects only its own disclosed service fee to unlock this listing.'}
      </span>
    </div>
  );
}

export function AntiImpersonationNotice() {
  return (
    <div className="notice notice-navy" role="note">
      <span aria-hidden>🛡️</span>
      <span>PENDA never sends payment account details by SMS, WhatsApp, phone call or email. A manager’s payment details are valid only when viewed inside the PENDA app.</span>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="row-between" style={{ marginBottom: 18 }}>
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted" style={{ margin: 0 }}>{subtitle}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return <div className="empty" role="status" aria-live="polite">{label}</div>;
}

export function Empty({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {body && <p>{body}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <Alert tone="error">
      {error}{' '}
      {retry && <button className="btn btn-sm btn-ghost" onClick={retry} style={{ marginLeft: 8 }}>Try again</button>}
    </Alert>
  );
}

export function TopBar({ onMenu }: { onMenu?: () => void }) {
  const { user, logout } = useAuth();
  const isManager = user?.role === 'manager';
  const isStaff = user && ['admin', 'chief_admin', 'verification_officer'].includes(user.role);
  return (
    <header className="topbar">
      <div className="container topbar-inner">
        <Logo small />
        <nav className="nav-links" aria-label="Main">
          <NavLink to="/" end className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>Find a hostel</NavLink>
          {user?.role === 'student' && <NavLink to="/student/bookings" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>My bookings</NavLink>}
          {isManager && <NavLink to="/manager" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>Manager dashboard</NavLink>}
          {isStaff && <NavLink to={user?.role === 'chief_admin' ? '/chief' : '/admin'} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>Administration</NavLink>}
          <NavLink to="/verify" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>Verify a hostel</NavLink>
        </nav>
        <div className="nav-right">
          {user ? (
            <>
              <Link to="/notifications" className="nav-icon" title="Notifications" aria-label="Notifications">🔔</Link>
              <Link to={`/${user.role === 'manager' ? 'manager' : user.role === 'student' ? 'student' : user.role === 'chief_admin' ? 'chief' : 'admin'}`} className="nav-icon" title={user.full_name} aria-label="Dashboard">👤</Link>
              <button className="btn btn-sm btn-ghost" style={{ color: '#fff', borderColor: 'rgba(255,255,255,.25)' }} onClick={logout}>Sign out</button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-sm btn-ghost" style={{ color: '#fff', borderColor: 'rgba(255,255,255,.25)' }}>Sign in</Link>
              <Link to="/register" className="btn btn-sm btn-gold">Create account</Link>
            </>
          )}
          {onMenu && (
            <button className="nav-icon menu-toggle" onClick={onMenu} aria-label="Open menu">☰</button>
          )}
        </div>
      </div>
    </header>
  );
}

export function BottomNav() {
  const { user } = useAuth();
  return (
    <nav className="bottom-nav" aria-label="Mobile navigation">
      <NavLink to="/" end className={({ isActive }) => isActive ? 'active' : ''}><span aria-hidden>🔍</span>Find</NavLink>
      {user?.role === 'student' && <NavLink to="/student/bookings" className={({ isActive }) => isActive ? 'active' : ''}><span aria-hidden>📋</span>Bookings</NavLink>}
      {user?.role === 'manager' && <NavLink to="/manager" className={({ isActive }) => isActive ? 'active' : ''}><span aria-hidden>🏠</span>Dashboard</NavLink>}
      {user && ['admin', 'chief_admin', 'verification_officer'].includes(user.role) && (
        <NavLink to={user.role === 'chief_admin' ? '/chief' : '/admin'} className={({ isActive }) => isActive ? 'active' : ''}><span aria-hidden>🛠️</span>Admin</NavLink>
      )}
      {user ? (
        <NavLink to="/notifications" className={({ isActive }) => isActive ? 'active' : ''}><span aria-hidden>🔔</span>Alerts</NavLink>
      ) : (
        <NavLink to="/login" className={({ isActive }) => isActive ? 'active' : ''}><span aria-hidden>👤</span>Sign in</NavLink>
      )}
    </nav>
  );
}

export function PortalNav({ items, active, onNavigate }: { items: Array<{ to: string; label: string; icon?: string; end?: boolean }>; active?: string; onNavigate?: () => void }) {
  return (
    <aside className="portal-side" aria-label="Portal navigation">
      {items.map(it => (
        <Link key={it.to} to={it.to} onClick={onNavigate} className={active === it.to ? 'active' : ''}>
          {it.icon && <span aria-hidden>{it.icon}</span>} {it.label}
        </Link>
      ))}
    </aside>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="row-between" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

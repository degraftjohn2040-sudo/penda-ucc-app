import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDateTime } from '../api';
import { useAuth } from '../auth';
import { Alert, Badge, Empty, ErrorState, Spinner } from '../components';

export function Notifications() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    try { const r = await api('/api/notifications'); setItems(r.notifications); }
    catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (!user) navigate('/login?next=/notifications'); else load(); }, [user, navigate]);

  if (!user) return null;
  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 780 }}>
        <div className="row-between">
          <h1>Notifications</h1>
          <button className="btn btn-sm btn-ghost" onClick={async () => { await api('/api/notifications/read-all', { method: 'POST' }); load(); }}>Mark all as read</button>
        </div>
        {error && <ErrorState error={error} retry={load} />}
        {loading ? <Spinner /> : items.length === 0 ? <Empty title="No notifications yet" body="Booking updates, deadlines and messages will appear here." /> : (
          <div className="stack">
            {items.map(n => (
              <div key={n.id} className="card card-tight" style={{ borderLeft: `4px solid ${n.read_at ? 'var(--line)' : n.kind === 'warning' ? 'var(--gold-500)' : n.kind === 'success' ? 'var(--green-600)' : 'var(--navy-600)'}` }}>
                <div className="row-between">
                  <strong>{n.title}</strong>
                  <span className="muted small">{fmtDateTime(n.created_at)}</span>
                </div>
                <p style={{ margin: '4px 0 0' }}>{n.body}</p>
                {n.link && <Link to={n.link} className="small">Open →</Link>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function PublicVerify() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const search = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await api(`/api/verify?query=${encodeURIComponent(query)}`, { auth: false }); setResults(r.results); }
    catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 680 }}>
        <h1>Verify a hostel or manager</h1>
        <p className="muted">Check whether a hostel, its manager and payment account are currently verified in PENDA. For your safety, account numbers are never shown here.</p>
        <form className="searchbar" onSubmit={search} style={{ marginBottom: 18 }}>
          <input aria-label="Hostel name" placeholder="Enter a hostel name" value={query} onChange={e => setQuery(e.target.value)} />
          <button className="btn btn-gold" disabled={busy}>{busy ? 'Checking…' : 'Check'}</button>
        </form>
        {error && <Alert tone="error">{error}</Alert>}
        {results && results.length === 0 && <Empty title="No live listings matched" body="Try a different name, or search inside the PENDA app." />}
        {results && results.map((r, i) => (
          <div key={i} className="card" style={{ marginBottom: 12 }}>
            <div className="row-between">
              <strong>{r.hostel_name}</strong><span className="muted small">{r.community}</span>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <Badge tone={r.hostel_verified ? 'green' : 'amber'}>Hostel: {r.hostel_verified ? 'Verified' : 'Not verified'}</Badge>
              <Badge tone={r.manager_verified ? 'green' : 'amber'}>Manager: {r.manager_verified ? 'Verified' : 'Not verified'}</Badge>
              <Badge tone={r.payment_account_verified ? 'green' : 'amber'}>Payment account: {r.payment_account_verified ? 'Verified (hidden)' : 'Not verified'}</Badge>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Messages() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [messages, setMessages] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!user) { navigate('/login?next=/messages'); return; }
    api('/api/messages').then(r => setMessages(r.messages)).catch(() => {}).finally(() => setLoading(false));
  }, [user, navigate]);
  if (!user) return null;
  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 780 }}>
        <h1>Messages</h1>
        <p className="muted small">Before you unlock a listing, contact details in messages are masked to protect managers from off-platform harvesting.</p>
        {loading ? <Spinner /> : messages.length === 0 ? <Empty title="No messages yet" /> : (
          <div className="stack">
            {messages.map(m => (
              <div key={m.id} className="card card-tight">
                <div className="row-between"><strong>{m.sender_name}</strong><span className="muted small">{fmtDateTime(m.created_at)}</span></div>
                <p style={{ margin: '4px 0 0' }}>{m.body}</p>
                {m.masked ? <span className="badge badge-amber">Contact details masked</span> : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

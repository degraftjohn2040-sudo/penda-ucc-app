import React, { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtMoney, fmtDate, fmtDateTime } from '../api';
import { useAuth } from '../auth';
import { Alert, Badge, Empty, ErrorState, Modal, PortalNav, Spinner, StatusBadge } from '../components';

const NAV = [
  { to: '/admin', label: 'Overview', icon: '📊' },
  { to: '/admin/verification', label: 'Verification queue', icon: '🪪' },
  { to: '/admin/listings', label: 'Listings', icon: '🏨' },
  { to: '/admin/payment-accounts', label: 'Payment accounts', icon: '💳' },
  { to: '/admin/users', label: 'Users', icon: '👥' },
  { to: '/admin/cases', label: 'Cases & reports', icon: '⚖️' },
  { to: '/admin/settings', label: 'Settings', icon: '⚙️' },
  { to: '/admin/audit', label: 'Audit log', icon: '🧾' },
];

function AdminShell({ children, active }: { children: React.ReactNode; active: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  useEffect(() => { if (!user) navigate('/login?next=/admin'); }, [user, navigate]);
  if (!user) return null;
  if (!['admin', 'verification_officer', 'chief_admin'].includes(user.role)) return <div className="page"><div className="container"><Alert tone="error">This area is for PENDA administrators.</Alert></div></div>;
  return (
    <div className="page">
      <div className="container">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <div><h1 style={{ margin: 0 }}>Administration</h1><p className="muted small" style={{ margin: 0 }}>Access is limited to the features granted to your account.</p></div>
          <div className="row">
            <Badge tone="navy">{user.full_name} · {user.role.replace('_', ' ')}</Badge>
            {user.role === 'chief_admin' && <Link to="/chief" className="btn btn-sm btn-gold">Chief administrator</Link>}
          </div>
        </div>
        <div className="portal"><PortalNav items={NAV} active={active} /><div>{children}</div></div>
      </div>
    </div>
  );
}

export function AdminOverview() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const load = () => api('/api/admin/overview').then(setData).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);
  if (error) return <AdminShell active="/admin"><ErrorState error={error} retry={load} /></AdminShell>;
  if (!data) return <AdminShell active="/admin"><Spinner /></AdminShell>;
  return (
    <AdminShell active="/admin">
      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="label">Approved listings</div><div className="value">{data.approved_listings}</div><div className="sub">{data.pending_listings} awaiting review</div></div>
        <div className="stat"><div className="label">Pending checks</div><div className="value">{data.pending_checks}</div><div className="sub">verification queue</div></div>
        <div className="stat"><div className="label">Open cases</div><div className="value">{data.open_cases}</div><div className="sub">{data.open_reports} open reports</div></div>
        <div className="stat"><div className="label">Service fees</div><div className="value">{fmtMoney(data.service_fees_collected)}</div><div className="sub">PENDA’s own fee only</div></div>
      </div>
      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="section-title">Pending tasks</div>
          <div className="stack">
            <Link to="/admin/verification" className="row-between card card-tight card-hover"><span>Verification queue</span><Badge tone="amber">{data.pending_checks}</Badge></Link>
            <Link to="/admin/listings" className="row-between card card-tight card-hover"><span>Listings awaiting review</span><Badge tone="amber">{data.pending_listings}</Badge></Link>
            <Link to="/admin/payment-accounts" className="row-between card card-tight card-hover"><span>Payment accounts to verify</span><Badge tone="amber">{data.pending_accounts}</Badge></Link>
            <Link to="/admin/payment-accounts" className="row-between card card-tight card-hover"><span>Account changes (dual control)</span><Badge tone="amber">{data.account_changes}</Badge></Link>
          </div>
          <div className="notice" style={{ marginTop: 14 }}><span>Every decision needs a recorded reason. Administrators never handle accommodation money. Sensitive actions are written to the audit log.</span></div>
        </div>
        <div className="card">
          <div className="section-title">Recent audit activity</div>
          <div className="stack">
            {data.recent_audit.map((a: any) => (
              <div key={a.id} className="small" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 6 }}>
                <strong>{a.actor_name || 'System'}</strong> <span className="muted">{a.action.replace(/[._]/g, ' ')}</span>
                {a.summary ? <div>{a.summary}</div> : null}
                <span className="muted">{fmtDateTime(a.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AdminShell>
  );
}

export function AdminVerification() {
  const [data, setData] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api('/api/admin/verification').then(setData).catch((e: any) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const open = (id: number) => api(`/api/admin/verification/${id}`).then(r => { setDetail(r.request); setReason(''); }).catch((e: any) => setError(e.message));
  const decide = async (decision: string) => {
    setBusy(true); setError('');
    try { await api(`/api/admin/verification/${detail.id}/decision`, { body: { decision, reason } }); setDetail(null); await load(); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  if (error && !data) return <AdminShell active="/admin/verification"><ErrorState error={error} retry={load} /></AdminShell>;
  if (!data) return <AdminShell active="/admin/verification"><Spinner /></AdminShell>;
  return (
    <AdminShell active="/admin/verification">
      <h2>Verification queue</h2>
      <p className="muted small">{data.note} Verification is document/manual review unless a formal UCC arrangement exists.</p>
      {error && <Alert tone="error">{error}</Alert>}
      {data.requests.length === 0 ? <Empty title="Nothing to review" /> : (
        <div className="table-wrap"><table><thead><tr><th>Applicant</th><th>Type</th><th>Submitted</th><th>Status</th><th></th></tr></thead><tbody>
          {data.requests.map((v: any) => (
            <tr key={v.id}>
              <td><strong>{v.full_name}</strong><div className="muted small">{v.role} · {v.phone}</div></td>
              <td>{v.type.replace(/_/g, ' ')}{v.is_relist ? ' (relist)' : ''}</td>
              <td className="small">{fmtDate(v.submitted_at)}</td>
              <td><Badge tone={v.status === 'approved' ? 'green' : v.status === 'pending' ? 'amber' : v.status === 'needs_info' ? 'navy' : 'red'}>{v.status.replace('_', ' ')}</Badge></td>
              <td>{v.status === 'pending' ? <button className="btn btn-sm btn-ghost" onClick={() => open(v.id)}>Review</button> : <span className="muted small">{v.reason || '—'}</span>}</td>
            </tr>
          ))}
        </tbody></table></div>
      )}
      {detail && (
        <Modal title={`Review: ${detail.type.replace(/_/g, ' ')}`} onClose={() => setDetail(null)}>
          <dl className="kv" style={{ marginBottom: 12 }}>
            <dt>Applicant</dt><dd>{detail.full_name} ({detail.role})</dd>
            <dt>Phone</dt><dd>{detail.phone}</dd>
            <dt>Submitted</dt><dd>{fmtDate(detail.submitted_at)}</dd>
            <dt>Details</dt><dd className="small">{detail.payload}</dd>
          </dl>
          <div className="field"><label htmlFor="dec-reason">Decision reason (required)</label><textarea id="dec-reason" className="input" value={reason} onChange={e => setReason(e.target.value)} placeholder="Record why you approved, rejected or requested more information." /></div>
          <div className="row">
            <button className="btn btn-gold" disabled={busy || reason.trim().length < 3} onClick={() => decide('approved')}>Approve</button>
            <button className="btn btn-ghost" disabled={busy || reason.trim().length < 3} onClick={() => decide('needs_info')}>Request more info</button>
            <button className="btn btn-danger" disabled={busy || reason.trim().length < 3} onClick={() => decide('rejected')}>Reject</button>
          </div>
        </Modal>
      )}
    </AdminShell>
  );
}

export function AdminListings() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [reason, setReason] = useState<Record<number, string>>({});
  const load = useCallback(() => api('/api/admin/listings').then(setData).catch((e: any) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const act = async (id: number, decision: string) => { setBusy(`${decision}${id}`); setError(''); try { await api(`/api/admin/listings/${id}/moderate`, { body: { decision, reason: reason[id] || `Moderation: ${decision}` } }); await load(); } catch (e: any) { setError(e.message); } finally { setBusy(''); } };
  if (error && !data) return <AdminShell active="/admin/listings"><ErrorState error={error} retry={load} /></AdminShell>;
  if (!data) return <AdminShell active="/admin/listings"><Spinner /></AdminShell>;
  return (
    <AdminShell active="/admin/listings">
      <h2>Listings moderation</h2>
      {error && <Alert tone="error">{error}</Alert>}
      {data.listings.length === 0 ? <Empty title="No listings" /> : (
        <div className="stack">
          {data.listings.map((l: any) => (
            <div key={l.id} className="card card-tight">
              <div className="row-between">
                <div>
                  <strong>{l.name}</strong> <span className="muted small">· {l.community} · by {l.manager_name}</span>
                  <div className="muted small">Verification: {l.verification_status} · Authority: {l.has_authority ? 'declared' : 'not declared'} · Beds: {l.availability.totalBeds} ({l.availability.availableBeds} free)</div>
                </div>
                <Badge tone={l.status === 'live' ? 'green' : l.status === 'pending_review' ? 'amber' : l.status === 'rejected' ? 'red' : 'grey'}>{l.status.replace('_', ' ')}</Badge>
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <input className="input" style={{ flex: 1, minWidth: 200 }} placeholder="Reason (required for decisions)" value={reason[l.id] || ''} onChange={e => setReason(r => ({ ...r, [l.id]: e.target.value }))} />
                {l.status === 'pending_review' && <><button className="btn btn-sm btn-gold" disabled={busy === `approve${l.id}`} onClick={() => act(l.id, 'approve')}>Approve & go live</button><button className="btn btn-sm btn-danger" disabled={busy === `reject${l.id}`} onClick={() => act(l.id, 'reject')}>Reject</button></>}
                {l.status === 'live' && <button className="btn btn-sm btn-ghost" disabled={busy === `pause${l.id}`} onClick={() => act(l.id, 'pause')}>Pause</button>}
                {l.status === 'paused' && <button className="btn btn-sm btn-ghost" disabled={busy === `reinstate${l.id}`} onClick={() => act(l.id, 'reinstate')}>Reinstate</button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </AdminShell>
  );
}

export function AdminPaymentAccounts() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [reason, setReason] = useState<Record<number, string>>({});
  const load = useCallback(() => api('/api/admin/payment-accounts').then(setData).catch((e: any) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const review = async (id: number, decision: string) => { setBusy(`${decision}${id}`); setError(''); try { await api(`/api/admin/payment-accounts/${id}/review`, { body: { decision, reason: reason[id] || `Reviewed: ${decision}` } }); await load(); } catch (e: any) { setError(e.message); } finally { setBusy(''); } };
  const approveChange = async (id: number) => { setBusy(`c${id}`); setError(''); try { await api(`/api/admin/payment-account-changes/${id}/approve`); await load(); } catch (e: any) { setError(e.message); } finally { setBusy(''); } };
  const rejectChange = async (id: number) => { setBusy(`r${id}`); setError(''); try { await api(`/api/admin/payment-account-changes/${id}/reject`, { body: { reason: 'Rejected by administrator' } }); await load(); } catch (e: any) { setError(e.message); } finally { setBusy(''); } };
  if (error && !data) return <AdminShell active="/admin/payment-accounts"><ErrorState error={error} retry={load} /></AdminShell>;
  if (!data) return <AdminShell active="/admin/payment-accounts"><Spinner /></AdminShell>;
  return (
    <AdminShell active="/admin/payment-accounts">
      <h2>Manager payment accounts</h2>
      <p className="muted small">Only verified accounts are ever shown to students. You cannot verify your own account, and a change needs two different administrators.</p>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="section-title">Pending change requests (dual control)</div>
        {data.change_requests.length === 0 ? <p className="muted small">None pending.</p> : data.change_requests.map((c: any) => (
          <div key={c.id} className="card card-tight" style={{ marginBottom: 8 }}>
            <div className="row-between"><strong>{c.manager_name}</strong><Badge tone="amber">{c.approvals_count} of {c.required_approvals} approvals</Badge></div>
            <div className="small muted" style={{ margin: '4px 0 8px' }}>Proposed: {c.proposed_payload}</div>
            <div className="row"><button className="btn btn-sm btn-gold" disabled={busy === `c${c.id}`} onClick={() => approveChange(c.id)}>Approve</button><button className="btn btn-sm btn-ghost" disabled={busy === `r${c.id}`} onClick={() => rejectChange(c.id)}>Reject</button></div>
          </div>
        ))}
      </div>
      <div className="table-wrap"><table><thead><tr><th>Manager</th><th>Account</th><th>Number</th><th>Status</th><th>Action</th></tr></thead><tbody>
        {data.accounts.map((a: any) => (
          <tr key={a.id}>
            <td><strong>{a.manager_name}</strong><div className="muted small">{a.manager_phone}</div></td>
            <td>{a.provider_type === 'momo' ? 'Mobile Money' : 'Bank'} · {a.account_name}<div className="muted small">{a.bank_name}</div></td>
            <td className="mono">{a.account_number}</td>
            <td><Badge tone={a.status === 'verified' ? 'green' : a.status === 'pending' ? 'amber' : 'red'}>{a.status}</Badge></td>
            <td>{a.status === 'pending' && (
              <div className="row">
                <input className="input" style={{ width: 160 }} placeholder="Reason" value={reason[a.id] || ''} onChange={e => setReason(r => ({ ...r, [a.id]: e.target.value }))} />
                <button className="btn btn-sm btn-gold" disabled={busy === `verified${a.id}`} onClick={() => review(a.id, 'verified')}>Verify</button>
                <button className="btn btn-sm btn-danger" disabled={busy === `rejected${a.id}`} onClick={() => review(a.id, 'rejected')}>Reject</button>
              </div>
            )}</td>
          </tr>
        ))}
      </tbody></table></div>
    </AdminShell>
  );
}

export function AdminUsers() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const load = useCallback(() => api('/api/admin/users').then(setData).catch((e: any) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const suspend = async (id: number, status: string) => { try { await api(`/api/admin/users/${id}/status`, { body: { status, reason: `Set to ${status} by administrator` } }); await load(); } catch (e: any) { setError(e.message); } };
  if (error && !data) return <AdminShell active="/admin/users"><ErrorState error={error} retry={load} /></AdminShell>;
  if (!data) return <AdminShell active="/admin/users"><Spinner /></AdminShell>;
  let rows = data.users;
  if (role) rows = rows.filter((u: any) => u.role === role);
  if (search) { const s = search.toLowerCase(); rows = rows.filter((u: any) => (u.full_name || '').toLowerCase().includes(s) || (u.phone || '').includes(s) || (u.email || '').toLowerCase().includes(s)); }
  return (
    <AdminShell active="/admin/users">
      <h2>Users</h2>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="card card-tight" style={{ marginBottom: 12 }}><div className="row">
        <input className="input" style={{ flex: 1 }} placeholder="Search name, phone or email" value={search} onChange={e => setSearch(e.target.value)} />
        <select className="input" style={{ width: 180 }} value={role} onChange={e => setRole(e.target.value)}><option value="">All roles</option><option value="student">Students</option><option value="manager">Managers</option><option value="admin">Administrators</option><option value="verification_officer">Verification officers</option></select>
      </div></div>
      <div className="table-wrap"><table><thead><tr><th>Name</th><th>Role</th><th>Contact</th><th>Status</th><th>Student status</th><th>Actions</th></tr></thead><tbody>
        {rows.map((u: any) => (
          <tr key={u.id}>
            <td><strong>{u.full_name}</strong></td>
            <td>{u.role.replace('_', ' ')}</td>
            <td className="small">{u.phone}{u.email ? <div className="muted">{u.email}</div> : null}</td>
            <td><Badge tone={u.status === 'active' ? 'green' : u.status === 'suspended' ? 'red' : 'amber'}>{u.status}</Badge></td>
            <td className="small">{u.role === 'student' ? u.student_status : '—'}</td>
            <td>{['student', 'manager'].includes(u.role) && (
              <div className="row">
                {u.status !== 'active' && <button className="btn btn-sm btn-ghost" onClick={() => suspend(u.id, 'active')}>Activate</button>}
                {u.status !== 'suspended' && <button className="btn btn-sm btn-danger" onClick={() => suspend(u.id, 'suspended')}>Suspend</button>}
              </div>
            )}</td>
          </tr>
        ))}
      </tbody></table></div>
    </AdminShell>
  );
}

export function AdminCases() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api('/api/admin/reports').then(setData).catch((e: any) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (error && !data) return <AdminShell active="/admin/cases"><ErrorState error={error} retry={load} /></AdminShell>;
  if (!data) return <AdminShell active="/admin/cases"><Spinner /></AdminShell>;
  return (
    <AdminShell active="/admin/cases">
      <h2>Cases, reports & impersonation</h2>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="section-title">Disputes</div>
        {data.disputes.length === 0 ? <p className="muted small">No disputes.</p> : <div className="table-wrap"><table><thead><tr><th>Reference</th><th>Booking</th><th>Opened by</th><th>Category</th><th>Status</th><th>Date</th></tr></thead><tbody>
          {data.disputes.map((d: any) => <tr key={d.id}><td className="mono">{d.reference}</td><td>{d.booking_reference || '—'}</td><td>{d.opened_by_name}</td><td>{d.category}</td><td><Badge tone={d.status === 'open' ? 'amber' : d.status === 'resolved' ? 'green' : 'grey'}>{d.status.replace('_', ' ')}</Badge></td><td className="small">{fmtDate(d.created_at)}</td></tr>)}
        </tbody></table></div>}
      </div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="section-title">Reports</div>
        {data.reports.length === 0 ? <p className="muted small">No reports.</p> : <div className="table-wrap"><table><thead><tr><th>Category</th><th>Hostel</th><th>Reporter</th><th>Description</th><th>Status</th></tr></thead><tbody>
          {data.reports.map((r: any) => <tr key={r.id}><td>{r.category.replace('_', ' ')}</td><td>{r.hostel_name || '—'}</td><td>{r.reporter_name || '—'}</td><td className="small">{r.description}</td><td><Badge tone={r.status === 'resolved' ? 'green' : 'amber'}>{r.status.replace('_', ' ')}</Badge></td></tr>)}
        </tbody></table></div>}
      </div>
      <div className="card">
        <div className="section-title">Impersonation & takedown tracker</div>
        {data.impersonation.length === 0 ? <p className="muted small">No impersonation reports recorded.</p> : <div className="table-wrap"><table><thead><tr><th>Kind</th><th>Reference</th><th>Status</th><th>Reported</th></tr></thead><tbody>
          {data.impersonation.map((i: any) => <tr key={i.id}><td>{i.kind.replace(/_/g, ' ')}</td><td className="small">{i.reference}</td><td><Badge tone={i.status === 'removed' ? 'green' : 'amber'}>{i.status.replace(/_/g, ' ')}</Badge></td><td className="small">{fmtDate(i.created_at)}</td></tr>)}
        </tbody></table></div>}
      </div>
    </AdminShell>
  );
}

export function AdminSettings() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const load = () => api('/api/admin/settings').then(d => { setData(d); setEdits({}); }).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);
  const save = async () => {
    const updates = Object.entries(edits).map(([key, value]) => ({ key, value }));
    if (!updates.length) return;
    setBusy(true); setError('');
    try { const r = await api('/api/admin/settings', { method: 'PUT', body: { updates, reason: reason || undefined } }); setData(r); setEdits({}); setSaved(true); setTimeout(() => setSaved(false), 2500); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  if (error && !data) return <AdminShell active="/admin/settings"><ErrorState error={error} retry={load} /></AdminShell>;
  if (!data) return <AdminShell active="/admin/settings"><Spinner /></AdminShell>;
  const grouped: Record<string, any[]> = {};
  for (const s of data.settings) { (grouped[s.category] ||= []).push(s); }
  return (
    <AdminShell active="/admin/settings">
      <h2>Platform settings</h2>
      <p className="muted small">Service fee, access period, payment window, listing validity, reminder intervals, sleeping-account period, stale-listing cadence and renewal window are all configurable here — nothing is hard-coded. Every change is recorded.</p>
      {saved && <Alert tone="success">Settings saved. The change history has been updated.</Alert>}
      {error && <Alert tone="error">{error}</Alert>}
      {Object.entries(grouped).map(([cat, rows]) => (
        <div key={cat} className="card" style={{ marginBottom: 16 }}>
          <div className="section-title">{cat.replace(/_/g, ' ')}</div>
          {rows.map(s => (
            <div key={s.key} className="field">
              <label htmlFor={`s-${s.key}`}>{s.label}</label>
              <input id={`s-${s.key}`} className="input" value={edits[s.key] ?? s.value} onChange={e => setEdits(ed => ({ ...ed, [s.key]: e.target.value }))} />
              {s.description && <span className="hint">{s.description}</span>}
            </div>
          ))}
        </div>
      ))}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="field"><label htmlFor="set-reason">Reason for change (optional but recommended)</label><input id="set-reason" className="input" value={reason} onChange={e => setReason(e.target.value)} /></div>
        <button className="btn btn-gold" disabled={busy || Object.keys(edits).length === 0} onClick={save}>{busy ? 'Saving…' : `Save ${Object.keys(edits).length} change(s)`}</button>
      </div>
      <div className="card">
        <div className="section-title">Change history</div>
        {data.history.length === 0 ? <p className="muted small">No changes yet.</p> : <div className="table-wrap"><table><thead><tr><th>Setting</th><th>Old → New</th><th>By</th><th>When</th><th>Reason</th></tr></thead><tbody>
          {data.history.map((h: any) => <tr key={h.id}><td>{h.key}</td><td className="mono small">{h.old_value} → {h.new_value}</td><td>{h.changed_by_name || '—'}</td><td className="small">{fmtDateTime(h.changed_at)}</td><td className="small">{h.reason || '—'}</td></tr>)}
        </tbody></table></div>}
      </div>
    </AdminShell>
  );
}

export function AdminAudit() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => { api('/api/admin/audit').then(setData).catch((e: any) => setError(e.message)); }, []);
  if (error) return <AdminShell active="/admin/audit"><ErrorState error={error} /></AdminShell>;
  if (!data) return <AdminShell active="/admin/audit"><Spinner /></AdminShell>;
  return (
    <AdminShell active="/admin/audit">
      <h2>Audit log</h2>
      <p className="muted small">Actor, action, record and timestamp for every sensitive action.</p>
      <div className="table-wrap"><table><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Record</th><th>Summary</th></tr></thead><tbody>
        {data.entries.map((a: any) => <tr key={a.id}><td className="small">{fmtDateTime(a.created_at)}</td><td>{a.actor_name || 'System'}<div className="muted small">{a.actor_role}</div></td><td className="mono small">{a.action}</td><td className="small">{a.entity_type}{a.entity_id ? ` #${a.entity_id}` : ''}</td><td className="small">{a.summary}</td></tr>)}
      </tbody></table></div>
    </AdminShell>
  );
}

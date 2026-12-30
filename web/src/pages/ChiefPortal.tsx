import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate, fmtDateTime } from '../api';
import { useAuth } from '../auth';
import { Alert, Badge, ErrorState, Modal, PortalNav, Spinner } from '../components';

const NAV = [
  { to: '/chief', label: 'Staff & managers', icon: '👥' },
  { to: '/chief/security', label: 'Security', icon: '🔐' },
  { to: '/admin/settings', label: 'Settings', icon: '⚙️' },
  { to: '/admin/audit', label: 'Audit log', icon: '🧾' },
];

export default function ChiefPortal() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'staff' | 'managers'>('staff');
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState('');
  const [accessFor, setAccessFor] = useState<any>(null);
  const [accessPerms, setAccessPerms] = useState<string[]>([]);
  const [accessReason, setAccessReason] = useState('');
  const [newStaff, setNewStaff] = useState({ full_name: '', phone: '', email: '', role: 'verification_officer', temporary_password: '', permissions: [] as string[], reason: '' });

  const load = () => api('/api/chief/staff').then(setData).catch((e: any) => setError(e.message));
  useEffect(() => { if (!user) navigate('/login?next=/chief'); else load(); /* eslint-disable-next-line */ }, [user, navigate]);

  if (!user) return null;
  if (user.role !== 'chief_admin') return <div className="page"><div className="container"><Alert tone="error">Only the chief administrator can view this area.</Alert></div></div>;
  if (error && !data) return <div className="page"><div className="container"><ErrorState error={error} retry={load} /></div></div>;
  if (!data) return <div className="page"><div className="container"><Spinner /></div></div>;

  const addStaff = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy('add'); setError('');
    try { await api('/api/chief/staff', { body: newStaff }); setShowAdd(false); setNewStaff({ full_name: '', phone: '', email: '', role: 'verification_officer', temporary_password: '', permissions: [], reason: '' }); await load(); }
    catch (err: any) { setError(err.message); } finally { setBusy(''); }
  };
  const changeAccess = async () => {
    setBusy('access');
    try { await api(`/api/chief/staff/${accessFor.id}/access`, { body: { permissions: accessPerms, reason: accessReason } }); setAccessFor(null); await load(); }
    catch (err: any) { setError(err.message); } finally { setBusy(''); }
  };
  const removeStaff = async (s: any) => {
    const reason = window.prompt(`Remove ${s.full_name}? Enter a reason. Their sessions will end at once and past actions stay in the audit log.`);
    if (!reason || reason.trim().length < 3) return;
    setBusy(`rm${s.id}`);
    try { await api(`/api/chief/staff/${s.id}/remove`, { body: { reason } }); await load(); }
    catch (err: any) { setError(err.message); } finally { setBusy(''); }
  };

  return (
    <div className="page">
      <div className="container">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <div><h1 style={{ margin: 0 }}>Chief administrator</h1><p className="muted small" style={{ margin: 0 }}>Only the chief administrator adds or removes staff and sets feature access.</p></div>
          <div className="row"><Badge tone="gold">Hardware key / passkey required</Badge><Link to="/admin" className="btn btn-sm btn-ghost">Administration</Link></div>
        </div>
        <div className="grid grid-4" style={{ marginBottom: 16 }}>
          <div className="stat"><div className="label">Staff accounts</div><div className="value">{data.staff.filter((s: any) => !s.is_break_glass).length}</div><div className="sub">{data.staff.filter((s: any) => s.two_factor_enabled).length} with 2FA on</div></div>
          <div className="stat"><div className="label">Hostel managers</div><div className="value">{data.managers.length}</div><div className="sub">{data.managers.filter((m: any) => m.status === 'active').length} active</div></div>
          <div className="stat"><div className="label">Security alerts</div><div className="value">{data.security_alerts.length}</div><div className="sub">break-glass uses & more</div></div>
          <div className="stat"><div className="label">Chief administrators</div><div className="value">{data.staff.filter((s: any) => s.role === 'chief_admin' && s.status === 'active').length}</div><div className="sub">at least one always exists</div></div>
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="portal">
          <PortalNav items={NAV} active="/chief" />
          <div>
            <div className="row-between" style={{ marginBottom: 12 }}>
              <div className="row">
                <button className={`chip${tab === 'staff' ? ' active' : ''}`} onClick={() => setTab('staff')}>Staff ({data.staff.length})</button>
                <button className={`chip${tab === 'managers' ? ' active' : ''}`} onClick={() => setTab('managers')}>Hostel managers ({data.managers.length})</button>
              </div>
              {tab === 'staff' && <button className="btn btn-gold btn-sm" onClick={() => setShowAdd(true)}>+ Add staff</button>}
            </div>

            {tab === 'staff' && (
              <div className="table-wrap"><table><thead><tr><th>Name</th><th>Role</th><th>Status</th><th>2FA</th><th>Last sign-in</th><th>Added by</th><th>Access</th></tr></thead><tbody>
                {data.staff.map((s: any) => (
                  <tr key={s.id}>
                    <td><strong>{s.full_name}</strong><div className="muted small">{s.phone}</div></td>
                    <td>{s.role.replace('_', ' ')}{s.is_break_glass ? <Badge tone="red">break-glass</Badge> : null}</td>
                    <td><Badge tone={s.status === 'active' ? 'green' : 'red'}>{s.status}</Badge></td>
                    <td><Badge tone={s.two_factor_enabled ? 'green' : 'amber'}>{s.two_factor_enabled ? 'On' : 'Off'}</Badge></td>
                    <td className="small">{s.last_sign_in_at ? fmtDateTime(s.last_sign_in_at) : 'never'}</td>
                    <td className="small">{s.added_by_name || 'self'}</td>
                    <td>{s.role !== 'chief_admin' && (
                      <div className="row">
                        <button className="btn btn-sm btn-ghost" onClick={() => { setAccessFor(s); setAccessPerms(s.permissions); setAccessReason(''); }}>Change access</button>
                        <button className="btn btn-sm btn-danger" disabled={busy === `rm${s.id}`} onClick={() => removeStaff(s)}>Remove</button>
                      </div>
                    )}</td>
                  </tr>
                ))}
              </tbody></table></div>
            )}

            {tab === 'managers' && (
              <div className="table-wrap"><table><thead><tr><th>Manager</th><th>Verification</th><th>Hostels</th><th>Payment account</th><th>Status</th><th>Registered</th></tr></thead><tbody>
                {data.managers.map((m: any) => (
                  <tr key={m.id}>
                    <td><strong>{m.full_name}</strong><div className="muted small">{m.phone}{m.email ? ` · ${m.email}` : ''}</div></td>
                    <td className="small">{m.last_verified_at ? <Badge tone="green">Verified {fmtDate(m.last_verified_at)}</Badge> : <Badge tone="amber">Not verified</Badge>}</td>
                    <td>{m.hostel_count}</td>
                    <td>{m.payment_account_masked ? <span><Badge tone={m.payment_account_status === 'verified' ? 'green' : 'amber'}>{m.payment_account_status}</Badge> <span className="mono small">{m.payment_account_masked}</span></span> : <span className="muted small">none</span>}</td>
                    <td><Badge tone={m.status === 'active' ? 'green' : m.status === 'suspended' ? 'red' : 'amber'}>{m.status}</Badge></td>
                    <td className="small">{fmtDate(m.created_at)}</td>
                  </tr>
                ))}
              </tbody></table></div>
            )}
          </div>
        </div>

        <div className="notice notice-navy" style={{ marginTop: 16 }}>
          <span>Only the chief administrator adds or removes staff. Sign-in uses a hardware key or passkey. ID images and ID numbers are never shown in these lists and stay with authorised verification personnel.</span>
        </div>

        {showAdd && (
          <Modal title="Add staff" onClose={() => setShowAdd(false)}>
            <form onSubmit={addStaff}>
              <div className="field"><label htmlFor="ns-name">Full name</label><input id="ns-name" className="input" value={newStaff.full_name} onChange={e => setNewStaff(s => ({ ...s, full_name: e.target.value }))} required /></div>
              <div className="grid grid-2">
                <div className="field"><label htmlFor="ns-phone">Phone</label><input id="ns-phone" className="input" value={newStaff.phone} onChange={e => setNewStaff(s => ({ ...s, phone: e.target.value }))} required /></div>
                <div className="field"><label htmlFor="ns-email">Email</label><input id="ns-email" className="input" type="email" value={newStaff.email} onChange={e => setNewStaff(s => ({ ...s, email: e.target.value }))} /></div>
              </div>
              <div className="grid grid-2">
                <div className="field"><label htmlFor="ns-role">Role</label><select id="ns-role" className="input" value={newStaff.role} onChange={e => setNewStaff(s => ({ ...s, role: e.target.value }))}><option value="verification_officer">Verification officer</option><option value="admin">Administrator</option></select></div>
                <div className="field"><label htmlFor="ns-pass">Temporary password</label><input id="ns-pass" className="input" type="text" value={newStaff.temporary_password} onChange={e => setNewStaff(s => ({ ...s, temporary_password: e.target.value }))} required minLength={8} /></div>
              </div>
              <div className="field"><label>Features this person may use</label>
                <div className="row">
                  {data.permission_catalogue.map((p: string[]) => (
                    <button key={p[0]} type="button" className={`chip${newStaff.permissions.includes(p[0]) ? ' active' : ''}`} title={p[2]} onClick={() => setNewStaff(s => ({ ...s, permissions: s.permissions.includes(p[0]) ? s.permissions.filter(x => x !== p[0]) : [...s.permissions, p[0]] }))}>{p[1]}</button>
                  ))}
                </div>
              </div>
              <div className="field"><label htmlFor="ns-reason">Reason</label><input id="ns-reason" className="input" value={newStaff.reason} onChange={e => setNewStaff(s => ({ ...s, reason: e.target.value }))} /></div>
              <div className="row"><button type="button" className="btn btn-ghost" onClick={() => setShowAdd(false)}>Cancel</button><button className="btn btn-gold" disabled={busy === 'add'}>{busy === 'add' ? 'Adding…' : 'Add staff'}</button></div>
            </form>
          </Modal>
        )}

        {accessFor && (
          <Modal title={`Change access: ${accessFor.full_name}`} onClose={() => setAccessFor(null)}>
            <div className="field"><label>Features</label>
              <div className="row">
                {data.permission_catalogue.map((p: string[]) => (
                  <button key={p[0]} type="button" className={`chip${accessPerms.includes(p[0]) ? ' active' : ''}`} title={p[2]} onClick={() => setAccessPerms(prev => prev.includes(p[0]) ? prev.filter(x => x !== p[0]) : [...prev, p[0]])}>{p[1]}</button>
                ))}
              </div>
            </div>
            <div className="field"><label htmlFor="acc-reason">Reason (required)</label><textarea id="acc-reason" className="input" value={accessReason} onChange={e => setAccessReason(e.target.value)} /></div>
            <div className="row"><button className="btn btn-ghost" onClick={() => setAccessFor(null)}>Cancel</button><button className="btn btn-gold" disabled={busy === 'access' || accessReason.trim().length < 3} onClick={changeAccess}>{busy === 'access' ? 'Applying…' : 'Apply now'}</button></div>
          </Modal>
        )}
      </div>
    </div>
  );
}

export function ChiefSecurity() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  useEffect(() => { if (!user) navigate('/login?next=/chief'); else api('/api/chief/staff').then(setData).catch(() => {}); /* eslint-disable-next-line */ }, [user, navigate]);
  if (!data) return <div className="page"><div className="container"><Spinner /></div></div>;
  return (
    <div className="page">
      <div className="container">
        <div className="row-between" style={{ marginBottom: 14 }}><h1 style={{ margin: 0 }}>Security</h1><Link to="/chief" className="btn btn-sm btn-ghost">← Chief dashboard</Link></div>
        <div className="card">
          <div className="section-title">Security alerts</div>
          {data.security_alerts.length === 0 ? <p className="muted small">No security alerts.</p> : <div className="table-wrap"><table><thead><tr><th>When</th><th>Action</th><th>Summary</th></tr></thead><tbody>
            {data.security_alerts.map((a: any) => <tr key={a.id}><td className="small">{fmtDateTime(a.created_at)}</td><td className="mono small">{a.action}</td><td className="small">{a.summary}</td></tr>)}
          </tbody></table></div>}
        </div>
        <div className="card" style={{ marginTop: 16 }}>
          <div className="section-title">Break-glass account</div>
          <p className="muted small">A sealed break-glass chief-administrator account exists for recovery. It is disabled by default; any use of it triggers an alert and an audit entry above.</p>
        </div>
      </div>
    </div>
  );
}

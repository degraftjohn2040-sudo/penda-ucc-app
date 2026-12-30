import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Alert, DirectPaymentNotice, Logo } from '../components';

export function Login() {
  const { loginWith } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next') || '/';
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const r = await api('/api/auth/login', { body: { identifier, password }, auth: false });
      loginWith(r.token, r.user);
      if (next && next !== '/') navigate(next);
      else if (r.user.role === 'manager') navigate('/manager');
      else if (r.user.role === 'chief_admin') navigate('/chief');
      else if (['admin', 'verification_officer'].includes(r.user.role)) navigate('/admin');
      else navigate('/student/bookings');
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 460 }}>
        <div style={{ display: 'grid', placeItems: 'center', margin: '18px 0 14px' }}><Logo /></div>
        <div className="card">
          <h2>Sign in</h2>
          <p className="muted small">Welcome back to PENDA.</p>
          {error && <Alert tone="error">{error}</Alert>}
          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="identifier">Phone number or email</label>
              <input id="identifier" className="input" autoComplete="username" value={identifier} onChange={e => setIdentifier(e.target.value)} required placeholder="e.g. 024 000 0020" />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
              <Link to="/forgot-password" className="small">Forgot your password?</Link>
            </div>
            <button className="btn btn-gold btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </form>
          <p className="small" style={{ marginTop: 14, textAlign: 'center' }}>New to PENDA? <Link to="/register">Create an account</Link></p>
        </div>
        <div style={{ marginTop: 14 }}><DirectPaymentNotice compact /></div>
      </div>
    </div>
  );
}

export function Register() {
  const { loginWith } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [role, setRole] = useState<'student' | 'manager'>(params.get('role') === 'manager' ? 'manager' : 'student');
  const [form, setForm] = useState({ full_name: '', phone: '', email: '', password: '', student_index: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const r = await api('/api/auth/register', { body: { role, full_name: form.full_name, phone: form.phone, email: form.email || undefined, password: form.password, student_index: form.student_index || undefined }, auth: false });
      loginWith(r.token, r.user);
      navigate(role === 'manager' ? '/manager' : '/student/bookings');
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 520 }}>
        <div style={{ display: 'grid', placeItems: 'center', margin: '18px 0 14px' }}><Logo /></div>
        <div className="card">
          <h2>Create your PENDA account</h2>
          <p className="muted small">Students browse free and book hostels. Hostel managers list and manage properties.</p>
          {error && <Alert tone="error">{error}</Alert>}
          <div className="row" style={{ marginBottom: 14 }}>
            <button type="button" className={`chip${role === 'student' ? ' active' : ''}`} onClick={() => setRole('student')}>I am a student</button>
            <button type="button" className={`chip${role === 'manager' ? ' active' : ''}`} onClick={() => setRole('manager')}>I manage a hostel</button>
          </div>
          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="fullName">Full name</label>
              <input id="fullName" className="input" value={form.full_name} onChange={e => set('full_name', e.target.value)} required minLength={2} />
            </div>
            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="phone">Phone number</label>
                <input id="phone" className="input" inputMode="tel" placeholder="024 123 4567" value={form.phone} onChange={e => set('phone', e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="email">Email (optional)</label>
                <input id="email" className="input" type="email" value={form.email} onChange={e => set('email', e.target.value)} />
              </div>
            </div>
            {role === 'student' && (
              <div className="field">
                <label htmlFor="index">Student index number (optional)</label>
                <input id="index" className="input" placeholder="e.g. UCC/CS/2023/1042" value={form.student_index} onChange={e => set('student_index', e.target.value)} />
                <span className="hint">Student status is verified by document/manual review. PENDA does not claim official UCC verification.</span>
              </div>
            )}
            <div className="field">
              <label htmlFor="password">Password</label>
              <input id="password" className="input" type="password" value={form.password} onChange={e => set('password', e.target.value)} required minLength={8} />
              <span className="hint">At least 8 characters.</span>
            </div>
            <button className="btn btn-gold btn-block" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
          </form>
          <p className="small" style={{ marginTop: 14, textAlign: 'center' }}>Already have an account? <Link to="/login">Sign in</Link></p>
        </div>
      </div>
    </div>
  );
}

export function ForgotPassword() {
  const [identifier, setIdentifier] = useState('');
  const [sent, setSent] = useState<any>(null);
  const [error, setError] = useState('');
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [done, setDone] = useState(false);

  const request = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    try { const r = await api('/api/auth/password/forgot', { body: { identifier }, auth: false }); setSent(r); }
    catch (err: any) { setError(err.message); }
  };
  const reset = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    try { await api('/api/auth/password/reset', { body: { token, new_password: newPassword }, auth: false }); setDone(true); }
    catch (err: any) { setError(err.message); }
  };

  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 460 }}>
        <div className="card">
          <h2>Reset your password</h2>
          {error && <Alert tone="error">{error}</Alert>}
          {done ? (
            <>
              <Alert tone="success">Your password has been changed. You can now sign in.</Alert>
              <Link to="/login" className="btn btn-gold btn-block">Go to sign in</Link>
            </>
          ) : !sent ? (
            <form onSubmit={request}>
              <div className="field">
                <label htmlFor="forgot-id">Phone number or email</label>
                <input id="forgot-id" className="input" value={identifier} onChange={e => setIdentifier(e.target.value)} required />
              </div>
              <button className="btn btn-gold btn-block">Send reset code</button>
            </form>
          ) : (
            <>
              <Alert tone="info">{sent.message}</Alert>
              <form onSubmit={reset}>
                <div className="field">
                  <label htmlFor="reset-token">Reset token</label>
                  <input id="reset-token" className="input" value={token} onChange={e => setToken(e.target.value)} required placeholder={sent.reset_token ? 'Paste the token below' : 'Enter the code you received'} />
                  {sent.reset_token && <span className="hint">Development mode token: <span className="mono">{sent.reset_token}</span></span>}
                </div>
                <div className="field">
                  <label htmlFor="new-password">New password</label>
                  <input id="new-password" className="input" type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} required minLength={8} />
                </div>
                <button className="btn btn-gold btn-block">Set new password</button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

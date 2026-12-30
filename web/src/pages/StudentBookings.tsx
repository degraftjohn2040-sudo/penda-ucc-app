import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtMoney, fmtDate, fmtDateTime, countdown } from '../api';
import { useAuth } from '../auth';
import { Alert, AntiImpersonationNotice, Badge, DirectPaymentNotice, Empty, ErrorState, StatusBadge, Spinner } from '../components';

export function StudentBookings() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [bookings, setBookings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true); setError('');
    try { const r = await api('/api/bookings/mine'); setBookings(r.bookings); }
    catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (!user) navigate('/login?next=/student/bookings'); else load(); }, [user, navigate]);

  if (!user) return null;
  return (
    <div className="page">
      <div className="container">
        <h1>My bookings & reservations</h1>
        <p className="muted">Track every request, the payment countdown, and your check-in code. PENDA never collects accommodation money.</p>
        {error && <ErrorState error={error} retry={load} />}
        {loading ? <Spinner /> : bookings.length === 0 ? (
          <Empty title="No bookings yet" body="Find a hostel you like, unlock it, then choose a bed to book or reserve." action={<Link to="/" className="btn btn-gold">Find a hostel</Link>} />
        ) : (
          <div className="grid grid-auto">
            {bookings.map(b => (
              <Link key={b.id} to={`/student/bookings/${b.id}`} className="card card-hover" style={{ display: 'block' }}>
                <div className="row-between">
                  <strong>{b.hostel_name}</strong>
                  <StatusBadge status={b.status} />
                </div>
                <div className="muted small" style={{ marginTop: 4 }}>{b.community} · Room {b.room_label} · {b.bed_code} ({b.bed_type.replace('_', ' ')})</div>
                <div className="row" style={{ marginTop: 8 }}>
                  <Badge tone={b.booking_type === 'reservation' ? 'navy' : 'gold'}>{b.booking_type === 'reservation' ? 'Reservation' : 'Booking'}</Badge>
                  {b.is_renewal ? <Badge tone="navy">Renewal</Badge> : null}
                  {b.occupant_is_self ? null : <Badge tone="grey">For {b.occupant_name}</Badge>}
                </div>
                <div className="row-between" style={{ marginTop: 10 }}>
                  <span className="listing-price">{fmtMoney(b.price_amount)}</span>
                  {['Pending Booking', 'Pending Reservation'].includes(b.status) && b.hold_expires_at && (
                    <span className="badge badge-amber">⏳ {countdown(b.hold_expires_at)}</span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function BookingDetail() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [booking, setBooking] = useState<any>(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState('');
  const [showReceipt, setShowReceipt] = useState(false);
  const [receipt, setReceipt] = useState({ amount_paid: '', note: '' });
  const [showDispute, setShowDispute] = useState(false);
  const [dispute, setDispute] = useState({ category: 'other', description: '' });
  const isNew = params.get('new') === '1';

  const load = async () => {
    try { setBooking(await api(`/api/bookings/${id}`)); }
    catch (e: any) { setError(e.message); }
  };
  useEffect(() => { if (!user) navigate('/login'); else load(); /* eslint-disable-next-line */ }, [id, user]);

  const act = async (path: string, body?: unknown, label = '') => {
    setBusy(label); setActionError('');
    try { await api(path, { body }); await load(); }
    catch (e: any) { setActionError(e.message); }
    finally { setBusy(''); }
  };

  if (error) return <div className="page"><div className="container"><ErrorState error={error} retry={load} /></div></div>;
  if (!booking) return <div className="page"><div className="container"><Spinner /></div></div>;

  const canSubmitReceipt = ['Pending Booking', 'Pending Reservation'].includes(booking.status);
  const canDispute = ['Booking Confirmed', 'Reservation Confirmed', 'Checked In', 'Completed', 'Pending Booking', 'Pending Reservation'].includes(booking.status);
  const canRenew = booking.status === 'Checked In' && !booking.is_renewal;

  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 860 }}>
        <Link to="/student/bookings" className="small">← My bookings</Link>
        {isNew && <div style={{ marginTop: 10 }}><Alert tone="success"><strong>Request placed.</strong> Your bed is held and the payment countdown has started. Pay the manager directly within the window, then mark your receipt as submitted.</Alert></div>}
        <div className="row-between" style={{ marginTop: 12 }}>
          <div>
            <h1 style={{ margin: 0 }}>{booking.hostel_name}</h1>
            <p className="muted small" style={{ margin: '4px 0 0' }}>Reference <span className="mono">{booking.reference}</span> · {booking.booking_type === 'reservation' ? 'Reservation' : 'Booking'}</p>
          </div>
          <StatusBadge status={booking.status} />
        </div>

        {actionError && <div style={{ marginTop: 12 }}><Alert tone="error">{actionError}</Alert></div>}

        {['Pending Booking', 'Pending Reservation'].includes(booking.status) && booking.hold_expires_at && (
          <div className="notice" style={{ marginTop: 14 }}>
            <span aria-hidden>⏳</span>
            <span><strong>Payment window:</strong> {countdown(booking.hold_expires_at)} — pay the manager directly before {fmtDateTime(booking.payment_deadline)}. After this the hold expires and the bed is released.</span>
          </div>
        )}

        <div className="grid grid-2" style={{ marginTop: 16 }}>
          <div className="card">
            <div className="section-title">Booking details</div>
            <dl className="kv">
              <dt>Room & bed</dt><dd>Room {booking.room_label} · {booking.bed_code} ({booking.bed_type.replace('_', ' ')})</dd>
              <dt>Occupant</dt><dd>{booking.occupant_name}{booking.occupant_is_self ? ' (you)' : ` · booked by ${user?.full_name}`}</dd>
              <dt>Rent</dt><dd>{fmtMoney(booking.price_amount)} / {(booking.price_basis || 'academic_year').replace('_', ' ')}</dd>
              <dt>Caution deposit</dt><dd>{fmtMoney(booking.deposit_amount)}</dd>
              <dt>Amount paid (manager-declared)</dt><dd>{fmtMoney(booking.amount_paid_declared)}</dd>
              <dt>Balance (manager-declared)</dt><dd>{fmtMoney(booking.balance_declared)}</dd>
              {booking.balance_deadline && (<><dt>Balance deadline</dt><dd>{fmtDate(booking.balance_deadline)}</dd></>)}
              <dt>Receipt status</dt><dd>{booking.receipt_status}</dd>
              {booking.check_in_code && (<><dt>Check-in code</dt><dd className="mono" style={{ fontSize: '1.2rem', fontWeight: 800 }}>{booking.check_in_code}</dd></>)}
            </dl>
            <p className="muted small" style={{ marginTop: 10 }}>* Amounts are declared by the manager and are not verified by PENDA.</p>
          </div>

          <div className="stack">
            <div className="card">
              <div className="section-title">Next steps</div>
              {canSubmitReceipt && (
                <button className="btn btn-gold btn-block" style={{ marginBottom: 8 }} onClick={() => setShowReceipt(true)}>I have paid the manager — submit receipt</button>
              )}
              {booking.status === 'Receipt Submitted' && <Alert tone="info">Receipt submitted. The manager will check their own account and confirm your booking.</Alert>}
              {['Booking Confirmed', 'Reservation Confirmed'].includes(booking.status) && (
                <Alert tone="success">Confirmed by the manager. Show your booking reference at check-in. This is a manager declaration, not a PENDA verification of payment.</Alert>
              )}
              {booking.status === 'Checked In' && (
                <Alert tone="success">You are checked in. Your live check-in code is <strong>{booking.check_in_code}</strong>. Need a place next year? Renew the same bed below.</Alert>
              )}
              {canRenew && <button className="btn btn-block" style={{ marginTop: 8 }} disabled={busy === 'renew'} onClick={() => act(`/api/bookings/${id}/renew`, {}, 'renew')}>{busy === 'renew' ? 'Reserving…' : 'Reserve this bed for next academic year'}</button>}
              {canDispute && <button className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={() => setShowDispute(true)}>Open a dispute</button>}
              <p className="muted small" style={{ marginTop: 10 }}>Only bookings confirmed inside PENDA receive a check-in code, the renewal right and access to the dispute process.</p>
            </div>
            <div className="card">
              <div className="section-title">Payment reminder</div>
              <DirectPaymentNotice compact />
              <div style={{ marginTop: 8 }}><AntiImpersonationNotice /></div>
            </div>
          </div>
        </div>

        <div className="card" style={{ marginTop: 16 }}>
          <div className="section-title">History</div>
          <div className="stack">
            {(booking.events || []).map((e: any) => (
              <div key={e.id} className="row-between" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 6 }}>
                <span><strong>{e.to_status || e.action}</strong> <span className="muted small">— {e.action.replace(/_/g, ' ')}{e.note ? ` · ${e.note}` : ''}</span></span>
                <span className="muted small">{fmtDateTime(e.created_at)}</span>
              </div>
            ))}
          </div>
        </div>

        {showReceipt && (
          <div className="modal-backdrop" onClick={() => setShowReceipt(false)}>
            <div className="modal" onClick={e => e.stopPropagation()}>
              <h2>Submit receipt</h2>
              <p className="muted small">Tell the manager you have paid them directly. PENDA does not verify or hold this payment.</p>
              <div className="field"><label htmlFor="rc-amt">Amount you paid to the manager (GH¢)</label><input id="rc-amt" className="input" type="number" min={0} value={receipt.amount_paid} onChange={e => setReceipt(r => ({ ...r, amount_paid: e.target.value }))} /></div>
              <div className="field"><label htmlFor="rc-note">Note or transaction reference</label><textarea id="rc-note" className="input" value={receipt.note} onChange={e => setReceipt(r => ({ ...r, note: e.target.value }))} placeholder="e.g. MoMo ref 1234567890" /></div>
              <div className="row">
                <button className="btn btn-ghost" onClick={() => setShowReceipt(false)}>Cancel</button>
                <button className="btn btn-gold" disabled={busy === 'receipt'} onClick={async () => { await act(`/api/bookings/${id}/receipt`, { amount_paid: Number(receipt.amount_paid || 0), note: receipt.note }, 'receipt'); setShowReceipt(false); }}>{busy === 'receipt' ? 'Submitting…' : 'Submit receipt'}</button>
              </div>
            </div>
          </div>
        )}
        {showDispute && (
          <div className="modal-backdrop" onClick={() => setShowDispute(false)}>
            <div className="modal" onClick={e => e.stopPropagation()}>
              <h2>Open a dispute</h2>
              <div className="field"><label htmlFor="dp-cat">Category</label>
                <select id="dp-cat" className="input" value={dispute.category} onChange={e => setDispute(d => ({ ...d, category: e.target.value }))}>
                  <option value="payment">Payment issue</option><option value="bed">Bed not as described</option><option value="manager">Manager conduct</option><option value="other">Other</option>
                </select>
              </div>
              <div className="field"><label htmlFor="dp-desc">Describe what happened</label><textarea id="dp-desc" className="input" value={dispute.description} onChange={e => setDispute(d => ({ ...d, description: e.target.value }))} placeholder="Give as much detail as you can" /></div>
              <div className="row">
                <button className="btn btn-ghost" onClick={() => setShowDispute(false)}>Cancel</button>
                <button className="btn btn-danger" disabled={dispute.description.trim().length < 10 || busy === 'dispute'} onClick={async () => { await act(`/api/bookings/${id}/dispute`, dispute, 'dispute'); setShowDispute(false); }}>{busy === 'dispute' ? 'Sending…' : 'Open dispute'}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

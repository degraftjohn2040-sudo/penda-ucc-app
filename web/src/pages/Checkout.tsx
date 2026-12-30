import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtMoney } from '../api';
import { useAuth } from '../auth';
import { Alert, AntiImpersonationNotice, DirectPaymentNotice, ErrorState, Spinner } from '../components';

export default function Checkout() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, config } = useAuth();
  const hostelId = Number(id);
  const bedId = Number(params.get('bed'));
  const type = (params.get('type') === 'reservation' ? 'reservation' : 'booking') as 'booking' | 'reservation';

  const [listing, setListing] = useState<any>(null);
  const [error, setError] = useState('');
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [isSelf, setIsSelf] = useState(true);
  const [occupant, setOccupant] = useState({ name: user?.full_name || '', phone: user?.phone || '', email: user?.email || '', index: '', relation: '', is_minor: false });
  const [agree, setAgree] = useState(false);

  useEffect(() => {
    if (!user) { navigate('/login?next=' + encodeURIComponent(window.location.pathname + window.location.search)); return; }
    (async () => {
      try {
        // Resolve listing by id using the search endpoint to get slug, then detail
        const all = await api('/api/search?sort=recommended', { auth: false });
        const found = all.results.find((r: any) => r.id === hostelId);
        if (!found) throw new Error('Listing not found');
        const detail = await api(`/api/listings/${found.slug}`);
        if (!detail.unlocked) { navigate(`/listings/${found.slug}`); return; }
        setListing(detail);
      } catch (e: any) { setError(e.message); }
    })();
  }, [hostelId, user, navigate]);

  const room = listing?.room_inventory?.find((r: any) => r.beds.some((b: any) => b.id === bedId));
  const bed = room?.beds.find((b: any) => b.id === bedId);

  const submit = async () => {
    setBusy(true); setSubmitError('');
    try {
      const r = await api('/api/bookings', { body: {
        hostel_id: hostelId, bed_id: bedId, booking_type: type,
        occupant: isSelf ? { is_self: true, name: user!.full_name, phone: user!.phone, email: user!.email || '', index: occupant.index } : { ...occupant, is_self: false },
        terms_accepted: true,
      } });
      navigate(`/student/bookings/${r.id}?new=1`);
    } catch (e: any) { setSubmitError(e.message); }
    finally { setBusy(false); }
  };

  if (error) return <div className="page"><div className="container"><ErrorState error={error} /></div></div>;
  if (!listing) return <div className="page"><div className="container"><Spinner /></div></div>;

  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 780 }}>
        <Link to={`/listings/${listing.slug}`} className="small">← Back to {listing.name}</Link>
        <h1 style={{ marginTop: 12 }}>{type === 'reservation' ? 'Reserve' : 'Book'} a bed</h1>
        <div className="progress-steps" aria-hidden>
          {[1, 2, 3].map(s => <span key={s} className={`step${step >= s ? ' done' : ''}`} />)}
        </div>
        <p className="muted small">Step {step} of 3</p>

        {submitError && <Alert tone="error">{submitError}</Alert>}

        {step === 1 && (
          <div className="card">
            <div className="step-label">Who is this booking for?</div>
            <div className="row" style={{ marginBottom: 14 }}>
              <button type="button" className={`chip${isSelf ? ' active' : ''}`} onClick={() => setIsSelf(true)}>Book for myself</button>
              <button type="button" className={`chip${!isSelf ? ' active' : ''}`} onClick={() => setIsSelf(false)}>Book for someone else</button>
            </div>
            {isSelf ? (
              <dl className="kv">
                <dt>Booker & occupant</dt><dd>{user!.full_name} · {user!.phone}</dd>
                <dt>Student index (optional)</dt>
                <dd><input className="input" aria-label="Student index number" value={occupant.index} onChange={e => setOccupant(o => ({ ...o, index: e.target.value }))} placeholder="e.g. UCC/CS/2023/1042" /></dd>
              </dl>
            ) : (
              <>
                <Alert tone="gold">You are booking on behalf of another person. Their details are captured as the occupant; your account is the booker/payer.</Alert>
                <div className="grid grid-2">
                  <div className="field"><label htmlFor="occ-name">Occupant full name</label><input id="occ-name" className="input" value={occupant.name} onChange={e => setOccupant(o => ({ ...o, name: e.target.value }))} required /></div>
                  <div className="field"><label htmlFor="occ-phone">Occupant phone</label><input id="occ-phone" className="input" value={occupant.phone} onChange={e => setOccupant(o => ({ ...o, phone: e.target.value }))} /></div>
                  <div className="field"><label htmlFor="occ-email">Occupant email</label><input id="occ-email" className="input" type="email" value={occupant.email} onChange={e => setOccupant(o => ({ ...o, email: e.target.value }))} /></div>
                  <div className="field"><label htmlFor="occ-index">Occupant student index</label><input id="occ-index" className="input" value={occupant.index} onChange={e => setOccupant(o => ({ ...o, index: e.target.value }))} /></div>
                  <div className="field"><label htmlFor="occ-relation">Relationship to you</label><input id="occ-relation" className="input" value={occupant.relation} onChange={e => setOccupant(o => ({ ...o, relation: e.target.value }))} placeholder="e.g. Sister, Friend" /></div>
                  <div className="field"><label htmlFor="occ-minor">Occupant is under 18?</label>
                    <select id="occ-minor" className="input" value={occupant.is_minor ? 'yes' : 'no'} onChange={e => setOccupant(o => ({ ...o, is_minor: e.target.value === 'yes' }))}><option value="no">No</option><option value="yes">Yes — guardian consent is required</option></select>
                  </div>
                </div>
                {occupant.is_minor && <Alert tone="gold">For an occupant under 18, consent from their parent or guardian is required before a booking is confirmed.</Alert>}
              </>
            )}
            <button className="btn btn-gold" style={{ marginTop: 10 }} disabled={!isSelf && occupant.name.trim().length < 2} onClick={() => setStep(2)}>Continue to booking summary</button>
          </div>
        )}

        {step === 2 && room && bed && (
          <div className="card">
            <div className="step-label">Booking summary</div>
            <dl className="kv">
              <dt>Hostel</dt><dd>{listing.name} · {listing.community}</dd>
              <dt>Room & bed</dt><dd>Room {room.room_label} · {bed.code} · {bed.bed_type.replace('_', ' ')}</dd>
              <dt>Action</dt><dd>{type === 'reservation' ? 'Reserve for next academic year' : 'Book for the coming stay'}</dd>
              <dt>Rent</dt><dd>{fmtMoney(room.price_amount)} / {room.price_basis.replace('_', ' ')}</dd>
              <dt>Caution deposit</dt><dd>{fmtMoney(room.deposit_amount)}</dd>
              <dt>Occupant</dt><dd>{isSelf ? user!.full_name : occupant.name}</dd>
              <dt>Booker</dt><dd>{user!.full_name}</dd>
            </dl>
            <hr className="divider" />
            <div className="notice" style={{ marginBottom: 10 }}>
              <span aria-hidden>⚠️</span>
              <span>
                <strong>You pay the manager directly.</strong> After you continue, this bed is held for you and a payment countdown of {config?.payment_window_hours || 48} hours starts.
                Pay the rent and deposit directly to the manager’s verified account shown on the listing — PENDA does not collect or verify accommodation payments.
              </span>
            </div>
            <div className="row">
              <button className="btn btn-ghost" onClick={() => setStep(1)}>Back</button>
              <button className="btn btn-gold" onClick={() => setStep(3)}>Continue to terms</button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="card">
            <div className="step-label">Terms & confirmation</div>
            <ul className="small" style={{ paddingLeft: 18 }}>
              <li>PENDA is a discovery and booking-facilitation platform. It does not collect, hold, transfer, refund or guarantee accommodation rent or deposits.</li>
              <li>You are responsible for paying the manager directly and confirming your own bank or Mobile Money records before relying on any claim of payment.</li>
              <li>A manager’s confirmation of payment is a manager declaration, not a PENDA verification of money received.</li>
              <li>The bed is held only for the displayed payment window. After it elapses the hold expires and the bed may be booked by another student.</li>
              <li>Only bookings confirmed inside PENDA receive a live check-in code, the arrival plan, the renewal right and access to PENDA’s dispute process.</li>
              <li>PENDA does not send payment account details by SMS, WhatsApp, call or email — account details are valid only inside the app.</li>
            </ul>
            <div style={{ marginBottom: 12 }}><DirectPaymentNotice compact /></div>
            <div style={{ marginBottom: 12 }}><AntiImpersonationNotice /></div>
            <label className="row" style={{ alignItems: 'flex-start', gap: 8 }}>
              <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} style={{ marginTop: 3 }} />
              <span className="small">I have read and accept the booking terms (version {config?.terms_version || '1.0'}), and I understand that I pay the manager directly outside PENDA.</span>
            </label>
            <div className="row" style={{ marginTop: 14 }}>
              <button className="btn btn-ghost" onClick={() => setStep(2)}>Back</button>
              <button className="btn btn-gold" disabled={!agree || busy} onClick={submit}>{busy ? 'Placing…' : (type === 'reservation' ? 'Place reservation' : 'Place booking')}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

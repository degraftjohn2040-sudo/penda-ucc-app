import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtMoney } from '../api';
import { useAuth } from '../auth';
import { Alert, AntiImpersonationNotice, Badge, DirectPaymentNotice, ErrorState, Spinner } from '../components';

interface Bed { id: number; code: string; label: string; bed_type: string; status: string }
interface RoomInv { room_id: number; room_label: string; floor: string; room_type_id: number; room_type: string; capacity_per_room: number; price_amount: number; price_basis: string; deposit_amount: number; utilities_note: string; beds: Bed[] }

const BED_TYPE_LABEL: Record<string, string> = { top_bunk: 'Top bunk', bottom_bunk: 'Bottom bunk', single: 'Single bed', bed: 'Bed' };

export default function ListingDetail() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [listing, setListing] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedBed, setSelectedBed] = useState<Bed | null>(null);
  const [selectedRoom, setSelectedRoom] = useState<RoomInv | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState('');

  const load = async () => {
    setLoading(true); setError('');
    try { setListing(await api(`/api/listings/${slug}`)); }
    catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [slug]);

  const availability = listing?.availability;
  const totalAvailable = useMemo(
    () => (listing?.room_inventory || []).flatMap((r: RoomInv) => r.beds).filter((b: Bed) => b.status === 'available').length,
    [listing]);

  const handleUnlock = async () => {
    if (!user) { navigate(`/login?next=/listings/${slug}`); return; }
    setUnlocking(true); setUnlockError('');
    try {
      const r = await api('/api/unlock/start', { body: { hostel_id: listing.id } });
      if (r.authorization_url && !r.unlocked) { window.location.href = r.authorization_url; return; }
      await load();
    } catch (e: any) { setUnlockError(e.message); }
    finally { setUnlocking(false); }
  };

  const chooseBed = (room: RoomInv, bed: Bed) => { setSelectedRoom(room); setSelectedBed(bed); };

  const proceed = (type: 'booking' | 'reservation') => {
    if (!selectedBed || !selectedRoom) return;
    if (!user) { navigate(`/login?next=/listings/${slug}`); return; }
    navigate(`/checkout/${listing.id}?bed=${selectedBed.id}&type=${type}`);
  };

  if (loading) return <div className="page"><div className="container"><Spinner /></div></div>;
  if (error || !listing) return <div className="page"><div className="container"><ErrorState error={error || 'Listing not found'} retry={load} /></div></div>;

  return (
    <div className="page">
      <div className="container">
        <Link to="/" className="small">← Back to search</Link>
        <div className="row-between" style={{ marginTop: 12, alignItems: 'flex-start' }}>
          <div>
            <div className="row">
              <h1 style={{ margin: 0 }}>{listing.name}</h1>
              <Badge tone={listing.verification_status === 'verified' ? 'green' : 'amber'}>
                {listing.verification_status === 'verified' ? '✓ Verified listing' : 'Pending verification'}
              </Badge>
              <Badge tone="navy">{listing.accommodation_type === 'homestel' ? 'Homestel' : 'Standard Hostel'}</Badge>
            </div>
            <p className="muted" style={{ margin: '6px 0 0' }}>
              {listing.community}{listing.distance_km != null && ` · ${listing.distance_km} km from ${'campus'} (~${listing.walking_minutes} min walk)`}
            </p>
          </div>
          <div className="row">
            <Badge tone={availability?.availableBeds > 0 ? 'green' : 'red'}>{availability?.label}</Badge>
            <button className="btn btn-sm btn-ghost" onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/listings/${listing.slug}`); }}>Copy verified link</button>
          </div>
        </div>

        <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1.55fr) minmax(0, 1fr)', marginTop: 18, alignItems: 'start' }}>
          <div className="stack">
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div className="listing-media" style={{ aspectRatio: '16 / 8' }}>
                {listing.photos?.[0] ? <img src={`/uploads/${listing.photos[0].filename}`} alt={`${listing.name}`} /> : <span className="placeholder" aria-hidden>🏠</span>}
              </div>
              {listing.photos?.length > 1 && (
                <div className="row" style={{ padding: 10 }}>
                  {listing.photos.slice(1, 5).map((p: any) => (
                    <img key={p.id} src={`/uploads/${p.filename}`} alt="" style={{ width: 80, height: 56, objectFit: 'cover', borderRadius: 8 }} />
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <h2>About this hostel</h2>
              <p>{listing.description}</p>
              <hr className="divider" />
              <h3>Facilities</h3>
              <div className="facility-list">
                {(listing.facilities || []).map((f: string) => <span key={f} className="facility-tag">{f}</span>)}
              </div>
              {listing.rules && (<><hr className="divider" /><h3>House rules</h3><p style={{ margin: 0 }}>{listing.rules}</p></>)}
              {listing.safety_checklist && Object.keys(listing.safety_checklist).length > 0 && (
                <>
                  <hr className="divider" />
                  <h3>Safety checklist <span className="muted small" style={{ fontWeight: 500 }}>(declared by manager)</span></h3>
                  <div className="row">
                    {Object.entries(listing.safety_checklist).map(([k, v]) => (
                      <span key={k} className={`chip chip-plain${v ? '' : ' muted'}`}>{v ? '✓' : '✗'} {k.replace(/_/g, ' ')}</span>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Room + bed inventory */}
            <div className="card">
              <h2>Rooms & beds</h2>
              <p className="muted small">Choose a specific bed. Bunks are labelled top or bottom so you know exactly where you will sleep.</p>
              {(listing.room_inventory || []).length === 0 && <p className="muted">No rooms have been added yet.</p>}
              <div className="stack">
                {(listing.room_inventory || []).map((room: RoomInv) => (
                  <div key={room.room_id} style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 13 }}>
                    <div className="row-between">
                      <div>
                        <strong>Room {room.room_label}</strong> <span className="muted">· {room.room_type}{room.floor ? ` · ${room.floor}` : ''}</span>
                      </div>
                      <div>
                        <strong className="listing-price">{fmtMoney(room.price_amount)}</strong>{' '}
                        <span className="muted small">/ {room.price_basis.replace('_', ' ')}</span>
                      </div>
                    </div>
                    <div className="muted small" style={{ margin: '4px 0 8px' }}>
                      Capacity {room.capacity_per_room} per room{room.deposit_amount ? ` · Caution deposit ${fmtMoney(room.deposit_amount)}` : ''}{room.utilities_note ? ` · ${room.utilities_note}` : ''}
                    </div>
                    <div className="bed-grid">
                      {room.beds.map(bed => {
                        const unavailable = bed.status !== 'available';
                        const selected = selectedBed?.id === bed.id;
                        return (
                          <button
                            key={bed.id}
                            className={`bed-tile${selected ? ' selected' : ''}`}
                            disabled={unavailable}
                            onClick={() => chooseBed(room, bed)}
                            aria-pressed={selected}
                            aria-label={`${BED_TYPE_LABEL[bed.bed_type] || bed.bed_type}, room ${room.room_label}, ${unavailable ? `unavailable: ${bed.status}` : 'available'}`}
                          >
                            <div className="bed-code">{bed.code}</div>
                            <div className="bed-type">{BED_TYPE_LABEL[bed.bed_type] || bed.bed_type}</div>
                            <div className={`small ${unavailable ? 'muted' : ''}`} style={{ fontWeight: 700, color: unavailable ? undefined : 'var(--green-600)' }}>
                              {unavailable ? (bed.status === 'offline' ? 'Offline' : bed.status === 'held' ? 'On hold' : bed.status === 'reserved' ? 'Reserved' : 'Taken') : 'Available'}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {listing.reviews?.length > 0 && (
              <div className="card">
                <h2>Student reviews</h2>
                <p className="muted small">{listing.review_summary?.average} ★ from {listing.review_summary?.count} review{listing.review_summary?.count === 1 ? '' : 's'}</p>
                <div className="stack">
                  {listing.reviews.map((r: any) => (
                    <div key={r.id} style={{ borderBottom: '1px solid var(--line)', paddingBottom: 10 }}>
                      <div className="row-between"><strong>{r.title || 'Review'}</strong><span aria-label={`${r.rating} out of 5`}>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</span></div>
                      <p style={{ margin: '4px 0' }}>{r.body}</p>
                      <span className="muted small">{r.student_name}</span>
                      {r.manager_reply && <div className="notice notice-navy" style={{ marginTop: 8 }}><span><strong>Manager reply:</strong> {r.manager_reply}</span></div>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right column */}
          <div className="stack" style={{ position: 'sticky', top: 78 }}>
            <div className="card">
              <h3>Price</h3>
              <p className="listing-price" style={{ fontSize: '1.5rem', margin: 0 }}>
                {listing.price_from != null ? fmtMoney(listing.price_from) : '—'}{' '}
                <small style={{ fontWeight: 600 }}>/ {listing.price_basis?.replace('_', ' ') || 'stay'}</small>
              </p>
              <p className="muted small">Price set by the manager. PENDA does not collect rent or deposits.</p>
              <hr className="divider" />

              {listing.unlocked ? (
                <>
                  <div className="alert alert-success" role="status">✓ Unlocked until {new Date(listing.unlock.expires_at).toLocaleDateString()}</div>
                  <h3>Exact location</h3>
                  <p className="small" style={{ marginBottom: 6 }}>{listing.exact_location.address}{listing.exact_location.digital_address ? ` · ${listing.exact_location.digital_address}` : ''}</p>
                  {listing.exact_location.latitude && (
                    <iframe
                      className="map-frame" style={{ height: 200, marginBottom: 10 }}
                      title="Exact location map"
                      src={`https://www.openstreetmap.org/export/embed.html?bbox=${listing.exact_location.longitude - 0.004}%2C${listing.exact_location.latitude - 0.003}%2C${listing.exact_location.longitude + 0.004}%2C${listing.exact_location.latitude + 0.003}&layer=mapnik&marker=${listing.exact_location.latitude}%2C${listing.exact_location.longitude}`}
                    />
                  )}
                  <h3>Verified manager contact</h3>
                  <dl className="kv">
                    <dt>Manager</dt><dd>{listing.manager.name}</dd>
                    <dt>Phone</dt><dd><a href={`tel:${listing.manager.phone}`}>{listing.manager.phone}</a></dd>
                    {listing.manager.email && (<><dt>Email</dt><dd>{listing.manager.email}</dd></>)}
                    {listing.manager.caretaker_phone && (<><dt>Caretaker</dt><dd>{listing.manager.caretaker_name} · {listing.manager.caretaker_phone}</dd></>)}
                  </dl>
                  <hr className="divider" />
                  <h3>Verified payment account</h3>
                  {listing.payment_account ? (
                    <>
                      <dl className="kv">
                        <dt>{listing.payment_account.provider_type === 'momo' ? 'Mobile Money' : 'Bank'}</dt>
                        <dd>{listing.payment_account.bank_name || 'Mobile Money'}</dd>
                        <dt>Account name</dt><dd>{listing.payment_account.account_name}</dd>
                        <dt>Account number</dt><dd className="mono">{listing.payment_account.account_number}</dd>
                      </dl>
                      <div style={{ marginTop: 10 }}><DirectPaymentNotice compact /></div>
                      <div style={{ marginTop: 8 }}><AntiImpersonationNotice /></div>
                    </>
                  ) : (
                    <Alert tone="gold">The manager has not yet verified a payment account. Do not send money to any account not shown inside PENDA.</Alert>
                  )}
                </>
              ) : (
                <>
                  <p className="small" style={{ marginBottom: 8 }}>
                    <strong>Unlock this listing</strong> to see the exact location, verified manager contact and verified payment account.
                  </p>
                  <ul className="small" style={{ paddingLeft: 18, margin: '0 0 12px' }}>
                    {listing.unlock.service_fee.unlocks.map((u: string) => <li key={u}>{u}</li>)}
                  </ul>
                  <div className="row-between" style={{ background: 'var(--navy-50)', borderRadius: 11, padding: '10px 12px', marginBottom: 10 }}>
                    <span><strong>Service fee</strong><br /><span className="muted small">one-off, PENDA’s own fee</span></span>
                    <strong style={{ fontSize: '1.25rem' }}>{fmtMoney(listing.unlock.service_fee.amount, listing.unlock.service_fee.currency)}</strong>
                  </div>
                  <p className="muted small">Access for {listing.unlock.service_fee.access_days} days. This fee does <strong>not</strong> include rent or deposit — you still pay the manager directly.</p>
                  {unlockError && <Alert tone="error">{unlockError}</Alert>}
                  <button className="btn btn-gold btn-block" onClick={handleUnlock} disabled={unlocking}>
                    {unlocking ? 'Opening payment…' : (user ? `Pay service fee & unlock` : 'Sign in to unlock')}
                  </button>
                  {!user && <p className="muted small" style={{ marginTop: 8, textAlign: 'center' }}>You must be signed in to book. Visitors may browse and search for free.</p>}
                </>
              )}
            </div>

            {/* Reserve / Book panel */}
            <div className="card">
              <h3>{selectedBed ? 'Reserve or Book this bed' : 'Select a bed'}</h3>
              {selectedBed && selectedRoom ? (
                <>
                  <div className="alert alert-info" style={{ marginBottom: 10 }}>
                    <strong>{selectedBed.code}</strong> · {BED_TYPE_LABEL[selectedBed.bed_type] || selectedBed.bed_type} · Room {selectedRoom.room_label} · {fmtMoney(selectedRoom.price_amount)} / {selectedRoom.price_basis.replace('_', ' ')}
                  </div>
                  <p className="small"><strong>Book</strong> — you are ready to pay and move in for the coming stay.</p>
                  <p className="small"><strong>Reserve</strong> — secure this space for the next academic year, usually with a part payment.</p>
                  {totalAvailable === 0 && <Alert tone="gold">This hostel is currently fully booked. Join the waitlist from the manager or check back soon.</Alert>}
                  <div className="stack" style={{ marginTop: 8 }}>
                    <button className="btn btn-gold btn-block" onClick={() => proceed('booking')}>Book this bed</button>
                    <button className="btn btn-ghost btn-block" onClick={() => proceed('reservation')}>Reserve for next year</button>
                  </div>
                  <p className="muted small" style={{ marginTop: 10 }}>
                    Choosing a bed holds it for you and starts a payment countdown. You pay the manager directly within that window.
                  </p>
                </>
              ) : (
                <p className="muted" style={{ margin: 0 }}>Choose an available bed above. Only a signed-in student who has unlocked the listing can reserve or book.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

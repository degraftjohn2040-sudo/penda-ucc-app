import React, { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtMoney, fmtDate, fmtDateTime, countdown } from '../api';
import { useAuth } from '../auth';
import { Alert, Badge, DirectPaymentNotice, Empty, ErrorState, Modal, PageHeader, PortalNav, Spinner, StatusBadge } from '../components';

const NAV = [
  { to: '/manager', label: 'Overview', icon: '📊' },
  { to: '/manager/listings', label: 'Listings', icon: '🏨' },
  { to: '/manager/bookings', label: 'Bookings register', icon: '📋' },
  { to: '/manager/payment-account', label: 'Payment account', icon: '💳' },
  { to: '/manager/verification', label: 'Verification', icon: '🪪' },
  { to: '/manager/messages', label: 'Messages', icon: '💬' },
];

function ManagerShell({ children, active }: { children: React.ReactNode; active: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  useEffect(() => { if (!user) navigate('/login?next=/manager'); }, [user, navigate]);
  if (!user) return null;
  if (user.role !== 'manager') return <div className="page"><div className="container"><Alert tone="error">This area is for hostel managers.</Alert></div></div>;
  return (
    <div className="page">
      <div className="container">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <div><h1 style={{ margin: 0 }}>Manager dashboard</h1><p className="muted small" style={{ margin: 0 }}>You only see and manage your own listings.</p></div>
          <Badge tone="navy">{user.full_name}</Badge>
        </div>
        <div className="portal"><PortalNav items={NAV} active={active} /><div>{children}</div></div>
      </div>
    </div>
  );
}

export function ManagerOverview() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const load = () => api('/api/manager/overview').then(setData).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);
  if (error) return <ManagerShell active="/manager"><ErrorState error={error} retry={load} /></ManagerShell>;
  if (!data) return <ManagerShell active="/manager"><Spinner /></ManagerShell>;
  return (
    <ManagerShell active="/manager">
      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="label">Listings live</div><div className="value">{data.listings_by_status.live || 0}</div><div className="sub">of {data.listings.length} total</div></div>
        <div className="stat"><div className="label">Beds free</div><div className="value">{data.beds_free}</div><div className="sub">{data.reserved} reserved · {data.taken} occupied</div></div>
        <div className="stat"><div className="label">Awaiting you</div><div className="value">{data.awaiting_confirmation}</div><div className="sub">new requests & receipts</div></div>
        <div className="stat"><div className="label">Balance owing*</div><div className="value">{fmtMoney(data.total_balance_recorded)}</div><div className="sub">manager-declared</div></div>
      </div>
      {data.deadlines_soon > 0 && <Alert tone="gold"><strong>{data.deadlines_soon}</strong> payment deadline{data.deadlines_soon === 1 ? '' : 's'} about to elapse. <Link to="/manager/bookings">Open the register →</Link></Alert>}
      <div className="card">
        <PageHeader title="Your listings" subtitle="Quick view of status and availability" />
        {data.listings.length === 0 ? <Empty title="No listings yet" body="Create your first hostel listing to start receiving requests." action={<Link to="/manager/listings" className="btn btn-gold">Create a listing</Link>} /> : (
          <div className="grid grid-auto">
            {data.listings.map((l: any) => (
              <Link key={l.id} to={`/manager/listings/${l.id}`} className="card card-hover card-tight" style={{ display: 'block' }}>
                <div className="row-between"><strong>{l.name}</strong><Badge tone={l.status === 'live' ? 'green' : l.status === 'paused' ? 'amber' : l.status === 'rejected' ? 'red' : 'grey'}>{l.status.replace('_', ' ')}</Badge></div>
                <div className="muted small" style={{ marginTop: 4 }}>{l.community} · {l.availableBeds}/{l.totalBeds} beds free</div>
              </Link>
            ))}
          </div>
        )}
      </div>
      <div style={{ marginTop: 14 }}><DirectPaymentNotice compact /></div>
      <p className="muted small">* Manager-declared amounts, not verified by PENDA. Before confirming a booking, check your own bank or Mobile Money account.</p>
    </ManagerShell>
  );
}

export function ManagerListings() {
  const [listings, setListings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ name: '', community: 'Kwaprow', accommodation_type: 'standard_hostel', description: '', address: '', digital_address: '', latitude: '', longitude: '', has_authority: false });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const navigate = useNavigate();

  const load = useCallback(() => { setLoading(true); api('/api/manager/listings').then(r => setListings(r.listings)).catch((e: any) => setError(e.message)).finally(() => setLoading(false)); }, []);
  useEffect(() => { load(); }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setFormError('');
    try {
      const r = await api('/api/manager/listings', { body: {
        name: form.name, community: form.community, accommodation_type: form.accommodation_type, description: form.description,
        address: form.address, digital_address: form.digital_address, has_authority: form.has_authority,
        latitude: form.latitude ? Number(form.latitude) : undefined, longitude: form.longitude ? Number(form.longitude) : undefined,
      } });
      navigate(`/manager/listings/${r.id}`);
    } catch (err: any) { setFormError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <ManagerShell active="/manager/listings">
      <div className="row-between" style={{ marginBottom: 14 }}>
        <h2 style={{ margin: 0 }}>All listings</h2>
        <button className="btn btn-gold" onClick={() => setShowNew(true)}>+ New listing</button>
      </div>
      {error && <ErrorState error={error} retry={load} />}
      {loading ? <Spinner /> : listings.length === 0 ? <Empty title="No listings yet" body="Create a listing, add rooms and beds, then submit it for review." /> : (
        <div className="stack">
          {listings.map(l => (
            <div key={l.id} className="card card-tight">
              <div className="row-between">
                <div>
                  <Link to={`/manager/listings/${l.id}`}><strong>{l.name}</strong></Link>
                  <div className="muted small">{l.community} · {l.accommodation_type === 'homestel' ? 'Homestel' : 'Standard Hostel'} · {l.availableBeds}/{l.totalBeds} beds free</div>
                </div>
                <div className="row">
                  <Badge tone={l.status === 'live' ? 'green' : l.status === 'paused' ? 'amber' : l.status === 'rejected' ? 'red' : 'grey'}>{l.status.replace('_', ' ')}</Badge>
                  <Link to={`/manager/listings/${l.id}`} className="btn btn-sm btn-ghost">Manage</Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {showNew && (
        <Modal title="New listing" onClose={() => setShowNew(false)}>
          {formError && <Alert tone="error">{formError}</Alert>}
          <form onSubmit={create}>
            <div className="field"><label htmlFor="nl-name">Hostel name</label><input id="nl-name" className="input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required /></div>
            <div className="grid grid-2">
              <div className="field"><label htmlFor="nl-comm">Community</label><input id="nl-comm" className="input" value={form.community} onChange={e => setForm(f => ({ ...f, community: e.target.value }))} required /></div>
              <div className="field"><label htmlFor="nl-type">Accommodation type</label><select id="nl-type" className="input" value={form.accommodation_type} onChange={e => setForm(f => ({ ...f, accommodation_type: e.target.value }))}><option value="standard_hostel">Standard Hostel</option><option value="homestel">Homestel</option></select></div>
            </div>
            <div className="field"><label htmlFor="nl-desc">Description</label><textarea id="nl-desc" className="input" value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} /></div>
            <div className="grid grid-2">
              <div className="field"><label htmlFor="nl-addr">Address</label><input id="nl-addr" className="input" value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} /></div>
              <div className="field"><label htmlFor="nl-dig">Digital address</label><input id="nl-dig" className="input" value={form.digital_address} onChange={e => setForm(f => ({ ...f, digital_address: e.target.value }))} placeholder="e.g. CC-KW-012" /></div>
            </div>
            <div className="grid grid-2">
              <div className="field"><label htmlFor="nl-lat">Latitude (optional)</label><input id="nl-lat" className="input" value={form.latitude} onChange={e => setForm(f => ({ ...f, latitude: e.target.value }))} placeholder="5.1196" /></div>
              <div className="field"><label htmlFor="nl-lon">Longitude (optional)</label><input id="nl-lon" className="input" value={form.longitude} onChange={e => setForm(f => ({ ...f, longitude: e.target.value }))} placeholder="-1.2889" /></div>
            </div>
            <label className="row" style={{ alignItems: 'flex-start', gap: 8, marginBottom: 12 }}>
              <input type="checkbox" checked={form.has_authority} onChange={e => setForm(f => ({ ...f, has_authority: e.target.checked }))} style={{ marginTop: 3 }} />
              <span className="small">I own this property or am authorised in writing to manage it. (Required before a listing can go live.)</span>
            </label>
            <div className="row"><button type="button" className="btn btn-ghost" onClick={() => setShowNew(false)}>Cancel</button><button className="btn btn-gold" disabled={busy}>{busy ? 'Creating…' : 'Create listing'}</button></div>
          </form>
        </Modal>
      )}
    </ManagerShell>
  );
}

export function ManagerListingEditor() {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState('');
  const [rt, setRt] = useState({ name: '', capacity_per_room: '2', price_amount: '', price_basis: 'academic_year', deposit_amount: '0' });
  const [room, setRoom] = useState({ room_type_id: '', label: '', floor: '', beds: [{ label: 'Top bunk', bed_type: 'top_bunk' }, { label: 'Bottom bunk', bed_type: 'bottom_bunk' }] as Array<{ label: string; bed_type: string }> });
  const [photos, setPhotos] = useState<any[]>([]);
  const [edit, setEdit] = useState<any>({});
  const load = useCallback(async () => {
    try {
      const d = await api(`/api/manager/listings/${id}/inventory`);
      setData(d); setEdit({ name: d.hostel.name, description: d.hostel.description, community: d.hostel.community, address: d.hostel.address, digital_address: d.hostel.digital_address, latitude: d.hostel.latitude, longitude: d.hostel.longitude, rules: d.hostel.rules, caretaker_name: d.hostel.caretaker_name, caretaker_phone: d.hostel.caretaker_phone, accommodation_type: d.hostel.accommodation_type });
      const det = await api(`/api/listings/${d.hostel.slug}`).catch(() => null);
      if (det) setPhotos(det.photos || []);
    } catch (e: any) { setError(e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<any>, key: string) => { setBusy(key); setActionError(''); try { await fn(); await load(); } catch (e: any) { setActionError(e.message); } finally { setBusy(''); } };

  if (error) return <ManagerShell active="/manager/listings"><ErrorState error={error} retry={load} /></ManagerShell>;
  if (!data) return <ManagerShell active="/manager/listings"><Spinner /></ManagerShell>;
  const h = data.hostel;

  const addRoomType = (e: React.FormEvent) => { e.preventDefault(); run(() => api(`/api/manager/listings/${id}/room-types`, { body: { ...rt, capacity_per_room: Number(rt.capacity_per_room), price_amount: Number(rt.price_amount || 0), deposit_amount: Number(rt.deposit_amount || 0) } }), 'rt').then(() => setRt({ name: '', capacity_per_room: '2', price_amount: '', price_basis: 'academic_year', deposit_amount: '0' })); };
  const addRoom = (e: React.FormEvent) => { e.preventDefault(); run(() => api(`/api/manager/listings/${id}/rooms`, { body: { ...room, room_type_id: Number(room.room_type_id) } }), 'room').then(() => setRoom(r => ({ ...r, label: '', beds: r.beds }))); };
  const save = (e: React.FormEvent) => { e.preventDefault(); run(() => api(`/api/manager/listings/${id}`, { method: 'PUT', body: { ...edit, latitude: edit.latitude ? Number(edit.latitude) : null, longitude: edit.longitude ? Number(edit.longitude) : null, facility_ids: data.hosted_facilities } }), 'save'); };
  const uploadPhotos = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const fd = new FormData(); for (const f of Array.from(files)) fd.append('photos', f);
    await run(() => api(`/api/manager/listings/${id}/photos`, { formData: fd }), 'photos');
  };

  return (
    <ManagerShell active="/manager/listings">
      <Link to="/manager/listings" className="small">← All listings</Link>
      <div className="row-between" style={{ marginTop: 10, marginBottom: 14 }}>
        <div><h2 style={{ margin: 0 }}>{h.name}</h2><span className="muted small">{h.community} · verification: {h.verification_status}</span></div>
        <div className="row">
          <Badge tone={h.status === 'live' ? 'green' : h.status === 'paused' ? 'amber' : h.status === 'rejected' ? 'red' : 'grey'}>{h.status.replace('_', ' ')}</Badge>
          {h.slug && h.status === 'live' && <Link to={`/listings/${h.slug}`} className="btn btn-sm btn-ghost">View live</Link>}
        </div>
      </div>
      {actionError && <Alert tone="error">{actionError}</Alert>}
      {h.rejection_reason && <Alert tone="error">Rejected: {h.rejection_reason}</Alert>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="section-title">Listing status & quick actions</div>
        <div className="row">
          {['draft', 'rejected'].includes(h.status) && <button className="btn btn-gold btn-sm" disabled={busy === 'submit'} onClick={() => run(() => api(`/api/manager/listings/${id}/status`, { body: { action: 'submit_for_review' } }), 'submit')}>Submit for review</button>}
          {h.status === 'live' && <button className="btn btn-ghost btn-sm" disabled={busy === 'pause'} onClick={() => run(() => api(`/api/manager/listings/${id}/status`, { body: { action: 'pause', reason: 'Paused by manager' } }), 'pause')}>Pause listing</button>}
          {h.status === 'paused' && <button className="btn btn-gold btn-sm" disabled={busy === 'reactivate'} onClick={() => run(() => api(`/api/manager/listings/${id}/status`, { body: { action: 'reactivate' } }), 'reactivate')}>Reactivate</button>}
          {h.status === 'live' && <button className="btn btn-ghost btn-sm" disabled={busy === 'confirm'} onClick={() => run(() => api(`/api/manager/listings/${id}/confirm-availability`, { method: 'POST' }), 'confirm')}>Confirm availability today</button>}
          <button className="btn btn-ghost btn-sm" disabled={busy === 'relist'} onClick={() => run(() => api(`/api/manager/listings/${id}/status`, { body: { action: 'relist' } }), 'relist')}>Relist (fresh face check)</button>
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>Last availability confirmation: {h.last_confirmed_at ? fmtDate(h.last_confirmed_at) : 'never'}. Confirming keeps your listing fresh.</p>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 16, alignItems: 'start' }}>
        <form className="card" onSubmit={save}>
          <div className="section-title">Listing details</div>
          <div className="field"><label htmlFor="ed-name">Name</label><input id="ed-name" className="input" value={edit.name || ''} onChange={e => setEdit((s: any) => ({ ...s, name: e.target.value }))} /></div>
          <div className="field"><label htmlFor="ed-desc">Description</label><textarea id="ed-desc" className="input" value={edit.description || ''} onChange={e => setEdit((s: any) => ({ ...s, description: e.target.value }))} /></div>
          <div className="grid grid-2">
            <div className="field"><label htmlFor="ed-comm">Community</label><input id="ed-comm" className="input" value={edit.community || ''} onChange={e => setEdit((s: any) => ({ ...s, community: e.target.value }))} /></div>
            <div className="field"><label htmlFor="ed-type">Type</label><select id="ed-type" className="input" value={edit.accommodation_type || 'standard_hostel'} onChange={e => setEdit((s: any) => ({ ...s, accommodation_type: e.target.value }))}><option value="standard_hostel">Standard Hostel</option><option value="homestel">Homestel</option></select></div>
          </div>
          <div className="grid grid-2">
            <div className="field"><label htmlFor="ed-addr">Address</label><input id="ed-addr" className="input" value={edit.address || ''} onChange={e => setEdit((s: any) => ({ ...s, address: e.target.value }))} /></div>
            <div className="field"><label htmlFor="ed-dig">Digital address</label><input id="ed-dig" className="input" value={edit.digital_address || ''} onChange={e => setEdit((s: any) => ({ ...s, digital_address: e.target.value }))} /></div>
          </div>
          <div className="grid grid-2">
            <div className="field"><label htmlFor="ed-lat">Latitude</label><input id="ed-lat" className="input" value={edit.latitude ?? ''} onChange={e => setEdit((s: any) => ({ ...s, latitude: e.target.value }))} /></div>
            <div className="field"><label htmlFor="ed-lon">Longitude</label><input id="ed-lon" className="input" value={edit.longitude ?? ''} onChange={e => setEdit((s: any) => ({ ...s, longitude: e.target.value }))} /></div>
          </div>
          <div className="field"><label htmlFor="ed-rules">House rules</label><textarea id="ed-rules" className="input" value={edit.rules || ''} onChange={e => setEdit((s: any) => ({ ...s, rules: e.target.value }))} /></div>
          <div className="grid grid-2">
            <div className="field"><label htmlFor="ed-cn">Caretaker name</label><input id="ed-cn" className="input" value={edit.caretaker_name || ''} onChange={e => setEdit((s: any) => ({ ...s, caretaker_name: e.target.value }))} /></div>
            <div className="field"><label htmlFor="ed-cp">Caretaker phone</label><input id="ed-cp" className="input" value={edit.caretaker_phone || ''} onChange={e => setEdit((s: any) => ({ ...s, caretaker_phone: e.target.value }))} /></div>
          </div>
          <div className="section-title" style={{ marginTop: 6 }}>Facilities</div>
          <div className="row" style={{ marginBottom: 12 }}>
            {data.facilities.map((f: any) => {
              const on = (data.hosted_facilities || []).includes(f.id);
              return (
                <button key={f.id} type="button" className={`chip${on ? ' active' : ''}`} onClick={() => setData((d: any) => ({ ...d, hosted_facilities: on ? d.hosted_facilities.filter((x: number) => x !== f.id) : [...d.hosted_facilities, f.id] }))}>{f.name}</button>
              );
            })}
          </div>
          <button className="btn btn-gold" disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save details'}</button>
        </form>

        <div className="stack">
          <div className="card">
            <div className="section-title">Photos</div>
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e => uploadPhotos(e.target.files)} />
            <div className="row" style={{ marginTop: 10 }}>
              {photos.map((p: any) => (
                <div key={p.id} style={{ position: 'relative' }}>
                  <img src={`/uploads/${p.filename}`} alt="" style={{ width: 92, height: 68, objectFit: 'cover', borderRadius: 8, border: p.is_primary ? '2px solid var(--gold-500)' : '1px solid var(--line)' }} />
                  {p.is_primary && <span className="badge badge-gold" style={{ position: 'absolute', bottom: 4, left: 4, fontSize: 10 }}>Cover</span>}
                </div>
              ))}
              {photos.length === 0 && <span className="muted small">No photos yet.</span>}
            </div>
          </div>
          <form className="card" onSubmit={addRoomType}>
            <div className="section-title">Room types</div>
            <div className="field"><label htmlFor="rt-name">Name</label><input id="rt-name" className="input" value={rt.name} onChange={e => setRt(r => ({ ...r, name: e.target.value }))} placeholder="e.g. 4-in-1 Shared Room" required /></div>
            <div className="grid grid-2">
              <div className="field"><label htmlFor="rt-cap">Capacity per room</label><input id="rt-cap" className="input" type="number" min={1} max={12} value={rt.capacity_per_room} onChange={e => setRt(r => ({ ...r, capacity_per_room: e.target.value }))} /></div>
              <div className="field"><label htmlFor="rt-price">Price (GH¢)</label><input id="rt-price" className="input" type="number" min={0} value={rt.price_amount} onChange={e => setRt(r => ({ ...r, price_amount: e.target.value }))} required /></div>
              <div className="field"><label htmlFor="rt-basis">Price basis</label><select id="rt-basis" className="input" value={rt.price_basis} onChange={e => setRt(r => ({ ...r, price_basis: e.target.value }))}><option value="month">Per month</option><option value="semester">Per semester</option><option value="term">Per term</option><option value="academic_year">Per academic year</option></select></div>
              <div className="field"><label htmlFor="rt-dep">Caution deposit (GH¢)</label><input id="rt-dep" className="input" type="number" min={0} value={rt.deposit_amount} onChange={e => setRt(r => ({ ...r, deposit_amount: e.target.value }))} /></div>
            </div>
            <button className="btn btn-gold btn-sm" disabled={busy === 'rt'}>{busy === 'rt' ? 'Adding…' : 'Add room type'}</button>
            {data.room_types.length > 0 && (
              <div style={{ marginTop: 10 }}>
                {data.room_types.map((r: any) => <div key={r.id} className="small" style={{ padding: '4px 0', borderBottom: '1px solid var(--line)' }}><strong>{r.name}</strong> · {fmtMoney(r.price_amount)} / {r.price_basis.replace('_', ' ')} · cap {r.capacity_per_room}</div>)}
              </div>
            )}
          </form>
          <form className="card" onSubmit={addRoom}>
            <div className="section-title">Rooms & beds</div>
            <div className="field"><label htmlFor="rm-type">Room type</label>
              <select id="rm-type" className="input" value={room.room_type_id} onChange={e => setRoom(r => ({ ...r, room_type_id: e.target.value }))} required>
                <option value="">Choose a room type</option>
                {data.room_types.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div className="grid grid-2">
              <div className="field"><label htmlFor="rm-label">Room label</label><input id="rm-label" className="input" value={room.label} onChange={e => setRoom(r => ({ ...r, label: e.target.value }))} placeholder="e.g. A1" required /></div>
              <div className="field"><label htmlFor="rm-floor">Floor (optional)</label><input id="rm-floor" className="input" value={room.floor} onChange={e => setRoom(r => ({ ...r, floor: e.target.value }))} /></div>
            </div>
            <div className="field"><label>Beds in this room</label>
              {room.beds.map((b, i) => (
                <div key={i} className="row" style={{ marginBottom: 6 }}>
                  <input className="input" style={{ flex: 1 }} aria-label={`Bed ${i + 1} label`} value={b.label} onChange={e => setRoom(r => ({ ...r, beds: r.beds.map((x, xi) => xi === i ? { ...x, label: e.target.value } : x) }))} />
                  <select className="input" style={{ width: 130 }} aria-label={`Bed ${i + 1} type`} value={b.bed_type} onChange={e => setRoom(r => ({ ...r, beds: r.beds.map((x, xi) => xi === i ? { ...x, bed_type: e.target.value } : x) }))}><option value="single">Single bed</option><option value="top_bunk">Top bunk</option><option value="bottom_bunk">Bottom bunk</option><option value="bed">Bed</option></select>
                  {room.beds.length > 1 && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRoom(r => ({ ...r, beds: r.beds.filter((_, xi) => xi !== i) }))}>✕</button>}
                </div>
              ))}
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRoom(r => ({ ...r, beds: [...r.beds, { label: `Bed ${r.beds.length + 1}`, bed_type: 'single' }] }))}>+ Add bed</button>
            </div>
            <button className="btn btn-gold btn-sm" disabled={busy === 'room'}>{busy === 'room' ? 'Adding…' : 'Add room & beds'}</button>
          </form>
        </div>
      </div>

      <div className="card">
        <div className="section-title">Inventory</div>
        {data.rooms.length === 0 ? <p className="muted">No rooms yet. Add a room type, then add rooms with beds.</p> : (
          <div className="stack">
            {data.rooms.map((r: any) => (
              <div key={r.id} style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 12 }}>
                <div className="row-between"><strong>Room {r.label}</strong><span className="muted small">{r.beds.length} beds</span></div>
                <div className="bed-grid" style={{ marginTop: 8 }}>
                  {r.beds.map((b: any) => (
                    <div key={b.id} className={`bed-tile${b.status !== 'available' ? ' ' : ''}`} style={{ cursor: 'default' }}>
                      <div className="bed-code">{b.code}</div>
                      <div className="bed-type">{b.type || b.bed_type.replace('_', ' ')}</div>
                      <Badge tone={b.status === 'available' ? 'green' : b.status === 'held' ? 'amber' : b.status === 'offline' ? 'grey' : 'navy'}>{b.status}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </ManagerShell>
  );
}

export function ManagerBookings() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState({ status: '', search: '', type: '' });
  const [busy, setBusy] = useState('');
  const load = useCallback(() => { api('/api/manager/bookings').then(setData).catch((e: any) => setError(e.message)); }, []);
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);
  const act = async (id: number, path: string, body: unknown, key: string) => { setBusy(key); try { await api(`/api/manager/bookings/${id}`.replace('/manager/bookings/', '/bookings/') + path, { body }); await load(); } catch (e: any) { setError(e.message); } finally { setBusy(''); } };
  if (error) return <ManagerShell active="/manager/bookings"><ErrorState error={error} retry={load} /></ManagerShell>;
  if (!data) return <ManagerShell active="/manager/bookings"><Spinner /></ManagerShell>;
  let rows = data.bookings;
  if (filter.status) rows = rows.filter((r: any) => r.status === filter.status);
  if (filter.type) rows = rows.filter((r: any) => r.booking_type === filter.type);
  if (filter.search) { const s = filter.search.toLowerCase(); rows = rows.filter((r: any) => (r.occupant_name || '').toLowerCase().includes(s) || (r.reference || '').toLowerCase().includes(s) || (r.bed_code || '').toLowerCase().includes(s)); }

  return (
    <ManagerShell active="/manager/bookings">
      <div className="row-between" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>Bookings & reservations register</h2>
        <a className="btn btn-sm btn-ghost" href="/api/manager/bookings/export.csv" target="_blank" rel="noreferrer">Export CSV (confirmation record)</a>
      </div>
      <p className="muted small">Amounts are manager-declared, not verified by PENDA. Before confirming, check your own bank or Mobile Money account.</p>
      <div className="card card-tight" style={{ marginBottom: 12 }}>
        <div className="row">
          <input className="input" style={{ flex: 1, minWidth: 180 }} placeholder="Search occupant or reference" value={filter.search} onChange={e => setFilter(f => ({ ...f, search: e.target.value }))} />
          <select className="input" style={{ width: 190 }} value={filter.status} onChange={e => setFilter(f => ({ ...f, status: e.target.value }))}><option value="">All statuses</option>{data.statuses.map((s: string) => <option key={s} value={s}>{s}</option>)}</select>
          <select className="input" style={{ width: 150 }} value={filter.type} onChange={e => setFilter(f => ({ ...f, type: e.target.value }))}><option value="">All types</option><option value="booking">Booking</option><option value="reservation">Reservation</option></select>
        </div>
      </div>
      {rows.length === 0 ? <Empty title="No bookings match" body="Try clearing the filters." /> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Occupant</th><th>Hostel · bed</th><th>Type</th><th>Status</th><th>Deadline</th><th>Balance*</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.map((r: any) => (
                <tr key={r.id}>
                  <td><strong>{r.occupant_name}</strong>{!r.occupant_is_self && <div className="muted small">by {r.booker_name}</div>}<div className="muted small">{r.occupant_phone}</div></td>
                  <td>{r.hostel_name}<div className="muted small">Room {r.room_label} · {r.bed_code}</div></td>
                  <td><Badge tone={r.booking_type === 'reservation' ? 'navy' : 'gold'}>{r.booking_type === 'reservation' ? 'Reservation' : 'Booking'}</Badge></td>
                  <td><StatusBadge status={r.status} /></td>
                  <td className="small">{['Pending Booking', 'Pending Reservation'].includes(r.status) && r.hold_expires_at ? countdown(r.hold_expires_at) : fmtDate(r.payment_deadline)}</td>
                  <td>{fmtMoney(r.balance_declared)}</td>
                  <td>
                    <div className="row">
                      {['Pending Booking', 'Pending Reservation', 'Receipt Submitted'].includes(r.status) && (
                        <button className="btn btn-sm btn-gold" disabled={busy === `c${r.id}`} onClick={() => act(r.id, '/confirm', { amount_paid: r.price_amount, balance: 0, note: 'Confirmed after checking own account' }, `c${r.id}`)}>Confirm</button>
                      )}
                      {['Booking Confirmed', 'Reservation Confirmed'].includes(r.status) && (
                        <button className="btn btn-sm btn-gold" disabled={busy === `i${r.id}`} onClick={() => act(r.id, '/check-in', {}, `i${r.id}`)}>Check in</button>
                      )}
                      {r.status === 'Checked In' && <button className="btn btn-sm btn-ghost" disabled={busy === `d${r.id}`} onClick={() => act(r.id, '/complete', {}, `d${r.id}`)}>Complete</button>}
                      {!['Completed', 'Cancelled', 'Expired'].includes(r.status) && <button className="btn btn-sm btn-ghost" disabled={busy === `x${r.id}`} onClick={() => act(r.id, '/cancel', { reason: 'Cancelled by manager' }, `x${r.id}`)}>Cancel</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </ManagerShell>
  );
}

export function ManagerPaymentAccount() {
  const [data, setData] = useState<any>(null);
  const [form, setForm] = useState({ provider_type: 'momo', account_name: '', account_number: '', bank_name: '', branch: '' });
  const [msg, setMsg] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api('/api/manager/payment-account').then(setData).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(''); setMsg(null);
    try { const r = await api('/api/manager/payment-account', { body: form }); setMsg(r); await load(); setForm({ provider_type: 'momo', account_name: '', account_number: '', bank_name: '', branch: '' }); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  if (error && !data) return <ManagerShell active="/manager/payment-account"><ErrorState error={error} retry={load} /></ManagerShell>;
  if (!data) return <ManagerShell active="/manager/payment-account"><Spinner /></ManagerShell>;
  return (
    <ManagerShell active="/manager/payment-account">
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="section-title">Your verified payment account</div>
        <p className="muted small">This is the only account students will ever see. Students see it only inside PENDA, and only when it is verified and approved.</p>
        {data.accounts.length === 0 ? <Alert tone="gold">You have not added a payment account yet. Students cannot pay you until it is verified.</Alert> : data.accounts.map((a: any) => (
          <div key={a.id} className="card card-tight" style={{ marginBottom: 8 }}>
            <div className="row-between"><strong>{a.provider_type === 'momo' ? 'Mobile Money' : 'Bank'} · {a.account_name}</strong><Badge tone={a.status === 'verified' ? 'green' : a.status === 'pending' ? 'amber' : 'red'}>{a.status}</Badge></div>
            <div className="mono small">{a.account_number}</div>
            {a.rejection_reason && <div className="error-text">{a.rejection_reason}</div>}
          </div>
        ))}
        {data.pending_change && <Alert tone="info">A change to your account is awaiting two administrator approvals. It is not active yet.</Alert>}
      </div>
      <form className="card" onSubmit={submit}>
        <div className="section-title">Add or change your payment account</div>
        {data.accounts.length > 0 && <Alert tone="gold">Changing an existing account needs two different administrator approvals before it becomes active. Unverified accounts are never shown to students.</Alert>}
        {msg && <Alert tone={msg.dual_control ? 'info' : 'success'}>{msg.message || 'Submitted for verification.'}</Alert>}
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid grid-2">
          <div className="field"><label htmlFor="pa-type">Account type</label><select id="pa-type" className="input" value={form.provider_type} onChange={e => setForm(f => ({ ...f, provider_type: e.target.value }))}><option value="momo">Mobile Money</option><option value="bank">Bank account</option></select></div>
          <div className="field"><label htmlFor="pa-name">Account name</label><input id="pa-name" className="input" value={form.account_name} onChange={e => setForm(f => ({ ...f, account_name: e.target.value }))} required /></div>
          <div className="field"><label htmlFor="pa-num">Account number</label><input id="pa-num" className="input" value={form.account_number} onChange={e => setForm(f => ({ ...f, account_number: e.target.value }))} required /></div>
          <div className="field"><label htmlFor="pa-bank">{form.provider_type === 'momo' ? 'Network (e.g. MTN, Telecel)' : 'Bank name'}</label><input id="pa-bank" className="input" value={form.bank_name} onChange={e => setForm(f => ({ ...f, bank_name: e.target.value }))} /></div>
          {form.provider_type === 'bank' && <div className="field"><label htmlFor="pa-branch">Branch</label><input id="pa-branch" className="input" value={form.branch} onChange={e => setForm(f => ({ ...f, branch: e.target.value }))} /></div>}
        </div>
        <button className="btn btn-gold" disabled={busy}>{busy ? 'Submitting…' : 'Submit account'}</button>
      </form>
    </ManagerShell>
  );
}

export function ManagerVerification() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api('/api/manager/verification').then(setData).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);
  const submit = async (type: string, file: File | null) => {
    setBusy(true); setError(''); setMsg('');
    try {
      const fd = new FormData(); if (file) fd.append('document', file);
      await api(`/api/manager/verification?type=${type}`, { formData: fd });
      setMsg('Submitted. Verification is by document/manual review.'); await load();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  if (error && !data) return <ManagerShell active="/manager/verification"><ErrorState error={error} retry={load} /></ManagerShell>;
  if (!data) return <ManagerShell active="/manager/verification"><Spinner /></ManagerShell>;
  return (
    <ManagerShell active="/manager/verification">
      <div className="card" style={{ marginBottom: 16 }}>
        <h2>Identity & authority verification</h2>
        <p className="muted small">Your presence is confirmed by automated face matching and verified by a PENDA officer using document/manual review. A listing goes live only after identity, authority and a live face check are approved.</p>
        {msg && <Alert tone="success">{msg}</Alert>}
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid grid-2">
          <label className="card card-tight" style={{ cursor: 'pointer' }}>
            <strong>Upload identity document</strong>
            <p className="muted small">Ghana Card or passport. Used for verification only and never shown to students.</p>
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => { const f = e.target.files?.[0] || null; submit('manager_identity', f); }} disabled={busy} />
          </label>
          <label className="card card-tight" style={{ cursor: 'pointer' }}>
            <strong>Upload authority to manage</strong>
            <p className="muted small">Required if you are not the owner. A written authority or tenancy document.</p>
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => { const f = e.target.files?.[0] || null; submit('authority_to_manage', f); }} disabled={busy} />
          </label>
        </div>
      </div>
      <div className="card">
        <div className="section-title">Your verification requests</div>
        {data.requests.length === 0 ? <p className="muted">No requests yet.</p> : (
          <div className="table-wrap"><table><thead><tr><th>Type</th><th>Status</th><th>Submitted</th><th>Reason</th></tr></thead><tbody>
            {data.requests.map((r: any) => <tr key={r.id}><td>{r.type.replace(/_/g, ' ')}{r.is_relist ? ' (relist)' : ''}</td><td><Badge tone={r.status === 'approved' ? 'green' : r.status === 'pending' ? 'amber' : 'red'}>{r.status}</Badge></td><td className="small">{fmtDate(r.submitted_at)}</td><td className="small">{r.reason || '—'}</td></tr>)}
          </tbody></table></div>
        )}
      </div>
    </ManagerShell>
  );
}

export function ManagerMessages() {
  const [messages, setMessages] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => { api('/api/messages').then(r => setMessages(r.messages)).catch(() => {}).finally(() => setLoading(false)); }, []);
  return (
    <ManagerShell active="/manager/messages">
      <h2>Messages</h2>
      {loading ? <Spinner /> : messages.length === 0 ? <Empty title="No messages yet" /> : (
        <div className="stack">{messages.map(m => <div key={m.id} className="card card-tight"><div className="row-between"><strong>{m.sender_name}</strong><span className="muted small">{fmtDateTime(m.created_at)}</span></div><p style={{ margin: '4px 0 0' }}>{m.body}</p></div>)}</div>
      )}
    </ManagerShell>
  );
}

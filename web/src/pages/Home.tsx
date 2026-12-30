import React, { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, fmtMoney } from '../api';
import { useAuth } from '../auth';
import { Badge, Empty, ErrorState, Spinner } from '../components';

interface Listing {
  id: number; name: string; slug: string; community: string; accommodation_type: string;
  description: string; price_from: number | null; price_to: number | null; price_basis: string | null;
  availability: { label: string; availableBeds: number }; facilities: string[]; photos: any[];
  distance_km: number | null; walking_minutes: number | null; verified: string; verification_status: string;
}

const SORTS = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'distance', label: 'Closest to campus' },
  { value: 'recent', label: 'Recently confirmed' },
];

export default function Home() {
  const { config } = useAuth();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [results, setResults] = useState<Listing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [term, setTerm] = useState(params.get('q') || '');
  const [showFilters, setShowFilters] = useState(false);

  const q = params.get('q') || '';
  const community = params.get('community') || '';
  const type = params.get('type') || '';
  const sort = params.get('sort') || 'recommended';
  const maxPrice = params.get('max_price') || '';
  const available = params.get('available') || '';
  const accessible = params.get('accessible') || '';

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const qs = new URLSearchParams();
      if (q) qs.set('q', q);
      if (community) qs.set('community', community);
      if (type) qs.set('type', type);
      if (sort) qs.set('sort', sort);
      if (maxPrice) qs.set('max_price', maxPrice);
      if (available) qs.set('available', available);
      if (accessible) qs.set('accessible', accessible);
      const data = await api(`/api/search?${qs.toString()}`, { auth: false });
      setResults(data.results);
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  }, [q, community, type, sort, maxPrice, available, accessible]);

  useEffect(() => { load(); }, [load]);

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };
  const submitSearch = (e: React.FormEvent) => { e.preventDefault(); update('q', term.trim()); };

  return (
    <>
      <section className="hero">
        <div className="container">
          <div className="tagline">Find • Book • Stay</div>
          <h1>Find your hostel near UCC.</h1>
          <p className="lead">
            Browse verified student hostels in Kwaprow, Amamoma, Apewosika and beyond. Search and compare for free.
            Pay the manager directly — PENDA only charges a small, clearly shown service fee to unlock exact location and contact details.
          </p>
          <form className="searchbar" onSubmit={submitSearch} role="search">
            <input
              aria-label="Search hostels or communities"
              placeholder="Search by hostel name or community, e.g. Kwaprow"
              value={term}
              onChange={e => setTerm(e.target.value)}
            />
            <select aria-label="Community" value={community} onChange={e => update('community', e.target.value)}>
              <option value="">All communities</option>
              {(config?.communities || []).map((c: string) => <option key={c} value={c}>{c}</option>)}
            </select>
            <button className="btn btn-gold" type="submit">Search</button>
          </form>
          <div className="row" style={{ marginTop: 14 }}>
            <button className="btn btn-sm btn-ghost" style={{ color: '#fff', borderColor: 'rgba(255,255,255,.3)' }} onClick={() => setShowFilters(s => !s)}>
              {showFilters ? 'Hide filters' : 'Filters & sorting'}
            </button>
            <span className="small" style={{ color: '#a9c2da' }}>
              {config ? `${config.accommodation_types.length} accommodation types · search is always free` : ''}
            </span>
          </div>
        </div>
      </section>

      <main className="page">
        <div className="container">
          {showFilters && (
            <div className="card" style={{ marginBottom: 18 }}>
              <div className="grid grid-4">
                <div className="field">
                  <label htmlFor="f-type">Accommodation type</label>
                  <select id="f-type" className="input" value={type} onChange={e => update('type', e.target.value)}>
                    <option value="">All types</option>
                    <option value="standard_hostel">Standard Hostel</option>
                    <option value="homestel">Homestel</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="f-price">Maximum price (GH¢)</label>
                  <input id="f-price" className="input" type="number" min={0} step={100} placeholder="e.g. 4000" value={maxPrice} onChange={e => update('max_price', e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="f-sort">Sort by</label>
                  <select id="f-sort" className="input" value={sort} onChange={e => update('sort', e.target.value)}>
                    {SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Availability</label>
                  <div className="row">
                    <button type="button" className={`chip${available === 'true' ? ' active' : ''}`} onClick={() => update('available', available === 'true' ? '' : 'true')}>Available now</button>
                    <button type="button" className={`chip${accessible === 'true' ? ' active' : ''}`} onClick={() => update('accessible', accessible === 'true' ? '' : 'true')}>Accessible</button>
                  </div>
                </div>
              </div>
              <button className="btn btn-sm btn-ghost" onClick={() => setParams(new URLSearchParams(), { replace: true })}>Clear all filters</button>
            </div>
          )}

          <div className="row-between" style={{ marginBottom: 14 }}>
            <h2 style={{ margin: 0 }}>{loading ? 'Searching…' : `${results.length} hostel${results.length === 1 ? '' : 's'} found`}</h2>
            {q && <span className="muted small">Results for “{q}”</span>}
          </div>

          {error && <ErrorState error={error} retry={load} />}
          {loading && <div className="grid grid-auto">{[...Array(6)].map((_, i) => <div key={i} className="card skeleton" style={{ height: 290 }} />)}</div>}
          {!loading && !error && results.length === 0 && (
            <Empty
              title="No hostels match your search"
              body="Try a different community, remove a filter, or search by hostel name."
              action={<button className="btn btn-ghost" onClick={() => setParams(new URLSearchParams(), { replace: true })}>Clear filters</button>}
            />
          )}
          {!loading && !error && results.length > 0 && (
            <div className="grid grid-auto">
              {results.map(h => (
                <Link key={h.id} to={`/listings/${h.slug}`} className="card card-hover listing-card" style={{ padding: 0 }}>
                  <div className="listing-media">
                    {h.photos?.[0] ? <img src={`/uploads/${h.photos[0].filename}`} alt={`${h.name} photo`} /> : <span className="placeholder" aria-hidden>🏠</span>}
                    <Badge tone={h.verification_status === 'verified' ? 'green' : 'amber'}>
                      {h.verification_status === 'verified' ? '✓ Verified' : 'Pending verification'}
                    </Badge>
                  </div>
                  <div className="listing-body">
                    <div className="listing-title">{h.name}</div>
                    <div className="listing-meta">
                      <span>{h.community || 'Community not set'}</span>
                      {h.distance_km != null && <span>· {h.distance_km} km from campus</span>}
                    </div>
                    <div className="row" style={{ marginTop: 2 }}>
                      <span className="listing-price">
                        {h.price_from != null ? fmtMoney(h.price_from) : 'Price not set'}{' '}
                        {h.price_basis && <small>/ {h.price_basis.replace('_', ' ')}</small>}
                      </span>
                    </div>
                    <div className="row" style={{ marginTop: 4 }}>
                      <Badge tone={h.availability.availableBeds > 0 ? 'green' : 'red'}>{h.availability.label}</Badge>
                      <Badge tone="navy">{h.accommodation_type === 'homestel' ? 'Homestel' : 'Standard Hostel'}</Badge>
                    </div>
                    <div className="facility-list">
                      {h.facilities.slice(0, 4).map(f => <span key={f} className="facility-tag">{f}</span>)}
                      {h.facilities.length > 4 && <span className="facility-tag">+{h.facilities.length - 4}</span>}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}

          <div className="card" style={{ marginTop: 26, background: 'linear-gradient(135deg, var(--navy-800), var(--navy-900))', color: '#fff', border: 0 }}>
            <div className="row-between">
              <div style={{ maxWidth: 640 }}>
                <h2 style={{ color: '#fff' }}>Are you a hostel manager?</h2>
                <p style={{ color: '#c9dcef', margin: 0 }}>
                  List your hostel, receive booking requests and manage your beds. Verification protects students and builds trust in your listing.
                </p>
              </div>
              <Link to="/register?role=manager" className="btn btn-gold">List your hostel</Link>
            </div>
          </div>
        </div>
      </main>
    </>
  );
}

'use client';
/**
 * components/NearestServices.tsx
 *
 * Nearest police, fire and hospital, with Call and Directions buttons.
 * Uses GPS when the user has turned it on; otherwise the address they set.
 * All lookups go through /api/services on the server.
 *
 * Usage:
 *   <NearestServices address={address} lat={addrLat} lng={addrLng}
 *                    gpsLat={gpsLat} gpsLng={gpsLng} suffix="Memphis, TN" />
 */

import { useEffect, useState } from 'react';

interface Svc {
  name: string;
  address: string;
  phone: string;
  lat: number;
  lng: number;
  distanceMi: number;
  directionsUrl: string;
}

interface Result {
  police: Svc | null;
  fire: Svc | null;
  hospital: Svc | null;
  error?: string;
}

interface Props {
  address?: string;
  lat?: number | null;
  lng?: number | null;
  gpsLat?: number | null;
  gpsLng?: number | null;
  suffix?: string;
}

const ok = (n: unknown): n is number => typeof n === 'number' && !isNaN(n);

const btn: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 10,
  fontSize: 12,
  fontWeight: 700,
  textDecoration: 'none',
  touchAction: 'manipulation',
  whiteSpace: 'nowrap',
};

function Card({ emoji, label, svc, loading }: { emoji: string; label: string; svc: Svc | null; loading: boolean }) {
  return (
    <div style={{ padding: '10px 12px', borderRadius: 12, background: 'rgba(15,23,42,0.6)', border: '1px solid rgba(100,116,139,0.25)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>
          {emoji} {label}
        </span>
        {svc && <span style={{ fontSize: 12, color: '#22d3ee', fontWeight: 700 }}>{svc.distanceMi} mi</span>}
      </div>

      {loading && <p style={{ fontSize: 12, color: '#94a3b8', margin: '6px 0 0' }}>Searching…</p>}

      {!loading && !svc && <p style={{ fontSize: 12, color: '#64748b', margin: '6px 0 0' }}>None found nearby.</p>}

      {!loading && svc && (
        <>
          <p style={{ fontSize: 13, color: '#cbd5e1', margin: '4px 0 0' }}>{svc.name}</p>
          {svc.address && <p style={{ fontSize: 11, color: '#94a3b8', margin: '2px 0 0' }}>{svc.address}</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            {svc.phone && (
              <a href={`tel:${svc.phone.replace(/[^\d+]/g, '')}`} style={{ ...btn, background: 'rgba(16,185,129,0.2)', border: '1px solid #10b981', color: '#10b981' }}>
                📞 Call
              </a>
            )}
            <a href={svc.directionsUrl} target="_blank" rel="noopener noreferrer" style={{ ...btn, background: 'rgba(59,130,246,0.2)', border: '1px solid #3b82f6', color: '#93c5fd' }}>
              🧭 Directions
            </a>
          </div>
        </>
      )}
    </div>
  );
}

export default function NearestServices({ address, lat, lng, gpsLat, gpsLng, suffix = 'Memphis, TN' }: Props) {
  const [res, setRes] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  // GPS wins when available; otherwise the address the user set.
  const useGps = ok(gpsLat) && ok(gpsLng);
  const qLat = useGps ? gpsLat : lat;
  const qLng = useGps ? gpsLng : lng;
  const addr = (address ?? '').trim();
  const haveInput = (ok(qLat) && ok(qLng)) || !!addr;

  useEffect(() => {
    if (!haveInput) {
      setRes(null);
      return;
    }
    const qs = new URLSearchParams({ suffix });
    if (ok(qLat) && ok(qLng)) {
      // Round to ~100 m so the server cache is shared by nearby users.
      qs.set('lat', qLat.toFixed(3));
      qs.set('lng', qLng.toFixed(3));
    } else {
      qs.set('address', addr);
    }

    const ctrl = new AbortController();
    setLoading(true);
    setError('');
    fetch(`/api/services?${qs}`, { signal: ctrl.signal })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `Lookup failed (${r.status})`);
        setRes(j);
        if (j.error) setError(j.error);
      })
      .catch((e) => {
        if (e.name !== 'AbortError') setError(e.message || 'Lookup failed.');
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [qLat, qLng, addr, haveInput, suffix, tick]);

  if (!haveInput) {
    return (
      <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>
        Set an address above, or tap Enable GPS, to find the nearest police, fire and hospital.
      </p>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p style={{ fontSize: 11, color: '#64748b', margin: 0 }}>
        {useGps ? 'From your current GPS location' : `From ${addr || 'your address'}`} — tap Call or Directions.
      </p>

      {error && !loading && (
        <div style={{ fontSize: 12, color: '#fca5a5', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>{error}</span>
          <button
            onClick={() => setTick((t) => t + 1)}
            style={{ padding: '4px 12px', borderRadius: 12, fontSize: 12, cursor: 'pointer', background: 'transparent', border: '1px solid #fca5a5', color: '#fca5a5' }}
          >
            Retry
          </button>
        </div>
      )}

      <Card emoji="🚓" label="Police" svc={res?.police ?? null} loading={loading} />
      <Card emoji="🚒" label="Fire" svc={res?.fire ?? null} loading={loading} />
      <Card emoji="🏥" label="Hospital" svc={res?.hospital ?? null} loading={loading} />

      <p style={{ fontSize: 11, color: '#ef4444', margin: 0, fontWeight: 700 }}>In an emergency, call 911.</p>
    </div>
  );
}

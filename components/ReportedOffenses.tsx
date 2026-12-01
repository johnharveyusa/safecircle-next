'use client';
/**
 * components/ReportedOffenses.tsx
 *
 * Reported MPD offenses near the address the user set. Loads from /api/crimes
 * (server side), so it works on every phone and browser.
 *
 * Usage:
 *   <ReportedOffenses address={address} lat={lat} lng={lng} suffix="Memphis, TN" />
 *
 * Give it lat/lng when you have them (faster); otherwise the address is enough.
 */

import { useEffect, useMemo, useState } from 'react';

interface Feature {
  UCR_Category: string;
  UCR_Description: string;
  Street_Address: string;
  Offense_Datetime: number | null;
  Latitude: number | null;
  Longitude: number | null;
  Precinct: string;
  Crime_ID: string;
  distanceMi: number | null;
}

interface CrimesResult {
  matched: string;
  total: number;
  days: number;
  radiusMi: number;
  by_category: Record<string, number>;
  features: Feature[];
  latest_offense: string | null;
  error?: string;
}

interface Props {
  address?: string;
  lat?: number | null;
  lng?: number | null;
  suffix?: string;
}

const CAT_COLOR: Record<string, string> = {
  HOMICIDE: '#ef4444',
  'AGGRAVATED ASSAULT': '#f97316',
  ROBBERY: '#f97316',
  'WEAPON LAW VIOLATION': '#f97316',
  'KIDNAPPING/ABDUCTION': '#ef4444',
  ASSAULT: '#f59e0b',
  'BURG/BREAK & ENTER': '#a855f7',
  'MOTOR VEHICLE THEFT': '#8b5cf6',
  'LARCENY/THEFT': '#3b82f6',
  'DRUG/NARCOTIC': '#10b981',
  'DEST/DAM/VAND OF PROPERTY': '#22d3ee',
};

function colorFor(cat: string) {
  return CAT_COLOR[cat.trim()] ?? '#64748b';
}

function fmtWhen(ms: number | null) {
  if (!ms) return '';
  return new Date(ms).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Chicago',
  });
}

export default function ReportedOffenses({ address, lat, lng, suffix = 'Memphis, TN' }: Props) {
  const [days, setDays] = useState(14);
  const [data, setData] = useState<CrimesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [tick, setTick] = useState(0);

  const haveCoords = typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng);
  const addr = (address ?? '').trim();

  useEffect(() => {
    if (!haveCoords && !addr) {
      setData(null);
      return;
    }
    const qs = new URLSearchParams({ days: String(days), suffix });
    if (haveCoords) {
      qs.set('lat', String(lat));
      qs.set('lng', String(lng));
    }
    if (addr) qs.set('address', addr);

    const ctrl = new AbortController();
    setLoading(true);
    setError('');
    fetch(`/api/crimes?${qs}`, { signal: ctrl.signal })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.error) throw new Error(j.error || `Crime data error (${r.status})`);
        setData(j);
        setFilter(null);
        setShowAll(false);
      })
      .catch((e) => {
        if (e.name !== 'AbortError') setError(e.message || 'Could not load crime data.');
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [addr, lat, lng, haveCoords, days, suffix, tick]);

  const cats = useMemo(
    () => Object.entries(data?.by_category ?? {}).sort((a, b) => b[1] - a[1]),
    [data]
  );

  const rows = useMemo(() => {
    const list = (data?.features ?? []).filter((f) => !filter || f.UCR_Category === filter);
    return showAll ? list : list.slice(0, 15);
  }, [data, filter, showAll]);

  const filteredCount = (data?.features ?? []).filter((f) => !filter || f.UCR_Category === filter).length;

  if (!haveCoords && !addr) {
    return (
      <p style={{ fontSize: 13, color: '#64748b', textAlign: 'center', margin: '8px 0' }}>
        Set an address above to see reported offenses.
      </p>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Header + window picker */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <p style={{ margin: 0, fontSize: 12, color: '#94a3b8' }}>
          Reported offenses within {data?.radiusMi ?? 0.5} mi
          {data?.matched ? ` of ${data.matched}` : ''}
        </p>
        <div style={{ display: 'flex', gap: 6 }}>
          {[14, 30, 90].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              style={{
                padding: '4px 10px',
                borderRadius: 14,
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                touchAction: 'manipulation',
                background: days === d ? 'rgba(34,211,238,0.2)' : 'transparent',
                border: `1px solid ${days === d ? '#22d3ee' : 'rgba(100,116,139,0.4)'}`,
                color: days === d ? '#22d3ee' : '#94a3b8',
              }}
            >
              {d} days
            </button>
          ))}
        </div>
      </div>

      {loading && <p style={{ fontSize: 13, color: '#94a3b8', margin: 0 }}>Loading MPD reports…</p>}

      {error && !loading && (
        <div style={{ fontSize: 13, color: '#fca5a5', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>{error}</span>
          <button
            onClick={() => setTick((t) => t + 1)}
            style={{ padding: '4px 12px', borderRadius: 12, fontSize: 12, cursor: 'pointer', background: 'transparent', border: '1px solid #fca5a5', color: '#fca5a5' }}
          >
            Retry
          </button>
        </div>
      )}

      {data && !loading && !error && (
        <>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontSize: 28, fontWeight: 800, color: data.total ? '#f97316' : '#10b981' }}>{data.total}</span>
            <span style={{ fontSize: 13, color: '#94a3b8' }}>reports in the last {data.days} days</span>
          </div>

          {data.total === 0 && (
            <p style={{ fontSize: 12, color: '#64748b', margin: 0 }}>
              No reports in this window.
              {data.latest_offense ? ` Most recent report nearby: ${data.latest_offense}.` : ''} Try 30 or 90 days.
            </p>
          )}

          {/* Category chips — tap to filter */}
          {cats.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {cats.map(([cat, n]) => {
                const on = filter === cat;
                const c = colorFor(cat);
                return (
                  <button
                    key={cat}
                    onClick={() => setFilter(on ? null : cat)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 14,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                      touchAction: 'manipulation',
                      background: on ? c : `${c}22`,
                      border: `1px solid ${c}`,
                      color: on ? '#0b1220' : c,
                    }}
                  >
                    {cat.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase())} · {n}
                  </button>
                );
              })}
            </div>
          )}

          {/* Incident list */}
          {rows.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {rows.map((f, i) => (
                <a
                  key={`${f.Crime_ID}-${i}`}
                  href={
                    f.Latitude && f.Longitude
                      ? `https://www.google.com/maps/search/?api=1&query=${f.Latitude},${f.Longitude}`
                      : undefined
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'block',
                    padding: '8px 10px',
                    borderRadius: 10,
                    textDecoration: 'none',
                    background: 'rgba(15,23,42,0.6)',
                    borderLeft: `3px solid ${colorFor(f.UCR_Category)}`,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>{f.UCR_Description || f.UCR_Category}</span>
                    <span style={{ fontSize: 11, color: '#94a3b8', whiteSpace: 'nowrap' }}>{fmtWhen(f.Offense_Datetime)}</span>
                  </div>
                  <div style={{ fontSize: 12, color: '#94a3b8' }}>
                    {f.Street_Address.replace(/^\s+/, '').replace('//', ' & ')}
                    {f.distanceMi !== null ? ` · ${f.distanceMi} mi` : ''}
                    {f.Precinct ? ` · ${f.Precinct}` : ''}
                  </div>
                </a>
              ))}
            </div>
          )}

          {filteredCount > 15 && (
            <button
              onClick={() => setShowAll((s) => !s)}
              style={{ padding: '8px', borderRadius: 10, fontSize: 12, cursor: 'pointer', background: 'transparent', border: '1px solid rgba(100,116,139,0.4)', color: '#94a3b8' }}
            >
              {showAll ? 'Show fewer' : `Show all ${filteredCount}`}
            </button>
          )}

          <p style={{ fontSize: 10, color: '#475569', margin: 0 }}>
            Source: Memphis Police Department public incident data. Block-level addresses; recent reports may be delayed.
          </p>
        </>
      )}
    </div>
  );
}

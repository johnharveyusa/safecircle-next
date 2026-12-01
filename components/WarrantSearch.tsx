'use client';
/**
 * components/WarrantSearch.tsx
 *
 * Shelby County warrant search.
 *
 * Nov 2026: the Sheriff's Office replaced the old warrant site. The direct
 * results link (w_warrant_result.php?s=4128&st=weymouth) no longer exists,
 * and the new search form requires a Captcha typed by a person. It cannot
 * be pre-filled from a link. So this panel shows the exact street number and
 * street name to enter (with Copy buttons) and opens the official search page.
 *
 * Usage:
 *   <WarrantSearch address={address} />
 */

import { useState } from 'react';

const SEARCH_URL = 'https://warrants.shelby-sheriff.org/';

const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'north', 'south', 'east', 'west', 'ne', 'nw', 'se', 'sw']);

/**
 * "4128 Weymouth Cove, Memphis" → { num: "4128", street: "Weymouth" }
 * "1200 N. Graham St"           → { num: "1200", street: "Graham" }
 * Strips commas and periods (Voice Access often adds them), drops anything
 * after the first comma, skips a leading direction, and keeps only the first
 * word of the street name, which is what the Sheriff's search matches on.
 */
export function parseWarrantAddress(raw: string): { num: string; street: string } {
  const firstPart = (raw || '').split(',')[0];
  const words = firstPart
    .replace(/[.#;:]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let num = '';
  if (words.length && /^\d+[a-z]?$/i.test(words[0])) num = words.shift() as string;
  if (words.length > 1 && DIRECTIONS.has(words[0].toLowerCase())) words.shift();

  const street = (words[0] || '').replace(/[^a-z0-9'-]/gi, '');
  return { num, street };
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 10px', borderRadius: 10, background: 'rgba(15,23,42,0.6)' }}>
      <div>
        <div style={{ fontSize: 10, color: '#64748b', textTransform: 'uppercase', letterSpacing: 1 }}>{label}</div>
        <div style={{ fontSize: 16, fontWeight: 800, color: '#e2e8f0' }}>{value || '—'}</div>
      </div>
      {value && (
        <button
          onClick={() => {
            navigator.clipboard?.writeText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          style={{ padding: '6px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', touchAction: 'manipulation', background: 'transparent', border: '1px solid #f59e0b', color: '#f59e0b' }}
        >
          {copied ? '✓ Copied' : 'Copy'}
        </button>
      )}
    </div>
  );
}

export default function WarrantSearch({ address }: { address?: string }) {
  const { num, street } = parseWarrantAddress(address ?? '');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p style={{ fontSize: 11, color: '#64748b', margin: 0 }}>
        Shelby County Sheriff&apos;s warrant database. The Sheriff&apos;s site requires a Captcha, so enter these
        two values there, type the Captcha code shown, and tap Search.
      </p>

      {address?.trim() ? (
        <>
          <CopyRow label="Street#" value={num} />
          <CopyRow label="Street name" value={street} />
        </>
      ) : (
        <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>Set an address above first.</p>
      )}

      <a
        href={SEARCH_URL}
        target="_blank"
        rel="noopener noreferrer"
        style={{
          display: 'block',
          textAlign: 'center',
          padding: '10px 20px',
          borderRadius: 12,
          fontSize: 13,
          fontWeight: 700,
          color: 'white',
          textDecoration: 'none',
          background: 'linear-gradient(90deg,#f59e0b,#d97706)',
          boxShadow: '0 4px 15px rgba(245,158,11,0.3)',
        }}
      >
        Open Shelby County warrant search →
      </a>
    </div>
  );
}

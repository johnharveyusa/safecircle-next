/**
 * app/api/crimes/route.ts
 *
 * Reported offenses near an address (or a lat/lng).
 *
 *   GET /api/crimes?address=4128 Weymouth
 *   GET /api/crimes?lat=35.1689&lng=-89.9231
 *   Optional: &days=14 (1–365)  &radius=0.5 (miles, 0.1–3)  &suffix=Memphis, TN
 *
 * Runs on the server so the phone never talks to ESRI directly
 * (no CORS problems, no ad-blocker problems).
 *
 * The date window is applied here in code, not with ESRI's `time=` parameter,
 * because the MPD layer is not time-enabled and silently ignores `time=` —
 * which is why the old route returned six months of records instead of 14 days.
 */

import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const GEOCODE_URL =
  "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates";

const MPD_QUERY_URL =
  "https://services2.arcgis.com/saWmpKJIUAjyyNVc/arcgis/rest/services/MPD_Public_Safety_Incidents/FeatureServer/0/query";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CrimeFeature {
  UCR_Category: string;
  UCR_Description: string;
  Street_Address: string;
  Offense_Datetime: number | null;
  Latitude: number | null;
  Longitude: number | null;
  Precinct: string;
  Ward: string;
  Crime_ID: string;
  distanceMi: number | null;
}

export interface CrimesResponse {
  address: string;
  matched: string;
  center: { lat: number; lon: number };
  days: number;
  radiusMi: number;
  total: number;
  by_category: Record<string, number>;
  features: CrimeFeature[];
  date_range: { from: string; to: string };
  latest_offense: string | null;
}

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

function distMi(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 3958.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchJson(url: string, ms = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const address = (sp.get("address") ?? "").trim();
  const suffix = (sp.get("suffix") ?? "Memphis, TN").trim();
  const latParam = parseFloat(sp.get("lat") ?? "");
  const lngParam = parseFloat(sp.get("lng") ?? sp.get("lon") ?? "");
  const days = clamp(parseInt(sp.get("days") ?? "14", 10) || 14, 1, 365);
  const radiusMi = clamp(parseFloat(sp.get("radius") ?? "0.5") || 0.5, 0.1, 3);

  if (!address && (isNaN(latParam) || isNaN(lngParam))) {
    return NextResponse.json(
      { error: "Send an address, or lat and lng." },
      { status: 400 }
    );
  }

  try {
    // ── 1. Where are we? ────────────────────────────────────────────────
    let lat = latParam;
    let lon = lngParam;
    let matched = address;

    if (isNaN(lat) || isNaN(lon)) {
      const single = /,/.test(address) ? address : `${address}, ${suffix}`;
      const geo = await fetchJson(
        `${GEOCODE_URL}?${new URLSearchParams({
          SingleLine: single,
          maxLocations: "1",
          outFields: "Match_addr",
          f: "json",
        })}`
      );
      const c = geo?.candidates?.[0];
      if (!c) {
        return NextResponse.json(
          { error: `Could not find "${address}" on the map.` },
          { status: 404 }
        );
      }
      lat = c.location.y;
      lon = c.location.x;
      matched = c.address ?? address;
    }

    // ── 2. Pull the newest incidents inside the radius ─────────────────
    // Ordered newest-first; 1,000 records within half a mile reaches back
    // months, so the 14-day window is always fully covered.
    const data = await fetchJson(
      `${MPD_QUERY_URL}?${new URLSearchParams({
        where: "1=1",
        geometry: `${lon},${lat}`,
        geometryType: "esriGeometryPoint",
        inSR: "4326",
        spatialRel: "esriSpatialRelIntersects",
        distance: String(radiusMi * 1609.344),
        units: "esriSRUnit_Meter",
        outFields:
          "Offense_Datetime,UCR_Category,UCR_Description,Street_Address,Latitude,Longitude,Precinct,Ward,Crime_ID",
        orderByFields: "Offense_Datetime DESC",
        resultRecordCount: "1000",
        returnGeometry: "false",
        f: "json",
      })}`,
      15000
    );

    if (data?.error) {
      const msg =
        data.error.details?.join(" ") || data.error.message || "MPD data error";
      return NextResponse.json({ error: msg }, { status: 502 });
    }

    const end = Date.now();
    const start = end - days * DAY_MS;
    const seen = new Set<string>();

    const all: CrimeFeature[] = (data?.features ?? []).map(
      (f: { attributes: Record<string, unknown> }) => {
        const a = f.attributes;
        const fLat = typeof a.Latitude === "number" ? a.Latitude : null;
        const fLon = typeof a.Longitude === "number" ? a.Longitude : null;
        return {
          UCR_Category: String(a.UCR_Category ?? "").trim(),
          UCR_Description: String(a.UCR_Description ?? "").trim(),
          Street_Address: String(a.Street_Address ?? "").trim(),
          Offense_Datetime:
            typeof a.Offense_Datetime === "number" ? a.Offense_Datetime : null,
          Latitude: fLat,
          Longitude: fLon,
          Precinct: String(a.Precinct ?? ""),
          Ward: String(a.Ward ?? ""),
          Crime_ID: String(a.Crime_ID ?? ""),
          distanceMi:
            fLat !== null && fLon !== null
              ? parseFloat(distMi(lat, lon, fLat, fLon).toFixed(2))
              : null,
        };
      }
    );

    const features = all.filter((f) => {
      if (f.Offense_Datetime === null || f.Offense_Datetime < start) return false;
      // One report can list the same offense twice — keep one row per report+offense.
      const key = `${f.Crime_ID}|${f.UCR_Description}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const by_category: Record<string, number> = {};
    for (const f of features) {
      const cat = f.UCR_Category || "OTHER";
      by_category[cat] = (by_category[cat] ?? 0) + 1;
    }

    const newest = all.find((f) => f.Offense_Datetime !== null);
    const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

    const body: CrimesResponse = {
      address,
      matched,
      center: { lat, lon },
      days,
      radiusMi,
      total: features.length,
      by_category,
      features,
      date_range: { from: fmt(start), to: fmt(end) },
      latest_offense: newest?.Offense_Datetime ? fmt(newest.Offense_Datetime) : null,
    };

    return NextResponse.json(body, {
      headers: { "Cache-Control": "s-maxage=900, stale-while-revalidate=3600" },
    });
  } catch (err: unknown) {
    const msg =
      err instanceof Error
        ? err.name === "AbortError"
          ? "MPD data service took too long — try again."
          : err.message
        : String(err);
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}

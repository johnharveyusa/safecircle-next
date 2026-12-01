/**
 * app/api/services/route.ts
 *
 * Nearest police, fire station and hospital.
 *
 *   GET /api/services?lat=35.1689&lng=-89.9231
 *   GET /api/services?address=4128 Weymouth          (geocoded here)
 *   Optional: &suffix=Memphis, TN
 *
 * Order of sources, per category, so one failure never blanks the card:
 *   1. ESRI World Geocoder place search — free, no key, includes phone numbers
 *   2. Google Places (New API)          — if GOOGLE_MAPS_API_KEY is set
 *   3. Google Places (legacy Nearby)    — same key, older API
 *   4. OpenStreetMap Overpass, three mirrors, 8-second timeout each
 *
 * The page used to call overpass-api.de straight from the phone. That server
 * throttles busy users and its error replies carry no CORS header, so the
 * browser reported "Failed to fetch" and every card went blank.
 */

import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type Kind = "police" | "fire" | "hospital";

export interface NearbyService {
  name: string;
  address: string;
  phone: string;
  lat: number;
  lng: number;
  distanceMi: number;
  directionsUrl: string;
  source: "esri" | "google" | "osm";
}

const GEOCODE_URL =
  "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates";

const OVERPASS_MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

const FALLBACK_NAME: Record<Kind, string> = {
  police: "Police Station",
  fire: "Fire Station",
  hospital: "Hospital",
};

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

function directions(lat: number, lng: number) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

async function timedFetch(url: string, init: RequestInit = {}, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

// ── ESRI World Geocoder place search (free, fast, has phone numbers) ───────
// Same service the app already uses for addresses. Its categories include
// private businesses ("Accurate Law Enforcement", "Impact Fire Services",
// clinics and chiropractors under Hospital), so names are screened.
const ESRI_CATEGORY: Record<Kind, string> = {
  police: "Police Station",
  fire: "Fire Station",
  hospital: "Hospital",
};
const KEEP: Record<Kind, RegExp> = {
  police: /police|sheriff|precinct|\bMPD\b|\bSCSO\b|constable|public safety|station/i,
  fire: /fire (station|dept|department|house|rescue)|division of fire|fire\s*&\s*rescue|station\s*#?\d+|engine/i,
  hospital: /hospital|medical center|medical centre|emergency|\bER\b|regional one|le bonheur|methodist|baptist|st\.? jude|saint francis|st\.? francis/i,
};
const DROP: Record<Kind, RegExp> = {
  police: /accurate|coordinator|security|investigat|supply|training|academy|uniform|bail|bond|attorney|law (firm|office)/i,
  fire: /services|equipment|protection|sprinkler|extinguish|alarm|supply|inc\b|llc\b/i,
  hospital: /chiropract|clinic|dental|dentist|veterinar|animal|pharmacy|heart institute|imaging|therapy|urgent care|primary care|hospice|billing/i,
};

async function esriPlace(
  lat: number,
  lng: number,
  kind: Kind
): Promise<NearbyService | null> {
  const r = await timedFetch(
    `${GEOCODE_URL}?${new URLSearchParams({
      category: ESRI_CATEGORY[kind],
      location: `${lng},${lat}`,
      maxLocations: "25",
      outFields: "PlaceName,Place_addr,Phone,Distance",
      f: "json",
    })}`,
    {},
    6000
  );
  if (!r.ok) return null;
  const cands: any[] = (await r.json())?.candidates ?? [];
  const best = cands
    .map((c) => ({
      name: String(c.attributes?.PlaceName ?? ""),
      addr: String(c.attributes?.Place_addr ?? ""),
      phone: String(c.attributes?.Phone ?? ""),
      lat: c.location?.y as number,
      lng: c.location?.x as number,
    }))
    .filter((c) => KEEP[kind].test(c.name) && !DROP[kind].test(c.name))
    .filter((c) => typeof c.lat === "number" && typeof c.lng === "number")
    .map((c) => ({ ...c, d: distMi(lat, lng, c.lat, c.lng) }))
    .sort((a, b) => a.d - b.d)[0];
  if (!best) return null;
  return {
    name: best.name,
    address: best.addr,
    phone: best.phone,
    lat: best.lat,
    lng: best.lng,
    distanceMi: parseFloat(best.d.toFixed(2)),
    directionsUrl: directions(best.lat, best.lng),
    source: "esri",
  };
}

// ── Google Places (New) ────────────────────────────────────────────────────
const GOOGLE_TYPES: Record<Kind, string[]> = {
  police: ["police"],
  fire: ["fire_station"],
  hospital: ["hospital"],
};

async function googleNew(
  lat: number,
  lng: number,
  kind: Kind,
  key: string
): Promise<NearbyService | null> {
  const r = await timedFetch("https://places.googleapis.com/v1/places:searchNearby", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask":
        "places.displayName,places.formattedAddress,places.location,places.nationalPhoneNumber",
    },
    body: JSON.stringify({
      includedTypes: GOOGLE_TYPES[kind],
      maxResultCount: 5,
      rankPreference: "DISTANCE",
      locationRestriction: {
        circle: { center: { latitude: lat, longitude: lng }, radius: 40000 },
      },
    }),
  });
  if (!r.ok) return null;
  const j = await r.json();
  const p = j?.places?.[0];
  if (!p?.location) return null;
  const pLat = p.location.latitude;
  const pLng = p.location.longitude;
  return {
    name: p.displayName?.text || FALLBACK_NAME[kind],
    address: p.formattedAddress || "",
    phone: p.nationalPhoneNumber || "",
    lat: pLat,
    lng: pLng,
    distanceMi: parseFloat(distMi(lat, lng, pLat, pLng).toFixed(2)),
    directionsUrl: directions(pLat, pLng),
    source: "google",
  };
}

// ── Google Places (legacy) ─────────────────────────────────────────────────
async function googleLegacy(
  lat: number,
  lng: number,
  kind: Kind,
  key: string
): Promise<NearbyService | null> {
  const type = GOOGLE_TYPES[kind][0];
  const url =
    "https://maps.googleapis.com/maps/api/place/nearbysearch/json?" +
    new URLSearchParams({ location: `${lat},${lng}`, rankby: "distance", type, key });
  const r = await timedFetch(url);
  if (!r.ok) return null;
  const j = await r.json();
  const p = j?.results?.[0];
  if (!p?.geometry?.location) return null;
  const pLat = p.geometry.location.lat;
  const pLng = p.geometry.location.lng;
  return {
    name: p.name || FALLBACK_NAME[kind],
    address: p.vicinity || "",
    phone: "",
    lat: pLat,
    lng: pLng,
    distanceMi: parseFloat(distMi(lat, lng, pLat, pLng).toFixed(2)),
    directionsUrl: directions(pLat, pLng),
    source: "google",
  };
}

// ── OpenStreetMap Overpass ─────────────────────────────────────────────────
// One query for all three kinds; nwr = nodes, ways and relations, because many
// hospitals and stations are mapped as building outlines, not single points.
async function overpassAll(
  lat: number,
  lng: number
): Promise<Record<Kind, NearbyService | null> | null> {
  const R = 25000;
  const around = `(around:${R},${lat},${lng})`;
  const q = `[out:json][timeout:20];
(
  nwr[amenity=police]${around};
  nwr[office=police]${around};
  nwr[amenity=fire_station]${around};
  nwr[amenity=hospital]${around};
  nwr[healthcare=hospital]${around};
);
out center tags;`;

  for (const mirror of OVERPASS_MIRRORS) {
    try {
      const r = await timedFetch(mirror, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(q),
      });
      if (!r.ok) continue;
      const j = await r.json();
      const els: any[] = j?.elements ?? [];

      const pick = (kind: Kind): NearbyService | null => {
        const match = (t: Record<string, string>) =>
          kind === "police"
            ? t.amenity === "police" || t.office === "police"
            : kind === "fire"
            ? t.amenity === "fire_station"
            : t.amenity === "hospital" || t.healthcare === "hospital";

        const best = els
          .filter((e) => e.tags && match(e.tags))
          .map((e) => {
            const eLat = e.lat ?? e.center?.lat;
            const eLng = e.lon ?? e.center?.lon;
            return { e, eLat, eLng, d: distMi(lat, lng, eLat, eLng) };
          })
          .filter((x) => typeof x.eLat === "number" && typeof x.eLng === "number")
          .sort((a, b) => a.d - b.d)[0];

        if (!best) return null;
        const t = best.e.tags;
        const addr = [t["addr:housenumber"], t["addr:street"], t["addr:city"]]
          .filter(Boolean)
          .join(" ");
        return {
          name: t.name || t["official_name"] || FALLBACK_NAME[kind],
          address: addr,
          phone: t.phone || t["contact:phone"] || "",
          lat: best.eLat,
          lng: best.eLng,
          distanceMi: parseFloat(best.d.toFixed(2)),
          directionsUrl: directions(best.eLat, best.eLng),
          source: "osm",
        };
      };

      return { police: pick("police"), fire: pick("fire"), hospital: pick("hospital") };
    } catch {
      // timeout or network error — try the next mirror
    }
  }
  return null;
}

async function geocode(address: string, suffix: string) {
  const single = /,/.test(address) ? address : `${address}, ${suffix}`;
  const r = await timedFetch(
    `${GEOCODE_URL}?${new URLSearchParams({
      SingleLine: single,
      maxLocations: "1",
      f: "json",
    })}`
  );
  if (!r.ok) return null;
  const c = (await r.json())?.candidates?.[0];
  return c ? { lat: c.location.y as number, lng: c.location.x as number, label: c.address as string } : null;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  let lat = parseFloat(sp.get("lat") ?? "");
  let lng = parseFloat(sp.get("lng") ?? sp.get("lon") ?? "");
  const address = (sp.get("address") ?? "").trim();
  const suffix = (sp.get("suffix") ?? "Memphis, TN").trim();
  let label = "";

  if (isNaN(lat) || isNaN(lng)) {
    if (!address) {
      return NextResponse.json(
        { error: "Send lat and lng, or an address." },
        { status: 400 }
      );
    }
    const g = await geocode(address, suffix).catch(() => null);
    if (!g) {
      return NextResponse.json(
        { error: `Could not find "${address}" on the map.` },
        { status: 404 }
      );
    }
    ({ lat, lng, label } = g);
  }

  const key = process.env.GOOGLE_MAPS_API_KEY ?? "";
  const kinds: Kind[] = ["police", "fire", "hospital"];
  const result: Record<Kind, NearbyService | null> = {
    police: null,
    fire: null,
    hospital: null,
  };

  await Promise.all(
    kinds.map(async (k) => {
      result[k] = await esriPlace(lat, lng, k).catch(() => null);
      if (!result[k] && key) {
        result[k] =
          (await googleNew(lat, lng, k, key).catch(() => null)) ??
          (await googleLegacy(lat, lng, k, key).catch(() => null));
      }
    })
  );

  if (kinds.some((k) => !result[k])) {
    const osm = await overpassAll(lat, lng);
    if (osm) for (const k of kinds) result[k] = result[k] ?? osm[k];
  }

  const found = kinds.filter((k) => result[k]).length;
  return NextResponse.json(
    {
      ...result,
      center: { lat, lng },
      label,
      error: found === 0 ? "Map services are busy right now — tap Retry." : undefined,
    },
    {
      status: 200,
      headers: { "Cache-Control": "s-maxage=86400, stale-while-revalidate=604800" },
    }
  );
}

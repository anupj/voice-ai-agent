/**
 * Emergency Services Location & Directions Utilities
 * Uses OpenStreetMap's free APIs (Nominatim for geocoding, OSRM for routing)
 */

// Types
export interface Location {
  lat: number;
  lon: number;
  display_name: string;
}

export interface EmergencyService {
  name: string;
  address: string;
  distance: number; // in meters
  lat: number;
  lon: number;
}

export interface RouteStep {
  instruction: string;
  distance: number; // in meters
  duration: number; // in seconds
}

/**
 * Geocode a location string (e.g., "Manchester city centre") to coordinates
 */
export async function geocodeLocation(locationQuery: string): Promise<Location | null> {
  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('q', locationQuery);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', '1');
    url.searchParams.set('countrycodes', 'gb'); // UK only for better results

    const response = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'EmergencyVoiceAgent/1.0' // Required by Nominatim
      }
    });

    if (!response.ok) return null;

    const data = await response.json();
    if (!data || data.length === 0) return null;

    const result = data[0];
    return {
      lat: parseFloat(result.lat),
      lon: parseFloat(result.lon),
      display_name: result.display_name
    };
  } catch (error) {
    console.error('Geocoding error:', error);
    return null;
  }
}

/**
 * Find nearest hospital or police station using Overpass API (OpenStreetMap data)
 */
export async function findNearestEmergencyService(
  lat: number,
  lon: number,
  serviceType: 'hospital' | 'police'
): Promise<EmergencyService | null> {
  try {
    // Overpass query to find nearest emergency service within 10km
    const radius = 10000; // 10km in meters
    const amenityTag = serviceType === 'hospital' ? 'hospital' : 'police';

    const query = `
      [out:json][timeout:10];
      (
        node["amenity"="${amenityTag}"](around:${radius},${lat},${lon});
        way["amenity"="${amenityTag}"](around:${radius},${lat},${lon});
        relation["amenity"="${amenityTag}"](around:${radius},${lat},${lon});
      );
      out center 5;
    `;

    const response = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      body: query,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });

    if (!response.ok) return null;

    const data = await response.json();
    if (!data.elements || data.elements.length === 0) return null;

    // Find the closest one
    let closest: EmergencyService | null = null;
    let minDistance = Infinity;

    for (const element of data.elements) {
      // Get coordinates (handle nodes vs ways/relations)
      const elementLat = element.lat || element.center?.lat;
      const elementLon = element.lon || element.center?.lon;

      if (!elementLat || !elementLon) continue;

      const distance = calculateDistance(lat, lon, elementLat, elementLon);

      if (distance < minDistance) {
        minDistance = distance;
        closest = {
          name: element.tags?.name || `${serviceType === 'hospital' ? 'Hospital' : 'Police Station'}`,
          address: formatAddress(element.tags),
          distance: distance,
          lat: elementLat,
          lon: elementLon
        };
      }
    }

    return closest;
  } catch (error) {
    console.error('Emergency service search error:', error);
    return null;
  }
}

/**
 * Get simple verbal directions using OSRM (Open Source Routing Machine)
 */
export async function getDirections(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number
): Promise<RouteStep[] | null> {
  try {
    // Using OSRM demo server (for production, consider self-hosting)
    const url = `https://router.project-osrm.org/route/v1/foot/${fromLon},${fromLat};${toLon},${toLat}?overview=false&steps=true`;

    const response = await fetch(url);
    if (!response.ok) return null;

    const data = await response.json();
    if (!data.routes || data.routes.length === 0) return null;

    const route = data.routes[0];
    const steps: RouteStep[] = [];

    // Process each leg and its steps
    for (const leg of route.legs) {
      for (const step of leg.steps) {
        // Simplify and verbalize the instruction
        const instruction = simplifyInstruction(step.maneuver.type, step.name || '');

        steps.push({
          instruction,
          distance: step.distance,
          duration: step.duration
        });
      }
    }

    return steps;
  } catch (error) {
    console.error('Directions error:', error);
    return null;
  }
}

/**
 * Format directions into easy-to-understand verbal instructions
 * Returns a SUMMARY suitable for voice - not overwhelming step-by-step
 */
export function formatVerbalDirections(steps: RouteStep[], destination: string): string {
  if (!steps || steps.length === 0) {
    return `I'm sorry, I couldn't generate directions to ${destination}.`;
  }

  // Get total distance and time
  const totalDistance = steps.reduce((sum, step) => sum + step.distance, 0);
  const totalDuration = steps.reduce((sum, step) => sum + step.duration, 0);

  // For voice, just give SUMMARY - not overwhelming step-by-step
  const distanceText = formatDistance(totalDistance);
  const durationText = formatDuration(totalDuration);

  // Simple, conversational summary
  let verbal = `The nearest place is ${destination}. It's about ${distanceText} away. `;
  verbal += `That should take around ${durationText} walking. `;

  // Only give the FIRST major step to get them started
  const importantSteps = steps.filter((step) => step.distance > 50);
  if (importantSteps.length > 0) {
    verbal += `${importantSteps[0].instruction}. `;
  }

  // Offer options instead of dumping all directions
  verbal += `Would you like me to guide you step by step? Or should I help you call someone for a ride?`;

  return verbal;
}

/**
 * Get detailed step-by-step directions (only if user requests them)
 */
export function formatDetailedDirections(steps: RouteStep[]): string {
  if (!steps || steps.length === 0) {
    return "I don't have detailed directions available.";
  }

  let verbal = "Okay, here are the step by step directions. ";

  // Only include steps longer than 50m to avoid micro-instructions
  const importantSteps = steps.filter((step) => step.distance > 50);
  const maxSteps = Math.min(5, importantSteps.length); // Still limit to avoid overwhelming

  for (let i = 0; i < maxSteps; i++) {
    const step = importantSteps[i];
    verbal += `Step ${i + 1}. ${step.instruction}. `;

    if (step.distance > 100) {
      verbal += `Continue for ${formatDistance(step.distance)}. `;
    }
  }

  verbal += `Let me know if you need me to repeat any of that.`;

  return verbal;
}

// Helper functions

function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  // Haversine formula for distance between two points
  const R = 6371e3; // Earth's radius in meters
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

function formatAddress(tags: any): string {
  if (!tags) return '';

  const parts = [];
  if (tags['addr:street']) parts.push(tags['addr:street']);
  if (tags['addr:city']) parts.push(tags['addr:city']);
  if (tags['addr:postcode']) parts.push(tags['addr:postcode']);

  return parts.length > 0 ? parts.join(', ') : 'Address not available';
}

function simplifyInstruction(type: string, streetName: string): string {
  const street = streetName ? ` onto ${streetName}` : '';

  switch (type) {
    case 'depart':
      return `Start by heading${street}`;
    case 'turn':
    case 'new name':
      return `Turn${street}`;
    case 'continue':
      return `Continue straight${street}`;
    case 'arrive':
      return `You will arrive at your destination`;
    case 'fork':
      return `At the fork, keep going${street}`;
    case 'roundabout':
      return `At the roundabout${street}`;
    case 'rotary':
      return `At the roundabout${street}`;
    default:
      return `Continue${street}`;
  }
}

function formatDistance(meters: number): string {
  if (meters < 1000) {
    return `${Math.round(meters)} meters`;
  } else {
    const km = (meters / 1000).toFixed(1);
    return `${km} kilometers`;
  }
}

function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return `${minutes} minute${minutes !== 1 ? 's' : ''}`;
  } else {
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    return `${hours} hour${hours !== 1 ? 's' : ''}${remainingMinutes > 0 ? ` and ${remainingMinutes} minutes` : ''}`;
  }
}

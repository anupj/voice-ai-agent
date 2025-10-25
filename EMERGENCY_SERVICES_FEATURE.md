# Emergency Services Location Feature

This document explains the new emergency services directions feature added to the crisis support voice agent.

## Overview

The voice agent can now help callers find and get directions to the nearest hospital or police station using free OpenStreetMap APIs. This feature is particularly useful for crisis situations where someone needs to physically reach emergency services.

## How It Works

When a caller asks for directions to a hospital or police station, the agent will:

1. **Ask for location** if not already provided (e.g., "Where are you right now?")
2. **Geocode the location** using OpenStreetMap's Nominatim API
3. **Find nearest emergency service** using Overpass API (searches within 10km radius)
4. **Calculate walking directions** using OSRM (Open Source Routing Machine)
5. **Provide verbal directions** in simple, clear English suitable for voice

## Example Conversation Flow

**User:** "I need to get to a hospital"

**Agent:** "Okay, I can help you find the nearest hospital. Where are you right now? Can you give me a landmark or postcode?"

**User:** "I'm near Manchester Piccadilly station"

**Agent:** "Let me find the nearest hospital for you. One moment."

*[Agent uses the find_emergency_service tool]*

**Agent:** "The nearest hospital is Manchester Royal Infirmary. It's about one point two kilometers away, which should take around fifteen minutes. Start by heading south onto Piccadilly. Continue for three hundred meters. Turn left onto Portland Street. Continue for five hundred meters. You should arrive at Manchester Royal Infirmary. If you need me to repeat that, just ask."

## Technical Implementation

### Files Created/Modified

1. **`/app/utils/emergency-services.ts`** (NEW)
   - Core utility functions for geocoding, finding services, and routing
   - Uses free OpenStreetMap APIs (no API keys required)

2. **`/app/api/agent/route.ts`** (MODIFIED)
   - Added `find_emergency_service` tool
   - Integrated with existing crisis support tools

3. **`layercode.config.json`** (MODIFIED)
   - Updated system prompt to include emergency services guidance

### APIs Used (All Free)

#### 1. Nominatim (Geocoding)
- **Endpoint:** `https://nominatim.openstreetmap.org/search`
- **Purpose:** Convert location descriptions to coordinates
- **Rate Limit:** 1 request/second (suitable for our use case)
- **No API key required**

#### 2. Overpass API (Emergency Services Search)
- **Endpoint:** `https://overpass-api.de/api/interpreter`
- **Purpose:** Find hospitals and police stations from OpenStreetMap data
- **Searches within 10km radius**
- **No API key required**

#### 3. OSRM (Routing)
- **Endpoint:** `https://router.project-osrm.org/route/v1/foot/`
- **Purpose:** Calculate walking directions between two points
- **Mode:** Pedestrian routing (foot)
- **No API key required**

## Key Functions

### `geocodeLocation(locationQuery: string)`
Converts a location string (e.g., "Manchester city centre", "M1 2WD") into coordinates.

```typescript
const location = await geocodeLocation("Manchester Piccadilly");
// Returns: { lat: 53.4770, lon: -2.2310, display_name: "..." }
```

### `findNearestEmergencyService(lat, lon, serviceType)`
Finds the nearest hospital or police station within 10km.

```typescript
const service = await findNearestEmergencyService(53.4770, -2.2310, 'hospital');
// Returns: { name, address, distance, lat, lon }
```

### `getDirections(fromLat, fromLon, toLat, toLon)`
Gets step-by-step walking directions.

```typescript
const directions = await getDirections(53.4770, -2.2310, 53.4880, -2.2450);
// Returns: [{ instruction, distance, duration }, ...]
```

### `formatVerbalDirections(steps, destination)`
Converts route steps into voice-friendly directions.

```typescript
const verbal = formatVerbalDirections(steps, "Manchester Royal Infirmary");
// Returns: "Here are the directions to Manchester Royal Infirmary. It's about..."
```

## Tool Definition

The `find_emergency_service` tool accepts:

```typescript
{
  location: string,        // e.g., "Manchester city centre", "near Piccadilly", "M1 2WD"
  serviceType: 'hospital' | 'police'
}
```

The tool will:
- Send `stream.data({ isSearching: true })` while searching
- Send `stream.data({ isSearching: false, serviceFound: service })` when found
- Return a verbal message with directions to be spoken

## Error Handling

The implementation includes robust error handling:

1. **Location not found:** Asks user for more details
2. **No service found:** Suggests calling 999 for immediate help
3. **Routing fails:** Provides basic distance/location info
4. **API errors:** Graceful fallback with 999 recommendation

Example fallback response:
```
"I'm having trouble accessing location services right now. For immediate emergency assistance, please dial 999."
```

## Safety Considerations

### Always Prioritize 999
The agent is instructed to:
- Recommend 999 for **immediate emergencies**
- Use this feature for situations where someone **can safely travel** to a facility
- Never delay critical emergency response

### UK-Specific
- Geocoding is limited to UK (`countrycodes=gb`)
- Emergency numbers referenced are UK-specific (999, 111)
- Can be adapted for other countries by modifying the geocoding parameters

## Testing the Feature

### Test Phrases
Try these with the voice agent:

- "I need to get to a hospital"
- "Where's the nearest police station?"
- "Can you give me directions to the nearest hospital?"
- "I'm in Manchester and need to find a hospital"

### Expected Behavior

1. Agent asks for location if not provided
2. Agent says "One moment" while searching
3. Agent provides:
   - Name of facility
   - Distance
   - Estimated walking time
   - Step-by-step directions (simplified for voice)
4. Agent offers to repeat if needed

## UI Integration

The tool sends data events that can be used in the frontend:

```typescript
// In your React component
const {} = useLayercodeAgent({
  agentId: process.env.NEXT_PUBLIC_LAYERCODE_AGENT_ID!,
  authorizeSessionEndpoint: "/api/authorize",
  onDataMessage: (data) => {
    if (data.isSearching) {
      // Show searching indicator
      console.log("Searching for", data.searchType);
    }
    if (data.serviceFound) {
      // Could display on map, show details, etc.
      console.log("Found:", data.serviceFound);
    }
  }
});
```

## Limitations & Future Enhancements

### Current Limitations
- Walking directions only (could add driving/transit)
- 10km search radius (could be configurable)
- Limited to 5 verbal steps (to keep voice response manageable)
- Uses demo OSRM server (should self-host for production at scale)

### Potential Enhancements
1. **Add driving directions** for users who need car routes
2. **Real-time traffic** awareness
3. **Public transport options** using transit APIs
4. **Save locations** for follow-up conversations
5. **Send SMS** with written directions
6. **What3words integration** for more precise locations
7. **Multi-language support** for non-English speakers

## Production Considerations

### Rate Limits
- **Nominatim:** 1 req/sec (suitable for voice use case, typically 1-2 requests per conversation)
- **Overpass API:** No hard limit, but be respectful
- **OSRM demo server:** Consider self-hosting for high volume

### Self-Hosting (Recommended for Production)
For production scale, consider self-hosting:
- **OSRM:** https://github.com/Project-OSRM/osrm-backend
- **Nominatim:** https://github.com/osm-search/Nominatim
- Ensures reliability and removes rate limits

### Privacy
All APIs used are public and don't require authentication. Location data is:
- Only used temporarily for the current request
- Not stored by this application
- Sent to OpenStreetMap services (which have their own privacy policies)

## Support

For issues or questions about this feature:
1. Check the console logs for error messages
2. Verify the location format (try using postcodes for best results)
3. Test with known locations first
4. Ensure external API calls are not blocked by firewall

## License & Attribution

This feature uses OpenStreetMap data and services:
- **OpenStreetMap:** © OpenStreetMap contributors (ODbL license)
- **OSRM:** Open Source Routing Machine
- **Nominatim:** OpenStreetMap Nominatim

As required by OpenStreetMap's license, any public deployment should include appropriate attribution.

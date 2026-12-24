type LocatedStop = { point: { lat: number; lon: number } };

export function googleMapsRouteLinks(stops: LocatedStop[]): string[] {
  const links: string[] = [];
  // Up to 10 addresses per Google Maps link (start, 8 stops, end).
  // Overlap the endpoint so every stop is included when opening a long route in parts.
  for (let start = 0; start < stops.length - 1; start += 9) {
    const part = stops.slice(start, start + 10);
    const location = (stop: LocatedStop) => `${stop.point.lat},${stop.point.lon}`;
    const params = new URLSearchParams({
      api: '1',
      travelmode: 'driving',
      origin: location(part[0]),
      destination: location(part[part.length - 1]),
    });
    if (part.length > 2) params.set('waypoints', part.slice(1, -1).map(location).join('|'));
    links.push(`https://www.google.com/maps/dir/?${params}`);
  }
  return links;
}

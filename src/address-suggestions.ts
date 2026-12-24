import { nominatimAddressMatches, type Point } from './public-services';

export type AddressSuggestion = { address: string; displayName: string; point: Point };
export type AddressReview = { original: string; suggestions: AddressSuggestion[]; isOrigin: boolean; isFixedEnd: boolean };
export type ReviewChoices = Record<string, number>;

const suffix = /\s+(?:street|st\.?|road|rd\.?|avenue|ave\.?|drive|dr\.?|lane|ln\.?|boulevard|blvd\.?|court|ct\.?|circle|cir\.?|place|pl\.?|way|terrace|ter\.?|trail|trl\.?|parkway|pkwy\.?)$/i;
const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export function alternativeAddressQuery(original: string) {
  // Only simplify the street suffix, never the building number, direction, or locality.
  // Ambiguous/unstructured input is left for the user to edit, not guessed.
  const parts = original.split(',').map((part) => part.trim());
  if (parts.length !== 3 || !parts[1]) return null;
  const street = parts[0].match(/^(\d+[a-z]?(?:-\d+[a-z]?)?)\s+(.+)$/i);
  const region = parts[2].match(/^([a-z][a-z ]*?)(?:\s+(\d{5})(?:-\d{4})?)?$/i);
  if (!street || !region || !suffix.test(street[2])) return null;
  const road = street[2].replace(suffix, '').trim();
  if (!road) return null;
  return {
    query: [`${street[1]} ${road}`, parts[1], parts[2]].join(', '),
    houseNumber: street[1],
    road,
    city: parts[1],
    state: region[1].trim(),
    postcode: region[2],
  };
}

export async function findAddressSuggestions(search: NonNullable<ReturnType<typeof alternativeAddressQuery>>): Promise<AddressSuggestion[]> {
  const matches = await nominatimAddressMatches(search.query);
  const seen = new Set<string>();
  const suggestions: AddressSuggestion[] = [];
  for (const match of matches) {
    const a = match.address;
    const city = a.city || a.town || a.village || a.municipality;
    const stateCode = a['ISO3166-2-lvl4']?.replace(/^US-/, '');
    const sameState = search.state.length === 2
      ? stateCode?.toUpperCase() === search.state.toUpperCase()
      : normalize(a.state || '') === normalize(search.state);
    if (a.country_code !== 'us' || !a.house_number || !a.road || !city || !a.state) continue;
    if (normalize(a.house_number) !== normalize(search.houseNumber)
      || normalize(a.road.replace(suffix, '')) !== normalize(search.road)
      || normalize(city) !== normalize(search.city) || !sameState
      || (search.postcode && a.postcode?.slice(0, 5) !== search.postcode)) continue;
    const address = `${a.house_number} ${a.road}, ${city}, ${stateCode || a.state}${a.postcode ? ` ${a.postcode}` : ''}`;
    const key = `${normalize(address)}|${match.point.lat},${match.point.lon}`;
    if (seen.has(key)) continue;
    seen.add(key);
    suggestions.push({ address, displayName: match.displayName, point: match.point });
  }
  return suggestions;
}

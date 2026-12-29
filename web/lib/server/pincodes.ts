/* Where a pincode is. India Post gives each group of pincodes that share their first three digits to one area, so three digits
   are enough to know the state and to turn away numbers that cannot exist. It is not a list of every single pincode: the
   courier's own list of places it serves should be checked as well once there is a courier account. */

const AREAS: readonly (readonly [states: readonly string[], prefixes: string])[] = [
  [['Delhi'], '110'],
  [['Haryana'], '121-127 131-136'],
  [['Punjab'], '141-148 150-152'],
  [['Punjab', 'Chandigarh'], '140'],
  [['Chandigarh', 'Punjab'], '160'],
  [['Himachal Pradesh'], '171-177'],
  [['Jammu and Kashmir'], '180-185 190-193'],
  [['Ladakh'], '194'],
  [['Uttar Pradesh'], '201-212 221-234 241-243 245 250-251 261 271-277 281-285'],
  [['Uttar Pradesh', 'Uttarakhand'], '244 246-247 262'],
  [['Uttarakhand'], '248-249 263'],
  [['Rajasthan'], '301-307 311-314 321-328 331-335 341-345'],
  [['Gujarat'], '360-361 363-365 370 380-385 387-395'],
  [['Gujarat', 'Dadra and Nagar Haveli and Daman and Diu'], '362 396'],
  [['Maharashtra'], '400-402 410-416 421-425 431 440-445'],
  [['Goa'], '403'],
  [['Madhya Pradesh'], '450-458 460-466 470-477 480-488'],
  [['Chhattisgarh'], '490-497'],
  [['Telangana'], '500-506 508-509'],
  [['Telangana', 'Andhra Pradesh'], '507'],
  [['Andhra Pradesh'], '515-518 520-524 530-532 534-535'],
  [['Andhra Pradesh', 'Puducherry'], '533'],
  [['Karnataka'], '560-564 570-577 580-587 590-591'],
  [['Tamil Nadu'], '600-604 606 608 610-614 620-632 635-639 641-643'],
  [['Puducherry', 'Tamil Nadu'], '605'],
  [['Tamil Nadu', 'Puducherry'], '607 609'],
  [['Kerala'], '670-672 676-681 683-686 688-695'],
  [['Kerala', 'Puducherry'], '673'],
  [['Kerala', 'Lakshadweep'], '682'],
  [['West Bengal'], '700 711-713 721-723 731-736 741-743'],
  [['Sikkim'], '737'],
  [['Andaman and Nicobar Islands'], '744'],
  [['Odisha'], '751-770'],
  [['Assam'], '781-782 784-785 787-788'],
  [['Assam', 'Meghalaya'], '783'],
  [['Assam', 'Arunachal Pradesh'], '786'],
  [['Arunachal Pradesh'], '790-792'],
  [['Meghalaya'], '793-794'],
  [['Manipur'], '795'],
  [['Mizoram'], '796'],
  [['Nagaland'], '797-798'],
  [['Tripura'], '799'],
  [['Bihar'], '800-805 811-812 821 823-824 841-848 851-855'],
  [['Bihar', 'Jharkhand'], '813'],
  [['Jharkhand', 'Bihar'], '814'],
  [['Jharkhand'], '815-816 822 825-829 831-835'],
];

/* A state as it must be written on an invoice, or nothing when it is not one. */
const STATES = new Map(AREAS.flatMap(([states]) => states).map((name) => [name.toLowerCase(), name]));
export const stateNamed = (text: string): string => STATES.get(text.trim().replace(/\s+/g, ' ').toLowerCase()) ?? '';

/* Only where nearly every pincode that begins this way is in the one city. Anywhere else the city is left to the customer. */
const CITIES: Readonly<Record<string, string>> = {
  110: 'New Delhi', 121: 'Faridabad', 122: 'Gurugram', 141: 'Ludhiana', 143: 'Amritsar', 144: 'Jalandhar', 1600: 'Chandigarh', 171: 'Shimla', 180: 'Jammu', 190: 'Srinagar',
  2010: 'Ghaziabad', 2013: 'Noida', 208: 'Kanpur', 211: 'Prayagraj', 221: 'Varanasi', 226: 'Lucknow', 2480: 'Dehradun', 250: 'Meerut', 282: 'Agra',
  302: 'Jaipur', 305: 'Ajmer', 313: 'Udaipur', 324: 'Kota', 342: 'Jodhpur', 360: 'Rajkot', 380: 'Ahmedabad', 390: 'Vadodara', 395: 'Surat',
  4000: 'Mumbai', 4001: 'Mumbai', 4006: 'Thane', 4007: 'Navi Mumbai', 4110: 'Pune', 4220: 'Nashik', 440: 'Nagpur', 452: 'Indore', 462: 'Bhopal', 474: 'Gwalior', 482: 'Jabalpur', 492: 'Raipur',
  500: 'Hyderabad', 506: 'Warangal', 520: 'Vijayawada', 530: 'Visakhapatnam', 522: 'Guntur', 560: 'Bengaluru', 570: 'Mysuru', 575: 'Mangaluru', 590: 'Belagavi',
  600: 'Chennai', 6050: 'Puducherry', 620: 'Tiruchirappalli', 625: 'Madurai', 636: 'Salem', 641: 'Coimbatore', 6730: 'Kozhikode', 680: 'Thrissur', 6820: 'Kochi', 6950: 'Thiruvananthapuram',
  700: 'Kolkata', 711: 'Howrah', 7340: 'Siliguri', 751: 'Bhubaneswar', 753: 'Cuttack', 781: 'Guwahati', 793: 'Shillong', 795: 'Imphal', 799: 'Agartala', 800: 'Patna', 826: 'Dhanbad', 831: 'Jamshedpur', 834: 'Ranchi',
};

const OTHER_NAMES: Readonly<Record<string, string>> = {
  delhi: 'new delhi', bombay: 'mumbai', madras: 'chennai', calcutta: 'kolkata', bangalore: 'bengaluru', mysore: 'mysuru', mangalore: 'mangaluru', belgaum: 'belagavi',
  gurgaon: 'gurugram', allahabad: 'prayagraj', banaras: 'varanasi', benares: 'varanasi', baroda: 'vadodara', poona: 'pune', nasik: 'nashik', vizag: 'visakhapatnam', cochin: 'kochi',
  ernakulam: 'kochi', trivandrum: 'thiruvananthapuram', calicut: 'kozhikode', trichur: 'thrissur', trichy: 'tiruchirappalli', pondicherry: 'puducherry', gauhati: 'guwahati',
};

const statesByPrefix = new Map<string, readonly string[]>();
for (const [states, prefixes] of AREAS) {
  for (const part of prefixes.split(' ')) {
    const [from, to = from] = part.split('-').map(Number);
    for (let n = from ?? 0; n <= (to ?? 0); n += 1) statesByPrefix.set(String(n), states);
  }
}

export interface Place { states: string[]; city: string }

/* Null for a number that is not a delivery pincode. Army post (numbers from 9) is not served by couriers. */
export function placeOf(pincode: string): Place | null {
  if (!/^[1-8]\d{5}$/.test(pincode) || pincode.endsWith('000')) return null;
  const states = statesByPrefix.get(pincode.slice(0, 3));
  return states ? { states: [...states], city: CITIES[pincode.slice(0, 4)] ?? CITIES[pincode.slice(0, 3)] ?? '' } : null;
}

const cityKey = (city: string): string => {
  const plain = city.trim().toLowerCase().replace(/\s+/g, ' ');
  return OTHER_NAMES[plain] ?? plain;
};
const stateOfCity = new Map(Object.entries(CITIES).map(([prefix, city]) => [city.toLowerCase(), statesByPrefix.get(prefix.slice(0, 3))?.[0] ?? '']));

export const PINCODE_PROBLEM = 'We could not find that pincode. Please check it.';

/* What is wrong between a pincode, a city and a state, in words to show beside each field. */
export function placeProblems({ pincode, city, state }: { pincode: string; city: string; state: string }): Record<string, string> {
  const place = placeOf(pincode);
  if (!place) return { pincode: PINCODE_PROBLEM };
  const where = place.city ? `${place.city}, ${place.states[0]}` : place.states.join(' or ');
  const problems: Record<string, string> = {};
  const known = stateOfCity.get(cityKey(city));
  if (known && !place.states.includes(known)) problems.city = `Pincode ${pincode} is in ${where}. Check the city or the pincode.`;
  if (!place.states.includes(state)) problems.state = state ? `Pincode ${pincode} is in ${where}.` : 'Choose your state.';
  return problems;
}

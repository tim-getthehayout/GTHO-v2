/**
 * @file Signup hardening (Refs OI-0342, brief §3) — country and US state lists for the signup form and
 * the profile questions. Codes only (ISO 3166-1 alpha-2 and USPS state codes); the country label comes
 * from Intl.DisplayNames in the person's language, with the code as the fallback. No DOM, no imports.
 */

/** ISO 3166-1 alpha-2 codes (officially assigned). */
export const COUNTRY_CODES = Object.freeze((
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ '
  + 'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR '
  + 'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP '
  + 'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT '
  + 'MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW '
  + 'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG '
  + 'UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' '));

/** The 50 states and DC (brief §3.1: "a US state / DC dropdown"). */
export const US_STATES = Object.freeze([
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'],
  ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'], ['DC', 'District of Columbia'], ['FL', 'Florida'],
  ['GA', 'Georgia'], ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'],
  ['IA', 'Iowa'], ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'],
  ['MD', 'Maryland'], ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'],
  ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'], ['NV', 'Nevada'], ['NH', 'New Hampshire'],
  ['NJ', 'New Jersey'], ['NM', 'New Mexico'], ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'],
  ['OH', 'Ohio'], ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'], ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'],
  ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington'], ['WV', 'West Virginia'], ['WI', 'Wisconsin'],
  ['WY', 'Wyoming'],
].map(([code, name]) => Object.freeze({ code, name })));

const US_STATE_CODES = new Set(US_STATES.map((s) => s.code));
const COUNTRY_SET = new Set(COUNTRY_CODES);

export const isCountryCode = (code) => typeof code === 'string' && COUNTRY_SET.has(code);
export const isUsStateCode = (code) => typeof code === 'string' && US_STATE_CODES.has(code);

/**
 * Countries as {code, name}, sorted by name, United States first (most GTHO farms are in the US).
 * @param {string} [locale]
 */
export function countryOptions(locale = 'en', Intl_ = globalThis.Intl) {
  let names = null;
  try { names = typeof Intl_?.DisplayNames === 'function' ? new Intl_.DisplayNames([locale], { type: 'region' }) : null; } catch { names = null; }
  const label = (code) => {
    try { return names?.of(code) || code; } catch { return code; }
  };
  const all = COUNTRY_CODES.map((code) => ({ code, name: label(code) })).sort((a, b) => a.name.localeCompare(b.name));
  const us = all.find((c) => c.code === 'US');
  return [us, ...all.filter((c) => c.code !== 'US')];
}

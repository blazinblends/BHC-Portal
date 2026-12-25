// Illustrated icons for the desktop tiles (white + yellow on the red tile). Each one shows what the module is about.
const Y = '#ffc61a'
const ART = {
  // Production & Supply: a delivery truck carrying the Blazin' flame (blends made in-house, delivered to the stores)
  production: (
    <>
      <path d="M3 50h58" stroke="#fff" strokeOpacity=".45" strokeWidth="2" strokeLinecap="round" />
      <path d="M2 26h6M0 32h7M3 38h5" stroke="#fff" strokeOpacity=".7" strokeWidth="2.2" strokeLinecap="round" />
      <rect x="10" y="16" width="31" height="26" rx="3.5" fill="#fff" fillOpacity=".14" stroke="#fff" strokeWidth="2.6" />
      <path d="M41 24h9.5a2 2 0 0 1 1.6.8l6.4 8.4a2 2 0 0 1 .5 1.3V42H41z" fill="#fff" fillOpacity=".14" stroke="#fff" strokeWidth="2.6" strokeLinejoin="round" />
      <path d="M45 28.5h5l4 5h-9z" fill="#fff" fillOpacity=".85" />
      <path d="M25.5 18.5c1.8 4.2 6.8 6 6.8 11.8a6.8 6.8 0 0 1-13.6 0c0-3.2 1.6-5 3.3-6.6.5 2.2 1.6 3.4 2.8 3.4-.2-3.4 0-6 .7-8.6z" fill={Y} />
      <path d="M25.5 28.4c1.2 1.7 3 2.6 3 4.6a3 3 0 0 1-6 0c0-1.4.9-2.4 1.8-3.2.3.7.7 1 1.2 1z" fill="#d7141a" />
      <circle cx="20" cy="45" r="5" fill="#d7141a" stroke="#fff" strokeWidth="2.6" />
      <circle cx="50" cy="45" r="5" fill="#d7141a" stroke="#fff" strokeWidth="2.6" />
    </>
  ),
  // Evaluations: a scorecard clipboard with checked items and a star rating badge
  evaluations: (
    <>
      <rect x="11" y="9" width="34" height="47" rx="4" fill="#fff" fillOpacity=".14" stroke="#fff" strokeWidth="2.6" />
      <rect x="20" y="5" width="16" height="8" rx="2.5" fill="#fff" />
      <path d="m16.5 23 2.6 2.6 4.6-5" stroke={Y} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="m16.5 33 2.6 2.6 4.6-5" stroke={Y} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M27.5 23h11M27.5 33h11M17 43.5h12" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="47" cy="46" r="11" fill={Y} stroke="#d7141a" strokeWidth="2.5" />
      <path d="m47 39.6 1.9 3.9 4.3.6-3.1 3 .7 4.2-3.8-2-3.8 2 .7-4.2-3.1-3 4.3-.6z" fill="#d7141a" />
    </>
  ),
  // Store Inventory: a stockroom shelf with stacked cases and a count checklist
  inventory: (
    <>
      <path d="M6 54V12M44 54V12" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M6 24h38M6 39h38M6 53h38" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <rect x="10" y="13" width="13" height="10" rx="1.5" fill="#fff" fillOpacity=".14" stroke="#fff" strokeWidth="2.2" />
      <rect x="25" y="16" width="11" height="7" rx="1.5" fill={Y} />
      <rect x="10" y="29" width="11" height="9" rx="1.5" fill={Y} />
      <rect x="23" y="27" width="15" height="11" rx="1.5" fill="#fff" fillOpacity=".14" stroke="#fff" strokeWidth="2.2" />
      <rect x="12" y="44" width="14" height="8" rx="1.5" fill="#fff" fillOpacity=".14" stroke="#fff" strokeWidth="2.2" />
      <rect x="38" y="30" width="22" height="28" rx="3.5" fill="#d7141a" stroke="#fff" strokeWidth="2.4" />
      <rect x="44" y="27" width="10" height="5" rx="2" fill="#fff" />
      <path d="m42 39 2 2 3.5-3.8M42 48 44 50l3.5-3.8" stroke={Y} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M50.5 39.5h6M50.5 48.5h6" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
    </>
  ),
  // Finances (management): a P&L sheet with rising bars, a trend line and a dollar coin
  finances: (
    <>
      <rect x="6" y="8" width="38" height="46" rx="4" fill="#fff" fillOpacity=".14" stroke="#fff" strokeWidth="2.6" />
      <path d="M12 16h18M12 22h12" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <rect x="12" y="38" width="5" height="10" rx="1.2" fill="#fff" />
      <rect x="20" y="33" width="5" height="15" rx="1.2" fill="#fff" />
      <rect x="28" y="29" width="5" height="19" rx="1.2" fill={Y} />
      <path d="m11 33 8-6 7 3 10-9" stroke={Y} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M31 21h5v5" stroke={Y} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle cx="47" cy="45" r="12" fill={Y} stroke="#1e7b36" strokeWidth="2.5" />
      <path d="M50.6 40.6c-.8-1-2.1-1.6-3.6-1.6-2.1 0-3.6 1.1-3.6 2.8 0 3.9 7.4 2.1 7.4 5.9 0 1.8-1.6 3-3.8 3-1.6 0-3-.7-3.8-1.8M47 36.8v2.2M47 51.1v2.1" stroke="#1e7b36" strokeWidth="2.4" strokeLinecap="round" fill="none" />
    </>
  ),
}
export const hasArt = (key) => !!ART[key]
export default function ModuleArt({ name, size = 64 }) {
  return <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">{ART[name]}</svg>
}

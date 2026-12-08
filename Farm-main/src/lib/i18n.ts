export type AppLanguage = 'tl' | 'en' | 'ceb';

export const LANGUAGE_STORAGE_KEY = 'alpasfarm_language';

export interface LanguageOption {
  code: AppLanguage;
  shortLabel: string;
  label: string;
  nativeLabel: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'tl', shortLabel: 'TL', label: 'Tagalog', nativeLabel: 'Tagalog' },
  { code: 'en', shortLabel: 'EN', label: 'English', nativeLabel: 'English' },
  { code: 'ceb', shortLabel: 'BIS', label: 'Bisaya', nativeLabel: 'Bisaya' },
];

export function isAppLanguage(value: unknown): value is AppLanguage {
  return value === 'tl' || value === 'en' || value === 'ceb';
}

type TranslationPair = { en: string; ceb: string };

/**
 * Exact UI string dictionary keyed by the app's canonical Tagalog/mixed source text.
 */
const EXACT_TRANSLATIONS: Record<string, TranslationPair> = {
  // ── Navigation & Page Titles ──────────────────────────────────────────────
  'Kalagayan': { en: 'Dashboard', ceb: 'Kahimtang' },
  'Kalagayan ng Bukid': { en: 'Farm Overview', ceb: 'Kahimtang sa Uma' },
  'Kalagayan ng Bukid (Dashboard)': { en: 'Farm Overview (Dashboard)', ceb: 'Kahimtang sa Uma (Dashboard)' },
  'Mga Hayop': { en: 'Animals', ceb: 'Mga Hayop' },
  'Hayop': { en: 'Animals', ceb: 'Hayop' },
  'Kambing at Tupa': { en: 'Goats & Sheep', ceb: 'Kanding ug Karnero' },
  'Kambing / Tupa': { en: 'Goat / Sheep', ceb: 'Kanding / Karnero' },
  'Mga Namatay na Hayop': { en: 'Mortality Records', ceb: 'Mga Namatay nga Hayop' },
  'Camera sa Gate': { en: 'Gate Camera', ceb: 'Kamera sa Gate' },
  'Camera sa Pasukan': { en: 'Gate Camera', ceb: 'Kamera sa Pagsulod' },
  'Camera sa Gate (Live CCTV)': { en: 'Gate Camera (Live CCTV)', ceb: 'Kamera sa Gate (Live CCTV)' },
  'Suriin ang Hayop': { en: 'Health Screening', ceb: 'Susiha ang Hayop' },
  'Suriin ang Hayop (AI Scanner)': { en: 'Health Screening (AI Scanner)', ceb: 'Susiha ang Hayop (AI Scanner)' },
  'Gamot at Gamit': { en: 'Inventory & Supplies', ceb: 'Tambal ug Gamit' },
  'Gamot at Gamit (Imbentaryo)': { en: 'Inventory & Supplies', ceb: 'Tambal ug Gamit (Imbentaryo)' },
  'Imbentaryo': { en: 'Inventory', ceb: 'Imbentaryo' },
  'Pagpaparami': { en: 'Breeding', ceb: 'Pagsanay' },
  'Pagpaparami (Breeding)': { en: 'Breeding', ceb: 'Pagsanay (Breeding)' },
  'Pagpaparami ng Kambing at Tupa': { en: 'Goat & Sheep Breeding', ceb: 'Pagsanay sa Kanding ug Karnero' },
  'Bakuna': { en: 'Vaccinations', ceb: 'Bakuna' },
  'Mga Bakuna': { en: 'Vaccinations', ceb: 'Mga Bakuna' },
  'Gamutan': { en: 'Treatments', ceb: 'Pagtambal' },
  'Mga Gamutan': { en: 'Treatments', ceb: 'Mga Pagtambal' },
  'Treatment Records': { en: 'Treatment Records', ceb: 'Rekord sa Pagtambal' },
  'Benta': { en: 'Sales', ceb: 'Halina' },
  'Benta ng Kambing at Tupa': { en: 'Goat & Sheep Sales', ceb: 'Halina sa Kanding ug Karnero' },
  'Mga Paalala': { en: 'Daily Alerts', ceb: 'Mga Pahinumdom' },
  'Mga paalala': { en: 'Alerts', ceb: 'Mga pahinumdom' },
  'Operasyon': { en: 'Operations', ceb: 'Operasyon' },
  'Mga Ulat at Tala': { en: 'Reports & Records', ceb: 'Mga Taho ug Rekord' },
  'Mga Ulat': { en: 'Reports', ceb: 'Mga Taho' },
  'Kasaysayan': { en: 'Activity Log', ceb: 'Kasaysayan' },
  'Kasaysayan ng Bukid': { en: 'Farm Activity Log', ceb: 'Kasaysayan sa Uma' },
  'Kasaysayan ng Bukid (Activity Log)': { en: 'Farm Activity Log', ceb: 'Kasaysayan sa Uma (Activity Log)' },
  'Talaan ng mga Gawain (Activity Log)': { en: 'Activity Log', ceb: 'Listahan sa mga Buluhaton (Activity Log)' },
  'Aking Profile': { en: 'My Profile', ceb: 'Akong Profile' },
  'Aking Profile at Settings': { en: 'My Profile & Settings', ceb: 'Akong Profile ug Settings' },
  'Mga Itinagong Tala': { en: 'Archived Records', ceb: 'Mga Gitagong Rekord' },
  'Mga Naka-archive': { en: 'Archived Records', ceb: 'Mga Naka-archive' },
  'Katulong sa Bukid': { en: 'AI Farm Assistant', ceb: 'Katabang sa Uma' },
  'Katulong sa Bukid (AI Chat)': { en: 'AI Farm Assistant (AI Chat)', ceb: 'Katabang sa Uma (AI Chat)' },
  'Iba Pa': { en: 'More', ceb: 'Uban Pa' },
  'Iba pa': { en: 'More', ceb: 'Uban pa' },
  'Admin Dashboard': { en: 'Admin Dashboard', ceb: 'Admin Dashboard' },
  'Mga User at Bukid': { en: 'Users & Farms', ceb: 'Mga User ug Uma' },
  'Mga User': { en: 'Users', ceb: 'Mga User' },
  'Datos ng Sistema': { en: 'System Data', ceb: 'Datos sa Sistema' },
  'Datos': { en: 'Data', ceb: 'Datos' },
  'Mga Mensahe': { en: 'Support Messages', ceb: 'Mga Mensahe' },
  'Mga Mensahe (Support Inbox)': { en: 'Support Messages (Inbox)', ceb: 'Mga Mensahe (Support Inbox)' },
  'Mga Mensahe ng Magsasaka': { en: 'Farmer Support Messages', ceb: 'Mga Mensahe sa Mag-uuma' },
  'Sistema at Seguridad': { en: 'System & Security', ceb: 'Sistema ug Seguridad' },
  'Sistema': { en: 'System', ceb: 'Sistema' },
  'Mga Setting': { en: 'Settings', ceb: 'Mga Setting' },
  'Mga module at setting ng admin': { en: 'Admin modules and settings', ceb: 'Mga module ug setting sa admin' },
  'Mga module at setting ng bukid': { en: 'Farm modules and settings', ceb: 'Mga module ug setting sa uma' },
  'Makipag-ugnay sa Admin': { en: 'Contact Admin', ceb: 'Kontaka ang Admin' },
  'Mag-logout': { en: 'Sign Out', ceb: 'Mag-logout' },
  'Mag-logout ka na ba?': { en: 'Sign out now?', ceb: 'Mogawas na ka?' },
  'Sigurado ka bang gusto mong lumabas sa account mo? Kailangan mong mag-sign in muli para ma-access ang ALPASFARM.': {
    en: 'Are you sure you want to sign out of your account? You will need to sign in again to access ALPASFARM.',
    ceb: 'Sigurado ka ba nga mogawas sa imong account? Kinahanglan ka mag-sign in pag-usab aron ma-access ang ALPASFARM.',
  },
  'Oo, mag-logout': { en: 'Yes, Sign Out', ceb: 'Oo, Mag-logout' },
  'Huwag muna': { en: 'Cancel', ceb: 'Ayaw usa' },
  'Huwag Muna': { en: 'Cancel', ceb: 'Ayaw Usa' },

  // ── Header Search & Notifications ─────────────────────────────────────────
  'Maghanap ng alaga, tag ID, gamit, o ulat...': {
    en: 'Search animals, tag ID, supplies, or reports...',
    ceb: 'Pangita ug hayop, tag ID, gamit, o taho...',
  },
  'Maghanap ng user, bukid, o module ng sistema...': {
    en: 'Search users, farms, or system modules...',
    ceb: 'Pangita ug user, uma, o module sa sistema...',
  },
  'Mga Alagang Hayop': { en: 'Farm Animals', ceb: 'Mga Alagang Hayop' },
  'Mabilisang Puntahan': { en: 'Quick Navigation', ceb: 'Daling Adtoan' },
  'May bagong paalala': { en: 'You have new alerts', ceb: 'Adunay bag-ong pahinumdom' },
  'Walang bagong paalala': { en: 'No new alerts', ceb: 'Walay bag-ong pahinumdom' },
  'Nabasa lahat': { en: 'Mark all read', ceb: 'Nabasa na tanan' },
  'Wala pang paalala.': { en: 'No alerts yet.', ceb: 'Wala pay pahinumdom.' },
  'Tingnan ang lahat ng paalala': { en: 'View all alerts', ceb: 'Tan-awa tanang pahinumdom' },
  'I-marka bilang nabasa': { en: 'Mark as read', ceb: 'Markahi nga nabasa' },
  'Walang nahanap': { en: 'No results found', ceb: 'Walay nakit-an' },

  // ── Auth Page ─────────────────────────────────────────────────────────────
  'Maligayang Pagbabalik sa ALPAS FARM': { en: 'Welcome Back to ALPAS FARM', ceb: 'Maayong Pagbalik sa ALPAS FARM' },
  'Simulan ang Digital na Pag-aalaga sa Bukid': { en: 'Start Digital Livestock Farming', ceb: 'Sugdi ang Digital nga Pag-atiman sa Uma' },
  'Ligtas na Pagbawi ng Iyong Account': { en: 'Secure Account Recovery', ceb: 'Luwas nga Pagbawi sa Imong Account' },
  'Gumawa ng libreng farm account para sa profile ng bawat kambing at tupa, AI health check, at automated gate counting.': {
    en: 'Create a free farm account for goat and sheep profiles, AI health checks, and automated gate counting.',
    ceb: 'Paghimo og libreng farm account alang sa profile sa matag kanding ug karnero, AI health check, ug automated gate counting.',
  },
  'Magpapadala kami ng secure link sa iyong rehistradong email address para ma-update agad ang password.': {
    en: 'We will send a secure link to your registered email address so you can update your password right away.',
    ceb: 'Magpadala kami og luwas nga link sa imong rehistradong email address aron ma-update dayon ang password.',
  },
  'Bantayan ang kalusugan ng kawan, mga bakuna, pagpaparami, gate camera, at kita sa isang mabilis na sistema.': {
    en: 'Monitor herd health, vaccinations, breeding, gate camera, and sales in one fast system.',
    ceb: 'Bantayi ang kahimsog sa panon, mga bakuna, pagsanay, kamera sa gate, ug halina sa usa ka paspas nga sistema.',
  },
  'Auto-identify sa camera at maagang pagsusuri ng sintomas': {
    en: 'Camera auto-identification and early symptom screening',
    ceb: 'Auto-identify sa kamera ug sayong pagsusi sa mga simtomas',
  },
  'Automated Camera sa Gate': { en: 'Automated Gate Camera', ceb: 'Automated nga Kamera sa Gate' },
  'Real-time pagbilang at session monitoring ng kulungan': {
    en: 'Real-time herd counting and pen session monitoring',
    ceb: 'Real-time nga pag-ihap ug pagmonitor sa kulongan',
  },
  'Analytics ng Kawan at Benta': { en: 'Herd & Sales Analytics', ceb: 'Analytics sa Panon ug Halina' },
  'Kumpletong talaan ng bakuna, gamutan, at ulat': {
    en: 'Complete vaccination, treatment, and farm reports',
    ceb: 'Kompletong rekord sa bakuna, pagtambal, ug mga taho',
  },
  'Magandang araw!': { en: 'Welcome!', ceb: 'Maayong adlaw!' },
  'Gumawa ng Account': { en: 'Create Account', ceb: 'Paghimo og Account' },
  'Magsimula sa ALPASFARM': { en: 'Get started with ALPASFARM', ceb: 'Pagsugod sa ALPASFARM' },
  'Mag-sign in sa iyong account': { en: 'Sign in to your account', ceb: 'Mag-sign in sa imong account' },
  'Mag-sign In': { en: 'Sign In', ceb: 'Mag-sign In' },
  'Mag-sign Up': { en: 'Sign Up', ceb: 'Mag-sign Up' },
  'Pumapasok na…': { en: 'Signing in…', ceb: 'Nagasulod…' },
  'Ginagawa ang account…': { en: 'Creating account…', ceb: 'Nagahimo og account…' },
  'Nakalimutan ang Password?': { en: 'Forgot Password?', ceb: 'Nakalimot sa Password?' },
  'Ilagay ang iyong password': { en: 'Enter your password', ceb: 'Isulod ang imong password' },
  'I-type muli ang password': { en: 'Re-enter your password', ceb: 'Isulat pag-usab ang password' },
  'I-type muli ang bagong password': { en: 'Re-enter new password', ceb: 'Isulat pag-usab ang bag-ong password' },
  'Hindi bababa sa 8 karakter': { en: 'At least 8 characters', ceb: 'Labing menos 8 ka karakter' },
  'o mag-sign in gamit ang Gmail': { en: 'or sign in with Gmail', ceb: 'o mag-sign in gamit ang Gmail' },
  'Magpatuloy gamit ang Google': { en: 'Continue with Google', ceb: 'Padayon gamit ang Google' },
  'o magrehistro gamit ang Gmail': { en: 'or register with Gmail', ceb: 'o magparehistro gamit ang Gmail' },
  'Magrehistro gamit ang Google': { en: 'Sign up with Google', ceb: 'Magparehistro gamit ang Google' },
  'I-reset ang Password': { en: 'Reset Password', ceb: 'I-reset ang Password' },
  'Ilagay ang iyong rehistradong email upang makatanggap ng secure reset link.': {
    en: 'Enter your registered email to receive a secure reset link.',
    ceb: 'Isulod ang imong rehistradong email aron makadawat og luwas nga reset link.',
  },
  'Ipinapadala ang Reset Link…': { en: 'Sending Reset Link…', ceb: 'Nagapadala sa Reset Link…' },
  'Ipadala ang Link sa Pag-reset': { en: 'Send Reset Link', ceb: 'Ipadala ang Reset Link' },
  'Naipadala na ang Reset Link!': { en: 'Reset Link Sent!', ceb: 'Napadala na ang Reset Link!' },
  'Bumalik sa Mag-sign In': { en: 'Back to Sign In', ceb: 'Balik sa Sign In' },
  'Ipadala Muli ang Verification Link': { en: 'Resend Verification Link', ceb: 'Ipadala Pag-usab ang Verification Link' },
  'Ipinapadala…': { en: 'Sending…', ceb: 'Nagapadala…' },
  'Lakas:': { en: 'Strength:', ceb: 'Kalig-on:' },
  'Kumpirmahin ang Password': { en: 'Confirm Password', ceb: 'Kumpirmaha ang Password' },
  'Kumpirmahin ang Password *': { en: 'Confirm Password *', ceb: 'Kumpirmaha ang Password *' },
  'Hindi magkatugma ang kumpirmasyon ng password.': { en: 'Password confirmation does not match.', ceb: 'Wala magkatugma ang kumpirmasyon sa password.' },
  'Palitan ang CAPTCHA': { en: 'Refresh CAPTCHA', ceb: 'Ilisi ang CAPTCHA' },
  'Pangalan *': { en: 'Full Name *', ceb: 'Ngalan *' },

  // ── Dashboard ─────────────────────────────────────────────────────────────
  'Tingnan ang katayuan at mga kailangang asikasuhin para sa iyong mga alaga.': {
    en: 'View herd status and urgent tasks for your animals.',
    ceb: 'Tan-awa ang kahimtang ug mga kinahanglang atimanon alang sa imong mga hayop.',
  },
  'Tingnan ang mga kailangang asikasuhin para sa mga alaga.': {
    en: 'Check urgent tasks and updates for your livestock.',
    ceb: 'Tan-awa ang mga kinahanglang atimanon alang sa mga hayop.',
  },
  'Mga alaga sa bukid': { en: 'Active farm animals', ceb: 'Mga hayop sa uma' },
  'Kalusugan': { en: 'Health', ceb: 'Kahimsog' },
  'Maayos': { en: 'Healthy', ceb: 'Maayo' },
  'Suriin': { en: 'Needs Check', ceb: 'Susiha' },
  'Walang kailangang suriin': { en: 'No animals need attention', ceb: 'Walay kinahanglang susihon' },
  'Namatay na Kambing': { en: 'Deceased Goats', ceb: 'Namatay nga Kanding' },
  'Namatay na Tupa': { en: 'Deceased Sheep', ceb: 'Namatay nga Karnero' },
  'Kabuuang namatay': { en: 'Total Mortality', ceb: 'Kinatibuk-ang Namatay' },
  'Analytics ng Bukid': { en: 'Farm Analytics', ceb: 'Analytics sa Uma' },
  'Live na buod ng benta, kawan, bakuna, at operasyon mula sa buong sistema.': {
    en: 'Live summary of sales, herd, vaccinations, and operations across the system.',
    ceb: 'Live nga sumaryo sa halina, panon, bakuna, ug operasyon gikan sa tibuok sistema.',
  },
  'Kabuuang Benta': { en: 'Total Sales', ceb: 'Kinatibuk-ang Halina' },
  'Bakuna at Pag-aanak': { en: 'Vaccines & Breeding', ceb: 'Bakuna ug Pagsanay' },
  'Benta bawat buwan (Huling 6 na buwan)': { en: 'Monthly Sales (Last 6 Months)', ceb: 'Halina matag bulan (Katapusang 6 ka bulan)' },
  'Aktuwal na kita mula sa talaan ng pagbebenta': { en: 'Actual revenue from recorded sales', ceb: 'Aktwal nga kita gikan sa rekord sa halina' },
  'Wala pang naitalang benta para maipakita ang buwanang trend.': {
    en: 'No recorded sales yet to display monthly trend.',
    ceb: 'Wala pay natala nga halina aron ipakita ang binulan nga trend.',
  },
  'Buksan ang Benta': { en: 'Open Sales', ceb: 'Ablihi ang Halina' },
  'Katayuan ng Kawan at Operasyon': { en: 'Herd & Operations Status', ceb: 'Kahimtang sa Panon ug Operasyon' },
  'Pindutin ang bawat kategorya para tingnan ang buong talaan': {
    en: 'Click any category to view the full records',
    ceb: 'Pindota ang matag kategorya aron makita ang tibuok rekord',
  },
  'Kambing vs Tupa': { en: 'Goats vs Sheep', ceb: 'Kanding batok Karnero' },
  'Kalusugan ng Kawan': { en: 'Herd Health', ceb: 'Kahimsog sa Panon' },
  'Iskedyul ng Bakuna': { en: 'Vaccination Schedule', ceb: 'Iskedyul sa Bakuna' },
  'Walang nakatakdang bakuna': { en: 'No scheduled vaccinations', ceb: 'Walay nakatakdang bakuna' },
  'Stock at Gate Activity': { en: 'Stock & Gate Activity', ceb: 'Stock ug Kalihokan sa Gate' },
  'Kinukuha ang tala ng bukid...': { en: 'Loading farm records...', ceb: 'Gikuha ang rekord sa uma...' },
  'Hindi makuha ang tala ng bukid.': { en: 'Unable to load farm records.', ceb: 'Dili makuha ang rekord sa uma.' },
  'Subukang muli para makita ang pinakabagong impormasyon.': {
    en: 'Try again to load the latest information.',
    ceb: 'Sulayi pag-usab aron makita ang pinakabag-ong impormasyon.',
  },

  // ── Common Buttons, Actions, Table Columns, Statuses ──────────────────────
  'Magdagdag ng Kambing o Tupa': { en: 'Add Goat or Sheep', ceb: 'Pagdugang og Kanding o Karnero' },
  'Magbenta ng Kambing o Tupa': { en: 'Sell Goat or Sheep', ceb: 'Ibaligya ang Kanding o Karnero' },
  'Magdagdag ng Gamit': { en: 'Add Supply / Item', ceb: 'Pagdugang og Gamit' },
  'Mag-record ng Gamutan': { en: 'Record Treatment', ceb: 'Pagrekord og Pagtambal' },
  'Magtala ng Namatay': { en: 'Record Mortality', ceb: 'Pagrekord og Namatay' },
  'Bagong Silang': { en: 'Register Newborn', ceb: 'Bag-ong Natawo' },
  'Bagong Breeding Record': { en: 'New Breeding Record', ceb: 'Bag-ong Rekord sa Pagsanay' },
  'Magdagdag ng Bakuna': { en: 'Add Vaccination', ceb: 'Pagdugang og Bakuna' },
  'I-download PDF': { en: 'Download PDF', ceb: 'I-download PDF' },
  'I-download': { en: 'Download', ceb: 'I-download' },
  'I-download ang PNG': { en: 'Download PNG', ceb: 'I-download ang PNG' },
  'I-print': { en: 'Print', ceb: 'I-print' },
  'I-print ang ulat': { en: 'Print Report', ceb: 'I-print ang taho' },
  'I-print ang Resibo': { en: 'Print Receipt', ceb: 'I-print ang Resibo' },
  'I-print ang Tag Card': { en: 'Print Tag Card', ceb: 'I-print ang Tag Card' },
  'I-refresh': { en: 'Refresh', ceb: 'I-refresh' },
  'I-edit': { en: 'Edit', ceb: 'I-edit' },
  'I-edit ang Record': { en: 'Edit Record', ceb: 'I-edit ang Rekord' },
  'I-save': { en: 'Save', ceb: 'I-save' },
  'I-save ang Pagbabago': { en: 'Save Changes', ceb: 'I-save ang mga Kausaban' },
  'Burahin': { en: 'Delete', ceb: 'Papasa' },
  'Burahin ang Record': { en: 'Delete Record', ceb: 'Papasa ang Rekord' },
  'Burahin ang alaga?': { en: 'Archive this animal?', ceb: 'Itago kining hayop?' },
  'Itago': { en: 'Archive', ceb: 'Itago' },
  'Ibalik': { en: 'Restore', ceb: 'Ibalik' },
  'Isara': { en: 'Close', ceb: 'Sirado' },
  'Bumalik': { en: 'Back', ceb: 'Balik' },
  'Kanselahin': { en: 'Cancel', ceb: 'Kanselahon' },
  'Kumpirmahin': { en: 'Confirm', ceb: 'Kumpirmaha' },
  'Ituloy': { en: 'Continue', ceb: 'Padayon' },
  'Subukan muli': { en: 'Try Again', ceb: 'Sulayi Pag-usab' },
  'Tingnan ang detalye': { en: 'View Details', ceb: 'Tan-awa ang Detalye' },
  'Tingnan ang kasaysayan': { en: 'View History', ceb: 'Tan-awa ang Kasaysayan' },
  'Iba pang aksyon': { en: 'More actions', ceb: 'Uban pang aksyon' },
  'Nakaraang pahina': { en: 'Previous page', ceb: 'Miaging panid' },
  'Susunod na pahina': { en: 'Next page', ceb: 'Sunod nga panid' },
  'Kopyahin ang sagot': { en: 'Copy reply', ceb: 'Kopyaha ang tubag' },
  'Itama ang Status': { en: 'Correct Status', ceb: 'Tarunga ang Status' },
  'Paliwanag sa pagwawasto': { en: 'Correction notes', ceb: 'Katin-awan sa pagtul-id' },

  // ── Table Headers & Form Labels ───────────────────────────────────────────
  'Petsa': { en: 'Date', ceb: 'Petsa' },
  'Petsa:': { en: 'Date:', ceb: 'Petsa:' },
  'Aksyon': { en: 'Actions', ceb: 'Aksyon' },
  'Mga Aksyon': { en: 'Actions', ceb: 'Mga Aksyon' },
  'Pangalan': { en: 'Name', ceb: 'Ngalan' },
  'Pangalan ng Supling': { en: 'Offspring Name', ceb: 'Ngalan sa Anak' },
  'Uri': { en: 'Species', ceb: 'Matang' },
  'Uri:': { en: 'Type:', ceb: 'Matang:' },
  'Uri (Kambing o Tupa)': { en: 'Species (Goat or Sheep)', ceb: 'Matang (Kanding o Karnero)' },
  'Lahi': { en: 'Breed', ceb: 'Kaliwat' },
  'Lahi (Opsyonal)': { en: 'Breed (Optional)', ceb: 'Kaliwat (Opsyonal)' },
  'Opsyonal': { en: 'Optional', ceb: 'Opsyonal' },
  'Opsyonal — pumili o mag-type ng lahi...': { en: 'Optional — choose or type breed...', ceb: 'Opsyonal — pilia o isulat ang kaliwat...' },
  'Kasarian': { en: 'Sex', ceb: 'Sekso' },
  'Kasarian (Sex)': { en: 'Sex', ceb: 'Sekso' },
  'Babae': { en: 'Female', ceb: 'Babaye' },
  'Lalaki': { en: 'Male', ceb: 'Lalaki' },
  'Babae (Inahin)': { en: 'Female (Doe / Ewe)', ceb: 'Babaye (Inahan)' },
  'Lalaki (Barako)': { en: 'Male (Buck / Ram)', ceb: 'Lalaki (Laki)' },
  'Kambing': { en: 'Goat', ceb: 'Kanding' },
  'Tupa': { en: 'Sheep', ceb: 'Karnero' },
  'Kambing (Goat)': { en: 'Goat', ceb: 'Kanding (Goat)' },
  'Tupa (Sheep)': { en: 'Sheep', ceb: 'Karnero (Sheep)' },
  'Timbang': { en: 'Weight', ceb: 'Timbang' },
  'Timbang (kg)': { en: 'Weight (kg)', ceb: 'Timbang (kg)' },
  'Katayuan': { en: 'Status', ceb: 'Kahimtang' },
  'Tala': { en: 'Notes', ceb: 'Nota' },
  'Mga Tala': { en: 'Notes', ceb: 'Mga Nota' },
  'Mga Tala / Notes': { en: 'Notes', ceb: 'Mga Nota' },
  'Iba pang detalye (opsyonal)': { en: 'Other details (optional)', ceb: 'Uban pang detalye (opsyonal)' },
  'Dahilan': { en: 'Cause / Reason', ceb: 'Hinungdan' },
  'Dami': { en: 'Quantity', ceb: 'Gidaghanon' },
  'Dosis': { en: 'Dosage', ceb: 'Dosis' },
  'Presyo': { en: 'Price', ceb: 'Presyo' },
  'Halaga': { en: 'Value', ceb: 'Bili' },
  'Resulta': { en: 'Result', ceb: 'Resulta' },
  'Gawain': { en: 'Action', ceb: 'Buluhaton' },
  'Naitala ni': { en: 'Recorded by', ceb: 'Narekord ni' },
  'Bago': { en: 'New', ceb: 'Bag-o' },
  'Dati': { en: 'Previous', ceb: 'Kaniadto' },
  'Aktibo': { en: 'Active', ceb: 'Aktibo' },
  'Nabenta': { en: 'Sold', ceb: 'Nabaligya' },
  'Namatay': { en: 'Deceased', ceb: 'Namatay' },
  'NAMATAY NA': { en: 'DECEASED', ceb: 'NAMATAY NA' },
  'Naka-archive': { en: 'Archived', ceb: 'Naka-archive' },
  'Walang lahi': { en: 'No breed specified', ceb: 'Walay kaliwat' },
  'Walang nakatakda': { en: 'None scheduled', ceb: 'Walay nakatakda' },
  'Lahat ng Uri': { en: 'All Species', ceb: 'Tanang Matang' },
  'Lahat ng Status': { en: 'All Statuses', ceb: 'Tanang Status' },
  'Lahat ng gawain': { en: 'All actions', ceb: 'Tanang buluhaton' },
  'Lahat ng gumawa': { en: 'All users', ceb: 'Tanang nagbuhat' },
  'Numero ng Eartag (Auto)': { en: 'Eartag Number (Auto)', ceb: 'Numero sa Eartag (Auto)' },
  'Awtomatikong nakatakda sa bakanteng numero (maaari ring palitan).': {
    en: 'Automatically assigned to the lowest unused number (editable).',
    ceb: 'Awtomatikong gitakda sa labing ubos nga bakanteng numero (mahimo usab ilisan).',
  },
  'Petsa ng Kapanganakan': { en: 'Date of Birth', ceb: 'Petsa sa Pagkatawo' },
  'Petsa ng pagkamatay': { en: 'Date of Death', ceb: 'Petsa sa Pagkamatay' },
  'Araw ng Pagpapalahi': { en: 'Breeding Date', ceb: 'Petsa sa Pagsanay' },
  'Inaasahang Panganganak': { en: 'Expected Birth Date', ceb: 'Gilaumang Panganak' },
  'Petsa ng Bakuna': { en: 'Vaccination Date', ceb: 'Petsa sa Bakuna' },
  'Pangalan ng Bakuna': { en: 'Vaccine Name', ceb: 'Ngalan sa Bakuna' },
  'Susunod na Bakuna': { en: 'Next Vaccination', ceb: 'Sunod nga Bakuna' },
  'Nabakunahan': { en: 'Vaccinated', ceb: 'Nabakunahan' },
  'Petsa ng Pagbigay': { en: 'Date Given', ceb: 'Petsa sa Paghatag' },
  'Natitirang Araw': { en: 'Days Left', ceb: 'Nabilin nga Adlaw' },
  'Petsa ng Benta:': { en: 'Sale Date:', ceb: 'Petsa sa Halina:' },
  'Bumibili:': { en: 'Buyer:', ceb: 'Mamamalit:' },
  'Timbang Bago Ibenta:': { en: 'Weight Before Sale:', ceb: 'Timbang Sa Dili Pa Ibaligya:' },
  'Presyo bawat Kilo:': { en: 'Price per Kilo:', ceb: 'Presyo matag Kilo:' },
  'Petsa mula': { en: 'Date from', ceb: 'Petsa gikan' },
  'Petsa hanggang': { en: 'Date to', ceb: 'Petsa hangtod' },
  'Salain...': { en: 'Filter...', ceb: 'Salain...' },
  'Maghanap ng pangalan, eartag, o lahi...': { en: 'Search name, eartag, or breed...', ceb: 'Pangita og ngalan, eartag, o kaliwat...' },
  'Maghanap ng animal, ID, breed, o item...': { en: 'Search animal, ID, breed, or item...', ceb: 'Pangita og hayop, ID, kaliwat, o gamit...' },
  'Maghanap sa kasaysayan...': { en: 'Search activity history...', ceb: 'Pangita sa kasaysayan...' },
  'Hanapin ang pangalan ng gamit o supplier...': { en: 'Search item name or supplier...', ceb: 'Pangita og ngalan sa gamit o supplier...' },

  // ── Reports, Inventory, Breeding, Mortality, Treatments, Settings ─────────
  'Pangkalahatang Ulat': { en: 'Overview Report', ceb: 'Kinatibuk-ang Taho' },
  'Benta Report': { en: 'Sales Report', ceb: 'Taho sa Halina' },
  'Mga Uri ng Ulat': { en: 'Report Types', ceb: 'Mga Matang sa Taho' },
  'Walang datos para sa ulat na ito': { en: 'No data for this report', ceb: 'Walay datos alang niining taho' },
  'Subukang baguhin ang petsa o filter para makita ang mga talaan.': {
    en: 'Try changing the date range or filter to view records.',
    ceb: 'Sulayi pag-ilis sa petsa o filter aron makita ang mga rekord.',
  },
  'Tingnan at itala ang mga gamutang naibigay sa mga alaga.': {
    en: 'View and record treatments administered to your animals.',
    ceb: 'Tan-awa ug irekord ang mga pagtambal nga gihatag sa mga hayop.',
  },
  'Mga naitalang kambing at tupa. Nananatili ang buong kasaysayan ng bawat hayop.': {
    en: 'Recorded mortality cases. Full history of each animal is preserved.',
    ceb: 'Mga natala nga namatay nga kanding ug karnero. Nagpabilin ang tibuok kasaysayan sa matag hayop.',
  },
  'Pamamahala sa pagbebenta ng kambing at tupa at kita ng bukid.': {
    en: 'Manage goat and sheep sales and farm revenue.',
    ceb: 'Pagdumala sa pagbaligya sa kanding ug karnero ug kita sa uma.',
  },
  'Mga bakuna, gamot, kagamitan, at suplay para sa mga kambing at tupa.': {
    en: 'Vaccines, medicines, tools, and supplies for goats and sheep.',
    ceb: 'Mga bakuna, tambal, gamit, ug suplay alang sa mga kanding ug karnero.',
  },
  'Mahahalagang Tala ng Bukid': { en: 'Key Farm Inventory', ceb: 'Importante nga Imbentaryo sa Uma' },
  'Alagang Hayop': { en: 'Livestock', ceb: 'Alagang Hayop' },
  'Gamot at Bakuna': { en: 'Medicine & Vaccines', ceb: 'Tambal ug Bakuna' },
  'Kalusugan at Gamot': { en: 'Health & Medicine', ceb: 'Kahimsog ug Tambal' },
  'Suplay': { en: 'Supplies', ceb: 'Suplay' },
  'Suplay para sa Alaga': { en: 'Animal Supplies', ceb: 'Suplay sa Hayop' },
  'Kagamitan': { en: 'Equipment', ceb: 'Kagamitan' },
  'Gamit sa Bukid': { en: 'Farm Equipment', ceb: 'Gamit sa Uma' },
  'Paubos na Stock': { en: 'Low Stock', ceb: 'Nagkahurot nga Stock' },
  'Kailangang Restock': { en: 'Needs Restock', ceb: 'Kinahanglan i-Restock' },
  'Kasalukuyang stock': { en: 'Current stock', ceb: 'Kasamtangang stock' },
  'Gamitin': { en: 'Use Stock', ceb: 'Gamiton' },
  'Dagdag stock': { en: 'Add Stock', ceb: 'Dugang Stock' },
  'Itala ang tapon o bawas': { en: 'Record Waste / Deduction', ceb: 'Irekord ang Bawas o Usik' },
  'Walang natagpuang gamit o supply': { en: 'No supplies or items found', ceb: 'Walay nakit-ang gamit o suplay' },
  'Pangalan ng gamit': { en: 'Item Name', ceb: 'Ngalan sa Gamit' },
  'Uri ng gamit': { en: 'Category', ceb: 'Matang sa Gamit' },
  'Sukat o yunit': { en: 'Unit', ceb: 'Sukod o Yunit' },
  'Wala pang breeding records.': { en: 'No breeding records yet.', ceb: 'Wala pay rekord sa pagsanay.' },
  'Personal na Impormasyon': { en: 'Personal Information', ceb: 'Personal nga Impormasyon' },
  'Nakarehistrong Email / Gmail': { en: 'Registered Email / Gmail', ceb: 'Rehistradong Email / Gmail' },
  'Palitan ang Email / Gmail': { en: 'Change Email / Gmail', ceb: 'Ilisi ang Email / Gmail' },
  'Palitan ang Password': { en: 'Change Password', ceb: 'Ilisi ang Password' },
  'Bagong Email / Gmail Address': { en: 'New Email / Gmail Address', ceb: 'Bag-ong Email / Gmail Address' },
  'Bagong Password': { en: 'New Password', ceb: 'Bag-ong Password' },
  'Numero ng Telepono': { en: 'Phone Number', ceb: 'Numero sa Telepono' },
  'Lokasyon ng Bukid': { en: 'Farm Location', ceb: 'Lokasyon sa Uma' },
  'Mga Rekord': { en: 'Records', ceb: 'Mga Rekord' },

  // ── AI Assistant & Gate Camera ────────────────────────────────────────────
  'AlpasFarm AI Assistant': { en: 'AlpasFarm AI Assistant', ceb: 'AlpasFarm AI Assistant' },
  'Mga Pag-uusap': { en: 'Conversations', ceb: 'Mga Panag-istorya' },
  'Bagong Pag-uusap': { en: 'New Chat', ceb: 'Bag-ong Chat' },
  'Sumasagot…': { en: 'Replying…', ceb: 'Nagtubag…' },
  'Isara ang chat': { en: 'Close chat', ceb: 'Sirado ang chat' },
  'Alisin ang litrato': { en: 'Remove photo', ceb: 'Tangtanga ang hulagway' },
  'Maglakip ng litrato ng kambing o tupa': { en: 'Attach goat or sheep photo', ceb: 'Ilakip ang hulagway sa kanding o karnero' },
  'Itigil ang pagsagot': { en: 'Stop generating', ceb: 'Hunonga ang pagtubag' },
  'Ipadala ang mensahe': { en: 'Send message', ceb: 'Ipadala ang mensahe' },
  'CAMERA SA GATE': { en: 'GATE CAMERA', ceb: 'KAMERA SA GATE' },
  'Pagsubaybay sa Pasukan': { en: 'Gate Monitoring', ceb: 'Pagbantay sa Pagsulod' },
  'Mga Tawid': { en: 'Crossings', ceb: 'Mga Labang' },
  'NAKAPASOK / INAASAHAN': { en: 'ENTERED / EXPECTED', ceb: 'NAKASULOD / GILAUMAN' },
  'Inaasahan': { en: 'Expected', ceb: 'Gilauman' },
  'Natitira': { en: 'Remaining', ceb: 'Nabilin' },
  'Hindi pa nakikilala': { en: 'Unidentified', ceb: 'Wala pa mailhi' },
  'Camera sa pasukan': { en: 'Gate camera', ceb: 'Kamera sa pagsulod' },
  'Oras ng paghahambing': { en: 'Session schedule', ceb: 'Oras sa pagtandi' },
  'Subukan muli ang CCTV sa bukid': { en: 'Retry farm CCTV', ceb: 'Sulayi pag-usab ang CCTV sa uma' },
  'Hindi Pa': { en: 'Not Yet', ceb: 'Wala Pa' },
  'Baguhin ang Due Date': { en: 'Update Due Date', ceb: 'Usba ang Due Date' },
  'Digital Livestock Passport': { en: 'Digital Livestock Passport', ceb: 'Digital nga Pasaporte sa Hayop' },
  'Hindi mabuksan ang profile': { en: 'Unable to open profile', ceb: 'Dili maablihan ang profile' },
  'Kinukuha ang mga tala…': { en: 'Loading records…', ceb: 'Gikuha ang mga rekord…' },
  'Ikinakarga ang totoong activity records...': { en: 'Loading activity records...', ceb: 'Gikarga ang tinuod nga activity records...' },
  'Mga Nabentang Kambing at Tupa': { en: 'Goats & Sheep Sold', ceb: 'Mga Nabaligyang Kanding ug Karnero' },
  'KABUUAN': { en: 'TOTAL', ceb: 'KINATIBUK-AN' },
  'KAMBING': { en: 'GOATS', ceb: 'KANDING' },
  'TUPA': { en: 'SHEEP', ceb: 'KARNERO' },
};

interface PatternRule {
  pattern: RegExp;
  en: (...args: string[]) => string;
  ceb: (...args: string[]) => string;
}

const PATTERN_RULES: PatternRule[] = [
  {
    pattern: /^(\d+)\s+kambing at tupa sa bukid$/i,
    en: (_, n) => `${n} goats & sheep on the farm`,
    ceb: (_, n) => `${n} ka kanding ug karnero sa uma`,
  },
  {
    pattern: /^(\d+)\s+kambing o tupa sa bukid$/i,
    en: (_, n) => `${n} goat or sheep on the farm`,
    ceb: (_, n) => `${n} ka kanding o karnero sa uma`,
  },
  {
    pattern: /^(\d+)\s+kambing (?:at|o) tupa na naibenta$/i,
    en: (_, n) => `${n} sold animals`,
    ceb: (_, n) => `${n} ka nabaligyang hayop`,
  },
  {
    pattern: /^(\d+)\s+kambing (?:at|o) tupa na namatay$/i,
    en: (_, n) => `${n} deceased animals`,
    ceb: (_, n) => `${n} ka namatay nga hayop`,
  },
  {
    pattern: /^(\d+)\s+kambing (?:at|o) tupa kabuuang rekord$/i,
    en: (_, n) => `${n} total animal records`,
    ceb: (_, n) => `${n} ka kinatibuk-ang rekord sa hayop`,
  },
  {
    pattern: /^(\d+)\s+kailangang suriin$/i,
    en: (_, n) => `${n} need attention`,
    ceb: (_, n) => `${n} ang kinahanglang susihon`,
  },
  {
    pattern: /^(\d+)\s+Kambing\s*·\s*(\d+)\s+Tupa$/i,
    en: (_, g, s) => `${g} Goats · ${s} Sheep`,
    ceb: (_, g, s) => `${g} Kanding · ${s} Karnero`,
  },
  {
    pattern: /^(\d+)%\s+maayos\s*·\s*(\d+)\s+AI scan$/i,
    en: (_, pct, scans) => `${pct}% healthy · ${scans} AI scans`,
    ceb: (_, pct, scans) => `${pct}% maayo · ${scans} AI scan`,
  },
  {
    pattern: /^(\d+)\s+ayos\s*·\s*(\d+)\s+malapit\s*·\s*(\d+)\s+lampas$/i,
    en: (_, ok, soon, over) => `${ok} up to date · ${soon} due soon · ${over} overdue`,
    ceb: (_, ok, soon, over) => `${ok} maayo · ${soon} hapit na · ${over} lapas na`,
  },
  {
    pattern: /^(\d+)\s+stock\s*\((\d+)\s+paubos\)\s*·\s*(\d+)\s+gate pumasok$/i,
    en: (_, st, low, ent) => `${st} items (${low} low) · ${ent} gate entries`,
    ceb: (_, st, low, ent) => `${st} stock (${low} nagkahurot) · ${ent} nakasulod sa gate`,
  },
  {
    pattern: /^(\d+)\s+naitalang benta$/i,
    en: (_, n) => `${n} recorded sales`,
    ceb: (_, n) => `${n} ka natala nga halina`,
  },
  {
    pattern: /^(\d+)\s+buntis\s*·\s*(\d+)\s+iskedyul$/i,
    en: (_, p, s) => `${p} pregnant · ${s} scheduled`,
    ceb: (_, p, s) => `${p} mabdos · ${s} nakatakda`,
  },
  {
    pattern: /^(\d+)\s+ayos$/i,
    en: (_, n) => `${n} up to date`,
    ceb: (_, n) => `${n} maayo`,
  },
  {
    pattern: /^(\d+)\s+lampas$/i,
    en: (_, n) => `${n} overdue`,
    ceb: (_, n) => `${n} lapas na`,
  },
  {
    pattern: /^(\d+)\s+benta$/i,
    en: (_, n) => `${n} sales`,
    ceb: (_, n) => `${n} halina`,
  },
  {
    pattern: /^Kambing\s+(\d+%)$/i,
    en: (_, p) => `Goats ${p}`,
    ceb: (_, p) => `Kanding ${p}`,
  },
  {
    pattern: /^Tupa\s+(\d+%)$/i,
    en: (_, p) => `Sheep ${p}`,
    ceb: (_, p) => `Karnero ${p}`,
  },
  {
    pattern: /^Na-download ang (\d+) talaan bilang PDF \(\.pdf\)\.$/i,
    en: (_, n) => `Downloaded ${n} records as PDF (.pdf).`,
    ceb: (_, n) => `Na-download ang ${n} ka rekord isip PDF (.pdf).`,
  },
  {
    pattern: /^Hanapin "(.+)" sa Mga User$/i,
    en: (_, q) => `Search "${q}" in Users`,
    ceb: (_, q) => `Pangitaa ang "${q}" sa Mga User`,
  },
  {
    pattern: /^Hanapin "(.+)" sa Datos at Logs$/i,
    en: (_, q) => `Search "${q}" in Data & Logs`,
    ceb: (_, q) => `Pangitaa ang "${q}" sa Datos ug Logs`,
  },
  {
    pattern: /^(\d+)\s+kabuuang records\s*·\s*(\d+)\s+inahing handa\s*·\s*(\d+)\s+barakong handa$/i,
    en: (_, t, f, m) => `${t} total records · ${f} ready females · ${m} ready males`,
    ceb: (_, t, f, m) => `${t} kinatibuk-ang rekord · ${f} andam nga inahan · ${m} andam nga laki`,
  },
  {
    pattern: /^Iskedyul ng bakuna, booster, at proteksyon ng kambing at tupa\s*·\s*(\d+)\s+naitalang bakuna$/i,
    en: (_, n) => `Vaccination schedule, boosters, and herd protection · ${n} recorded vaccines`,
    ceb: (_, n) => `Iskedyul sa bakuna, booster, ug proteksyon sa kanding ug karnero · ${n} ka natala nga bakuna`,
  },
  {
    pattern: /^([\d,]+)\s+sa\s+([\d,]+)\s+totoong event\s*·\s*hanggang\s+([\d,]+)\s+record$/i,
    en: (_, a, b, c) => `${a} of ${b} actual events · up to ${c} records`,
    ceb: (_, a, b, c) => `${a} sa ${b} ka tinuod nga panghitabo · hangtod ${c} ka rekord`,
  },
  {
    pattern: /^Tinatayang halaga:\s*(.+)$/i,
    en: (_, v) => `Estimated value: ${v}`,
    ceb: (_, v) => `Gibanabana nga bili: ${v}`,
  },
];

const PHRASE_REPLACEMENTS: Array<{ regex: RegExp; en: string; ceb: string }> = [
  { regex: /\bKambing at Tupa\b/g, en: 'Goats & Sheep', ceb: 'Kanding ug Karnero' },
  { regex: /\bkambing at tupa\b/g, en: 'goats & sheep', ceb: 'kanding ug karnero' },
  { regex: /\bKambing o Tupa\b/g, en: 'Goat or Sheep', ceb: 'Kanding o Karnero' },
  { regex: /\bkambing o tupa\b/g, en: 'goat or sheep', ceb: 'kanding o karnero' },
  { regex: /\bMga Alagang Hayop\b/g, en: 'Farm Animals', ceb: 'Mga Alagang Hayop' },
  { regex: /\bmga alagang hayop\b/g, en: 'farm animals', ceb: 'mga alagang hayop' },
  { regex: /\bMga Hayop\b/g, en: 'Animals', ceb: 'Mga Hayop' },
  { regex: /\bMga Paalala\b/g, en: 'Alerts', ceb: 'Mga Pahinumdom' },
  { regex: /\bMga Bakuna\b/g, en: 'Vaccinations', ceb: 'Mga Bakuna' },
  { regex: /\bMga Ulat\b/g, en: 'Reports', ceb: 'Mga Taho' },
  { regex: /\bAking Profile\b/g, en: 'My Profile', ceb: 'Akong Profile' },
  { regex: /\bWalang datos\b/g, en: 'No data', ceb: 'Walay datos' },
  { regex: /\bWala pang\b/g, en: 'No', ceb: 'Wala pay' },
  { regex: /\bWalang\b/g, en: 'No', ceb: 'Walay' },
  { regex: /\bMaghanap ng\b/g, en: 'Search for', ceb: 'Pangita og' },
  { regex: /\bMagdagdag ng\b/g, en: 'Add', ceb: 'Pagdugang og' },
  { regex: /\bTingnan ang\b/g, en: 'View', ceb: 'Tan-awa ang' },
  { regex: /\bI-download ang\b/g, en: 'Download', ceb: 'I-download ang' },
  { regex: /\bI-print ang\b/g, en: 'Print', ceb: 'I-print ang' },
  { regex: /\bSubukang muli\b/g, en: 'Try again', ceb: 'Sulayi pag-usab' },
  { regex: /\bKailangan ang\b/g, en: 'Required:', ceb: 'Kinahanglan ang' },
];

const SKIP_PATTERN = /^(?:\s*|[\d\s.,:%₱$€£+\-–—/()#|•·]+|[^\s@]+@[^\s@]+\.[^\s@]+|https?:\/\/\S+|(?:GT|SH|KP|TP)-\d+|ALPAS\s*FARM)$/i;

function translateTrimmed(trimmed: string, lang: Exclude<AppLanguage, 'tl'>): string {
  if (!trimmed || SKIP_PATTERN.test(trimmed)) return trimmed;

  const exact = EXACT_TRANSLATIONS[trimmed];
  if (exact) return exact[lang];

  for (const rule of PATTERN_RULES) {
    const match = trimmed.match(rule.pattern);
    if (match) {
      return lang === 'en' ? rule.en(...match) : rule.ceb(...match);
    }
  }

  // Segment translation for compound strings separated by ' · ' or ' — '
  for (const sep of [' · ', ' — ', ' | ']) {
    if (trimmed.includes(sep)) {
      const parts = trimmed.split(sep);
      let changed = false;
      const mapped = parts.map((part) => {
        const next = translateTrimmed(part.trim(), lang);
        if (next !== part.trim()) changed = true;
        return next;
      });
      if (changed) return mapped.join(sep);
    }
  }

  let output = trimmed;
  for (const rep of PHRASE_REPLACEMENTS) {
    output = output.replace(rep.regex, lang === 'en' ? rep.en : rep.ceb);
  }
  return output;
}

/**
 * Translates any UI string from canonical Tagalog into the target language
 * while preserving leading/trailing whitespace so React text nodes stay intact.
 */
export function translateUiText(text: string, lang: AppLanguage): string {
  if (!text || lang === 'tl') return text;
  const leading = text.match(/^\s*/)?.[0] ?? '';
  const trailing = text.match(/\s*$/)?.[0] ?? '';
  const trimmed = text.trim();
  if (!trimmed) return text;
  const translated = translateTrimmed(trimmed, lang);
  if (translated === trimmed) return text;
  return `${leading}${translated}${trailing}`;
}

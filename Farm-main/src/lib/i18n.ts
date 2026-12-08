import { CORE_TRANSLATIONS, type TranslationPair } from './i18n/coreTranslations';
import { FARM_TRANSLATIONS } from './i18n/farmTranslations';
import { GATE_AND_ADMIN_TRANSLATIONS } from './i18n/gateAndAdminTranslations';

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

/**
 * Unified exact UI string dictionary merged from modular core, farm, and gate/admin dictionaries.
 */
const EXACT_TRANSLATIONS: Record<string, TranslationPair> = {
  ...CORE_TRANSLATIONS,
  ...FARM_TRANSLATIONS,
  ...GATE_AND_ADMIN_TRANSLATIONS,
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
    pattern: /^(\d+)\s+maayos\s*·\s*(\d+)\s+suriin\s*·\s*(\d+)\s+pagsusuri$/i,
    en: (_, ok, chk, scans) => `${ok} healthy · ${chk} to check · ${scans} checks`,
    ceb: (_, ok, chk, scans) => `${ok} maayo · ${chk} susihon · ${scans} pagsusi`,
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
    pattern: /^(\d+)\s+gamit\s*·\s*(\d+)\s+paubos\s*·\s*(\d+)\s+pumasok sa gate$/i,
    en: (_, st, low, ent) => `${st} items · ${low} low · ${ent} gate entries`,
    ceb: (_, st, low, ent) => `${st} gamit · ${low} nagkahurot · ${ent} nakasulod sa gate`,
  },
  {
    pattern: /^(\d+)\s+kabuuan$/i,
    en: (_, n) => `${n} total`,
    ceb: (_, n) => `${n} tanan`,
  },
  {
    pattern: /^(\d+)\s+suriin$/i,
    en: (_, n) => `${n} to check`,
    ceb: (_, n) => `${n} susihon`,
  },
  {
    pattern: /^(\d+)\s+malapit$/i,
    en: (_, n) => `${n} due soon`,
    ceb: (_, n) => `${n} hapit na`,
  },
  {
    pattern: /^(\d+)\s+paubos$/i,
    en: (_, n) => `${n} low stock`,
    ceb: (_, n) => `${n} nagkahurot`,
  },
  {
    pattern: /^(\d+)\s+ulo$/i,
    en: (_, n) => `${n} head`,
    ceb: (_, n) => `${n} ka hayop`,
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
    pattern: /^(\d+)\s+araw ang natitira$/i,
    en: (_, n) => `${n} days left`,
    ceb: (_, n) => `${n} ka adlaw ang nabilin`,
  },
  {
    pattern: /^(\d+)\s+araw na lampas$/i,
    en: (_, n) => `${n} days overdue`,
    ceb: (_, n) => `${n} ka adlaw nga lapas`,
  },
  {
    pattern: /^(\d+)\s+NATITIRA$/,
    en: (_, n) => `${n} REMAINING`,
    ceb: (_, n) => `${n} NABILIN`,
  },
  {
    pattern: /^Sa loob ng\s+(\d+)\s+araw$/i,
    en: (_, n) => `Within ${n} days`,
    ceb: (_, n) => `Sulod sa ${n} ka adlaw`,
  },
  {
    pattern: /^Bago\s*\((\d+)\)$/i,
    en: (_, n) => `New (${n})`,
    ceb: (_, n) => `Bag-o (${n})`,
  },
  {
    pattern: /^(\d+)\s+aktibo\s*·\s*(\d+)\s+admin$/i,
    en: (_, a, ad) => `${a} active · ${ad} admins`,
    ceb: (_, a, ad) => `${a} aktibo · ${ad} admin`,
  },
  {
    pattern: /^(\d+)\s+sistema paalala$/i,
    en: (_, n) => `${n} system alerts`,
    ceb: (_, n) => `${n} pahinumdom sa sistema`,
  },
  {
    pattern: /^(.+?)\s*—\s*Oras na para timbangin muli$/i,
    en: (_, name) => `${name} — Time to weigh again`,
    ceb: (_, name) => `${name} — Oras na aron timbangon pag-usab`,
  },
  {
    pattern: /^Mahigit isang buwan nang walang bagong tala ng timbang para kay\s+(.+?)\.\s*Magtala muli kung kailangan para sa farm records\.$/i,
    en: (_, name) => `Over a month without a new weight record for ${name}. Record a new weight if needed for farm records.`,
    ceb: (_, name) => `Kapin usa ka bulan na nga walay bag-ong rekord sa timbang alang kang ${name}. Pagrekord pag-usab kung gikinahanglan sa rekord sa uma.`,
  },
  {
    pattern: /^Naitala:\s*(.+)$/i,
    en: (_, dt) => `Recorded: ${dt}`,
    ceb: (_, dt) => `Natala: ${dt}`,
  },
  {
    pattern: /^(.+?)\s*·\s*Bakuna:\s*(.+)$/i,
    en: (_, animal, vac) => `${animal} · Vaccine: ${vac}`,
    ceb: (_, animal, vac) => `${animal} · Bakuna: ${vac}`,
  },
  {
    pattern: /^(.+?)\s+para kay\s+(.+)$/i,
    en: (_, item, name) => `${item} for ${name}`,
    ceb: (_, item, name) => `${item} alang kang ${name}`,
  },
  {
    pattern: /^totoong event\s*·\s*hanggang\s+([\d,]+)\s+record$/i,
    en: (_, c) => `actual events · up to ${c} records`,
    ceb: (_, c) => `tinuod nga panghitabo · hangtod ${c} ka rekord`,
  },
  {
    pattern: /^Pinakabagong\s+([\d,]+)\s+pangyayari sa lahat ng account\s*\($/i,
    en: (_, n) => `Latest ${n} events across all accounts (`,
    ceb: (_, n) => `Pinakabag-ong ${n} ka panghitabo sa tanang account (`,
  },
  {
    pattern: /^live records sa\s+(\d+)\s+tables\s*\($/i,
    en: (_, n) => `live records across ${n} tables (`,
    ceb: (_, n) => `live records sa ${n} ka tables (`,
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
  {
    pattern: /^(\d+)\s+naitalang bakuna$/i,
    en: (_, n) => `${n} recorded vaccines`,
    ceb: (_, n) => `${n} ka natala nga bakuna`,
  },
  {
    pattern: /^(\d+)\s+naka-archive na record$/i,
    en: (_, n) => `${n} archived records`,
    ceb: (_, n) => `${n} gitagong rekord`,
  },
  {
    pattern: /^(\d+)\s+aktibong bukid$/i,
    en: (_, n) => `${n} active farms`,
    ceb: (_, n) => `${n} aktibong uma`,
  },
  {
    pattern: /^(\d+)\s+hayop$/i,
    en: (_, n) => `${n} animals`,
    ceb: (_, n) => `${n} hayop`,
  },
  {
    pattern: /^(\d+)\s+Kambing$/,
    en: (_, n) => `${n} Goats`,
    ceb: (_, n) => `${n} Kanding`,
  },
  {
    pattern: /^(\d+)\s+Tupa$/,
    en: (_, n) => `${n} Sheep`,
    ceb: (_, n) => `${n} Karnero`,
  },
  {
    pattern: /^(\d+)\s+kambing$/i,
    en: (_, n) => `${n} goats`,
    ceb: (_, n) => `${n} kanding`,
  },
  {
    pattern: /^(\d+)\s+tupa$/i,
    en: (_, n) => `${n} sheep`,
    ceb: (_, n) => `${n} karnero`,
  },
];

/**
 * Only safe, whole-phrase noun replacements that never turn Tagalog sentences into broken Taglish.
 */
const SAFE_PHRASE_REPLACEMENTS: Array<{ regex: RegExp; en: string; ceb: string }> = [
  { regex: /\bKambing at Tupa\b/g, en: 'Goats & Sheep', ceb: 'Kanding ug Karnero' },
  { regex: /\bkambing at tupa\b/g, en: 'goats & sheep', ceb: 'kanding ug karnero' },
  { regex: /\bKambing o Tupa\b/g, en: 'Goat or Sheep', ceb: 'Kanding o Karnero' },
  { regex: /\bkambing o tupa\b/g, en: 'goat or sheep', ceb: 'kanding o karnero' },
  { regex: /\bMga Alagang Hayop\b/g, en: 'Farm Animals', ceb: 'Mga Hayop sa Uma' },
  { regex: /\bMga Hayop\b/g, en: 'Animals', ceb: 'Mga Hayop' },
  { regex: /\bMga Paalala\b/g, en: 'Alerts', ceb: 'Mga Pahinumdom' },
  { regex: /\bMga Bakuna\b/g, en: 'Vaccinations', ceb: 'Mga Bakuna' },
  { regex: /\bMga Ulat\b/g, en: 'Reports', ceb: 'Mga Taho' },
  { regex: /\bAking Profile\b/g, en: 'My Profile', ceb: 'Akong Profile' },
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

  // Segment translation for compound strings separated by ' · ', ' — ', or ' | '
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
  for (const rep of SAFE_PHRASE_REPLACEMENTS) {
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

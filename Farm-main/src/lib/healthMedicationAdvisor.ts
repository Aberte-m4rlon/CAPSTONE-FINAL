import type { InventoryItem, TreatmentStatus, VetAssessment } from '../types';

export interface SuggestedMedication {
  name: string;
  purpose: string;
  usageNote: string;
  matchTerms?: string[];
  matchedInventory?: {
    id: string;
    name: string;
    quantity: number;
    unit: string;
  } | null;
}

export interface DiseaseCarePlan {
  conditionLabel: string;
  medications: SuggestedMedication[];
  firstAidSteps: string[];
  vetWarning: string;
}

interface CareRule {
  keywords: string[];
  conditionLabel: string;
  medications: Array<{
    name: string;
    matchTerms: string[];
    purpose: string;
    usageNote: string;
  }>;
  firstAidSteps: string[];
  vetWarning: string;
}

const CARE_RULES: CareRule[] = [
  {
    keywords: ['eye', 'mata', 'pinkeye', 'conjunctiv', 'lacrimation', 'discharge from eye', 'cloudy', 'luha', 'muta'],
    conditionLabel: 'Impeksyon sa Mata / Pinkeye (Conjunctivitis)',
    medications: [
      {
        name: 'Terramycin / Oxytetracycline Eye Ointment (o Drops)',
        matchTerms: ['terramycin', 'oxytetracycline', 'eye', 'ointment', 'ophthalmic'],
        purpose: 'Antibiotic para sa bacterial infection sa mata (Pinkeye).',
        usageNote: 'Ipahid sa ilalim ng talukap ng mata 2x sa isang araw sa loob ng 5–7 araw.',
      },
      {
        name: 'Sterile Saline / Normal Saline Solution (0.9%)',
        matchTerms: ['saline', 'flush', 'wash'],
        purpose: 'Panghugas ng muta, alikabok, at nana bago lagyan ng gamot.',
        usageNote: 'Banlawan nang marahan gamit ang malinis na bulak o gauze.',
      },
    ],
    firstAidSteps: [
      'Ihiwalay muna ang alaga sa malilim at malinis na kulungan (iwasan ang direktang sikat ng araw at alikabok).',
      'Linisin ang paligid ng mata gamit ang malinis na bulak at sterile saline o pinakuluang pinalamig na tubig.',
      'Maghugas ng kamay o gumamit ng guwantes upang hindi makahawa sa ibang kambing o tupa.',
    ],
    vetWarning: 'Kumonsulta sa beterinaryo kung namumuti na ang gitna ng mata (corneal ulcer) o hindi bumuti sa loob ng 3 araw.',
  },
  {
    keywords: ['respirat', 'cough', 'ubo', 'nasal', 'ilong', 'sipon', 'sneeze', 'breathing', 'hinga', 'pneumonia', 'dyspnea'],
    conditionLabel: 'Sakit sa Paghinga / Sipon / Pneumonia',
    medications: [
      {
        name: 'Oxytetracycline LA 200mg (Long-Acting Antibiotic)',
        matchTerms: ['oxytetracycline', 'antibiotic', 'la 200'],
        purpose: 'Broad-spectrum antibiotic laban sa bacterial pneumonia at sipon.',
        usageNote: 'Karaniwang 1 ml bawat 10 kg timbang (IM) — kumpirmahin ang eksaktong dosis sa beterinaryo.',
      },
      {
        name: 'Tylosin o Penicillin-Streptomycin',
        matchTerms: ['tylosin', 'penicillin', 'streptomycin', 'penstrep'],
        purpose: 'Alternatibong antibiotic para sa malalang ubo at plema.',
        usageNote: 'Ibigay lamang ayon sa reseta at timbang ng hayop.',
      },
      {
        name: 'Vitamin B-Complex + Electrolytes',
        matchTerms: ['vitamin', 'b-complex', 'electrolyte'],
        purpose: 'Pampalakas ng resistensya at gana sa pagkain habang nagpapagaling.',
        usageNote: 'Ihalo sa malinis na inuming tubig o iturok ayon sa label.',
      },
    ],
    firstAidSteps: [
      'Ilipat ang hayop sa mainit, tuyo, at walang hanging (draft-free) ngunit may maayos na bentilasyon na kulungan.',
      'Punasan ang sipon sa ilong gamit ang malinis na tela upang hindi mahirapan sa paghinga.',
      'Siguraduhing may sariwa at malinis na tubig at malambot na damo/kumpay sa malapit.',
    ],
    vetWarning: 'Agarang tumawag ng beterinaryo kung bumibilis o bumibigat ang paghinga, may lagnat, o nakanganga na habang humihinga.',
  },
  {
    keywords: ['mouth', 'bibig', 'labi', 'lip', 'orf', 'sore', 'ulcer', 'saliva', 'laway', 'blister'],
    conditionLabel: 'Sugat sa Bibig / Sore Mouth (Orf / Stomatitis)',
    medications: [
      {
        name: 'Povidone-Iodine (Betadine) / Gentian Violet',
        matchTerms: ['iodine', 'betadine', 'gentian', 'antiseptic'],
        purpose: 'Antiseptic na panglinis at pampatuyo ng mga sugat o langib sa labi.',
        usageNote: 'Ipahid nang marahan sa sugat 1–2x araw-araw (gumamit ng guwantes).',
      },
      {
        name: 'Vitamin B-Complex + Vitamin C / Electrolytes',
        matchTerms: ['vitamin', 'b-complex', 'electrolyte'],
        purpose: 'Pampabilis ng paggaling at pang-suporta kapag mahina kumain.',
        usageNote: 'Ihalo sa tubig o ibigay kasama ng malambot na pagkain.',
      },
    ],
    firstAidSteps: [
      'Ihiwalay agad ang may sugat sa bibig dahil nakakahawa ang Orf sa ibang hayop at sa tao (magsuot ng guwantes).',
      'Bigyan ng malambot, tinadtad na damo o basang mash/feeds upang hindi masaktan sa pagnguya.',
      'Huwag tuklapin ang mga langib; linisin lamang ng antiseptic.',
    ],
    vetWarning: 'Ipatingin sa beterinaryo kung ayaw nang kumain o uminom nang mahigit 24 oras o may mataas na lagnat.',
  },
  {
    keywords: ['foot', 'hoof', 'kuko', 'limp', 'pilay', 'gait', 'lakad', 'baa', 'binti', 'lameness', 'swollen joint'],
    conditionLabel: 'Pilay / Pamamaga ng Kuko o Paa (Foot Rot / Lameness)',
    medications: [
      {
        name: 'Zinc Sulfate (10%) o Copper Sulfate Footbath / Povidone-Iodine',
        matchTerms: ['zinc', 'copper', 'iodine', 'betadine', 'foot', 'spray'],
        purpose: 'Panglinis at pamatay-mikrobyo sa namamagang kuko o sugat sa paa.',
        usageNote: 'Ibabad o linisin ang kuko nang 1–2x araw-araw pagkatapos alisin ang putik.',
      },
      {
        name: 'Oxytetracycline Spray / LA + Anti-inflammatory (Meloxicam)',
        matchTerms: ['oxytetracycline', 'spray', 'meloxicam', 'flunixin'],
        purpose: 'Pampawala ng pamamaga, kirot, at bacterial infection sa paa.',
        usageNote: 'Ipahid ang topical spray sa kuko; ang anti-inflammatory ay ayon sa payo ng vet.',
      },
    ],
    firstAidSteps: [
      'Hugasan ng malinis na tubig ang paa at kuko upang maalis ang nakabara na putik o bato.',
      'Ilipat ang hayop sa tuyo at malinis na sahig o sapin (iwasan ang maputik na lugar).',
      'Bawasan ang pagpapalakad nang malayo hanggang humupa ang pamamaga.',
    ],
    vetWarning: 'Kung may nana, masangsang na amoy sa kuko, o hindi na maitapak ang paa, kumonsulta agad sa beterinaryo.',
  },
  {
    keywords: ['diarrhea', 'scour', 'tibi', 'tae', 'parasite', 'worm', 'bulate', 'anemia', 'pale', 'payat', 'bottle jaw'],
    conditionLabel: 'Pagtatae / Bulate / Panghihina (Scours / Parasitism)',
    medications: [
      {
        name: 'Albendazole o Ivermectin (Dewormer)',
        matchTerms: ['albendazole', 'ivermectin', 'fenbendazole', 'deworm', 'purga'],
        purpose: 'Pampurga laban sa bulate sa bituka at tiyan.',
        usageNote: 'Ibigay ayon sa eksaktong timbang (iwasan ang Albendazole sa unang buwan ng pagbubuntis).',
      },
      {
        name: 'Oral Electrolytes + Kaolin-Pectin / Probiotics',
        matchTerms: ['electrolyte', 'kaolin', 'pectin', 'probiotic', 'dextrose'],
        purpose: 'Pampalit ng nawalang tubig at asin sa katawan at pampakalma ng tiyan.',
        usageNote: 'Painumin nang madalas ng malinis na tubig na may electrolytes.',
      },
    ],
    firstAidSteps: [
      'Painumin agad ng malinis na tubig na may Oral Rehydration / Electrolytes upang maiwasan ang dehydration.',
      'Ihiwalay sa malinis na kulungan at linisin agad ang dumi upang hindi kumalat ang itlog ng bulate.',
      'Pakainin ng tuyong damo o hay (iwasan muna ang sobrang basang damo).',
    ],
    vetWarning: 'Agarang ipatingin sa beterinaryo kung may dugo sa dumi, matamlay na matamlay, o nakalubog na ang mata.',
  },
  {
    keywords: ['skin', 'balat', 'coat', 'balahibo', 'mange', 'hair loss', 'scab', 'wound', 'sugat', 'galis', 'itch'],
    conditionLabel: 'Sakit sa Balat / Galis / Sugat (Mange / Dermatitis / Wound)',
    medications: [
      {
        name: 'Ivermectin Injection / Pour-on (para sa galis/kuto)',
        matchTerms: ['ivermectin', 'amitraz', 'mange'],
        purpose: 'Pamatay ng mites, garapata, at kuto na nagdudulot ng pangangati at pagkalagas ng balahibo.',
        usageNote: 'Ibigay ayon sa timbang at payo ng beterinaryo.',
      },
      {
        name: 'Povidone-Iodine / Wound Spray (Wound Care)',
        matchTerms: ['iodine', 'betadine', 'wound', 'spray', 'silver'],
        purpose: 'Panglinis at proteksyon ng bukas na sugat laban sa langaw at impeksyon.',
        usageNote: 'Linisin muna ang sugat bago mag-spray o magpahid 2x araw-araw.',
      },
    ],
    firstAidSteps: [
      'Linisin ang apektadong balat o sugat gamit ang maligamgam na tubig at mild antiseptic.',
      'Ihiwalay kung mukhang nakakahawa (galis/mange) at linisin ang mga gamit o bakod na kinakiskisan.',
    ],
    vetWarning: 'Kumonsulta sa beterinaryo kung lumalaki ang sugat, may uod (myiasis), o may lagnat ang alaga.',
  },
  {
    keywords: ['bloat', 'tyani', 'tiyan', 'swollen abdomen', 'letharg', 'matamlay', 'fever', 'lagnat', 'mastitis', 'udder'],
    conditionLabel: 'Pamamaga ng Tiyan / Lagnat / Panghihina',
    medications: [
      {
        name: 'Anti-Bloat Solution / Vegetable Oil (100–150 ml) + Baking Soda',
        matchTerms: ['bloat', 'simethicone', 'mineral oil', 'baking soda'],
        purpose: 'Pangpawala ng bula at hangin sa tiyan kung may kabag/bloat.',
        usageNote: 'Ibigay nang dahan-dahan sa gilid ng bibig habang nakataas nang bahagya ang ulo.',
      },
      {
        name: 'Vitamin B-Complex + Electrolytes',
        matchTerms: ['vitamin', 'b-complex', 'electrolyte'],
        purpose: 'Pangsuporta ng enerhiya at gana sa pagkain.',
        usageNote: 'Ibigay kasama ng malinis na inumin.',
      },
    ],
    firstAidSteps: [
      'Kung namamaga ang kaliwang bahagi ng tiyan (bloat), patayuin at palakarin nang marahan ang alaga at itigil muna ang pagpapakain ng berdeng damo/legumes.',
      'Sukatin ang temperatura ng katawan (normal sa kambing/tupa: 38.5°C – 39.7°C).',
    ],
    vetWarning: 'Emergency kung matigas ang tiyan at hirap huminga — tumawag agad ng beterinaryo.',
  },
];

const GENERAL_WATCH_RULE: CareRule = {
  keywords: [],
  conditionLabel: 'Pangkalahatang Obserbasyon / Suportang Pangangalaga',
  medications: [
    {
      name: 'Vitamin B-Complex + Oral Electrolytes',
      matchTerms: ['vitamin', 'b-complex', 'electrolyte', 'multivitamin'],
      purpose: 'Pampalakas ng resistensya at pang-iwas sa stress o panghihina.',
      usageNote: 'Ihalo sa malinis na tubig o ibigay ayon sa gabay sa label.',
    },
  ],
  firstAidSteps: [
    'Ihiwalay sa tahimik, tuyo, at malilim na kulungan upang maobserbahan nang mabuti sa loob ng 24–48 oras.',
    'Siguraduhing may tuloy-tuloy na malinis na tubig, asin/mineral block, at sariwang pagkain.',
    'Subaybayan ang gana sa pagkain, dumi, paghinga, at temperatura.',
  ],
  vetWarning: 'Kumonsulta sa lisensyadong beterinaryo bago magbigay ng anumang antibiotic kung hindi sigurado sa eksaktong sakit.',
};

function findMatchingInventory(
  matchTerms: string[],
  inventoryItems: InventoryItem[],
): SuggestedMedication['matchedInventory'] {
  if (!inventoryItems || inventoryItems.length === 0) return null;
  for (const item of inventoryItems) {
    const itemName = String(item.name || '').toLowerCase();
    const itemCat = String(item.category || '').toLowerCase();
    if (!['medicine', 'vaccine', 'gamot', 'bakuna', 'supplement', 'vitamins'].some((c) => itemCat.includes(c) || itemName.includes(c)) && item.quantity <= 0) {
      continue;
    }
    if (matchTerms.some((term) => itemName.includes(term.toLowerCase()))) {
      return {
        id: item.id,
        name: item.name,
        quantity: Number(item.quantity || 0),
        unit: item.unit || 'pcs',
      };
    }
  }
  return null;
}

export interface TreatmentPrefillPayload {
  animalId?: string;
  recommendedInventoryId?: string;
  recommendedMedicineName: string;
  matchTerms: string[];
  conditionLabel: string;
  status: TreatmentStatus;
  quantity: string;
  dosage: string;
  frequency: string;
  startDate: string;
  endDate: string;
  reason: string;
  notes: string;
}

function inferFrequencyFromNote(note: string): string {
  const lower = note.toLowerCase();
  if (/2x|dalawang beses|1[–-]2x/.test(lower)) return 'Dalawang beses sa isang araw';
  if (/kada 8/.test(lower)) return 'Kada 8 oras';
  if (/kada 12/.test(lower)) return 'Kada 12 oras';
  if (/linggo/.test(lower)) return 'Kada linggo';
  if (/isang beses lamang|minsan lamang/.test(lower)) return 'Isang beses lamang';
  if (/1x|araw-araw|bawat araw/.test(lower)) return 'Isang beses sa isang araw';
  return 'Ayon sa payo ng Beterinaryo';
}

function inferEndDateIso(usageNote: string, followUpDate?: string | null): string {
  if (followUpDate) {
    const parsed = new Date(followUpDate);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  }
  const daysMatch = usageNote.match(/(\d+)\s*(?:[–-]\s*\d+\s*)?araw/i);
  const days = daysMatch ? Math.min(14, Math.max(1, Number(daysMatch[1]))) : 3;
  const target = new Date();
  target.setDate(target.getDate() + days);
  return target.toISOString().slice(0, 10);
}

function inferDosageSnippet(usageNote: string, unit?: string): string {
  const doseMatch = usageNote.match(/(\d+(?:[.,]\d+)?(?:\s*[–-]\s*\d+(?:[.,]\d+)?)?\s*(?:ml|mg|g|tablet|capsule|drops)(?:\s*bawat\s*\d+\s*kg)?)/i);
  if (doseMatch) return doseMatch[1].trim();
  if (unit) return `1 ${unit}`;
  return usageNote.slice(0, 60);
}

/**
 * Derive disease-specific medication & first-aid recommendations from an AI VetAssessment,
 * cross-referenced against the farmer's live Inventory items.
 */
export function buildDiseaseCarePlan(
  assessment: VetAssessment | null | undefined,
  inventoryItems: InventoryItem[] = [],
): DiseaseCarePlan | null {
  if (!assessment) return null;

  const hasIssue =
    assessment.riskLevel !== 'NORMAL' ||
    (assessment.observedSymptoms && assessment.observedSymptoms.length > 0) ||
    (assessment.possibleConditions && assessment.possibleConditions.length > 0);

  if (!hasIssue) return null;

  const searchableText = [
    assessment.explanation || '',
    ...(assessment.observedSymptoms || []).flatMap((s) => [s.name, s.tagalog, s.category, s.evidenceNotes || '']),
    ...(assessment.possibleConditions || []).flatMap((c) => [c.condition, c.category, ...(c.supportingSigns || [])]),
    ...(assessment.recommendedNextActions || []),
  ]
    .join(' ')
    .toLowerCase();

  let bestRule: CareRule | null = null;
  let bestScore = 0;

  for (const rule of CARE_RULES) {
    const score = rule.keywords.reduce((acc, kw) => (searchableText.includes(kw) ? acc + 1 : acc), 0);
    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
    }
  }

  const chosen = bestRule || GENERAL_WATCH_RULE;
  const primaryConditionName = assessment.possibleConditions?.[0]?.condition;

  return {
    conditionLabel: primaryConditionName ? `${primaryConditionName} · ${chosen.conditionLabel}` : chosen.conditionLabel,
    medications: chosen.medications.map((med) => ({
      name: med.name,
      purpose: med.purpose,
      usageNote: med.usageNote,
      matchTerms: med.matchTerms,
      matchedInventory: findMatchingInventory(med.matchTerms, inventoryItems),
    })),
    firstAidSteps: chosen.firstAidSteps,
    vetWarning: chosen.vetWarning,
  };
}

/**
 * Build a complete auto-fill payload for MedicationTreatmentModal from the AI Final Result.
 */
export function buildTreatmentPrefill(
  assessment: VetAssessment | null | undefined,
  inventoryItems: InventoryItem[] = [],
  animalId?: string,
): TreatmentPrefillPayload | null {
  if (!assessment) return null;

  const carePlan = buildDiseaseCarePlan(assessment, inventoryItems);
  const chosenRuleMed = carePlan?.medications.find((m) => m.matchedInventory && m.matchedInventory.quantity > 0)
    ?? carePlan?.medications.find((m) => m.matchedInventory)
    ?? carePlan?.medications[0];

  const today = new Date().toISOString().slice(0, 10);
  const symptomNames = (assessment.observedSymptoms || [])
    .map((s) => s.tagalog || s.name)
    .filter(Boolean)
    .slice(0, 3);

  const conditionLabel = carePlan?.conditionLabel
    || assessment.possibleConditions?.[0]?.condition
    || (assessment.riskLevel === 'NORMAL' ? 'Preventive / Suportang Bitamina' : 'Obserbasyon sa Kalusugan');

  const recommendedName = chosenRuleMed?.name || 'Vitamin B-Complex + Oral Electrolytes';
  const usageNote = chosenRuleMed?.usageNote || 'Ihalo o ibigay ayon sa gabay sa label.';
  const matchedInv = chosenRuleMed?.matchedInventory;
  const matchTerms = (chosenRuleMed as (SuggestedMedication & { matchTerms?: string[] }) | undefined)?.matchTerms
    || ['vitamin', 'b-complex', 'electrolyte'];

  const reasonParts = [conditionLabel, ...symptomNames].filter(Boolean);
  const reasonText = Array.from(new Set(reasonParts)).join(' — ').slice(0, 180);

  const firstAidSummary = carePlan?.firstAidSteps?.[0] ? ` | Pangunang lunas: ${carePlan.firstAidSteps[0]}` : '';
  const notesText = `AI Rekomendasyon: ${recommendedName}. Gabay: ${usageNote}${firstAidSummary}`.slice(0, 420);

  return {
    animalId: animalId && animalId !== 'unassigned' ? animalId : undefined,
    recommendedInventoryId: matchedInv && matchedInv.quantity > 0 ? matchedInv.id : undefined,
    recommendedMedicineName: recommendedName,
    matchTerms,
    conditionLabel,
    status: 'Kasalukuyang Ginagamot',
    quantity: '1',
    dosage: inferDosageSnippet(usageNote, matchedInv?.unit),
    frequency: inferFrequencyFromNote(usageNote),
    startDate: today,
    endDate: inferEndDateIso(usageNote, assessment.followUpDate),
    reason: reasonText,
    notes: notesText,
  };
}

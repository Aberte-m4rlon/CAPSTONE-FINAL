import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { applyApiCors } from '../_lib/cors';
import { verifyJwtToken } from '../_lib/mysqlAuth';
import { checkRateLimit } from '../_lib/rateLimit';

export const config = { api: { bodyParser: { sizeLimit: '1mb' } }, maxDuration: 60 };

function respondError(res: VercelResponse, status: number, message: string): void {
  res.status(status).json({ error: message });
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') { respondError(res, 405, 'Method not allowed.'); return; }

  const token = typeof req.headers.authorization === 'string'
    ? req.headers.authorization.match(/^Bearer\s+([^\s]+)$/i)?.[1]
    : null;
  if (!token) { respondError(res, 401, 'Mag-sign in upang kumonsulta sa AI Veterinary Assistant.'); return; }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  const supabase = supabaseUrl && (serviceRoleKey || anonKey)
    ? createClient(supabaseUrl, serviceRoleKey || anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    : null;

  try {
    let userId: string | null = null;
    const jwtPayload = verifyJwtToken(token);
    if (jwtPayload?.sub) {
      userId = jwtPayload.sub;
    } else if (supabase) {
      try {
        const { data: authData } = await supabase.auth.getUser(token);
        if (authData?.user) userId = authData.user.id;
      } catch {
        // Fall through to 401 below
      }
    }
    if (!userId) { respondError(res, 401, 'Nag-expire ang session. Mag-sign in muli.'); return; }

    const rl = checkRateLimit(`vet-assistant:${userId}`, 30, 60_000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      respondError(res, 429, 'Masyadong maraming tanong. Maghintay muna ng ilang segundo.');
      return;
    }

    let body: {
      animalId?: string;
      question?: string;
      conversationHistory?: Array<{ role: string; content: string }>;
    };
    try {
      body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) || {};
    } catch {
      respondError(res, 400, 'Hindi wastong JSON payload.');
      return;
    }

    const animalId = typeof body?.animalId === 'string' ? body.animalId.trim() : '';
    const question = typeof body?.question === 'string' ? body.question.trim().slice(0, 2000) : '';
    const safeHistory = Array.isArray(body?.conversationHistory)
      ? body.conversationHistory
          .filter((msg): msg is { role: string; content: string } =>
            Boolean(msg) && typeof msg === 'object' && typeof msg.content === 'string' && msg.content.trim().length > 0)
          .slice(-16)
          .map((msg) => ({
            role: msg.role === 'assistant' ? 'assistant' : 'user',
            content: msg.content.trim().slice(0, 2000),
          }))
      : [];
    body.conversationHistory = safeHistory;

    if (!question) {
      respondError(res, 400, 'Maglagay ng tanong para sa AI Vet Assistant.');
      return;
    }

    // Load animal details
    let animal: any = null;
    let recentScreenings: any[] = [];
    let recentCases: any[] = [];
    let recentTreatments: any[] = [];
    let activeAlerts: any[] = [];

    if (animalId && supabase) {
      const { data: animalData } = await supabase
        .from('animals')
        .select('*')
        .eq('id', animalId)
        .eq('user_id', userId)
        .maybeSingle();
      animal = animalData;

      if (animal) {
        const { data: screenings } = await supabase
          .from('camera_health_screenings')
          .select('id,prediction,visible_status,risk_level,observed_concern,affected_area,recommendation,indicators,symptoms,frame_observations,possible_conditions,created_at')
          .eq('animal_id', animalId)
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(5);
        recentScreenings = screenings || [];

        const { data: cases } = await supabase
          .from('health_cases')
          .select('*')
          .eq('animal_id', animalId)
          .eq('user_id', userId)
          .order('date_reported', { ascending: false })
          .limit(3);
        recentCases = cases || [];

        const { data: treatments } = await supabase
          .from('treatment_records')
          .select('*')
          .eq('animal_id', animalId)
          .eq('user_id', userId)
          .order('start_date', { ascending: false })
          .limit(5);
        recentTreatments = treatments || [];

        const { data: alerts } = await supabase
          .from('health_alerts')
          .select('*')
          .eq('animal_id', animalId)
          .eq('user_id', userId)
          .eq('is_resolved', false)
          .limit(5);
        activeAlerts = alerts || [];
      }
    }

    // Build authoritative clinical context
    let medicalContext = '';
    if (animal) {
      medicalContext += `ANIMAL PROFILE:
- Name: ${animal.name || 'Walang pangalan'}
- Tag ID / Ear Tag: ${animal.eartag_number || animal.tag_id || 'N/A'}
- Species: ${animal.species === 'Sheep' ? 'Tupa (Sheep)' : 'Kambing (Goat)'}
- Breed: ${animal.breed || 'N/A'}
- Sex: ${animal.sex || 'N/A'}
- Status: ${animal.status || 'Active'}
`;
      if (recentScreenings.length > 0) {
        medicalContext += `\nRECENT AI HEALTH SCANS (Pinakabago hanggang pinakaluma):\n`;
        recentScreenings.forEach((s, idx) => {
          medicalContext += `[Scan ${idx + 1}] Date: ${new Date(s.created_at).toLocaleString('fil-PH')}
  - Risk Level: ${s.risk_level || s.visible_status || 'N/A'}
  - Observed Signs: ${s.observed_concern || 'None'} (Area: ${s.affected_area || 'General'})
  - Recommendation: ${s.recommendation || 'N/A'}
`;
        });
      } else {
        medicalContext += `\nWala pang naunang AI health scan records para sa alagang ito.\n`;
      }

      if (recentCases.length > 0) {
        medicalContext += `\nCLINICAL CASES: ${recentCases.map((c) => `${c.case_number}: ${c.suspected_condition} (Status: ${c.case_status})`).join('; ')}\n`;
      }

      if (recentTreatments.length > 0) {
        medicalContext += `\nTREATMENT HISTORY: ${recentTreatments.map((t) => `${t.medicine_name} (${t.dosage} ${t.unit}, ${t.frequency}, started: ${t.start_date})`).join('; ')}\n`;
      }

      if (activeAlerts.length > 0) {
        medicalContext += `\nACTIVE HEALTH ALERTS: ${activeAlerts.map((a) => `${a.severity}: ${a.message}`).join('; ')}\n`;
      }
    } else {
      medicalContext += `No specific animal selected. Answer general goat and sheep veterinary questions.`;
    }

    const systemPrompt = `You are the specialized AI Veterinary Assistant of ALPASFARM (Intelligent Goat & Sheep Farm Management System).
Your role is to help Filipino livestock raisers understand observable visual signs, assess risk, implement safe bio-security/monitoring, and prepare for licensed veterinary care.

AUTHORIZED CLINICAL DATA FOR THIS INQUIRY:
${medicalContext}

STRICT PROFESSIONAL VETERINARY BOUNDARIES:
1. Explain veterinary terms in clear, accessible Filipino / Taglish or English.
2. Provide practical, evidence-based livestock guidance suited to Philippine farm conditions.
3. NEVER INVENT OR HALLUCINATE medical history or symptoms not present in the authorized record.
4. NEVER PRESCRIBE specific antibiotics, prescription drugs, or exact injectable dosages without veterinary oversight. State: "Ang tamang dosage ng iniresetang gamot ay dapat kumpirmahin ng lisensyadong beterinaryo batay sa eksaktong timbang."
5. NEVER recommend unsafe folk remedies (e.g., motor oil on skin lesions, gasoline, or untested chemicals).
6. IDENTIFY EMERGENCY WARNING SIGNS:
   - Inability to stand (recumbency)
   - Severe acute bloating (bloat / tympany)
   - Heavy open bleeding or deep penetrating wounds
   - Pale/white gums or inner eye membranes (severe anemia / FAMACHA score 4-5)
   - Severe respiratory distress / open-mouth gasping
   Prompt immediate physical veterinary clinic or municipal agriculturist intervention for emergencies.
7. Address user questions directly:
   - "Anong sintomas ang nakita?": State exact observed symptoms from the recent scans.
   - "Bakit high risk?": Explain the physiological concern (e.g. labored breathing or acute eye infection).
   - "Ano ang dapat gawin habang naghihintay?": Give safe first-aid (isolation in dry pen, oral rehydration electrolyte solution, clean water, record rectal temperature with digital thermometer).
   - "Kailan muling i-scan?": Provide a safe observation timeline (e.g. 24-48 hours).
   - "May pagbabago ba?": Compare previous scan vs current scan observations chronologically.

Keep answers well-formatted with markdown bullet points, clear headings, and a reassuring yet professional tone.`;

    const groqKey = process.env.GROQ_API_KEY?.trim();
    const geminiKey = process.env.GEMINI_API_KEY?.trim();

    let aiResponseText = '';

    if (geminiKey) {
      try {
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent`;
        const geminiBody = JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [
            ...(body.conversationHistory || []).map((msg) => ({
              role: msg.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: msg.content }],
            })),
            { role: 'user', parts: [{ text: question }] },
          ],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 2048,
          },
        });

        const resp = await fetch(geminiUrl, {
          method: 'POST',
          headers: { 'x-goog-api-key': geminiKey, 'Content-Type': 'application/json' },
          body: geminiBody,
          signal: AbortSignal.timeout(12_000),
        });

        if (resp.ok) {
          const data = await resp.json() as any;
          aiResponseText = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('').trim();
        }
      } catch (err) {
        console.warn('[vet-assistant] Gemini failed, falling back to Groq:', err instanceof Error ? err.message : err);
      }
    }

    if (!aiResponseText && groqKey) {
      try {
        const groqUrl = 'https://api.groq.com/openai/v1/chat/completions';
        const groqBody = JSON.stringify({
          model: process.env.GROQ_MODEL?.trim() || 'qwen/qwen3.8-27b',
          temperature: 0.2,
          max_tokens: 2048,
          messages: [
            { role: 'system', content: systemPrompt },
            ...(body.conversationHistory || []).map((msg) => ({
              role: msg.role === 'assistant' ? 'assistant' : 'user',
              content: msg.content,
            })),
            { role: 'user', content: question },
          ],
        });

        const resp = await fetch(groqUrl, {
          method: 'POST',
          headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
          body: groqBody,
          signal: AbortSignal.timeout(12_000),
        });

        if (resp.ok) {
          const data = await resp.json() as any;
          aiResponseText = data?.choices?.[0]?.message?.content?.trim() || '';
        }
      } catch (err) {
        console.warn('[vet-assistant] Groq failed:', err instanceof Error ? err.message : err);
      }
    }

    if (!aiResponseText) {
      // Deterministic rule-based fallback if external LLM keys are unavailable
      aiResponseText = `**ALPASFARM AI Veterinary Assistant**\n\n` +
        `Batay sa talaan para kay **${animal ? animal.name : 'inyong alaga'}**:\n` +
        (recentScreenings.length > 0
          ? `• **Pinakahuling Pagsusuri**: ${recentScreenings[0].risk_level || recentScreenings[0].visible_status || 'N/A'}\n` +
            `• **Nakikitang Senyales**: ${recentScreenings[0].observed_concern || 'Walang malinaw na abnormal na senyales'}\n` +
            `• **Rekomendasyon**: ${recentScreenings[0].recommendation || 'Patuloy na bantayan ang alaga.'}\n\n`
          : `• Wala pang naitalang visual screening para sa hayop na ito.\n\n`) +
        `**Pangunahing Paalala:**\n` +
        `1. Ihiwalay muna ang alaga sa tuyo at maaliwalas na kulungan upang maiwasan ang posibleng hawaan.\n` +
        `2. Siguraduhing may malinis at sariwang inuming tubig.\n` +
        `3. Kung may lagnat, hirap huminga, o hindi makatayo, makipag-ugnayan agad sa inyong lokal na beterinaryo.`;
    }

    res.status(200).json({
      answer: aiResponseText,
      animal: animal ? { id: animal.id, name: animal.name, species: animal.species } : null,
      screeningsCount: recentScreenings.length,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[vet-assistant] Error:', error instanceof Error ? error.message : 'Unknown error');
    respondError(res, 500, 'Hindi maproseso ang tanong sa AI Vet Assistant sa ngayon.');
  }
}

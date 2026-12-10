import {
	ARCHITECTURE_STYLES,
	FATES,
	LANDMARK_IDS,
	SIGNATURE_FEATURES,
	SystemSchema,
	type SystemRules
} from './schema';

export type ParseResult = { ok: true; rules: SystemRules } | { ok: false; error: string };

/** Prompt contract for an LLM proposing a political/urban rule set. Output is strictly Zod-validated JSON. */
export const SYSTEM_RULES_PROMPT = `Return ONLY a single JSON object (no markdown, no explanation) describing how a hypothetical political or urban-planning system would reshape Freiburg im Breisgau's Altstadt.
Never propose extremist, fascist, or Nazi ideologies.

Required JSON schema:
{
  "id": "lowercase-slug-2-to-40-chars",
  "name": "Short title (max 60 chars)",
  "shortDescription": "One-line summary (max 160 chars)",
  "description": "Concise architectural and urban-planning rationale (max 1200 chars)",
  "realWorldPrecedent": "Real historical or contemporary city precedent (max 160 chars)",
  "accentColor": "#rrggbb",
  "heritageProtection": 0.0..1.0,
  "redevelopmentRate": 0.0..1.0,
  "maxBuildingHeight": 6..400,
  "densityMultiplier": 0.3..6.0,
  "architectureStyle": ${JSON.stringify(ARCHITECTURE_STYLES)},
  "roadPolicy": {
    "carLanes": 0..10 (integer),
    "parkingShare": 0.0..1.0,
    "tramKept": boolean,
    "pedestrianZones": boolean
  },
  "greenShare": 0.0..1.0,
  "landmarkFate": { ${LANDMARK_IDS.map((k) => `"${k}": ${JSON.stringify(FATES)}`).join(', ')} },
  "publicSpaceSurveillance": 0.0..1.0,
  "signatureFeatures": array of up to 5 from ${JSON.stringify(SIGNATURE_FEATURES)}
}`;

function stripCodeFences(text: string) {
	const trimmed = text.trim();
	const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
	return match ? match[1].trim() : trimmed;
}

/** Parse and validate raw JSON text or an object against SystemSchema. Rejects invalid or extremist payloads. */
export function parseProposedSystem(raw: unknown): ParseResult {
	let data: unknown = raw;
	if (typeof raw === 'string') {
		try {
			data = JSON.parse(stripCodeFences(raw));
		} catch {
			return { ok: false, error: 'Response was not valid JSON.' };
		}
	}
	const parsed = SystemSchema.safeParse(data);
	if (!parsed.success) {
		const first = parsed.error.issues[0];
		const path = first?.path.length ? `${first.path.join('.')}: ` : '';
		return { ok: false, error: `${path}${first?.message ?? 'Invalid rule set.'}` };
	}
	return { ok: true, rules: parsed.data };
}

/** Call the optional server endpoint to propose a rule set and re-validate the response client-side. */
export async function proposeSystem(prompt: string, signal?: AbortSignal): Promise<ParseResult> {
	const trimmed = prompt.trim();
	if (!trimmed) return { ok: false, error: 'Enter a description of a political or planning system.' };
	let res: Response;
	try {
		res = await fetch('/api/propose-system', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ prompt: trimmed }),
			signal
		});
	} catch {
		return { ok: false, error: 'Could not reach /api/propose-system.' };
	}
	const body = (await res.json().catch(() => null)) as { rules?: unknown; error?: string } | null;
	if (!res.ok) return { ok: false, error: body?.error ?? `Request failed (${res.status}).` };
	return parseProposedSystem(body?.rules);
}

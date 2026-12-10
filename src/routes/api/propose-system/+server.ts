import { json } from '@sveltejs/kit';
import { parseProposedSystem, SYSTEM_RULES_PROMPT } from '#lib/engine/ai-rules.ts';
import type { RequestHandler } from './$types';

const enabled = () => process.env.ENABLE_AI === 'true' || process.env.VITE_ENABLE_AI === 'true';

async function callGemini(prompt: string, apiKey: string) {
	const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
	const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			systemInstruction: { parts: [{ text: SYSTEM_RULES_PROMPT }] },
			contents: [{ role: 'user', parts: [{ text: prompt }] }],
			generationConfig: { responseMimeType: 'application/json', temperature: 0.4 }
		})
	});
	if (!res.ok) throw new Error(`Gemini API returned ${res.status}`);
	const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
	return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
}

async function callOpenAI(prompt: string, apiKey: string) {
	const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
	const res = await fetch('https://api.openai.com/v1/chat/completions', {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
		body: JSON.stringify({
			model,
			temperature: 0.4,
			response_format: { type: 'json_object' },
			messages: [
				{ role: 'system', content: SYSTEM_RULES_PROMPT },
				{ role: 'user', content: prompt }
			]
		})
	});
	if (!res.ok) throw new Error(`OpenAI API returned ${res.status}`);
	const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
	return data.choices?.[0]?.message?.content ?? '';
}

export const POST: RequestHandler = async ({ request }) => {
	if (!enabled()) {
		return json({ error: 'AI rule proposals are disabled (set ENABLE_AI=true).' }, { status: 403 });
	}
	const body = (await request.json().catch(() => null)) as { prompt?: unknown } | null;
	const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 400) : '';
	if (!prompt) return json({ error: 'Prompt is required.' }, { status: 400 });

	const geminiKey = process.env.GEMINI_API_KEY;
	const openaiKey = process.env.OPENAI_API_KEY;
	if (!geminiKey && !openaiKey) {
		return json({ error: 'No LLM API key configured (set GEMINI_API_KEY or OPENAI_API_KEY).' }, { status: 503 });
	}

	try {
		const raw = geminiKey ? await callGemini(prompt, geminiKey) : await callOpenAI(prompt, openaiKey!);
		const validated = parseProposedSystem(raw);
		if (!validated.ok) return json({ error: `Rejected proposed rules: ${validated.error}` }, { status: 422 });
		return json({ rules: validated.rules });
	} catch (err) {
		return json({ error: err instanceof Error ? err.message : 'Proposal failed.' }, { status: 502 });
	}
};

import { SystemSchema, type SystemRules } from '#lib/engine/schema.ts';

// Every *.json in this folder is a system. Files are validated at load; an invalid file fails loudly.
const files = import.meta.glob<{ default: unknown }>('./*.json', { eager: true });

const ORDER = ['social-democracy', 'unregulated-capitalism', 'gdr-communism', 'absolute-monarchy', 'singapore-technocracy', 'dubai-autocracy'];

export const systems: SystemRules[] = Object.entries(files)
	.map(([path, mod]) => {
		const parsed = SystemSchema.safeParse(mod.default);
		if (!parsed.success) throw new Error(`${path}: ${parsed.error.message}`);
		return parsed.data;
	})
	.sort((a, b) => (ORDER.indexOf(a.id) + 1 || 99) - (ORDER.indexOf(b.id) + 1 || 99));

export const systemById = (id: string) => systems.find((s) => s.id === id);

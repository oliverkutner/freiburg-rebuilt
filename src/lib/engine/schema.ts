import { z } from 'zod';

export const ARCHITECTURE_STYLES = ['plattenbau', 'glass-tower', 'baroque-axis', 'modernist-green', 'current'] as const;
export const FATES = ['kept', 'repurposed', 'demolished', 'centerpiece'] as const;
export const LANDMARK_IDS = ['muenster', 'martinstor', 'schwabentor', 'kaufhaus', 'rathaus', 'bertoldsbrunnen'] as const;
export const SIGNATURE_FEATURES = [
	'parade-boulevard',
	'palace-axis',
	'megaproject',
	'skyline-cluster',
	'green-corridors'
] as const;

// Systems are rendered on a real city for public videos. Rule sets that reference extremist
// ideologies are rejected outright, whatever their numbers say.
const BLOCKED = /\b(nazi|ns-?staat|third reich|drittes reich|fascis|faschis|swastika|hakenkreuz|ss-|waffen-ss|hitler|mussolini|kkk|ku klux)/i;
const safeText = (max: number) =>
	z.string().trim().min(1).max(max).refine((s) => !BLOCKED.test(s), 'Extremist ideologies are not supported.');

const fate = z.enum(FATES);

export const SystemSchema = z.object({
	id: z.string().regex(/^[a-z0-9-]{2,40}$/, 'lowercase letters, digits and dashes'),
	name: safeText(60),
	shortDescription: safeText(160),
	description: safeText(1200),
	realWorldPrecedent: safeText(160),
	urbanGoal: safeText(260).optional(),
	stakeholders: z.array(safeText(80)).max(6).default([]),
	muensterNote: safeText(260).optional(),
	accentColor: z.string().regex(/^#[0-9a-f]{6}$/i).default('#c0392b'),
	/** Chance (0–1) that a historic building survives. */
	heritageProtection: z.number().min(0).max(1),
	/** Share (0–1) of non-historic buildings that get rebuilt in the system's style. */
	redevelopmentRate: z.number().min(0).max(1),
	maxBuildingHeight: z.number().min(6).max(400),
	densityMultiplier: z.number().min(0.3).max(6),
	architectureStyle: z.enum(ARCHITECTURE_STYLES),
	roadPolicy: z.object({
		/** Lanes on main roads (today ≈ 2). 0 makes main roads car-free. */
		carLanes: z.number().int().min(0).max(10),
		/** Share (0–1) of kerb space used for parking. */
		parkingShare: z.number().min(0).max(1),
		tramKept: z.boolean(),
		pedestrianZones: z.boolean()
	}),
	/** Target share (0–1) of the area that is green. */
	greenShare: z.number().min(0).max(1),
	landmarkFate: z
		.object(Object.fromEntries(LANDMARK_IDS.map((id) => [id, fate.default('kept')])) as Record<
			(typeof LANDMARK_IDS)[number],
			z.ZodDefault<typeof fate>
		>)
		.partial()
		.default({}),
	publicSpaceSurveillance: z.number().min(0).max(1),
	signatureFeatures: z.array(z.enum(SIGNATURE_FEATURES)).max(5).default([])
});

export type SystemRules = z.output<typeof SystemSchema>;
export type SystemInput = z.input<typeof SystemSchema>;

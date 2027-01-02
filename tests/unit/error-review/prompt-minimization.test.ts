/**
 * Nota DEV 48 · minimización del prompt de Writing: la llamada real envía solo
 * citas + oración inmediata/sugerencia, nunca el ensayo completo. Texto
 * sintético; sin ítems/claves del banco.
 */
import { describe, expect, it } from 'vitest';
import { buildErrorReviewPrompt } from '$lib/server/ai-error-review';

describe('Nota DEV 48 · prompt error-review-v1 minimizado', () => {
	const essay = [
		'In my opinion, technology has changed the way we study.',
		'Students are interested on online courses because they are flexible.',
		'However, some people prefer traditional classes for personal contact.'
	].join(' ');
	const improvements = [
		{
			quote: 'interested on online courses',
			suggestion: 'Use “interested in” with activities and interests.'
		},
		{
			quote: 'because they are flexible',
			suggestion: 'Make the reason more precise.'
		}
	];

	it('envía cita y oración inmediata, no el ensayo completo ni frases ajenas', () => {
		const payload = buildErrorReviewPrompt(essay, improvements);
		const serialized = JSON.stringify(payload);
		expect(payload.improvements).toHaveLength(2);
		expect(payload.improvements[0]?.quote).toBe('interested on online courses');
		expect(payload.improvements[0]?.context).toBe(
			'Students are interested on online courses because they are flexible.'
		);
		expect(payload.improvements[0]?.suggestion).toContain('interested in');
		// No viaja el ensayo completo ni la frase no relacionada con las citas.
		expect(serialized).not.toContain('In my opinion, technology has changed the way we study.');
		expect(serialized).not.toContain('However, some people prefer traditional classes for personal contact.');
		expect(serialized).not.toContain(essay);
		// No hay campo `text` con el ensayo.
		expect(serialized).not.toMatch(/"text"\s*:/);
	});

	it('máximo 2 sugerencias y cita ausente no aporta contexto inventado', () => {
		const payload = buildErrorReviewPrompt(essay, [
			...improvements,
			{ quote: 'not in the essay', suggestion: 'x' }
		]);
		expect(payload.improvements).toHaveLength(2);
		const missing = buildErrorReviewPrompt(essay, [{ quote: 'not in the essay' }]);
		expect(missing.improvements[0]).toEqual({ quote: 'not in the essay', context: null, suggestion: '' });
	});
});

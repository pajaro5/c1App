/**
 * Punto 51 · `POST /api/v1/reading/meaning/check`: comprueba con IA si el
 * significado elegido encaja en la frase. No persiste nada (el guardado es
 * otra llamada). `llm_transfer` fail-closed: sin permiso no llama ni escribe
 * ledger; si la IA falla, `unavailable` (la UI guarda el elegido como
 * `unverified`). `attempt` es 1/2 y lo controla el cliente; solo el 2.º fallo
 * revela `correct` (validado contra candidatos de la misma POS; nunca inventa).
 */
import type { RequestHandler } from './$types';
import { checkMeaning } from '$lib/server/ai';
import { getContent } from '$lib/server/content';
import { fail, okJson, optionalStr, readJson, requireLearner, str } from '../../reading-api';

function normalizeGloss(value: string): string {
	return value.toLowerCase().replace(/[’]/g, "'").replace(/[.,;:!?]+$/g, '').replace(/\s+/g, ' ').trim();
}

export const POST: RequestHandler = async (event) => {
	const auth = await requireLearner(event);
	if (!auth.ok) return auth.response;
	const body = await readJson(event);
	if (!body) return fail(400, 'invalid_payload');
	const selection = str(body.selection);
	const sentence = str(body.sentence);
	if (!selection || !sentence) return fail(400, 'invalid_payload');
	const selectedRaw = body.selected;
	if (typeof selectedRaw !== 'object' || selectedRaw === null || Array.isArray(selectedRaw)) {
		return fail(400, 'invalid_payload');
	}
	const selectedObj = selectedRaw as Record<string, unknown>;
	const gloss = str(selectedObj.gloss);
	if (!gloss || gloss.trim().length === 0) return fail(400, 'invalid_payload');
	const senseId = optionalStr(selectedObj.senseId);
	if (selectedObj.senseId !== undefined && selectedObj.senseId !== null && senseId === undefined) {
		return fail(400, 'invalid_payload');
	}
	const attempt = body.attempt === undefined ? 1 : body.attempt;
	if (attempt !== 1 && attempt !== 2) return fail(400, 'invalid_payload');
	const posInput = optionalStr(body.pos);
	if (body.pos !== undefined && body.pos !== null && posInput === undefined) {
		return fail(400, 'invalid_payload');
	}
	const chapterId =
		body.chapterId === undefined || body.chapterId === null ? null : str(body.chapterId);
	if (body.chapterId !== undefined && body.chapterId !== null && chapterId === null) {
		return fail(400, 'invalid_payload');
	}
	const content = getContent();
	const meanings = await content.captures.meanings(auth.actor.userId, {
		selection,
		sentence,
		chapterId
	});
	if (!meanings.ok) {
		if (meanings.error.code === 'chapter_not_found') return fail(404, 'not_found');
		return fail(400, 'invalid_payload');
	}
	const candidates = meanings.value.candidates;
	const wantedSense = senseId?.trim() ?? null;
	const selectedCandidate = wantedSense
		? candidates.find((candidate) => candidate.senseId === wantedSense) ?? null
		: candidates.find(
				(candidate) => normalizeGloss(candidate.gloss) === normalizeGloss(gloss)
			) ?? null;
	if (!selectedCandidate) return fail(400, 'invalid_meaning');
	if (posInput && selectedCandidate.pos !== posInput.trim().toLowerCase()) {
		return fail(400, 'invalid_meaning');
	}
	const aiPos = meanings.value.pos ?? selectedCandidate.pos ?? null;
	const result = await checkMeaning({
		learnerId: auth.actor.userId,
		word: selection.replace(/\s+/g, ' ').trim(),
		sentence: sentence.replace(/\s+/g, ' ').trim(),
		pos: aiPos,
		selected: { senseId: selectedCandidate.senseId, gloss: selectedCandidate.gloss },
		candidates
	});
	if (result.status === 'not_authorized') {
		return okJson({
			outcome: 'not_authorized',
			fits: null,
			canRetry: false,
			correct: null,
			hint: null,
			why: null
		});
	}
	if (result.status === 'error') {
		return okJson({
			outcome: 'unavailable',
			fits: null,
			canRetry: false,
			correct: null,
			hint: null,
			why: null
		});
	}
	const output = result.output;
	const selectedRef = {
		senseId: selectedCandidate.senseId,
		gloss: selectedCandidate.gloss,
		pos: selectedCandidate.pos
	};
	if (output.fits) {
		return okJson({
			outcome: 'fit',
			fits: true,
			canRetry: false,
			correct: output.correct ?? selectedRef,
			hint: null,
			why: null
		});
	}
	if (attempt >= 2) {
		if (!output.correct) {
			return okJson({
				outcome: 'unavailable',
				fits: null,
				canRetry: false,
				correct: null,
				hint: null,
				why: null
			});
		}
		return okJson({
			outcome: 'not_fit_final',
			fits: false,
			canRetry: false,
			hint: output.hint,
			why: output.why ?? '',
			correct: output.correct
		});
	}
	return okJson({
		outcome: 'not_fit',
		fits: false,
		canRetry: true,
		hint: output.hint ?? output.why ?? 'Try another meaning.',
		correct: null,
		why: null
	});
};

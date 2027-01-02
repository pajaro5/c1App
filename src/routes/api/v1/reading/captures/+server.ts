/**
 * Punto 51/55 · `POST /api/v1/reading/captures`: guarda una captura nueva con
 * significado/POS validados, estado de comprobación y Review/Don't review.
 * `captureId` opcional del cliente para idempotencia. Alternativa online al
 * outbox/sync (mismas reglas); ver `meaning-api-contract.md`.
 */
import type { RequestHandler } from './$types';
import { getContent } from '$lib/server/content';
import {
	fail,
	mapMutationError,
	okJson,
	optionalStr,
	parseDate,
	readJson,
	requireLearner,
	str
} from '../reading-api';

const REVIEW_CHOICES = ['review', 'skip'] as const;
const REVIEW_REASONS = ['looked_up', 'book_specific', 'rare_word', 'user'] as const;
const MEANING_STATUSES = ['verified', 'unverified'] as const;

export const POST: RequestHandler = async (event) => {
	const auth = await requireLearner(event);
	if (!auth.ok) return auth.response;
	const body = await readJson(event);
	if (!body) return fail(400, 'invalid_payload');
	const chapterId = optionalStr(body.chapterId);
	const articleId = optionalStr(body.articleId);
	if (body.chapterId !== undefined && body.chapterId !== null && chapterId === undefined) {
		return fail(400, 'invalid_payload');
	}
	if (body.articleId !== undefined && body.articleId !== null && articleId === undefined) {
		return fail(400, 'invalid_payload');
	}
	const selection = str(body.selection);
	const channel = str(body.channel);
	if ((!chapterId && !articleId) || !selection || !channel || (chapterId && articleId)) {
		return fail(400, 'invalid_payload');
	}
	const sentence = optionalStr(body.sentence);
	if (body.sentence !== undefined && body.sentence !== null && sentence === undefined) {
		return fail(400, 'invalid_payload');
	}
	const captureId = optionalStr(body.captureId);
	if (body.captureId !== undefined && body.captureId !== null && captureId === undefined) {
		return fail(400, 'invalid_payload');
	}
	const gloss = optionalStr(body.gloss);
	if (body.gloss !== undefined && body.gloss !== null && gloss === undefined) {
		return fail(400, 'invalid_payload');
	}
	const senseId = optionalStr(body.senseId);
	if (body.senseId !== undefined && body.senseId !== null && senseId === undefined) {
		return fail(400, 'invalid_payload');
	}
	const pos = optionalStr(body.pos);
	if (body.pos !== undefined && body.pos !== null && pos === undefined) {
		return fail(400, 'invalid_payload');
	}
	const meaningStatus = body.meaningStatus;
	if (
		meaningStatus !== undefined &&
		!(MEANING_STATUSES as readonly unknown[]).includes(meaningStatus)
	) {
		return fail(400, 'invalid_payload');
	}
	const meaningCheckedAt = parseDate(body.meaningCheckedAt);
	if (body.meaningCheckedAt !== undefined && meaningCheckedAt === undefined) {
		return fail(400, 'invalid_payload');
	}
	const reviewChoice = body.reviewChoice;
	if (
		reviewChoice !== undefined &&
		!(REVIEW_CHOICES as readonly unknown[]).includes(reviewChoice)
	) {
		return fail(400, 'invalid_choice');
	}
	const reviewReason = body.reviewReason;
	if (
		reviewReason !== undefined &&
		!(REVIEW_REASONS as readonly unknown[]).includes(reviewReason)
	) {
		return fail(400, 'invalid_choice');
	}
	const result = await getContent().captures.createReaderCapture(auth.actor.userId, {
		captureId: captureId ?? null,
		chapterId: chapterId ?? null,
		articleId: articleId ?? null,
		selection,
		sentence: sentence ?? null,
		channel: channel as 'manual' | 'ocr' | 'kindle',
		gloss: gloss ?? null,
		senseId: senseId ?? null,
		pos: pos ?? null,
		meaningStatus: meaningStatus as 'verified' | 'unverified' | undefined,
		meaningCheckedAt: meaningCheckedAt ?? null,
		reviewChoice: reviewChoice as 'review' | 'skip' | undefined,
		reviewReason: reviewReason as 'looked_up' | 'book_specific' | 'rare_word' | 'user' | undefined
	});
	if (!result.ok) return mapMutationError(result.error.code);
	return okJson({
		ok: true,
		...(result.duplicate ? { duplicate: true } : {}),
		capture: result.capture,
		review: result.review,
		srs: result.srs
	});
};

/**
 * Adaptador de content (H-202/H-203) a las fichas de práctica de activities.
 *
 * content es la fuente única: `getContent().phave.listPracticeCards()` une las
 * fichas C-08 (`content/phave/encounters`) con los contextos C-20
 * (`content/practice/phave-practice.yaml`), `acceptedVerbs` y la resolución
 * `senseId → ficha`. Así activities no lee YAML ni tablas de content (H-002).
 * Las respuestas (`form`, `practice.answer`, `acceptedVerbs`, etc.) se quedan
 * en servidor: la vista de actividad nunca las incluye.
 */
import type { ContentService } from '../../content/application/content-service';
import type { PracticeCard as ContentPracticeCard } from '../../../ports/content';
import type { PracticeContentGateway, PracticeC07Item } from '../../../ports/activities';
import type { PracticeCard } from '../domain/activity';

function toPracticeCard(card: ContentPracticeCard): PracticeCard {
	return {
		cardId: card.cardId,
		form: card.form,
		sense: card.sense,
		rank: card.rank,
		band: card.band,
		definition: card.definition,
		exampleContext: card.exampleContext,
		exampleOtherRegister: card.exampleOtherRegister,
		practice: {
			sentence: card.practice.sentence,
			answer: card.practice.answer,
			gap: card.practice.gap,
			lemmas: [...card.practice.lemmas],
			source: card.practice.source
		},
		acceptedVerbs: [...card.acceptedVerbs]
	};
}

export function createPracticeContentGateway(options: {
	content: Pick<ContentService, 'phave'> & { c07?: ContentService['c07'] };
}): PracticeContentGateway {
	let cardsPromise: Promise<readonly PracticeCard[]> | null = null;

	const listCards = () => {
		cardsPromise ??= (async () => {
			const cards = await options.content.phave.listPracticeCards();
			return cards
				.map(toPracticeCard)
				.sort(
					(a, b) =>
						a.band - b.band ||
						a.rank - b.rank ||
						a.sense - b.sense ||
						a.cardId.localeCompare(b.cardId)
				);
		})();
		return cardsPromise;
	};

	return {
		listCards,
		async findCardById(cardId) {
			const cards = await listCards();
			return cards.find((card) => card.cardId === cardId) ?? null;
		},
		async findCardBySenseId(senseId) {
			const card = await options.content.phave.findCardBySenseId(senseId);
			return card ? toPracticeCard(card) : null;
		},
		// H-305 C-07: ítem MC de reconocimiento (marco/estructura); null → not_practicable.
		async recognitionItem(input): Promise<PracticeC07Item | null> {
			const c07 = options.content.c07;
			if (!c07 || typeof c07.recognitionItem !== 'function') return null;
			const item = await c07.recognitionItem({
				itemType: input.itemType,
				senseId: input.senseId ?? null,
				structureId: input.structureId ?? null
			});
			return item ?? null;
		}
	};
}

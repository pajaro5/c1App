/**
 * Encargo tandas 1 y 2 · unit de helpers de presentación/copy (hallazgos 24–36).
 *
 * Cubre sin BD ni navegador:
 * - STH/SB → something/someone (hallazgo 36) solo al mostrar, idempotente.
 * - Plan: separar Listening de las guided tasks "outside the app" (hallazgo 34a).
 * - Copy de la consola admin, Listening guiado, tarjeta de Listening, CTA de
 *   vocabulario/PHaVE, mapa y consentimiento de H-501 (hallazgos 24, 28, 30, 33, 34, 35).
 * - Nombres C-03 (mismos en UoE y mapa; hallazgos 30 y 31).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	expandPhaveAbbreviations,
	formatPhaveDefinition
} from '../../../src/lib/shared/phave-definition';
import { planExplanationForDisplay } from '../../../src/lib/shared/plan-copy';
import { getSubskillName, resetSubskillsCache } from '../../../src/lib/server/subskills';

type CopyNode = string | { [key: string]: CopyNode };
const en = JSON.parse(
	fs.readFileSync(path.resolve(process.cwd(), 'src/lib/i18n/en.json'), 'utf8')
) as CopyNode;

function text(...keys: string[]): string {
	let node: CopyNode | undefined = en;
	for (const key of keys) {
		if (!node || typeof node === 'string') throw new Error(`copy: falta ${keys.join('.')}`);
		node = node[key];
	}
	if (typeof node !== 'string') throw new Error(`copy: ${keys.join('.')} no es texto`);
	return node;
}

function has(...keys: string[]): boolean {
	let node: CopyNode | undefined = en;
	for (const key of keys) {
		if (!node || typeof node === 'string') return false;
		node = node[key];
	}
	return node !== undefined;
}

describe('Encargo · definiciones PHaVE (hallazgo 36)', () => {
	it('STH/SB se expande al mostrar; el dato guardado no se toca', () => {
		expect(expandPhaveAbbreviations('Give STH/SB to SB')).toBe('Give something / someone to someone');
		expect(expandPhaveAbbreviations('SB/STH')).toBe('someone / something');
		expect(expandPhaveAbbreviations('STH else')).toBe('something else');
		expect(expandPhaveAbbreviations('SB agrees')).toBe('someone agrees');
		expect(formatPhaveDefinition).toBe(expandPhaveAbbreviations);
	});

	it('respeta límites de palabra, minúsculas e idempotencia', () => {
		expect(expandPhaveAbbreviations('STHS SBA sth sb')).toBe('STHS SBA sth sb');
		expect(expandPhaveAbbreviations('something / someone')).toBe('something / someone');
		const once = expandPhaveAbbreviations('Give STH/SB to SB');
		expect(expandPhaveAbbreviations(once)).toBe(once);
		expect(expandPhaveAbbreviations('')).toBe('');
	});
});

describe('Encargo · explicación del plan (hallazgo 34a)', () => {
	it('separa Listening de las guided tasks fuera de la app en snapshots antiguos', () => {
		const legacy =
			'Listening, Reading and Writing: guided tasks outside the app. Mark them Done in Today and add a one-line reflection.';
		const shown = planExplanationForDisplay(legacy);
		expect(shown).toContain('Listening: practise here with one extract');
		expect(shown).toContain('optionally expand outside with three short extracts');
		expect(shown).toContain('Reading, Writing: guided tasks outside the app.');
		// El texto guardado no se muta (es una función pura de presentación).
		expect(legacy).toContain('Listening, Reading and Writing: guided tasks outside the app.');
	});

	it('sin Listening, o con la frase nueva, no reescribe nada', () => {
		const noListening =
			'Reading and Writing: guided tasks outside the app. Mark them Done in Today and add a one-line reflection.';
		expect(planExplanationForDisplay(noListening)).toBe(noListening);
		const current =
			'Listening: practise here with one extract, and optionally expand outside with three short extracts. Mark the task Done in Today and add a one-line reflection.';
		expect(planExplanationForDisplay(current)).toBe(current);
		expect(planExplanationForDisplay('Other explanation')).toBe('Other explanation');
	});
});

describe('Encargo · nombres C-03 compartidos por UoE y el mapa (hallazgos 30 y 31)', () => {
	it('RUE2.LINK muestra el nombre del YAML, no el código; desconocido → null', () => {
		resetSubskillsCache();
		expect(getSubskillName('RUE2.LINK')).toBe('Conjunctions and linkers');
		expect(getSubskillName('RUE2.NO_EXISTE')).toBeNull();
		expect(getSubskillName('')).toBeNull();
	});
});

describe('Encargo · copy de UI (hallazgos 24, 28, 30, 33, 34 y 35)', () => {
	it('H-321 · hint de Listening guiado ya no promete preguntas "when the audio ends"', () => {
		expect(text('listeningPractice', 'listenHint')).toBe('Play and pause as often as you need.');
		expect(text('listeningPractice', 'listenHint')).not.toContain('when the audio ends');
		expect(text('listeningPractice', 'questionsPending')).toContain('when it ends');
	});

	it('vocabulario/PHaVE: CTA "Continue Block 1" (sin "Go to your account")', () => {
		expect(text('placement', 'vocab', 'result', 'continueCta')).toBe('Continue Block 1');
		expect(has('placement', 'vocab', 'result', 'accountCta')).toBe(false);
	});

	it('admin: intro nueva, sin "Admin tools will appear here in a later update"', () => {
		expect(text('admin', 'intro')).not.toContain('Admin tools will appear');
		expect(text('admin', 'intro')).toContain('reported cards');
		expect(text('admin', 'intro')).toContain('sentence feedback');
	});

	it('tarjeta de Listening: un extracto aquí y tres fuera (opcional)', () => {
		expect(text('today', 'listeningPractice', 'hereTitle')).toBe('Practise here with one extract');
		expect(text('today', 'listeningPractice', 'outsideTitle')).toBe(
			'Expand outside with three extracts (optional)'
		);
		expect(text('today', 'listeningPractice', 'note')).toContain('Listen to the extract in the app');
		// Nota 43: la nota sirve a Part 1/2 (8 huecos); ya no promete "two questions".
		expect(text('today', 'listeningPractice', 'note')).toContain('answer the questions');
		expect(text('today', 'listeningPractice', 'note')).not.toContain('two questions');
	});

	it('mapa: grupos plegables de "sin datos" y leyenda con el nombre/nivel', () => {
		expect(text('progress', 'mapEmptyGroup')).toBe('Not practised yet ({count})');
		expect(text('progress', 'mapLegend')).toContain('Subskills without evidence are grouped');
		expect(text('progress', 'mapLegend')).toContain('Emerging');
	});

	it('H-501: falta de llm_transfer pide activar AI feedback; la conexión sigue para offline', () => {
		expect(text('comprehension', 'consentTitle')).toBe('Turn on AI feedback for chapter questions.');
		expect(text('comprehension', 'consentCta')).toBe('Turn on AI feedback');
		expect(text('comprehension', 'consent')).toContain('Turn on AI feedback');
		expect(text('comprehension', 'connectionTitle')).toBe('Questions need a connection.');
		expect(text('comprehension', 'connection')).toContain('Connect to the internet');
	});

	it('Listening de la evaluación: "Answer needed" y preguntas que faltan', () => {
		expect(text('placement', 'listening', 'answerNeeded')).toBe('Answer needed');
		expect(text('placement', 'listening', 'missingAnswersOne')).toBe(
			'Answer question {number} before submitting.'
		);
		expect(text('placement', 'listening', 'missingAnswersMany')).toBe(
			'Answer questions {numbers} before submitting.'
		);
		expect(text('placement', 'listening', 'submitError')).toContain("couldn't submit this extract");
	});
});

/**
 * H-411 · Validación del schema JSON `writing-feedback-v1`
 * (`content/schemas/writing-feedback-v1.json`). Grupo opcional si el archivo no
 * existe (fixtures que copian solo una parte de content/); en el content real
 * cuenta un archivo más en `content:validate`.
 *
 * No es una salida del LLM: es la vista que content compone desde
 * `eval-output-v1` + texto del alumno + rúbrica `writing-v2`. Comprueba que el
 * schema no incluya el texto del alumno/PII, que las citas lleven offsets, que
 * `strength`/`improvements`/`criteria`/`why` tengan la forma del contrato
 * H-411 y que `lowConfidenceSource`/labels/versiones estén.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface WritingFeedbackValidationIssue {
	file: string;
	itemId: string | null;
	message: string;
}

interface LoadOptions {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function validateSchema(
	file: string,
	schema: unknown,
	push: (file: string, itemId: string | null, message: string) => void
): void {
	if (!isRecord(schema)) {
		push(file, null, 'schema must be a JSON object');
		return;
	}
	const schemaUrl = typeof schema.$schema === 'string' ? schema.$schema : '';
	if (!schemaUrl.includes('json-schema.org')) push(file, null, '$schema: must be a JSON Schema URL');
	if (schema.$id !== 'writing-feedback-v1') push(file, null, '$id: must be "writing-feedback-v1"');
	if (schema.title !== 'WritingFeedback') push(file, null, 'title: must be "WritingFeedback"');
	if (schema.type !== 'object') push(file, null, 'type: must be object');
	if (schema.additionalProperties !== false) push(file, null, 'additionalProperties: must be false');
	const required = Array.isArray(schema.required) ? schema.required : [];
	for (const field of [
		'schemaVersion',
		'strength',
		'improvements',
		'criteria',
		'selfAssessment',
		'lowConfidence',
		'sigma',
		'lowConfidenceSource',
		'labels',
		'partial',
		'versions'
	]) {
		if (!required.includes(field)) push(file, null, `required: must include ${field}`);
	}
	const properties = isRecord(schema.properties) ? schema.properties : {};
	const allowed = new Set([
		'schemaVersion',
		'strength',
		'improvements',
		'criteria',
		'selfAssessment',
		'lowConfidence',
		'sigma',
		'lowConfidenceSource',
		'labels',
		'partial',
		'versions'
	]);
	for (const key of Object.keys(properties)) {
		if (!allowed.has(key)) push(file, null, `properties.${key}: not allowed in writing-feedback-v1`);
	}
	for (const forbidden of ['text', 'learnerText', 'exampleContext', 'sentence', 'passage', 'answer']) {
		if (forbidden in properties) {
			push(file, null, `properties.${forbidden}: must not be in the feedback view (no learner text/PII)`);
		}
	}
	const schemaVersion = isRecord(properties.schemaVersion) ? properties.schemaVersion : null;
	if (!schemaVersion || schemaVersion.const !== 'writing-feedback-v1') {
		push(file, null, 'properties.schemaVersion.const: must be "writing-feedback-v1"');
	}
	const criteria = isRecord(properties.criteria) ? properties.criteria : null;
	if (
		!criteria ||
		criteria.type !== 'array' ||
		criteria.minItems !== 4 ||
		criteria.maxItems !== 4
	) {
		push(file, null, 'properties.criteria: must be an array of exactly 4 criteria');
	}
	const improvements = isRecord(properties.improvements) ? properties.improvements : null;
	if (
		!improvements ||
		improvements.type !== 'array' ||
		improvements.minItems !== 0 ||
		improvements.maxItems !== 2
	) {
		push(file, null, 'properties.improvements: must be an array of 0-2 improvements (RN-12)');
	}
	const lowSource = isRecord(properties.lowConfidenceSource)
		? properties.lowConfidenceSource
		: null;
	if (!lowSource || !Array.isArray(lowSource.oneOf)) {
		push(file, null, 'properties.lowConfidenceSource: must be null or calibration|dispersion|both');
	} else {
		const enumBranch = lowSource.oneOf.find(
			(branch) => isRecord(branch) && Array.isArray(branch.enum)
		) as { enum?: unknown[] } | undefined;
		const values = enumBranch?.enum ?? [];
		for (const value of ['calibration', 'dispersion', 'both']) {
			if (!values.includes(value)) {
				push(file, null, `properties.lowConfidenceSource: must include ${value}`);
			}
		}
	}
	const labels = isRecord(properties.labels) ? properties.labels : null;
	if (!labels || labels.additionalProperties !== false) {
		push(file, null, 'properties.labels: must be a strict object');
	} else {
		const labelProps = isRecord(labels.properties) ? labels.properties : {};
		const ai = isRecord(labelProps.aiEvaluation) ? labelProps.aiEvaluation : null;
		if (!ai || ai.const !== 'AI evaluation · not an official score') {
			push(file, null, 'properties.labels.aiEvaluation: must be "AI evaluation · not an official score"');
		}
		const low = isRecord(labelProps.lowConfidence) ? labelProps.lowConfidence : null;
		if (!low || !Array.isArray(low.oneOf)) {
			push(file, null, 'properties.labels.lowConfidence: must be null or "Low confidence"');
		}
	}
	const versions = isRecord(properties.versions) ? properties.versions : null;
	if (!versions || versions.additionalProperties !== false) {
		push(file, null, 'properties.versions: must be a strict object');
	} else {
		const versionRequired = Array.isArray(versions.required) ? versions.required : [];
		for (const field of ['promptVersion', 'rubricVersion', 'anchorSetVersion', 'model']) {
			if (!versionRequired.includes(field)) {
				push(file, null, `properties.versions.required: must include ${field}`);
			}
		}
	}
	const defs = isRecord(schema.$defs) ? schema.$defs : null;
	if (!defs) {
		push(file, null, '$defs: is required');
		return;
	}
	for (const def of ['evidence', 'strength', 'improvement', 'why', 'criterion', 'selfAssessment']) {
		if (!isRecord(defs[def])) push(file, null, `$defs.${def}: is required`);
	}
	const evidence = isRecord(defs.evidence) ? defs.evidence : null;
	if (evidence) {
		const props = isRecord(evidence.properties) ? evidence.properties : {};
		for (const field of ['quote', 'note', 'start', 'end']) {
			if (!(field in props)) push(file, null, `$defs.evidence.properties: must include ${field}`);
		}
		const requiredEvidence = Array.isArray(evidence.required) ? evidence.required : [];
		for (const field of ['quote', 'note', 'start', 'end']) {
			if (!requiredEvidence.includes(field)) {
				push(file, null, `$defs.evidence.required: must include ${field}`);
			}
		}
	}
	const why = isRecord(defs.why) ? defs.why : null;
	if (why) {
		const props = isRecord(why.properties) ? why.properties : {};
		for (const field of ['band', 'describedBand', 'descriptor', 'nextStep', 'nextBand', 'quotes', 'reason']) {
			if (!(field in props)) push(file, null, `$defs.why.properties: must include ${field}`);
		}
		if ('nextBandNextStep' in props) {
			push(file, null, '$defs.why.properties.nextBandNextStep: not part of the H-411 contract');
		}
		const requiredWhy = Array.isArray(why.required) ? why.required : [];
		for (const field of ['describedBand', 'descriptor', 'nextStep', 'nextBand', 'quotes', 'reason']) {
			if (!requiredWhy.includes(field)) {
				push(file, null, `$defs.why.required: must include ${field}`);
			}
		}
	}
	const criterion = isRecord(defs.criterion) ? defs.criterion : null;
	if (criterion) {
		const props = isRecord(criterion.properties) ? criterion.properties : {};
		for (const field of ['criterion', 'band', 'shown', 'why', 'evidence']) {
			if (!(field in props)) push(file, null, `$defs.criterion.properties: must include ${field}`);
		}
	}
}

export function validateWritingFeedbackContent(options: LoadOptions): {
	errors: WritingFeedbackValidationIssue[];
	filesChecked: string[];
} {
	const displayFile = options.displayFile ?? defaultDisplayFile;
	const root = path.resolve(options.contentDir);
	const absolute = path.join(root, 'schemas', 'writing-feedback-v1.json');
	const errors: WritingFeedbackValidationIssue[] = [];
	const filesChecked: string[] = [];
	if (!fs.existsSync(absolute)) return { errors, filesChecked };
	const file = displayFile(absolute);
	filesChecked.push(file);
	let raw: string;
	try {
		raw = fs.readFileSync(absolute, 'utf8');
	} catch {
		errors.push({ file, itemId: null, message: 'file cannot be read' });
		return { errors, filesChecked };
	}
	let schema: unknown;
	try {
		schema = JSON.parse(raw);
	} catch (error) {
		errors.push({ file, itemId: null, message: `invalid JSON: ${(error as Error).message}` });
		return { errors, filesChecked };
	}
	validateSchema(file, schema, (issueFile, itemId, message) => {
		errors.push({ file: issueFile, itemId, message });
	});
	return { errors, filesChecked };
}

/**
 * H-412 · puertos de voz (voz.md §3/§6/§7; ADR-034).
 * Normalización 0–100 y provenance en el adaptador; el gateway (app root
 * `$lib/server/speech`) aplica presupuesto, reintentos, fallback y ledger.
 */
export type SpeechLocale = 'en-US' | 'en-GB';
export type SpeechProvider = 'azure' | 'google' | 'elevenlabs' | 'fake';
export type SpeechCapability = 'tts' | 'stt' | 'assess';
export type SpeechContext = 'shadowing' | 'speaking_eval';

export interface SpeechWord {
	w: string;
	startMs: number;
	endMs: number;
	confidence?: number;
}

export interface SpeechScores {
	accuracy: number;
	fluency: number;
	completeness: number;
	/** H-403: PronScore de Azure (0–100); también en en-GB (sin prosodia). */
	pronScore: number | null;
	/** Siempre null en en-GB (Azure solo puntúa prosodia en en-US). */
	prosody: number | null;
}

export interface SpeechProvenance {
	provider: SpeechProvider;
	modelOrVoice: string;
	apiVersion: string;
	locale: SpeechLocale;
}

export interface SynthesizeInput {
	text: string;
	voice: string;
	locale: SpeechLocale;
	format?: string;
}

export interface SynthesizeResult extends SpeechProvenance {
	audio: Buffer;
	mime: string;
	chars: number;
}

export interface TranscribeInput {
	audio: Buffer;
	mimeType: string;
	locale: SpeechLocale;
}

export interface TranscribeResult extends SpeechProvenance {
	text: string;
	words: SpeechWord[];
	seconds: number;
}

export interface AssessInput extends TranscribeInput {
	referenceText?: string | null;
}

export interface AssessResult extends SpeechProvenance {
	scores: SpeechScores;
	text: string;
	words: SpeechWord[];
	seconds: number;
}

/** Error normalizado de proveedor: `transient` decide reintento/fallback. */
export class SpeechProviderError extends Error {
	readonly code: string;
	readonly status: number | null;
	readonly transient: boolean;
	constructor(code: string, options: { status?: number | null; transient?: boolean } = {}) {
		super(code);
		this.name = 'SpeechProviderError';
		this.code = code;
		this.status = options.status ?? null;
		this.transient = options.transient ?? false;
	}
}

/** `assess` sin proveedor capaz (p. ej. Google) o sin respuesta: nunca inventa. */
export class AssessmentUnavailableError extends Error {
	readonly code = 'assessment_unavailable';
	constructor(message = 'AssessmentUnavailable') {
		super(message);
		this.name = 'AssessmentUnavailableError';
	}
}

export interface SpeechSynthesizer {
	synthesize(input: SynthesizeInput): Promise<SynthesizeResult>;
}

export interface SpeechRecognizer {
	transcribe(input: TranscribeInput): Promise<TranscribeResult>;
	assess(input: AssessInput): Promise<AssessResult>;
}

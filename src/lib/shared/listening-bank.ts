/**
 * H-801 · tipos compartidos cliente/servidor del Listening auténtico (C-12).
 * No contienen claves ni transcripciones: esas solo viajan tras entregar.
 */

export interface ListeningBankTurn {
	speaker: string;
	name: string | null;
	text: string;
}

export interface ListeningBankSingleQuestion {
	kind: 'single';
	id: string;
	prompt: string;
	options: string[];
}

export interface ListeningBankMatchingSlot {
	id: string;
	label: string;
}

export interface ListeningBankMatchingTask {
	kind: 'matching';
	id: string;
	prompt: string;
	options: string[];
	slots: ListeningBankMatchingSlot[];
}

export type ListeningBankQuestion = ListeningBankSingleQuestion | ListeningBankMatchingTask;

export interface ListeningBankExtractView {
	id: string;
	part: number;
	variety: string;
	context: string;
	audioUrl: string;
	plays: number;
	questions: ListeningBankQuestion[];
}

export interface ListeningBankIndexItem {
	id: string;
	part: number;
	context: string;
	done: boolean;
	attempts: number;
}

export interface ListeningBankIndexView {
	items: ListeningBankIndexItem[];
	nextId: string | null;
}

export interface ListeningBankSingleFeedback {
	kind: 'single';
	id: string;
	correct: boolean;
	selectedIndex: number;
	correctIndex: number;
	explanation: string | null;
}

export interface ListeningBankMatchingFeedbackSlot {
	id: string;
	label: string;
	correct: boolean;
	selectedIndex: number;
	correctIndex: number;
}

export interface ListeningBankMatchingFeedback {
	kind: 'matching';
	id: string;
	slots: ListeningBankMatchingFeedbackSlot[];
}

export type ListeningBankFeedback = ListeningBankSingleFeedback | ListeningBankMatchingFeedback;

/** Campos de triage que necesita `ReaderCaptureTriage` (H-303), sin importar código cliente. */
export interface ListeningBankSavedWord {
	id: string;
	selection: string;
	sentence: string | null;
	gloss: string | null;
	triageSuggested: string | null;
	triageFinal: string | null;
	triageReason: string | null;
	triageRulesVersion: string | null;
	senseCandidates: ReadonlyArray<{ senseId: string; definition: string }> | null;
	senseId: string | null;
	learnerItemId: string | null;
	proposedChunk: string | null;
	chunkAccepted: boolean | null;
	overloadWarning: boolean | null;
	chapterHighValueCount: number | null;
	status: string | null;
}

export interface ListeningBankFinishView {
	feedback: ListeningBankFeedback[];
	transcript: ListeningBankTurn[];
	savedWords: ListeningBankSavedWord[];
	correctCount: number;
	totalCount: number;
	nextId: string | null;
}

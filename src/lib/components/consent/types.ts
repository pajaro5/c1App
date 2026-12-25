/**
 * H-306 · Contrato UI con el servidor (auth-dev + content-dev):
 * - `PrivacyNoticeView` = `getContent().legal.privacyNotice()` (sin HTML).
 * - `/consent/privacy` load `{version,title,notice,legalEsUrl}`.
 * - `/consent/llm` load `{granted,version,grantedAt,legalEsUrl,returnTo}`.
 * - `/account` load añade `consents` y `consentsNotice` (PRG `?consents=llm_revoked`).
 */
export interface PrivacyNoticeSection {
  heading: string;
  paragraphs: string[];
}

export interface PrivacyNoticeView {
  documentVersion: string;
  status?: string;
  language?: string;
  title: string;
  intro: string;
  sections: PrivacyNoticeSection[];
  draftNotice?: string | null;
  legalVersion?: {
    language: string;
    title: string;
    url: string;
    format: string;
    status: string;
  };
  pdfUrl?: string | null;
}

export interface ConsentActionForm {
  success?: boolean;
  errorCode?: string | null;
}

export interface ConsentRecordView {
  version: string;
  grantedAt: string;
}

export interface AccountConsents {
  privacyNotice: ConsentRecordView | null;
  llmTransfer: ConsentRecordView | null;
  llmTransferRevokedAt: string | null;
  currentPrivacyVersion: string;
  currentLlmVersion: string;
  legalEsUrl: string;
}

export type ConsentNotice = 'llm_revoked' | null;

export interface ConsentPageData {
  version: string;
  title: string;
  notice: PrivacyNoticeView | null;
  legalEsUrl: string;
}

export interface LlmConsentPageData {
  granted: boolean;
  version: string;
  grantedAt: string | null;
  legalEsUrl: string;
  returnTo: string;
}

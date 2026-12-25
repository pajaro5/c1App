# Privacy notice

_Draft for review by Pablo — not legal advice and not approved._

This notice explains what data this app keeps about you, why we keep it, who processes it and where, how long we keep it, and what you can do about your data. The full legal version is in Spanish and is linked at the end of this page.

## Who runs this app

This app is a private, non-commercial study tool. It is run by Pablo as its operator. It is not a company. Today it is used privately. We follow the rules below. If the app is opened to other students, the reference law will be Ecuador's LOPDP (2021) and a legal review will come first.

## What we collect, and why

We keep the data we need to run your study:

- Your account details: your email address, your name and your role.
- Your plan and profile: your timezone, exam date, goals, preferences, speech variety and reminder settings.
- Your learning records: practice items, your answers, progress, estimates, your study plan and practice sessions.
- Your private reading: the books, chapters and passages you add, and the words you save while reading. A passage is private: only you and, if you agree to `llm_transfer`, the AI evaluator can see it. It is never added to the shared question bank, and no human tutor reads it.
- Your writing and speaking work: drafts, essays, speaking transcriptions, and the AI evaluations and feedback on them.
- Your voice recordings: only if you use Speaking practice and accept `voice_recording`. Audio is kept for 90 days.
- Your AI usage records: tokens and cost per call. These are kept for 13 months; after that, only anonymous totals remain.
- Your consent records: which text you accepted, its exact version, and the date. These are proof that we asked for your permission.
- Security and audit records: what happened in the app and when. They are kept for 24 months, with identifiers that do not include your email address.
- Backup copies: encrypted copies of the database and the files, kept for 30 days.

## Who processes your data, and where

- DigitalOcean hosts the app, the database and the encrypted backups.
- Azure provides speech and voice services (speech recognition and pronunciation feedback). It processes audio in the United States. Azure does not keep the audio or the text after the request is handled.
- DeepSeek provides the AI evaluator. It processes and stores data in China. This is the only case where your texts leave the app's own servers.
- Google is used only if the deployment uses Google for backup copies, sign-in or email. If it is not used, your data does not go to Google.
- No human tutor reads your work or grades it. Pablo, as operator, can access the database and backups only for incidents, support you ask for, or a restore. Each direct access is written in an operations log outside the app, and private reading and productions are never read for another purpose.

## AI evaluation and your choices

The AI evaluator sets the final bands for your writing and speaking. Its evaluation is the final evaluation, but you can challenge it: if you disagree with a band, you can ask for a review, and a panel of AI reviewers decides.

There is no human tutor in this app. No person reads your answers or grades them, and no evaluation is left waiting for a person to confirm it. If you do not give your `llm_transfer` consent, your texts are not sent to DeepSeek, they are not evaluated by AI and they do not receive a band. There is no human tutor to evaluate them instead.

With your `llm_transfer` consent, the texts needed for an AI evaluation are sent to DeepSeek: your writing, speaking transcriptions, chapter passages you choose to send, and the instructions needed to evaluate them. We remove your email address from those texts before sending them. DeepSeek processes and stores what it receives in China. DeepSeek keeps what it received for as long as its API account exists and cannot delete it for one student. So once a text is sent, we cannot take it back from DeepSeek. You can withdraw this consent at any time; we stop sending new texts, but texts already sent stay in DeepSeek.

## How long we keep your data

- While your account exists, we keep the data needed for your study.
- Consent records are kept for the life of the account plus 5 years, without your email or name after the account is deleted.
- Audit records are kept for 24 months, with identifiers that do not identify you by email.
- AI usage records are kept for 13 months; after that, only anonymous totals remain.
- Voice recordings are kept for 90 days.
- Encrypted backups are kept for 30 days and are not edited. Backups also remember deleted accounts, so a restore re-applies those deletions before the app is opened again.
- If you do not sign in for 3 months, your account is deleted automatically and without notice, with the same deletion as below and with no grace period.

## Your rights

You can exercise these rights by contacting the operator. The in-app buttons for export, deletion and correction described below are not built yet: until they are, ask the operator and they will do it for you. The automatic deletion of inactive accounts is not active yet either.

This is how they will work:

- Export: in My Data, choose "Download my data". The app builds a ZIP file with a README and JSON files for your modules (profile, items, attempts, productions, evaluations, estimates, plan, consents), plus the audio that still exists. It is ready in under one hour. Downloading needs an active session, the link expires after 24 hours, and you can export once a day. Each export is recorded in the audit log.
- Delete your account: in My Data, choose "Delete my account". The app explains what is erased and what is kept, and offers an export first. You type DELETE and confirm with a magic link. The account is disabled for 7 days; you can cancel by signing in. After 7 days, each module deletes its own data. Consent records and audit records are kept without your email or name. Backups expire within 30 days. DeepSeek cannot delete what was already sent to it.
- Rectify: you can correct your name, timezone, exam date, speech variety and preferences in the app. A band or an estimate is a judgment, not a wrong personal detail: if you disagree with it, you can challenge it instead of correcting it.
- Withdraw a consent: in Account, open "Privacy & consents". You can withdraw `llm_transfer` at any time; this stops future transfers to DeepSeek. You can withdraw `voice_recording`; the audio is deleted within 24 hours, while the transcription and band stay as evidence unless you ask for them to be deleted. If you allowed a text of yours to be used as an anchor example, you can withdraw that permission; the text leaves the set and the calibration is redone. You cannot withdraw `privacy_notice` and keep using the app: without it, the account is closed.
- Each consent keeps the exact version of the text you accepted. A consent is never edited: withdrawing it sets a date, and giving it again creates a new record.

## Security and incidents

Access to the database and backups is limited to the operator and the providers listed above. Backups are encrypted. If a security incident happens, we contain it, assess what data and whose data were affected as soon as possible (within 72 hours), and tell the people affected without delay. If the app is opened to other students, we will also tell the authority within the period set by the LOPDP.

## Changes and versions

This notice is versioned. If we make a major change, we will ask you to accept the new version when you next enter the app. Each consent stores the version of the text that was accepted. The current version is `privacy-notice-v2`.

## About this draft

This is a draft prepared for review by Pablo. It is not legal advice, and it has not been legally approved. Before the app is opened to other students, the texts must be reviewed by a lawyer and the notice may change to a new version. The contact address for privacy questions will be confirmed before approval.

The full legal version in Spanish is available at `privacy-notice-v2.es`.

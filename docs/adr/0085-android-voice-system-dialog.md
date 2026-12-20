# ADR-0085: Voice input in the Android shell via the system speech dialog

- Status: Accepted
- Date: 2026-12-20
- Task: POST-BUILD
- Deciders: owner (wants voice in the app), agent (system dialog instead of in-app recognizer)

## Context
Voice logging (LOG-12) uses the Web Speech API (`webkitSpeechRecognition`). Chrome provides it
through Google's speech service, but the Android System WebView the shell runs in has no working
implementation, so the voice button failed in the app. Adding `RECORD_AUDIO` alone would not help.

## Decision
A small native plugin `SumlifeSpeech` (`recognize({ lang })`) opens Android's speech dialog
(`RecognizerIntent.ACTION_RECOGNIZE_SPEECH`, usually the Google app) and resolves the recognised
text. The web app wraps it in the existing `SpeechRecognitionLike` shape
(`features/voice/nativeSpeech.ts`), and `getSpeechRecognition` prefers it inside the shell, so
`VoiceButton` is unchanged. The manifest queries the `RECOGNIZE_SPEECH` intent (package
visibility). The speech app records and asks for the microphone itself, so the shell needs no
`RECORD_AUDIO`.

## Alternatives considered
- In-app `SpeechRecognizer` with `RECORD_AUDIO`: keeps the Sumlife UI and allows interim text, but
  needs runtime permission handling, a RecognitionService query and event plumbing through the
  bridge, and it is harder to get right without a test device.
- A community Capacitor speech plugin: an extra dependency for one call.

## Consequences
- In the app, tapping the microphone shows Google's speech dialog. There is no interim text in
  Sumlife; the final text is appended to the input as in the browser.
- "Spracheingabe beenden" has no effect while the dialog is open; the dialog has its own controls.
- Needs a speech app (the Google app on most phones); without one, the generic "type instead" hint
  is shown.
- The PWA in Chrome keeps using the Web Speech API.

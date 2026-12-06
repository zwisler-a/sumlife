# Needs a human

Things agents could not verify without a person or physical device. Format: `- [ ] <task id>: <what to check> — <how>`

- [ ] T06/T07: Barcode scanning with the real Android phone camera — install the PWA, scan 5 German products.
- [ ] T14: Install the APK, grant Health Connect permissions, confirm Garmin and Starfit data arrive.
- [ ] T05/T11: Add `GEMINI_API_KEY` to `.env` (no key existed during the build), put meal photos in `eval/photos/`, run `pnpm eval:photos`, review `eval/report.md` and tune prompts if needed.

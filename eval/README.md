Put food photos for the Gemini accuracy check in `eval/photos/` (JPEG, untracked).
Optional `eval/photos/expected.json`: `{ "file.jpg": [{ "name": "Spaghetti Bolognese", "grams": 350 }] }`.
Run `pnpm eval:photos` (needs GEMINI_API_KEY in .env); results go to `eval/report.md`.

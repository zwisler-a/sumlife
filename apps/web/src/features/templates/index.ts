// Public API of the Vorlagen feature (T08, DB-5). Heute mounts SaveTemplateDialog for the
// selected entries; other features reuse the actions.
export { saveTemplate, logTemplate, undoEntries, logTarget } from './actions';
export { SaveTemplateDialog } from './SaveTemplateDialog';
export { LogTemplateDialog } from './LogTemplateDialog';
export { TEMPLATES_PATH, templatesTabPath } from './paths';

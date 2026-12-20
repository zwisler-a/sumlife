// Public API of the Vorlagen feature (T08, DB-5). Heute mounts SaveTemplateDialog for the
// selected entries; the add sheet lists, logs and manages Vorlagen (ADR-0089).
export {
  saveTemplate,
  logTemplate,
  undoEntries,
  logTarget,
  renameTemplate,
  deleteTemplate,
  restoreTemplate,
} from './actions';
export { SaveTemplateDialog } from './SaveTemplateDialog';
export { TemplatesSection } from './TemplatesSection';
export { EditTemplateForm } from './EditTemplateForm';

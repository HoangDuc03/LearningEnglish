import { useId } from 'react';
import { CefrBadge } from '../../components/CefrBadge';
import type { SyllabusTemplateDto } from '../../types/syllabus';

interface SampleTemplateModalProps {
  template: SyllabusTemplateDto | null;
  onClose: () => void;
  onUseTemplate: (template: SyllabusTemplateDto) => void;
  onDownloadTemplate: (template: SyllabusTemplateDto) => void;
}

export function SampleTemplateModal({
  template,
  onClose,
  onUseTemplate,
  onDownloadTemplate,
}: SampleTemplateModalProps) {
  const headingId = useId();

  if (!template) {
    return null;
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="modal-panel modal-panel-wide form-stack"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="feedback-header">
          <div>
            <h2 id={headingId} style={{ margin: 0 }}>
              {template.title}
            </h2>
            {template.description ? (
              <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
                {template.description}
              </p>
            ) : null}
          </div>
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="tag-chip">{template.sourceFormat}</span>
            <CefrBadge level={template.cefrMin} />
            {template.cefrMax !== template.cefrMin ? (
              <CefrBadge level={template.cefrMax} />
            ) : null}
            <span className="tag-chip">{template.suggestedDurationMinutes} min</span>
          </div>
        </div>

        <pre className="code-preview">
          <code>{template.rawSampleContent ?? 'No sample content provided.'}</code>
        </pre>

        <div className="template-actions" style={{ justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onUseTemplate(template);
              onClose();
            }}
          >
            Load into Editor
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onDownloadTemplate(template)}
          >
            Download File
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

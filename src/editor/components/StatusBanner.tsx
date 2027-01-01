import { AlertCircle, AlertTriangle, RefreshCw, X } from "lucide-react";
import type { EvaluationWarning, EvaluationWarningCode } from "../../core/types";
import {
  getWarningKey,
  type BrokenRigError,
  type ExternalConflict,
  type ValidationErrorBanner,
} from "../state/useStudioStore";

const WARNING_LABELS: Record<EvaluationWarningCode, string> = {
  ORPHANED_NODE: "Orphaned node: ",
  INVALID_SLOT_TARGET: "Invalid slot target: ",
  ORPHANED_VARIANT: "Orphaned variant: ",
  INACTIVE_CLIP_TARGET: "Inactive clip target: ",
  INACTIVE_DEFORMER_BONE: "Inactive deformer bone: ",
};

export interface ExportNotice {
  kind: "warning" | "error";
  message: string;
}

export interface StatusBannerProps {
  validationError: ValidationErrorBanner | null;
  brokenRigError: BrokenRigError | null;
  conflict: ExternalConflict | null;
  warnings: EvaluationWarning[];
  exportNotice?: ExportNotice | null;
  onReloadFromDisk: () => void;
  onKeepLocalEdits: () => void;
  onDismissWarning: (key: string) => void;
  onDismissExportNotice?: () => void;
}

export function StatusBanner({
  validationError,
  brokenRigError,
  conflict,
  warnings,
  exportNotice = null,
  onReloadFromDisk,
  onKeepLocalEdits,
  onDismissWarning,
  onDismissExportNotice,
}: StatusBannerProps) {
  const hasAny =
    Boolean(validationError) ||
    Boolean(brokenRigError) ||
    Boolean(conflict) ||
    Boolean(exportNotice) ||
    warnings.length > 0;

  if (!hasAny) {
    return null;
  }

  return (
    <div className="status-banner-stack" role="region" aria-label="Editor diagnostics">
      {exportNotice && (
        <div
          className={`status-banner ${exportNotice.kind === "error" ? "status-banner--error" : "status-banner--warning"}`}
          role={exportNotice.kind === "error" ? "alert" : "status"}
        >
          <div className="status-banner__icon">
            {exportNotice.kind === "error" ? (
              <AlertCircle size={15} />
            ) : (
              <AlertTriangle size={15} />
            )}
          </div>
          <div className="status-banner__body">
            <span className="status-banner__title">Export: </span>
            <span>{exportNotice.message}</span>
          </div>
          {onDismissExportNotice && (
            <button
              type="button"
              className="icon-btn icon-btn--xs"
              onClick={onDismissExportNotice}
              title="Dismiss export notice"
              aria-label="Dismiss export notice"
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}
      {conflict && (
        <div className="status-banner status-banner--conflict" role="alert">
          <div className="status-banner__icon">
            <RefreshCw size={15} />
          </div>
          <div className="status-banner__body">
            <div className="status-banner__title">
              External change detected in <code>{conflict.filePath}</code>
            </div>
            <div className="status-banner__detail">
              This file was modified on disk while you have unsaved local edits.
            </div>
          </div>
          <div className="status-banner__actions">
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={onReloadFromDisk}
            >
              Reload from Disk
            </button>
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              onClick={onKeepLocalEdits}
            >
              Keep Local Edits
            </button>
          </div>
        </div>
      )}

      {validationError && (
        <div className="status-banner status-banner--error" role="alert">
          <div className="status-banner__icon">
            <AlertCircle size={15} />
          </div>
          <div className="status-banner__body">
            <div className="status-banner__title">
              Validation error in <code>{validationError.filePath}</code>
              <span className="status-banner__note">
                (Last valid scene remains rendered)
              </span>
            </div>
            <ul className="status-banner__list">
              {validationError.issues.slice(0, 6).map((issue, idx) => (
                <li key={`${issue.path}-${idx}`}>
                  <code>{issue.path}</code>: {issue.message}
                </li>
              ))}
              {validationError.issues.length > 6 && (
                <li>
                  ...and {validationError.issues.length - 6} more issue(s)
                </li>
              )}
            </ul>
          </div>
        </div>
      )}

      {brokenRigError && (
        <div className="status-banner status-banner--error" role="alert">
          <div className="status-banner__icon">
            <AlertCircle size={15} />
          </div>
          <div className="status-banner__body">
            <div className="status-banner__title">
              Broken rig reference in <code>{brokenRigError.filePath}</code>
            </div>
            <div className="status-banner__detail">{brokenRigError.message}</div>
          </div>
        </div>
      )}

      {warnings.map((w) => {
        const key = getWarningKey(w);
        const label = WARNING_LABELS[w.code] ?? "Warning: ";
        return (
          <div
            key={key}
            className="status-banner status-banner--warning"
            role="status"
          >
            <div className="status-banner__icon">
              <AlertTriangle size={15} />
            </div>
            <div className="status-banner__body">
              <span className="status-banner__title">{label}</span>
              <span>{w.message}</span>
            </div>
            <button
              type="button"
              className="icon-btn icon-btn--xs"
              onClick={() => onDismissWarning(key)}
              title="Dismiss warning"
              aria-label="Dismiss warning"
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

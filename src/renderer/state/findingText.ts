import type { AuditFinding } from "../../core";

/** Renders a finding in the UI language from its message key and arguments; unknown keys keep the English message. */
export function findingText(f: AuditFinding, templates: Record<string, string>): string {
  const template = f.key ? templates[f.key] : undefined;
  if (!template || !f.args) return f.message;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = f.args?.[name];
    return v === undefined ? whole : String(v);
  });
}
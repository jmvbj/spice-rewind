/** The UI text of a KiCad error: the template of its code with `{detail}` filled in; unknown codes keep the English message. */
export function kicadErrorText(errors: Record<string, string>, error: { code: string; message: string; detail?: string }): string {
  const template = errors[error.code];
  if (!template) return error.message;
  return template.replace("{detail}", error.detail ?? "");
}
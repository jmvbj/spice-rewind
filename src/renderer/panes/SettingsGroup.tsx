import type { ReactNode } from "react";

/** One collapsible block of the settings dialog (a dropdown with a title). */
export function SettingsGroup({ title, defaultOpen = false, children }: { title: string; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <details className="settings-group" open={defaultOpen}>
      <summary className="settings-summary">{title}</summary>
      <div className="settings-group-body">{children}</div>
    </details>
  );
}
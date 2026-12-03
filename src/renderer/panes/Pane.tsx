import type { ReactNode } from "react";

interface PaneProps {
  id: string;
  title: string;
  children: ReactNode;
}

export function Pane({ id, title, children }: PaneProps) {
  const headingId = `pane-${id}-title`;
  return (
    <section className={`pane pane-${id}`} aria-labelledby={headingId}>
      <h2 className="pane-title" id={headingId}>
        [ {title} ]
      </h2>
      <div className="pane-body" tabIndex={0}>
        {children}
      </div>
    </section>
  );
}

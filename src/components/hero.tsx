/* Big page header: headline with a highlighted word, a line under it, and the Perri octopus floating on the right. */
import type { ReactNode } from "react";
import { Logo } from "./logo";

export function PageHero({ before = "", hl, after = "", sub, children, mascot = true, id, titleId, eyebrow }: { titleId?: string; eyebrow?: ReactNode; before?: string; hl: string; after?: string; sub?: ReactNode; children?: ReactNode; mascot?: boolean; id?: string }) {
  return (
    <header className={"ph" + (mascot ? "" : " no-mascot")} id={id}>
      <div className="ph-text">
        {eyebrow && <div className="ph-eyebrow" data-aos="fade-up">{eyebrow}</div>}
        <h1 data-aos="fade-up" id={titleId} tabIndex={titleId ? -1 : undefined}>{before}{before && " "}<span className="hl">{hl}</span>{after && " "}{after}</h1>
        {sub && <p className="ph-sub" data-aos="fade-up" data-aos-delay="80">{sub}</p>}
        {children && <div className="ph-extra" data-aos="fade-up" data-aos-delay="140">{children}</div>}
      </div>
      {mascot && <div className="ph-art" aria-hidden="true" data-aos="zoom-in" data-aos-delay="100">
        <span className="ph-blob" /><span className="ph-blob b2" />
        <span className="ph-spark s1" /><span className="ph-spark s2" /><span className="ph-spark s3" />
        <Logo size={168} className="ph-mascot" />
      </div>}
    </header>
  );
}

// The Perri octopus (transparent PNG made from public/perri_logo.jpeg). Imported so the build inlines it into index.html.
import logoUrl from "../assets/logo.png";
export const Logo = ({ size, className }: { size: number; className?: string }) =>
  <img src={logoUrl} width={size} height={size} alt="" aria-hidden="true" className={className} draggable={false} />;

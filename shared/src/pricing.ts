import type { InternetPackage, Ksh } from "./types/index.ts";

/** The price the customer pays right now. Computed on the backend; the UI only displays it. */
export function effectivePrice(pkg: InternetPackage, now: Date): Ksh {
  const p = pkg.promoPriceKsh;
  if (p === null || !Number.isSafeInteger(p) || p < 0 || p >= pkg.price) return pkg.price;
  if (pkg.promoEndsAt !== null && new Date(pkg.promoEndsAt).getTime() <= now.getTime()) return pkg.price;
  return p;
}
export const isPromoActive = (pkg: InternetPackage, now: Date): boolean => effectivePrice(pkg, now) !== pkg.price;

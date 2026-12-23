// Shared tolerance for all dimension comparisons.
// Woodworking fractions bottom out around 1/32" = 0.03125"; a 0.001" epsilon
// is tight enough to never confuse adjacent sizes, loose enough to eat
// floating-point noise from arithmetic like (0.1 + 0.2).
export const EPS = 0.001;

// Two numbers refer to the same dimension (thickness, width, length, ...).
// NaN never matches anything, including itself.
export function sameDim(a, b) {
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return Math.abs(a - b) < EPS;
}

// Thickness-specific alias — same semantics, name the comparison at the call site.
export const sameThickness = sameDim;

// a fits into b (a <= b), with EPS tolerance so float noise at the boundary
// doesn't reject an exact fit.
export function fits(a, b) {
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return a <= b + EPS;
}

/** The mark of docs/design/logo: two interlocking corners and the blue square between them. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg aria-hidden viewBox="0 0 48 48" width={size} height={size}>
      <path d="M6 6 H30 V16 H16 V30 H6 Z" fill="var(--color-ink)" />
      <path d="M42 42 H18 V32 H32 V18 H42 Z" fill="var(--color-ink)" />
      <rect x="20" y="20" width="8" height="8" rx="2" fill="var(--color-line-3)" />
    </svg>
  );
}

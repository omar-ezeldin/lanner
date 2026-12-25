/** Can be opened once: a 1 in a ring that is only half there. */
export function Once({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 3a9 9 0 0 1 0 18" />
      <path d="M12 21a9 9 0 0 1 0-18" strokeDasharray="1.2 3.5" />
      <path d="m10.2 9.6 2.1-1.4v7.6" />
    </svg>
  );
}

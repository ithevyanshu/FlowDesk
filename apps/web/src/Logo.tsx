/** The FlowDesk mark: an F drawn as one flow path, its middle arm ending in a resolved ticket. */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="#1f5fbf" />
      <path d="M10.5 25V13.5a5.5 5.5 0 0 1 5.5-5.5h7" fill="none" stroke="#fff" strokeWidth="3.6" strokeLinecap="round" />
      <path d="M10.5 16.5H15" fill="none" stroke="#fff" strokeWidth="3.6" strokeLinecap="round" />
      <circle cx="21.8" cy="16.5" r="2.8" fill="#7fe0d3" />
    </svg>
  )
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span className="logo">
      <LogoMark size={size} />
      <span className="wordmark">FlowDesk</span>
    </span>
  )
}

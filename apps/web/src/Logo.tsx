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

/**
 * The AgentDesk mark: FlowDesk's tile as a bot's head. The teal "resolved" dot tops its antenna,
 * and its mouth is the F's middle arm, ending in that dot. `inverse` sits on an accent-coloured button.
 */
export function AgentDeskMark({ size = 22, inverse = false }: { size?: number; inverse?: boolean }) {
  const head = inverse ? '#fff' : '#1f5fbf'
  const face = inverse ? '#1f5fbf' : '#fff'
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false" className="agentdesk-mark">
      <path d="M16 9V5.5" stroke={head} strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="16" cy="4" r="2.6" fill="#7fe0d3" />
      <rect x="3" y="9" width="26" height="20" rx="7" fill={head} />
      <circle cx="11.5" cy="17" r="2.3" fill={face} />
      <circle cx="20.5" cy="17" r="2.3" fill={face} />
      <path d="M11 23.2h5.4" stroke={face} strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="20.6" cy="23.2" r="1.9" fill="#7fe0d3" />
    </svg>
  )
}

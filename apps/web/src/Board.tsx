import { useState, type ReactNode } from 'react'

export interface Lane {
  value: string
  label: string
  /** The lane's name as its cards' state is drawn elsewhere, with any count. */
  head: ReactNode
  /** Under the cards: how to see the rest. */
  foot?: ReactNode
}

/**
 * Cards in lanes. Dragging a card to a lane it may move to asks for the move; each card's Move
 * menu does the same from the keyboard. The page behind it decides what a move does.
 */
export function Board<T extends { id: string; number: string }>({
  lanes,
  cards,
  laneOf,
  targets,
  onMove,
  busy,
  children,
}: {
  lanes: Lane[]
  cards: T[]
  laneOf: (card: T) => string
  /** The lanes a card may move to. */
  targets: (card: T) => string[]
  onMove: (card: T, to: string) => void
  busy: boolean
  /** What a card shows, above its Move menu. */
  children: (card: T) => ReactNode
}) {
  const [dragging, setDragging] = useState<T | null>(null)
  const [over, setOver] = useState<string | null>(null)
  return (
    <div className="board" style={{ gridTemplateColumns: `repeat(${lanes.length}, minmax(${lanes.length > 5 ? 184 : 232}px, 1fr))` }}>
      {lanes.map((lane) => {
        const laneCards = cards.filter((c) => laneOf(c) === lane.value)
        const allowed = dragging ? targets(dragging).includes(lane.value) : false
        const home = dragging && laneOf(dragging) === lane.value
        return (
          <section
            key={lane.value}
            className={`board-lane${dragging && !home ? (allowed ? ' drop-ok' : ' drop-no') : ''}${over === lane.value && allowed ? ' drop-over' : ''}`}
            aria-labelledby={`lane-${lane.value}`}
            onDragOver={(e) => {
              if (!allowed) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              setOver(lane.value)
            }}
            onDragLeave={() => setOver((o) => (o === lane.value ? null : o))}
            onDrop={(e) => {
              e.preventDefault()
              const card = dragging
              setDragging(null)
              setOver(null)
              if (card && allowed) onMove(card, lane.value)
            }}
          >
            <h2 id={`lane-${lane.value}`} className="board-lane-head">
              {lane.head}
            </h2>
            <ol className="board-cards">
              {laneCards.map((card) => {
                const moves = targets(card)
                return (
                  <li
                    key={card.id}
                    className={`board-card${dragging?.id === card.id ? ' dragging' : ''}${moves.length ? '' : ' fixed'}`}
                    draggable={moves.length > 0 && !busy}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', card.number)
                      setDragging(card)
                    }}
                    onDragEnd={() => {
                      setDragging(null)
                      setOver(null)
                    }}
                  >
                    {children(card)}
                    {moves.length > 0 && (
                      <select className="board-move" aria-label={`Move ${card.number}`} value="" disabled={busy} onChange={(e) => e.target.value && onMove(card, e.target.value)}>
                        <option value="">Move to…</option>
                        {moves.map((m) => (
                          <option key={m} value={m}>
                            {lanes.find((l) => l.value === m)?.label ?? m}
                          </option>
                        ))}
                      </select>
                    )}
                  </li>
                )
              })}
            </ol>
            {laneCards.length === 0 && <p className="board-empty">Nothing here</p>}
            {lane.foot}
          </section>
        )
      })}
    </div>
  )
}

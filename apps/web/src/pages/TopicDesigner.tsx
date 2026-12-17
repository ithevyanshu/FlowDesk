import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import {
  addEdge,
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Play, Plus, Trash2, X } from 'lucide-react'
import { api, ApiError, PRIORITY_LABEL, STATUS_LABEL, type CatalogItem } from '../api'
import { CHAT_ICON, ChatInput, MessageBubble, useScrollToEnd, type ChatMessage } from '../ChatThread'
import { Notice } from '../Record'
import { useTopicRun } from '../topicRun'
import {
  AUDIENCE_LABEL,
  BLOCKS,
  handlesOf,
  newId,
  OPERATOR_LABEL,
  PALETTE,
  PRIORITY_OPTIONS,
  starterFlow,
  STATUS_OPTIONS,
  summaryOf,
  type Audience,
  type BlockType,
  type FlowEdge,
  type FlowNode,
  type Topic,
} from './topicTypes'

type BlockNode = Node<Record<string, unknown>, BlockType>

const DRAG_TYPE = 'application/x-flowdesk-block'
const BUILT_IN_VARIABLES = ['user_first_name', 'user_name', 'user_email']
const EDGE_DEFAULTS = { type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed } } as const

/** Catalog item names, for the summaries on Create request blocks. */
const CatalogContext = createContext<CatalogItem[]>([])

/** One block on the canvas: its kind, a summary, one way in, and its ways out along the bottom. */
function BlockView({ type, data, selected }: NodeProps<BlockNode>) {
  const catalog = useContext(CatalogContext)
  const block = BLOCKS[type]
  const Icon = block.icon
  const outs = handlesOf(type, data)
  return (
    <div className={`flow-block ${block.group}${type === 'start' ? ' start' : ''}${selected ? ' selected' : ''}`}>
      {type !== 'start' && <Handle type="target" position={Position.Top} className="flow-handle" />}
      <div className="flow-block-title">
        <Icon size={16} strokeWidth={1.75} aria-hidden />
        {block.label}
      </div>
      <div className="flow-block-summary">{summaryOf(type, data, (id) => catalog.find((c) => c.id === id)?.name)}</div>
      {outs.length > 1 && (
        <div className="flow-outs">
          {outs.map((h) => (
            <span key={h.id}>{h.label}</span>
          ))}
        </div>
      )}
      {outs.map((h, i) => (
        <Handle
          key={h.id}
          id={h.id}
          type="source"
          position={Position.Bottom}
          className="flow-handle"
          style={{ left: `${((i + 1) / (outs.length + 1)) * 100}%` }}
          title={h.label ? `Way out: ${h.label}` : 'Way out'}
        />
      ))}
    </div>
  )
}

const NODE_TYPES = Object.fromEntries((Object.keys(BLOCKS) as BlockType[]).map((t) => [t, BlockView]))

const toNodes = (nodes: FlowNode[]): BlockNode[] => nodes.map((n) => ({ ...n, deletable: n.type !== 'start' }))
const toEdges = (edges: FlowEdge[]): Edge[] => edges.map((e) => ({ ...e, sourceHandle: e.sourceHandle ?? 'next', ...EDGE_DEFAULTS }))

/** Administration, Topics, one topic: the flow canvas, its blocks, and its settings. */
export default function TopicDesigner() {
  const { id } = useParams()
  const [loaded, setLoaded] = useState<Topic | null>(null)
  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [error, setError] = useState('')
  // A new topic starts from Start, a greeting and End; a saved one loads.
  const [blank] = useState<Topic>(() => ({ id: '', name: '', description: '', keywords: [], audience: 'both', enabled: false, flow: starterFlow(), createdAt: '', updatedAt: '' }))
  const topic = id ? (loaded?.id === id ? loaded : null) : blank

  useEffect(() => {
    api<CatalogItem[]>('/catalog-items').then(setCatalog).catch(() => setCatalog([]))
  }, [])

  useEffect(() => {
    if (!id) return
    api<Topic>(`/topics/${id}`)
      .then(setLoaded)
      .catch(() => setError('That topic doesn’t exist, or was removed.'))
  }, [id])

  if (error) return <p className="error">{error}</p>
  if (!topic) return <p className="muted">Loading…</p>
  return (
    <CatalogContext.Provider value={catalog}>
      <ReactFlowProvider>
        <Designer key={topic.id || 'new'} topic={topic} catalog={catalog} />
      </ReactFlowProvider>
    </CatalogContext.Provider>
  )
}

interface Settings {
  name: string
  description: string
  keywords: string
  audience: Audience
  enabled: boolean
}

function Designer({ topic, catalog }: { topic: Topic; catalog: CatalogItem[] }) {
  const navigate = useNavigate()
  const flow = useReactFlow<BlockNode, Edge>()
  const canvas = useRef<HTMLDivElement>(null)
  const [nodes, setNodes, onNodesChange] = useNodesState<BlockNode>(toNodes(topic.flow.nodes))
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(toEdges(topic.flow.edges))
  const [settings, setSettings] = useState<Settings>({
    name: topic.name,
    description: topic.description,
    keywords: topic.keywords.join(', '),
    audience: topic.audience,
    enabled: topic.enabled,
  })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dirty, setDirty] = useState(!topic.id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [trying, setTrying] = useState(false)
  const selected = nodes.find((n) => n.id === selectedId) ?? null

  const changed = useCallback(() => {
    setDirty(true)
    setNotice('')
  }, [])

  /** A connection point leads to one block; drawing a new arrow from it replaces the old one. */
  const onConnect = useCallback(
    (c: Connection) => {
      const handle = c.sourceHandle ?? 'next'
      setEdges((eds) =>
        addEdge(
          { ...c, sourceHandle: handle, id: newId('e'), ...EDGE_DEFAULTS },
          eds.filter((e) => !(e.source === c.source && (e.sourceHandle ?? 'next') === handle)),
        ),
      )
      changed()
    },
    [setEdges, changed],
  )

  function addBlock(type: BlockType, position: { x: number; y: number }) {
    const node: BlockNode = { id: newId(type), type, position, data: BLOCKS[type].data(), selected: true }
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), node])
    setSelectedId(node.id)
    changed()
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    const type = event.dataTransfer.getData(DRAG_TYPE) as BlockType
    if (!type || !(type in BLOCKS)) return
    addBlock(type, flow.screenToFlowPosition({ x: event.clientX - 90, y: event.clientY - 24 }))
  }

  /** Clicking a palette block (or Enter on it) drops it in the middle of the view. */
  function addAtCentre(type: BlockType) {
    const box = canvas.current?.getBoundingClientRect()
    const centre = box ? { x: box.left + box.width / 2 - 90, y: box.top + box.height / 2 - 24 } : { x: 300, y: 300 }
    addBlock(type, flow.screenToFlowPosition(centre))
  }

  /** Changes the selected block; arrows from ways out that no longer exist (a removed choice) go too. */
  function updateBlock(patch: Record<string, unknown>) {
    if (!selected) return
    const data = { ...selected.data, ...patch }
    setNodes((ns) => ns.map((n) => (n.id === selected.id ? { ...n, data } : n)))
    const outs = new Set(handlesOf(selected.type, data).map((h) => h.id))
    setEdges((eds) => eds.filter((e) => e.source !== selected.id || outs.has(e.sourceHandle ?? 'next')))
    changed()
  }

  function removeSelected() {
    if (!selected || selected.type === 'start') return
    setNodes((ns) => ns.filter((n) => n.id !== selected.id))
    setEdges((eds) => eds.filter((e) => e.source !== selected.id && e.target !== selected.id))
    setSelectedId(null)
    changed()
  }

  const variables = useMemo(
    () => [...new Set([...BUILT_IN_VARIABLES, ...nodes.map((n) => n.data.variable).filter((v): v is string => typeof v === 'string' && !!v)])],
    [nodes],
  )

  async function save(event?: FormEvent): Promise<Topic | null> {
    event?.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    const body = {
      name: settings.name.trim(),
      description: settings.description.trim(),
      keywords: settings.keywords
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
      audience: settings.audience,
      enabled: settings.enabled,
      flow: {
        nodes: nodes.map(({ id, type, position, data }) => ({ id, type, position: { x: Math.round(position.x), y: Math.round(position.y) }, data })),
        edges: edges.map(({ id, source, sourceHandle, target }) => ({ id, source, sourceHandle: sourceHandle ?? 'next', target })),
      },
    }
    try {
      const saved = await api<Topic>(topic.id ? `/topics/${topic.id}` : '/topics', { method: topic.id ? 'PATCH' : 'POST', body })
      setDirty(false)
      setNotice('Saved.')
      if (!topic.id) navigate(`/topics/${saved.id}`, { replace: true })
      return saved
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the topic.')
      return null
    } finally {
      setBusy(false)
    }
  }

  async function tryIt() {
    if (dirty || !topic.id) {
      const saved = await save()
      if (!saved) return
      if (!topic.id) return // The page reloads on its new address; try it from there.
    }
    setTrying(true)
  }

  async function remove() {
    if (!topic.id || !window.confirm(`Remove “${topic.name}”? People can no longer start it. This can’t be undone.`)) return
    await api(`/topics/${topic.id}`, { method: 'DELETE' })
    navigate('/topics')
  }

  return (
    <section className="designer-page">
      <header className="designer-head">
        <div>
          <h1>{settings.name.trim() || 'New topic'}</h1>
          <p className="muted small">
            {dirty ? 'Unsaved changes' : settings.enabled ? `On, in ${AUDIENCE_LABEL[settings.audience].toLowerCase()}` : 'Off: only admins can try it'}
          </p>
        </div>
        <div className="toolbar-actions">
          {topic.id && (
            <button type="button" className="secondary" onClick={remove}>
              <Trash2 size={16} strokeWidth={1.75} aria-hidden />
              Remove
            </button>
          )}
          <button type="button" className="secondary" onClick={tryIt} disabled={busy}>
            <Play size={16} strokeWidth={1.75} aria-hidden />
            Try it
          </button>
          <button type="button" onClick={() => void save()} disabled={busy || !dirty}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </header>
      <Notice error={error} notice={notice} />

      <div className="designer">
        <aside className="designer-palette" aria-label="Blocks">
          <p className="muted small">Drag a block onto the canvas, or click it to add it in the middle. Join blocks by dragging from a dot at the bottom of one to another.</p>
          {PALETTE.map((group) => (
            <div key={group.title} className="palette-group">
              <h2>{group.title}</h2>
              {group.types.map((type) => {
                const Icon = BLOCKS[type].icon
                return (
                  <button
                    key={type}
                    type="button"
                    className={`palette-block ${BLOCKS[type].group}`}
                    draggable
                    title={BLOCKS[type].help}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_TYPE, type)
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onClick={() => addAtCentre(type)}
                  >
                    <Icon size={16} strokeWidth={1.75} aria-hidden />
                    {BLOCKS[type].label}
                    <Plus size={14} strokeWidth={1.75} aria-hidden className="palette-add" />
                  </button>
                )
              })}
            </div>
          ))}
        </aside>

        <div className="designer-canvas" ref={canvas} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            onNodesChange={(changes) => {
              onNodesChange(changes)
              if ([...changes].some((c) => (c.type === 'position' && c.dragging === false) || c.type === 'remove')) changed()
            }}
            onEdgesChange={(changes) => {
              onEdgesChange(changes)
              if ([...changes].some((c) => c.type === 'remove')) changed()
            }}
            onConnect={onConnect}
            onSelectionChange={({ nodes: picked }) => setSelectedId(picked.length === 1 ? picked[0]!.id : null)}
            onPaneClick={() => setSelectedId(null)}
            deleteKeyCode={['Backspace', 'Delete']}
            fitView
            fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable style={{ width: 140, height: 96 }} />
          </ReactFlow>
        </div>

        <aside className="designer-inspector" aria-label={selected ? `${BLOCKS[selected.type].label} block` : 'Topic settings'}>
          {selected ? (
            <BlockForm node={selected} variables={variables} catalog={catalog} onChange={updateBlock} onRemove={removeSelected} onClose={() => setSelectedId(null)} />
          ) : (
            <TopicForm
              settings={settings}
              onChange={(patch) => {
                setSettings((s) => ({ ...s, ...patch }))
                changed()
              }}
            />
          )}
        </aside>
      </div>

      {trying && topic.id && <TryIt topicId={topic.id} name={settings.name} where={settings.audience === 'desk' ? 'desk' : 'portal'} onClose={() => setTrying(false)} />}
    </section>
  )
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="designer-field">
      {label}
      {children}
      {hint && <span className="muted small">{hint}</span>}
    </label>
  )
}

const VARIABLE_HINT = 'Put an answer in with {its_name}, such as {user_first_name} or {ticket}.'

function TopicForm({ settings, onChange }: { settings: Settings; onChange: (patch: Partial<Settings>) => void }) {
  return (
    <div className="designer-form">
      <h2>Topic</h2>
      <p className="muted small">Select a block to change it. With nothing selected, this sets up the topic itself.</p>
      <Field label="Name" hint="On its button in the chat.">
        <input required minLength={3} maxLength={60} value={settings.name} placeholder="Reset my password" onChange={(e) => onChange({ name: e.target.value })} />
      </Field>
      <Field label="Description" hint="Shown on hover, and to an AI agent deciding whether it fits.">
        <textarea rows={2} maxLength={300} value={settings.description} onChange={(e) => onChange({ description: e.target.value })} />
      </Field>
      <Field label="Keywords" hint="Separated by commas. Typing one offers this topic, like “password, locked out”.">
        <input value={settings.keywords} onChange={(e) => onChange({ keywords: e.target.value })} />
      </Field>
      <Field label="Runs in">
        <select value={settings.audience} onChange={(e) => onChange({ audience: e.target.value as Audience })}>
          {(Object.keys(AUDIENCE_LABEL) as Audience[]).map((a) => (
            <option key={a} value={a}>
              {AUDIENCE_LABEL[a]}
            </option>
          ))}
        </select>
      </Field>
      <label className="check">
        <input type="checkbox" checked={settings.enabled} onChange={(e) => onChange({ enabled: e.target.checked })} />
        On: people can start it
      </label>
    </div>
  )
}

function BlockForm({
  node,
  variables,
  catalog,
  onChange,
  onRemove,
  onClose,
}: {
  node: BlockNode
  variables: string[]
  catalog: CatalogItem[]
  onChange: (patch: Record<string, unknown>) => void
  onRemove: () => void
  onClose: () => void
}) {
  const d = node.data as Record<string, string & string[]>
  const text = (key: string) => String(d[key] ?? '')
  const input = (key: string, props: Record<string, unknown> = {}) => <input value={text(key)} onChange={(e) => onChange({ [key]: e.target.value })} {...props} />
  const area = (key: string, rows = 3, props: Record<string, unknown> = {}) => (
    <textarea rows={rows} value={text(key)} onChange={(e) => onChange({ [key]: e.target.value })} {...props} />
  )
  const variable = (hint: string) => (
    <Field label="Save it as" hint={hint}>
      {input('variable', { pattern: '[a-z][a-z0-9_]*', maxLength: 30, spellCheck: false })}
    </Field>
  )
  const block = BLOCKS[node.type]
  const choices = (d.choices as string[] | undefined) ?? []

  return (
    <div className="designer-form">
      <div className="designer-form-head">
        <h2>{block.label}</h2>
        <button type="button" className="icon-button" aria-label="Back to the topic’s settings" onClick={onClose}>
          <X {...CHAT_ICON} />
        </button>
      </div>
      <p className="muted small">{block.help}</p>
      <datalist id="topic-variables">
        {variables.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>

      {(node.type === 'message' || node.type === 'end') && (
        <Field label={node.type === 'end' ? 'Goodbye (optional)' : 'Message'} hint={VARIABLE_HINT}>
          {area('text', 4, { maxLength: 2000 })}
        </Field>
      )}

      {node.type === 'ask' && (
        <>
          <Field label="Question" hint={VARIABLE_HINT}>
            {area('question', 3, { maxLength: 500 })}
          </Field>
          {variable('The answer’s name, to use later as {name}.')}
          <fieldset className="designer-choices">
            <legend>Buttons to pick from</legend>
            <p className="muted small">{choices.length ? 'Each button gets its own way out.' : 'None: they type an answer, and there is one way out.'}</p>
            {choices.map((c, i) => (
              <div key={i} className="choice-row">
                <input aria-label={`Button ${i + 1}`} maxLength={60} value={c} onChange={(e) => onChange({ choices: choices.map((x, j) => (j === i ? e.target.value : x)) })} />
                <button type="button" className="icon-button" aria-label={`Remove button ${i + 1}`} onClick={() => onChange({ choices: choices.filter((_, j) => j !== i) })}>
                  <X {...CHAT_ICON} />
                </button>
              </div>
            ))}
            {choices.length < 8 && (
              <button type="button" className="link-button" onClick={() => onChange({ choices: [...choices, ''] })}>
                Add a button
              </button>
            )}
          </fieldset>
        </>
      )}

      {node.type === 'condition' && (
        <>
          <Field label="Answer" hint="The name an Ask or Create block saved it as.">
            {input('variable', { list: 'topic-variables', spellCheck: false })}
          </Field>
          <Field label="Test">
            <select value={text('operator')} onChange={(e) => onChange({ operator: e.target.value })}>
              {Object.entries(OPERATOR_LABEL).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          {['equals', 'contains'].includes(text('operator')) && <Field label="Value" hint="Not case-sensitive.">{input('value', { maxLength: 200 })}</Field>}
          <p className="muted small">Yes and No are its two ways out.</p>
        </>
      )}

      {node.type === 'search_articles' && (
        <Field label="Search for" hint={VARIABLE_HINT}>
          {input('query', { maxLength: 200 })}
        </Field>
      )}

      {node.type === 'create_incident' && (
        <>
          <Field label="Title" hint={VARIABLE_HINT}>
            {input('title', { maxLength: 200 })}
          </Field>
          <Field label="Description">{area('description', 4)}</Field>
          <Field label="Priority" hint="Leave as worked out to let routing and the category decide.">
            <select value={text('priority')} onChange={(e) => onChange({ priority: e.target.value || null })}>
              <option value="">Worked out</option>
              {PRIORITY_OPTIONS.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </Field>
          {variable('The new ticket’s number, to use later as {name}.')}
        </>
      )}

      {node.type === 'create_request' && (
        <>
          <Field label="Catalog item">
            <select value={text('catalogItemId')} onChange={(e) => onChange({ catalogItemId: e.target.value })}>
              <option value="">Pick one</option>
              {catalog.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Title" hint={VARIABLE_HINT}>
            {input('title', { maxLength: 200 })}
          </Field>
          <Field label="Description">{area('description', 3)}</Field>
          {variable('The new request’s number, to use later as {name}.')}
        </>
      )}

      {node.type === 'update_ticket' && (
        <>
          <Field label="Ticket" hint="A number, or the answer holding one, like {ticket}.">
            {input('ref', { maxLength: 60, spellCheck: false })}
          </Field>
          <Field label="Change">
            <select value={text('action')} onChange={(e) => onChange({ action: e.target.value, value: '' })}>
              <option value="comment">Reply on it</option>
              <option value="status">Move it to a status</option>
              <option value="priority">Change its priority</option>
            </select>
          </Field>
          {text('action') === 'comment' && <Field label="Reply" hint={VARIABLE_HINT}>{area('value', 4)}</Field>}
          {text('action') === 'status' && (
            <>
              <Field label="Status" hint="Only moves the ticket allows, for the person chatting.">
                <select value={text('value')} onChange={(e) => onChange({ value: e.target.value })}>
                  <option value="">Pick one</option>
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Note" hint="Needed for On hold (the reason), Resolved (the resolution) and reopening.">
                {area('note', 3)}
              </Field>
            </>
          )}
          {text('action') === 'priority' && (
            <Field label="Priority">
              <select value={text('value')} onChange={(e) => onChange({ value: e.target.value })}>
                <option value="">Pick one</option>
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </>
      )}

      {node.type === 'create_article' && (
        <>
          <Field label="Title" hint={VARIABLE_HINT}>
            {input('title', { maxLength: 150 })}
          </Field>
          <Field label="Body" hint="Markdown: headings, lists, bold, code and links. Saved as a draft.">
            {area('body', 6)}
          </Field>
          {variable('The new article’s address, to use later as {name}.')}
        </>
      )}

      {node.type !== 'start' && (
        <button type="button" className="secondary designer-remove" onClick={onRemove}>
          <Trash2 size={16} strokeWidth={1.75} aria-hidden />
          Remove block
        </button>
      )}
    </div>
  )
}

/** Runs the saved topic, as you, in a side drawer: what people will see. */
function TryIt({ topicId, name, where, onClose }: { topicId: string; name: string; where: 'portal' | 'desk'; onClose: () => void }) {
  const paths = where === 'portal' ? { ticket: (n: string) => `/portal/tickets/${n}`, article: (s: string) => `/portal/kb/${s}` } : { ticket: (n: string) => `/tickets/${n}`, article: (s: string) => `/kb/${s}` }
  const run = useTopicRun(where, paths)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [busy, setBusy] = useState(false)
  const end = useScrollToEnd([messages.length, busy])
  const topic = useMemo(() => ({ id: topicId, name, description: '', keywords: [] }), [topicId, name])

  const go = useCallback(async (job: () => Promise<ChatMessage[]>) => {
    setBusy(true)
    const out = await job()
    setMessages((m) => [...m, ...out])
    setBusy(false)
  }, [])

  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void go(() => run.start(topic))
  }, [go, run, topic])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  function answer(text: string) {
    setMessages((m) => [...m, { role: 'user', content: text }])
    void go(() => run.answer(text))
  }

  function restart() {
    setMessages([])
    void go(() => run.start(topic))
  }

  return (
    <section className="chat-panel try-panel" role="dialog" aria-label={`Try ${name}`}>
      <header className="chat-head">
        <strong>Try “{name}”</strong>
        <button className="link-button" onClick={restart} disabled={busy}>
          Start again
        </button>
        <button className="icon-button" aria-label="Close" onClick={onClose}>
          <X {...CHAT_ICON} />
        </button>
      </header>
      <div className="chat-log" aria-live="polite">
        <p className="chat-intro">This runs the saved topic as you, for real: tickets and articles it creates are real ones, in the {where === 'portal' ? 'portal' : 'desk'}.</p>
        {messages.map((m, i) => (
          <MessageBubble key={i} message={m} live={i === messages.length - 1 && !busy} onChoice={answer} />
        ))}
        {busy && <p className="chat-thinking">Running…</p>}
        {!busy && !run.active && messages.length > 0 && <p className="chat-intro">The topic finished.</p>}
        <div ref={end} />
      </div>
      <ChatInput busy={busy || !run.active?.waiting} onSend={answer} autoFocus placeholder={run.active?.waiting ? 'Type your answer' : 'Waiting…'} />
    </section>
  )
}

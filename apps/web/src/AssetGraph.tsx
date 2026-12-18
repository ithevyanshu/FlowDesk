import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { api } from './api'
import { RELATION_LABEL, type AssetBrief, type AssetRelationType } from './assets'

interface Graph {
  root: string
  nodes: AssetBrief[]
  relations: { fromId: string; toId: string; type: AssetRelationType }[]
}
type AssetNode = Node<{ asset: AssetBrief; root: boolean }, 'asset'>

const WIDTH = 200
const HEIGHT = 120

function Box({ data: { asset, root } }: NodeProps<AssetNode>) {
  return (
    <div className={['asset-node', root && 'root', asset.status === 'retired' && 'retired'].filter(Boolean).join(' ')} title={`${asset.name} (${asset.tag})`}>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <strong>{asset.name}</strong>
      <span>{asset.className}</span>
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </div>
  )
}
const NODE_TYPES = { asset: Box }

/** Rows by distance: what needs the asset above it, what it needs below. */
function layout({ root, nodes, relations }: Graph): AssetNode[] {
  const row = new Map([[root, 0]])
  for (let changed = true; changed; ) {
    changed = false
    for (const { fromId, toId } of relations) {
      if (row.has(fromId) && !row.has(toId)) row.set(toId, row.get(fromId)! + 1)
      else if (row.has(toId) && !row.has(fromId)) row.set(fromId, row.get(toId)! - 1)
      else continue
      changed = true
    }
  }
  const placed = new Map<number, number>()
  const size = (y: number) => [...row.values()].filter((v) => v === y).length
  return nodes.map((asset) => {
    const y = row.get(asset.id) ?? 0
    const x = placed.get(y) ?? 0
    placed.set(y, x + 1)
    return { id: asset.id, type: 'asset', position: { x: (x - (size(y) - 1) / 2) * WIDTH, y: y * HEIGHT }, data: { asset, root: asset.id === root } }
  })
}

/** A small drawing of the assets around one, two steps each way. Clicking one opens it. */
export default function AssetGraph({ tag, version }: { tag: string; version: string }) {
  const navigate = useNavigate()
  const [graph, setGraph] = useState<Graph | null>(null)
  useEffect(() => {
    let current = true
    api<Graph>(`/assets/${encodeURIComponent(tag)}/graph`)
      .then((g) => current && setGraph(g))
      .catch(() => current && setGraph(null))
    return () => {
      current = false
    }
  }, [tag, version])
  const nodes = useMemo(() => (graph ? layout(graph) : []), [graph])
  const edges = useMemo<Edge[]>(() => {
    // Two relationships between the same pair share one line.
    const lines = new Map<string, Graph['relations']>()
    for (const r of graph?.relations ?? []) lines.set(`${r.fromId}:${r.toId}`, [...(lines.get(`${r.fromId}:${r.toId}`) ?? []), r])
    return [...lines].map(([id, same]) => ({
      id,
      source: same[0].fromId,
      target: same[0].toId,
      label: same.map((r) => RELATION_LABEL[r.type][0].toLowerCase()).join(', '),
      markerEnd: { type: MarkerType.ArrowClosed },
      ...(same.every((r) => r.type === 'connects_to') && { style: { strokeDasharray: '4 4' } }),
    }))
  }, [graph])
  if (!graph || graph.nodes.length < 2) return null
  return (
    <div className="asset-graph" role="img" aria-label="How this asset relates to the ones around it; the lists above say the same">
      <ReactFlow
        key={`${graph.root}:${graph.nodes.length}:${graph.relations.length}`}
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodeClick={(_, node) => void navigate(`/assets/${node.data.asset.tag}`)}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesFocusable={false}
        zoomOnScroll={false}
        preventScrolling={false}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  )
}

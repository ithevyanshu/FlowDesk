import { Link } from 'react-router'
import { formatDate, SUBTASK_STATUS_LABEL, type SubtaskListItem } from './api'
import type { Column } from './ListTable'
import { customColumns, type TableInfo } from './fields'

/** Every column a subtask list can show. Under a ticket, the parent column is left out. */
export function subtaskColumns(info: TableInfo | undefined, withParent = true): Column<SubtaskListItem>[] {
  return [
    { key: 'number', label: 'Number', className: 'num', render: (s) => <Link to={`/subtasks/${s.number}`}>{s.number}</Link> },
    { key: 'title', label: 'Title', render: (s) => s.title },
    ...(withParent
      ? [
          {
            key: 'parent',
            label: 'Parent',
            className: 'num',
            render: (s: SubtaskListItem) => (
              <Link to={`/tickets/${s.parent.number}`} title={s.parent.title}>
                {s.parent.number}
              </Link>
            ),
          },
          { key: 'parentTitle', label: 'Parent title', render: (s: SubtaskListItem) => s.parent.title, default: false },
        ]
      : []),
    { key: 'priority', label: 'Priority', render: (s) => <span className={`prio ${s.priority}`}>{s.priority}</span> },
    { key: 'status', label: 'Status', render: (s) => <span className={`state sub-${s.status}`}>{SUBTASK_STATUS_LABEL[s.status]}</span> },
    { key: 'group', label: 'Assignment group', render: (s) => s.groupName },
    { key: 'assignee', label: 'Assigned to', render: (s) => s.assigneeName ?? <span className="muted">Group queue</span> },
    { key: 'opened', label: 'Opened', className: 'when', render: (s) => formatDate(s.createdAt), sortValue: (s) => s.createdAt, default: withParent },
    { key: 'closed', label: 'Closed', className: 'when', render: (s) => (s.closedAt ? formatDate(s.closedAt) : <span className="muted">Open</span>), sortValue: (s) => s.closedAt, default: !withParent },
    { key: 'updated', label: 'Updated', className: 'when', render: (s) => formatDate(s.updatedAt), sortValue: (s) => s.updatedAt, default: false },
    ...customColumns<SubtaskListItem>(info),
  ]
}

import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, formatDate } from '../api'
import { Link } from '../nav/Link'
import { RULE_TABLE_LABEL } from '../notificationRules'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import { ReportView } from '../ReportView'
import type { ReportResult, SavedReport } from '../savedReports'

/** One report, as the person reading it may see it. */
export default function ReportDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [report, setReport] = useState<SavedReport | null>(null)
  const [result, setResult] = useState<ReportResult | null>(null)
  const [failed, setFailed] = useState('')
  const [notice, setNotice] = useState('')
  const { busy, error, run } = useRun(() => {})
  useEffect(() => {
    let current = true
    const problem = (e: unknown) => current && setFailed(e instanceof ApiError ? e.message : 'Could not load the report. Reload the page to try again.')
    api<SavedReport>(`/saved-reports/${id}`)
      .then(async (r) => {
        if (!current) return
        setReport(r)
        const shown = await api<ReportResult>(`/saved-reports/${id}/result`)
        if (current) setResult(shown)
      })
      .catch(problem)
    return () => {
      current = false
    }
  }, [id])
  const act = (work: () => Promise<unknown>) => {
    setNotice('')
    void run(work)
  }

  return (
    <section>
      <RecordHeader
        back={{ to: '/reports', label: 'Reports' }}
        title={report?.name ?? 'Report'}
        meta={report ? `${RULE_TABLE_LABEL[report.definition.table]}, made by ${report.mine ? 'you' : report.owner}${report.nextRunAt ? `. Next email ${formatDate(report.nextRunAt)}` : ''}` : undefined}
        actions={
          report && (
            <>
              {report.canChange && (
                <Link className="button" to={`/reports/${report.id}/edit`}>
                  Edit
                </Link>
              )}
              <a className="button secondary" href={`/api/saved-reports/${report.id}/csv`} download>
                Download CSV
              </a>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    await api(`/saved-reports/${report.id}/send-to-me`, { method: 'POST' })
                    setNotice('On its way to your inbox.')
                  })
                }
              >
                Email it to me
              </button>
              {report.sentToMe && !report.canChange && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      await api(`/saved-reports/${report.id}/stop-sending-me`, { method: 'POST' })
                      if (!report.shared) return navigate('/reports')
                      setReport({ ...report, sentToMe: false })
                      setNotice('You won’t get this report by email any more.')
                    })
                  }
                >
                  Stop emailing me
                </button>
              )}
            </>
          )
        }
      />
      <ErrorLine>{failed || error}</ErrorLine>
      {report?.lastError && <ErrorLine>{`The last email wasn’t sent: ${report.lastError}.`}</ErrorLine>}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {report && result ? <ReportView table={report.definition.table} result={result} /> : !failed && <Loading />}
    </section>
  )
}

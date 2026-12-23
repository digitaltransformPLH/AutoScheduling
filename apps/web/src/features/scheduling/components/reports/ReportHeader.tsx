/** One slim bar above a report: the period it covers (a control when it can be changed) and a short note. */
export function ReportHeader({ period, note }: { period: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="rp-bar">
      <div className="rp-bar-period">{period}</div>
      {note && <div className="rp-bar-note">{note}</div>}
    </div>
  )
}

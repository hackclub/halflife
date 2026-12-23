import { useEffect, useMemo } from 'react'
import type { FileSource, HurtFile, KiCadIssue, KiCadReport } from '../types'
import { useLoad } from '../core/useLoad'
import { Gate } from '../ui/parts'
import type { Design, Marker } from '../pcb/model'
import type { DesignFocus, DesignMarkers } from '../pcb/PcbViewer'

interface Page {
  type: 'pcb' | 'schematic'
  filename: string
  sheet_path: string
}

const SEVERITIES = ['error', 'warning'] as const
const CHECKS = [
  { check: 'drc', title: 'Design rules (DRC)' },
  { check: 'erc', title: 'Electrical rules (ERC)' },
] as const

interface Placer {
  onPage(page: Page | null | undefined, issue: KiCadIssue): boolean
  pageFor(issue: KiCadIssue): Page | undefined
}

function pagesOf(design: Design | null, boardFile: string | undefined): Page[] {
  const pages: Page[] = []
  if (design?.board && boardFile) pages.push({ type: 'pcb', filename: boardFile, sheet_path: '' })
  for (const sheet of design?.schematic?.sheets ?? [])
    pages.push({ type: 'schematic', filename: sheet.file ?? '', sheet_path: sheet.path })
  return pages
}

// KiCad files some ERC results (undefined netclasses, for one) under the root sheet even when the item is
// on a subsheet, so an issue goes to the sheet whose file holds its first item's uuid.
function placer(pages: Page[], report: KiCadReport, texts: Map<string, string>): Placer {
  const sheets = new Map<KiCadIssue, string | undefined>()
  const sheetOf = (issue: KiCadIssue) => {
    if (sheets.has(issue)) return sheets.get(issue)
    const uuid = located(issue)?.uuid
    const holds = (page: Page) => !!uuid && page.type === 'schematic' && !!texts.get(page.filename)?.includes(uuid)
    const named = pages.find((page) => page.type === 'schematic' && page.sheet_path === issue.sheet)
    const sheet = !uuid || (named && holds(named)) ? issue.sheet : (pages.find(holds)?.sheet_path ?? issue.sheet)
    sheets.set(issue, sheet)
    return sheet
  }
  const onPage = (page: Page | null | undefined, issue: KiCadIssue) => {
    if (!page) return false
    return page.type === 'pcb'
      ? issue.check === 'drc' && report.board?.split('/').pop() === page.filename
      : issue.check === 'erc' && sheetOf(issue) === page.sheet_path
  }
  return { onPage, pageFor: (issue) => pages.find((page) => onPage(page, issue)) }
}

function located(issue: KiCadIssue) {
  return issue.items.find((item) => item.x !== undefined && item.y !== undefined)
}

function title(type: string) {
  const words = type.replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

let focusCount = 0

export default function KiCadChecks({
  source,
  file,
  sources,
  design,
  hidden,
  onMarkers,
  onFocus,
}: {
  source: FileSource
  file: HurtFile
  sources: { name: string; text: string }[]
  design: Design | null
  hidden: boolean
  onMarkers: (markers: DesignMarkers | undefined) => void
  onFocus: (focus: DesignFocus) => void
}) {
  const state = useLoad(
    ({ signal, progress }) => {
      progress(null, 'Asking the server to check this design')
      return source.check!(file.path, { signal, onStatus: (message) => progress(null, message) })
    },
    [source.id, file.path],
  )
  const report = state.status === 'ready' ? state.value : null
  const texts = useMemo(() => new Map(sources.map(({ name, text }) => [name, text])), [sources])
  const boardFile = sources.find((s) => s.name.endsWith('.kicad_pcb'))?.name
  const pages = useMemo(() => pagesOf(design, boardFile), [design, boardFile])
  const place = useMemo(() => report && placer(pages, report, texts), [pages, report, texts])

  useEffect(() => {
    if (!report || !place) return
    const markers: DesignMarkers = { board: [], sheets: {} }
    for (const issue of report.issues) {
      if (issue.severity === 'exclusion') continue
      const at = located(issue)
      const page = place.pageFor(issue)
      if (!at || !page) continue
      const marker: Marker = { x: at.x!, y: at.y!, severity: issue.severity }
      if (page.type === 'pcb') markers.board.push(marker)
      else (markers.sheets[page.sheet_path] ??= []).push(marker)
    }
    onMarkers(markers)
    return () => onMarkers(undefined)
  }, [report, place, onMarkers])

  const focus = (issue: KiCadIssue) => {
    const page = place?.pageFor(issue)
    const at = located(issue)
    if (!page || !at) return
    onFocus({ page: page.type === 'pcb' ? 'board' : page.sheet_path, x: at.x!, y: at.y!, n: ++focusCount })
  }

  return (
    <aside className="hurt-checks" hidden={hidden} aria-label="KiCad checks">
      <Gate state={state}>
        {(value) => (
          <Results report={value} reachable={(issue) => !!located(issue) && !!place?.pageFor(issue)} onFocus={focus} />
        )}
      </Gate>
    </aside>
  )
}

function Results({
  report,
  reachable,
  onFocus,
}: {
  report: KiCadReport
  reachable: (issue: KiCadIssue) => boolean
  onFocus: (issue: KiCadIssue) => void
}) {
  const sections = useMemo(
    () =>
      CHECKS.filter(({ check }) => (check === 'drc' ? report.board : report.schematic)).map(({ check, title }) => {
        const issues = report.issues.filter((issue) => issue.check === check)
        return { check, title, issues, failed: report.failed[check] }
      }),
    [report],
  )

  return (
    <div className="hurt-checks__body">
      <p className="hurt-checks__note">
        Checked with KiCad {report.kicad ?? ''} using the design's own rules. Library checks are left out, because the
        server doesn't have KiCad's libraries.
      </p>
      {sections.map(({ check, title: heading, issues, failed }) => {
        const errors = issues.filter((issue) => issue.severity === 'error').length
        const warnings = issues.filter((issue) => issue.severity === 'warning').length
        const excluded = issues.filter((issue) => issue.severity === 'exclusion')
        return (
          <section key={check} className="hurt-checks__section">
            <h3 className="hurt-checks__heading">
              {heading}
              {!failed && (
                <span className={errors ? 'is-error' : warnings ? 'is-warning' : 'is-ok'}>
                  {errors || warnings ? `${plural(errors, 'error')} · ${plural(warnings, 'warning')}` : 'No problems'}
                </span>
              )}
            </h3>
            {failed && <p className="hurt-checks__failed">{failed}</p>}
            {SEVERITIES.map((severity) =>
              groups(issues.filter((issue) => issue.severity === severity)).map(([type, list]) => (
                <Group
                  key={`${severity}:${type}`}
                  label={title(type)}
                  severity={severity}
                  issues={list}
                  open={severity === 'error'}
                  reachable={reachable}
                  onFocus={onFocus}
                />
              )),
            )}
            {excluded.length > 0 && (
              <Group
                label="Excluded by the designer"
                severity="exclusion"
                issues={excluded}
                open={false}
                reachable={reachable}
                onFocus={onFocus}
              />
            )}
          </section>
        )
      })}
    </div>
  )
}

function groups(issues: KiCadIssue[]) {
  const byType = new Map<string, KiCadIssue[]>()
  for (const issue of issues) byType.set(issue.type, [...(byType.get(issue.type) ?? []), issue])
  return [...byType]
}

function Group({
  label,
  severity,
  issues,
  open,
  reachable,
  onFocus,
}: {
  label: string
  severity: KiCadIssue['severity']
  issues: KiCadIssue[]
  open: boolean
  reachable: (issue: KiCadIssue) => boolean
  onFocus: (issue: KiCadIssue) => void
}) {
  return (
    <details className={`hurt-checks__group is-${severity}`} open={open}>
      <summary>
        <span>{label}</span>
        <span className="hurt-checks__count">{issues.length}</span>
      </summary>
      <ul className="hurt-checks__list">
        {issues.map((issue, i) => {
          const content = (
            <>
              <span>{issue.description}</span>
              {issue.items.map((item, j) => (
                <small key={j}>{item.description}</small>
              ))}
              {issue.sheetName && issue.sheetName !== '/' && <small>Sheet {issue.sheetName}</small>}
              {issue.comment && <small>“{issue.comment}”</small>}
            </>
          )
          return (
            <li key={i}>
              {reachable(issue) ? (
                <button type="button" className="hurt-checks__issue" onClick={() => onFocus(issue)}>
                  {content}
                </button>
              ) : (
                <div className="hurt-checks__issue">{content}</div>
              )}
            </li>
          )
        })}
      </ul>
    </details>
  )
}

// "Hướng dẫn sử dụng": the SM guide (PowerPoint) as a page: dropdown menu of chapters (one open at a time, the page shows only
// that chapter), search over all chapters, screenshots with numbered steps.
import { ArrowRightOutlined, DownOutlined } from '@ant-design/icons'
import { Empty, Image, Input } from 'antd'
import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useI18n } from '../../shared/i18n/I18nContext'
import { GUIDE, IMAGE_RATIO, type GuideSection } from './guideContent'

const IMG = import.meta.glob<string>('./img/*.webp', { eager: true, query: '?url', import: 'default' })
const WIDE = ['03-roster-top', '04-roster-cards']   // strips: the picture takes the full width, steps below
const MAX_HEIGHT = 460
const srcOf = (name: string) => IMG[`./img/${name}.webp`]

/** "lich ban" finds "Lịch bận". */
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
const textOf = (s: GuideSection) => plain([s.title, ...s.steps.flatMap((x) => [x.title, x.text ?? '']), ...(s.tips ?? []).map((x) => x.text)].join(' '))

function Section({ s }: { s: GuideSection }) {
  const { t } = useI18n()
  const images = s.images ?? []
  const layout = !images.length ? 'text' : images.length > 1 || WIDE.includes(images[0]) ? 'stack' : ''
  return (
    <section id={s.id} className="card guide-sec">
      <div className="guide-sec-head">
        <h3>{s.title}</h3>
        {s.link && <Link to={s.link}>{t('Mở trang')} <ArrowRightOutlined /></Link>}
      </div>
      <div className={`guide-sec-body ${layout}`}>
        {images.length > 0 && (
          <div className="guide-shots">
            {images.map((x) => <Image key={x} src={srcOf(x)} alt={s.title} loading="lazy"
              style={{ aspectRatio: IMAGE_RATIO[x], width: `min(100%, ${Math.round(MAX_HEIGHT * IMAGE_RATIO[x])}px)` }} preview={{ mask: t('Phóng to') }} />)}
          </div>
        )}
        <div>
          <ul className="guide-steps">
            {s.steps.map((x) => (
              <li key={x.title} className={x.n ? '' : 'plain'}>
                {x.n && <span className="guide-num">{x.n}</span>}
                <div><b>{x.title}</b>{x.text && <span className="d">{x.text}</span>}</div>
              </li>
            ))}
          </ul>
          {s.tips?.map((x) => <p key={x.text} className={`guide-tip ${x.warn ? 'warn' : ''}`}><b>{x.warn ? t('Lưu ý') : t('Mẹo')}:</b> {x.text}</p>)}
        </div>
      </div>
    </section>
  )
}

export function GuidePage() {
  const { t } = useI18n()
  const { hash } = useLocation()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [closed, setClosed] = useState(false)   // the open chapter's list folded by the user
  const target = hash.slice(1)                  // chapter or section id
  const current = GUIDE.find((p) => p.id === target || p.sections.some((s) => s.id === target)) ?? GUIDE[0]
  const searching = search.trim() !== ''
  const parts = useMemo(() => {
    const words = plain(search).split(/\s+/).filter(Boolean)
    if (!words.length) return GUIDE
    return GUIDE.map((p) => ({ ...p, sections: p.sections.filter((s) => { const x = textOf(s); return words.every((w) => x.includes(w)) }) }))
      .filter((p) => p.sections.length)
  }, [search])
  useEffect(() => { if (target) document.getElementById(target)?.scrollIntoView() }, [target])
  const openPart = (id: string) => {
    if (id === current.id && !searching) { setClosed((x) => !x); return }
    setSearch('')
    setClosed(false)
    navigate(`#${id}`)
  }

  return (
    <main className="page">
      <div className="head">
        <div>
          <div className="kicker">{t('Trợ giúp')}</div>
          <h1 className="action-title">{t('Hướng dẫn sử dụng')}</h1>
          <div className="sub">{t('Bấm vào ảnh để phóng to. Số liệu trong ảnh chỉ để minh họa.')}</div>
        </div>
        <Input.Search allowClear style={{ width: 300 }} placeholder={t('Tìm, vd: lịch bận')} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="guide">
        <nav className="guide-toc" aria-label={t('Mục lục')}>
          {parts.map((p) => {
            const open = searching || (p.id === current.id && !closed)
            return (
              <div key={p.id} className={`guide-menu ${open ? 'open' : ''}`}>
                <button type="button" aria-expanded={open} onClick={() => openPart(p.id)}><span>{p.title}</span><DownOutlined /></button>
                {open && p.sections.map((s) => (
                  <Link key={s.id} to={`#${s.id}`} className={s.id === target ? 'on' : ''}
                    onClick={() => document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth' })}>{s.title}</Link>
                ))}
              </div>
            )
          })}
        </nav>
        <div>
          {!parts.length && <div className="card"><Empty description={t('Không tìm thấy nội dung phù hợp')} /></div>}
          {(searching ? parts : [current]).map((p) => (
            <div key={p.id} id={p.id} className="guide-part">
              <h2>{p.title}</h2>
              <p>{p.intro}</p>
              {p.sections.map((s) => <Section key={s.id} s={s} />)}
            </div>
          ))}
        </div>
      </div>
    </main>
  )
}

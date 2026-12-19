import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { AccessContext, canOpen, EMAIL_HUB_BUILD } from '../lib/access'
import { useLiveAssist } from '../features/live-assist/liveAssistContext'
import { Icon } from './Icon'
import { adminItems, channels, workAreas } from './workspaceNavigation'

/* A group's rows (34px each) plus the panel's 6px padding. Used to keep the
   hover panel on screen when the group sits near the bottom of a short
   window, and to line its first row up with the rail button that opened it. */
const FLYOUT_PAD = 6
const FLYOUT_ITEM_H = 34
const FLYOUT_BORDER = 1        // .sidebar-flyout's 1px border, top and bottom
const flyoutHeight = (rows) => FLYOUT_BORDER * 2 + FLYOUT_PAD * 2 + FLYOUT_ITEM_H * rows

/* Must match the .is-leaving animations in index.css: the panel stays mounted
   for this long after it is dismissed so it can animate out. */
const EXIT_MS = 150
/* How long a panel survives the pointer leaving it, so you can cross the
   gutter between the rail and the panel without it closing underneath you. */
const HOVER_GRACE = 160

/* One module with sub-pages (WhatsApp, Email): a disclosure row on the open
   rail, a hover flyout on the collapsed one. */
function NavGroup({ label, icon, base, items, collapsed, flyoutOpen, onNavigate, onShowTip, onHideTip, onOpenFlyout, onCloseFlyout }) {
  const { pathname } = useLocation()
  const panelRef = useRef(null)
  const sectionActive = pathname === base || pathname.startsWith(`${base}/`)
  // Closed by default: the five sub-items only appear once the group is opened.
  // It opens itself on the way *into* the section (deep link, or a link from
  // another page), but never forces itself back open afterwards, so the
  // caret can always close it again.
  const [open, setOpen] = useState(sectionActive)
  const wasSectionActive = useRef(sectionActive)
  useEffect(() => {
    if (sectionActive && !wasSectionActive.current) setOpen(true)
    // Leaving the module folds the group. Five sub-items for a section you are
    // no longer in is just noise wedged between the other nav rows. Only fires
    // when sectionActive CHANGES, so opening the group by hand is untouched.
    if (!sectionActive) setOpen(false)
    wasSectionActive.current = sectionActive
  }, [sectionActive])

  /* This group sits last in the rail, so opening it pushes five rows below the
     fold — on a short window they simply were not there.
     scrollIntoView({block:'nearest'}) stops the instant the panel technically
     fits, which parks the last row hard against the bottom edge and still
     reads as cut off. Scroll the nav by hand instead, to the panel's bottom
     plus a margin, so the group finishes clear of the edge. */
  useEffect(() => {
    if (!open || collapsed) return
    const id = requestAnimationFrame(() => {
      const panel = panelRef.current
      const nav = panel?.closest('.sidebar-nav')
      if (!panel || !nav) return
      const BREATHING_ROOM = 16
      const wantVisibleTo = panel.offsetTop + panel.offsetHeight + BREATHING_ROOM
      const target = Math.min(wantVisibleTo - nav.clientHeight, nav.scrollHeight - nav.clientHeight)
      if (target > nav.scrollTop) nav.scrollTo({ top: target, behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(id)
  }, [open, collapsed])

  /* Deliberately does NOT navigate. The row is a disclosure, not a
     destination: it reveals the five pages and highlights itself, and the
     workspace keeps showing whatever you were already on until you pick one.

     On the collapsed rail there is no panel to reveal — it is clipped to
     nothing and the pages live in the flyout — so the click opens that
     instead of toggling something invisible, which is what made the first
     click read as dead up there. */
  function handleTrigger(e) {
    if (collapsed) {
      onHideTip()
      onOpenFlyout?.(e, items, base)
      return
    }
    setOpen((v) => !v)
  }

  return (
    <div className="nav-group">
      <button
        type="button"
        /* `active` is reserved for the row you are actually ON. Disclosure gets
           its own lighter state instead: sharing `active` put a second "you
           are here" pill in the rail while the workspace still showed another
           module, which reads as a bug rather than as an open group. */
        className={`nav-item${sectionActive ? ' active' : ''}${!collapsed && open && !sectionActive ? ' is-open' : ''}`}
        onClick={handleTrigger}
        aria-expanded={collapsed ? flyoutOpen : open}
        onFocus={onShowTip}
        onBlur={onHideTip}
        data-tip={label}
        onMouseEnter={collapsed ? (e) => onOpenFlyout(e, items, base) : onShowTip}
        onMouseLeave={collapsed ? onCloseFlyout : onHideTip}
      >
        <span className="nav-icon"><Icon name={icon} size={20} /></span>
        <span className="nav-label">{label}</span>
        <span className={`nav-caret${open ? ' is-open' : ''}`}>
          <Icon name="chevron" size={15} />
        </span>
      </button>

      {/* Mounted only while open, rather than hidden with the `hidden`
          attribute: the UA's `[hidden] { display: none }` loses to a `display`
          declaration on the same element, and Tailwind's preflight — off in
          this project — is not there to close that gap, so the panel stayed
          visible in every state. The collapsed rail has no room for it. */}
      {/* Stays mounted while the rail collapses so it can animate shut with
          everything else; hidden from assistive tech once closed, since the
          same five links are then reachable through the rail's flyout. */}
      {open && (
        <div className="nav-subwrap" ref={panelRef} aria-hidden={collapsed || undefined}>
        <div className="nav-sublist">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onNavigate}
              tabIndex={collapsed ? -1 : undefined}
              className={({ isActive }) => `nav-subitem${isActive ? ' active' : ''}`}
            >
              <span className="nav-subicon"><Icon name={item.icon} size={17} /></span>
              <span className="nav-label">{item.label}</span>
            </NavLink>
          ))}
        </div>
        </div>
      )}
    </div>
  )
}

/* Who is signed in, derived from the Supabase session. Supabase only
   guarantees `email`; a name and picture are whatever the identity provider
   put in user_metadata, so both are optional and fall back to initials. The
   email is used to derive a name but is never displayed. The staff profile's
   name, set in User Management, wins when there is one. */
function readAccount(session, staffName) {
  const user = session?.user
  const meta = user?.user_metadata || {}
  const email = user?.email || ''
  const raw = staffName || meta.full_name || meta.name || meta.user_name || (email ? email.split('@')[0] : 'Account')
  const name = raw.charAt(0).toUpperCase() + raw.slice(1)
  const initials = name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('') || 'A'
  return { name, initials, avatarUrl: meta.avatar_url || meta.picture || '' }
}

/* Bottom of the rail: Ask for help, then avatar + name. The popover holds
   log out and nothing else; Settings is in the list above. */
function SidebarAccount({ collapsed, session, onLogout, onShowTip, onHideTip }) {
  const access = useContext(AccessContext)
  const liveAssist = useLiveAssist()
  const { name, initials, avatarUrl } = readAccount(session, access?.full_name)
  /* null when closed; { leaving } while mounted, so the panel can animate out
     instead of being pulled from the DOM the moment it is dismissed. */
  const [menu, setMenu] = useState(null)
  const menuOpen = !!menu && !menu.leaving
  const menuTimer = useRef(null)
  const footerRef = useRef(null)

  useEffect(() => () => clearTimeout(menuTimer.current), [])

  const openMenu = useCallback(() => {
    clearTimeout(menuTimer.current)
    setMenu({ leaving: false })
  }, [])
  const closeMenu = useCallback((afterMs = 0) => {
    clearTimeout(menuTimer.current)
    menuTimer.current = setTimeout(() => {
      setMenu((m) => (m ? { leaving: true } : null))
      menuTimer.current = setTimeout(() => setMenu(null), EXIT_MS)
    }, afterMs)
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    function onPointerDown(e) {
      if (!footerRef.current?.contains(e.target)) closeMenu(0)
    }
    function onKeyDown(e) {
      if (e.key === 'Escape') closeMenu(0)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen, closeMenu])

  // The rail collapsing out from under an open popover would leave it floating
  // beside a narrow strip with no anchor — so that close is immediate.
  useEffect(() => {
    clearTimeout(menuTimer.current)
    setMenu(null)
  }, [collapsed])

  /* On the rail the panel opens on hover rather than click, matching the
     WhatsApp flyout right above it — two adjacent controls that both spawn a
     panel should not need two different gestures. Closing is deferred so the
     pointer can cross the gutter into the panel without it vanishing. */
  const hoverOpen = () => { if (collapsed) openMenu() }
  const hoverClose = () => { if (collapsed) closeMenu(HOVER_GRACE) }
  const hoverKeep = () => {
    clearTimeout(menuTimer.current)
    setMenu((m) => (m && m.leaving ? { leaving: false } : m))
  }

  return (
    <div className="sidebar-footer" ref={footerRef}>
      {/* Live Assist: tells the people who can help, who can then ask to see
          this tab. Shown to everyone; the server decides who is told. */}
      {liveAssist && (
        <button
          type="button"
          className={`nav-item sidebar-help${liveAssist.hasOpenHelpRequest ? ' is-open' : ''}`}
          onClick={() => { onHideTip(); liveAssist.openAskHelp() }}
          data-tip={liveAssist.hasOpenHelpRequest ? 'Help requested' : 'Ask for help'}
          onFocus={onShowTip}
          onBlur={onHideTip}
          onMouseEnter={onShowTip}
          onMouseLeave={onHideTip}
        >
          <span className="nav-icon"><Icon name="help" size={20} /></span>
          <span className="nav-label">{liveAssist.hasOpenHelpRequest ? 'Help requested' : 'Ask for help'}</span>
        </button>
      )}
      <div className="sidebar-footer-divider" />

      {menu && (
        <div
          className={`sidebar-account-menu${menu.leaving ? ' is-leaving' : ''}`}
          role="menu"
          onMouseEnter={hoverKeep}
          onMouseLeave={hoverClose}
        >
          <div className="sidebar-account-menu-head">{name}</div>
          <button
            type="button"
            role="menuitem"
            className="sidebar-account-menu-item is-danger"
            onClick={() => { closeMenu(0); onLogout() }}
          >
            <Icon name="logout" size={17} />
            Log out
          </button>
        </div>
      )}

      <div className="sidebar-account-row">
        <button
          type="button"
          className="sidebar-account-main"
          onClick={() => (menuOpen ? closeMenu(0) : openMenu())}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onMouseEnter={hoverOpen}
          onMouseLeave={hoverClose}
        >
          {avatarUrl
            ? <img className="sidebar-avatar" src={avatarUrl} alt="" />
            : <span className="sidebar-avatar" aria-hidden="true">{initials}</span>}
          <span className="sidebar-account-name nav-label">{name}</span>
        </button>
      </div>
    </div>
  )
}

/* True for the length of one width animation. Every hover affordance on the
   rail is suspended while it is set: the pointer is sitting on the toggle when
   a collapse starts and the rail then slides out from under it, so :hover flips
   mid-flight and the logo blinks. Nothing should react to hover until the rail
   has stopped moving. Kept at 320ms to clear the 300ms transition. */
function useCollapseGate(collapsed) {
  const [animating, setAnimating] = useState(false)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }   // not on mount
    setAnimating(true)
    const t = setTimeout(() => setAnimating(false), 320)
    return () => clearTimeout(t)
  }, [collapsed])
  return animating
}

/* The collapsed rail's labels. A CSS-only tooltip cannot work here: the row
   lives inside .sidebar-nav, and a scroll container clips both axes, so the
   bubble would be cut off at the rail's edge no matter how it is positioned.
   Reading the row's box and drawing one fixed-position bubble outside the
   <aside> is the way past that. */
function useRailTooltip(enabled) {
  const [tip, setTip] = useState(null)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const show = useCallback((e) => {
    if (!enabled) return
    const el = e.currentTarget
    const text = el.dataset.tip
    if (!text) return
    clearTimeout(timer.current)
    const r = el.getBoundingClientRect()
    setTip({ text, top: r.top + r.height / 2, leaving: false })
  }, [enabled])

  // Flag it leaving first, unmount only once the animation has played.
  const hide = useCallback(() => {
    clearTimeout(timer.current)
    setTip((t) => (t ? { ...t, leaving: true } : null))
    timer.current = setTimeout(() => setTip(null), EXIT_MS)
  }, [])

  // Expanding, or collapsing, must not strand a bubble on screen — and that
  // one is abrupt on purpose, since its anchor is moving.
  useEffect(() => {
    if (!enabled) { clearTimeout(timer.current); setTip(null) }
  }, [enabled])

  return { tip, show, hide }
}

/* Which edges of the scroller still have content past them, so the rail can
   fade a cut-off row instead of slicing it in half. */
function useEdgeFade(ref) {
  const [fade, setFade] = useState('none')
  useEffect(() => {
    const el = ref.current
    if (!el) return
    function update() {
      const atTop = el.scrollTop <= 2
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2
      setFade(atTop && atBottom ? 'none' : atTop ? 'bottom' : atBottom ? 'top' : 'both')
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    // Content height changes when the WhatsApp group opens; the box size
    // changes when the rail collapses. Both move the edges.
    const mo = new MutationObserver(update)
    mo.observe(el, { childList: true, subtree: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    // The WhatsApp panel now closes by transition, not by unmounting, so its
    // height lands after the animation — neither observer above would catch
    // it and the fade would keep describing the old content height.
    el.addEventListener('transitionend', update)
    return () => {
      el.removeEventListener('scroll', update)
      el.removeEventListener('transitionend', update)
      mo.disconnect()
      ro.disconnect()
    }
  }, [ref])
  return fade
}

export function Sidebar({ collapsed, onToggle, onOverlayClick, onLogout, session }) {
  // Only what this person may open. Hiding is navigation, not security: the
  // pages and the data behind them check the same permissions.
  const access = useContext(AccessContext)
  const allowed = (item) => canOpen(access, item.to)
  const areas = workAreas.map(area => ({ ...area, items: area.items.filter(allowed) }))
  const messaging = channels
    .filter(channel => channel.to !== '/email' || EMAIL_HUB_BUILD)
    .map(channel => ({ ...channel, items: channel.items.filter(allowed) }))
    .filter(channel => channel.items.length)
  const admin = adminItems.filter(allowed)

  const navRef = useRef(null)
  const fade = useEdgeFade(navRef)
  const animating = useCollapseGate(collapsed)
  const railActive = collapsed && !onOverlayClick && !animating
  const { tip, show: showTip, hide: hideTip } = useRailTooltip(railActive)

  /* Collapsing hid the WhatsApp sub-items outright — the group's panel only
     renders when the rail is open, so on the rail those five pages had no
     route in at all. They get a hover panel instead. Unlike the tooltip this
     one is interactive, so closing is deferred: the pointer has to cross the
     gap between the rail and the panel, and an immediate close would drop it
     mid-journey. */
  const [flyout, setFlyout] = useState(null)
  const flyoutTimer = useRef(null)
  const flyoutRef = useRef(null)
  function openFlyout(e, groupItems, base) {
    if (!railActive) return
    clearTimeout(flyoutTimer.current)
    const r = e.currentTarget.getBoundingClientRect()
    // Line the FIRST ROW up with the button that opened it — not the panel's
    // top edge, which left the list sitting high of its trigger. Then clamp so
    // it never runs off the bottom of a short window.
    const alignedTop = r.top + r.height / 2 - (FLYOUT_BORDER + FLYOUT_PAD + FLYOUT_ITEM_H / 2)
    setFlyout({
      top: Math.max(8, Math.min(alignedTop, window.innerHeight - flyoutHeight(groupItems.length) - 12)),
      leaving: false,
      items: groupItems,
      base,
      trigger: e.currentTarget,
      focusFirst: e.type === 'click',
    })
  }
  function closeFlyout(event) {
    if (event?.type === 'mouseleave' && flyoutRef.current?.contains(document.activeElement)) return
    clearTimeout(flyoutTimer.current)
    flyoutTimer.current = setTimeout(() => {
      setFlyout((f) => (f ? { ...f, leaving: true } : null))
      flyoutTimer.current = setTimeout(() => setFlyout(null), EXIT_MS)
    }, HOVER_GRACE)
  }
  // Coming back mid-fade cancels the exit rather than letting it finish.
  function keepFlyout() {
    clearTimeout(flyoutTimer.current)
    setFlyout((f) => (f && f.leaving ? { ...f, leaving: false } : f))
  }
  useEffect(() => {
    if (flyout?.focusFirst && !flyout.leaving) flyoutRef.current?.querySelector('a')?.focus()
  }, [flyout])
  useEffect(() => {
    if (!railActive) setFlyout(null)
    return () => clearTimeout(flyoutTimer.current)
  }, [railActive])

  function handleNav() {
    hideTip()
    setFlyout(null)
    if (onOverlayClick) onOverlayClick()
  }

  function renderItem(item) {
    return (
      <NavLink
        key={item.to}
        to={item.to}
        className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
        onClick={handleNav}
        data-tip={item.label}
        onFocus={showTip}
        onBlur={hideTip}
        onMouseEnter={showTip}
        onMouseLeave={hideTip}
      >
        <span className="nav-icon">
          <Icon name={item.icon} size={20} />
        </span>
        <span className="nav-label">{item.label}</span>
      </NavLink>
    )
  }

  return (
    <>
      {/* Mobile overlay backdrop */}
      {!collapsed && onOverlayClick && (
        <div className="sidebar-overlay" onClick={onOverlayClick} aria-hidden="true" />
      )}

      <aside
        className={`sidebar${collapsed ? ' sidebar-is-collapsed' : ''}${animating ? ' is-animating' : ''}`}
        aria-label="Main navigation"
        inert={Boolean(onOverlayClick && collapsed)}
      >
        {/* Logo left, collapse control at the far right. On the rail the two
            swap roles: the mark stands in for the logo, and the toggle sits
            invisibly on top of it, surfacing on hover. */}
        <div className="sidebar-top">
          {/* Both windows point at the same SVG — one request, one cached
              decode — so the mark on the rail is not a lookalike of the
              wordmark's D, it IS the wordmark's D, left exactly where it
              was while "ikho" fades off the end. */}
          <div className="sidebar-brand" role="img" aria-label="Dikho">
            <span className="sidebar-brand-mark">
              <img src="/dikho-logo.svg" alt="" aria-hidden="true" />
            </span>
            <span className="sidebar-brand-word">
              <img src="/dikho-logo.svg" alt="" aria-hidden="true" />
            </span>
          </div>
          {/* onOverlayClick is set only on phones, where this is a drawer
              and the button simply closes it. */}
          <button
            type="button"
            className="sidebar-toggle"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-label={onOverlayClick ? 'Close menu' : collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={onOverlayClick ? 'Close menu' : collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <Icon name={onOverlayClick ? 'close' : collapsed ? 'panelExpand' : 'panelCollapse'} size={22} />
          </button>
        </div>

        <nav className="sidebar-nav" ref={navRef} data-fade={fade}>
          {areas.map(area => area.items.length > 0 && (
            <div className="nav-area" role="group" aria-label={area.label} key={area.label}>
              <span className="nav-area-label" aria-hidden="true">{area.label}</span>
              {area.items.map(renderItem)}
            </div>
          ))}
          {messaging.length > 0 && (
            <div className="nav-area" role="group" aria-label="Communication">
              <span className="nav-area-label" aria-hidden="true">Communication</span>
              {messaging.map(channel => (
                <NavGroup
                  key={channel.to}
                  label={channel.label}
                  icon={channel.icon}
                  base={channel.to}
                  items={channel.items}
                  collapsed={collapsed}
                  flyoutOpen={flyout?.base === channel.to && !flyout.leaving}
                  onNavigate={handleNav}
                  onShowTip={showTip}
                  onHideTip={hideTip}
                  onOpenFlyout={openFlyout}
                  onCloseFlyout={closeFlyout}
                />
              ))}
            </div>
          )}
          {admin.length > 0 && (
            <div className="nav-area" role="group" aria-label="Administration">
              <span className="nav-area-label" aria-hidden="true">Administration</span>
              {admin.map(renderItem)}
            </div>
          )}
        </nav>

        <SidebarAccount
          collapsed={collapsed}
          session={session}
          onLogout={onLogout}
          onShowTip={showTip}
          onHideTip={hideTip}
        />
      </aside>

      {tip && (
        <div
          className={`sidebar-tip${tip.leaving ? ' is-leaving' : ''}`}
          style={{ top: tip.top }}
          role="tooltip"
        >
          {tip.text}
        </div>
      )}

      {flyout && (
        <div
          className={`sidebar-flyout${flyout.leaving ? ' is-leaving' : ''}`}
          style={{ top: flyout.top }}
          ref={flyoutRef}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              setFlyout(null)
              flyout.trigger.focus()
            }
          }}
          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) closeFlyout() }}
          onMouseEnter={keepFlyout}
          onMouseLeave={closeFlyout}
        >
          {flyout.items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={handleNav}
              className={({ isActive }) => `sidebar-flyout-item${isActive ? ' active' : ''}`}
            >
              <span className="nav-subicon"><Icon name={item.icon} size={17} /></span>
              {item.label}
            </NavLink>
          ))}
        </div>
      )}
    </>
  )
}

/* Phones only (CSS hides it above 768px). The drawer slides fully off screen
   on a phone, and its own toggle went with it, so without this bar there was
   no way to open the menu at all. Sits above the workspace, so every page
   keeps its own header and the inbox still fills the rest of the screen. */
export function MobileTopBar({ menuOpen, onMenu }) {
  return (
    <header className="mobile-topbar">
      <button
        type="button"
        className="mobile-topbar-menu"
        onClick={onMenu}
        aria-expanded={menuOpen}
        aria-label="Open menu"
      >
        <Icon name="menu" size={22} />
      </button>
      <img className="mobile-topbar-logo" src="/dikho-logo.svg" alt="Dikho" />
    </header>
  )
}

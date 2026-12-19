// Shared 24-unit outlines. Build the immutable shapes once, including for long tables.
const paths = {
  journal: <><rect x="5" y="3" width="15" height="18" rx="2" /><path d="M3 7h4m-4 5h4m-4 5h4M10 8h6m-6 4h6m-6 4h3" /></>,
  groups: <><path d="M3 7V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm0 3h18" /></>,
  ruler: <><path d="m3 15 12-12 6 6L9 21Z M7 11l3 3m0-6 2 2m1-5 3 3" /></>,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  whatsapp: <><path d="M20.4 11.8a8.3 8.3 0 0 1-12.4 7.2l-4.5 1.2 1.3-4.4A8.3 8.3 0 1 1 20.4 11.8Z" /><path d="M9.3 8.9c.25-.33.72-.3.88.08l.6 1.36c.1.23.06.5-.12.67l-.45.44a6.3 6.3 0 0 0 2.5 2.5l.44-.45c.17-.18.44-.22.67-.12l1.36.6c.38.16.41.63.08.88a2.5 2.5 0 0 1-2 .43 7.4 7.4 0 0 1-4.4-4.4 2.5 2.5 0 0 1 .44-1.99Z" /></>,
  clients: <><circle cx="9.2" cy="8" r="3.4" /><path d="M2.8 19.8a6.4 6.4 0 0 1 12.8 0" /><path d="M16.4 5.1a3.4 3.4 0 0 1 0 5.8" /><path d="M17.6 14.2a6.4 6.4 0 0 1 3.6 5.6" /></>,
  vendors: <><path d="M3.6 20V6.4a1.6 1.6 0 0 1 1.6-1.6h6.2a1.6 1.6 0 0 1 1.6 1.6V20" /><path d="M13 10.8h5.4A1.6 1.6 0 0 1 20 12.4V20" /><path d="M2.4 20h19.2" /><path d="M6.6 8.6h3.4M6.6 12h3.4M6.6 15.4h3.4M16 14.4h1.4M16 17.4h1.4" /></>,
  leads: <><path d="M4 5h16L13.5 13v6h-3v-6z" /></>,
  cart: <><path d="M2.8 4h2.3l2.4 10.6h9.2L19 7.2H6" /><circle cx="9" cy="19" r="1.5" /><circle cx="16.8" cy="19" r="1.5" /></>,
  quote: <><path d="M6.4 3.4h11.2a1.6 1.6 0 0 1 1.6 1.6v14a1.6 1.6 0 0 1-1.6 1.6H6.4A1.6 1.6 0 0 1 4.8 19V5a1.6 1.6 0 0 1 1.6-1.6Z" /><path d="M8.4 8h7.2M8.4 11.6h7.2M8.4 15.2h3.6" /></>,
  bag: <><path d="M4.6 7.6h14.8l-1.1 12.8H5.7Z" /><path d="M8.8 10.2V6.9a3.2 3.2 0 0 1 6.4 0v3.3" /></>,
  items: <><path d="m12 3.2 8 4.3v9l-8 4.3-8-4.3v-9Z" /><path d="m4.3 7.7 7.7 4.2 7.7-4.2M12 11.9v8.6" /></>,
  ledgers: <><path d="M6.2 3.6h12.2v16.8H6.2a1.6 1.6 0 0 1-1.6-1.6V5.2a1.6 1.6 0 0 1 1.6-1.6Z" /><path d="M8.6 3.6v16.8M11.8 8.4h3.6M11.8 12h3.6" /></>,
  wallet: <><path d="M3.2 8.4A2.4 2.4 0 0 1 5.6 6h10.2" /><rect x="3.2" y="8.4" width="17.6" height="11.4" rx="2.4" /><circle cx="16.4" cy="14.1" r="1.3" /><path d="M8.4 3.4 12 6 8.4 8.6" /></>,
  receipt: <><path d="M5 3.4v17.2l2.3-1.3 2.3 1.3 2.4-1.3 2.3 1.3 2.4-1.3 1.3.8V3.4Z" /><path d="m8.6 11.6 2.1 2.1 4.2-4.2" /></>,
  pulse: <><path d="M4.2 20.2v-6" /><path d="M9.4 20.2V8.6" /><path d="M14.6 20.2v-8.4" /><path d="M19.8 20.2V4.4" /></>,
  contacts: <><rect x="4.6" y="3" width="15" height="18" rx="2.2" /><circle cx="12.1" cy="10" r="2.5" /><path d="M8.4 17a3.8 3.8 0 0 1 7.4 0" /><path d="M2.6 7.4h2M2.6 12h2M2.6 16.6h2" /></>,
  megaphone: <><path d="M3 10.6v2.8a1 1 0 0 0 1 1h3l7.2 4.2V5.4L7 9.6H4a1 1 0 0 0-1 1Z" /><path d="M18 8.8a4 4 0 0 1 0 6.4" /><path d="M7 14.4v3.2a1.6 1.6 0 0 0 3.2 0v-1.4" /></>,
  template: <><rect x="3.2" y="4" width="17.6" height="16" rx="2.8" /><path d="M6.8 8.6h10.4" /><path d="M6.8 12h10.4" /><path d="M6.8 15.4h6.2" /></>,
  panelCollapse: <><rect x="2.5" y="3.5" width="19" height="17" rx="3.6" /><path d="M9.5 7.6v8.8" /><path d="m16.9 9.3-2.7 2.7 2.7 2.7" /></>,
  panelExpand: <><rect x="2.5" y="3.5" width="19" height="17" rx="3.6" /><path d="M9.5 7.6v8.8" /><path d="m14.2 9.3 2.7 2.7-2.7 2.7" /></>,
  consent: <><path d="M12 3.2 5 6v5.4c0 4.3 3 7.6 7 9.4 4-1.8 7-5.1 7-9.4V6Z" /><path d="m8.9 12.1 2.2 2.2 4-4.2" /></>,
  trend: <><path d="M3.6 20.2h16.8" /><path d="m4.6 15.8 4.6-4.8 3.6 3.2 6.6-7.2" /><path d="M15.2 7h4.2v4.2" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></>,
  help: <><circle cx="12" cy="12" r="8.6" /><circle cx="12" cy="12" r="3.6" /><path d="m5.9 5.9 3.5 3.5M14.6 14.6l3.5 3.5M18.1 5.9l-3.5 3.5M9.4 14.6l-3.5 3.5" /></>,
  users: <><circle cx="9" cy="7.8" r="3.3" /><path d="M2.8 19.8a6.3 6.3 0 0 1 9.9-5.1" /><path d="M17.6 12.6 21 13.9v2.6c0 2.2-1.5 3.6-3.4 4.3-1.9-.7-3.4-2.1-3.4-4.3v-2.6Z" /></>,
  logout: <><path d="M9.4 20.6H5.4a2 2 0 0 1-2-2V5.4a2 2 0 0 1 2-2h4" /><path d="m15.8 16.4 4.4-4.4-4.4-4.4" /><path d="M20.2 12H9.4" /></>,
  menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
  dashboard: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.2" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.2" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.2" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.2" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  chevron: <path d="m9 18 6-6-6-6" />,
  chevronDown: <path d="m7 9 5 5 5-5" />,
  first: <><path d="m11 17-5-5 5-5" /><path d="m18 17-5-5 5-5" /></>,
  last: <><path d="m13 7 5 5-5 5" /><path d="m6 7 5 5-5 5" /></>,
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
  user: <><circle cx="12" cy="8" r="3.3" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></>,
  expand: <><path d="M8 3H3v5M16 3h5v5M21 16v5h-5M3 16v5h5" /><path d="M3 8 8 3M21 8l-5-5M21 16l-5 5M3 16l5 5" /></>,
  close: <><path d="M6 6l12 12M18 6 6 18" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  alert: <><path d="M12 3.5 21 19H3l9-15.5Z" /><path d="M12 9v4M12 16.5h.01" /></>,
  upload: <><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M5 20h14" /></>,
  file: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h5" /></>,
  eye: <><path d="M2.5 12s3.2-5 9.5-5 9.5 5 9.5 5-3.2 5-9.5 5-9.5-5-9.5-5Z" /><circle cx="12" cy="12" r="2.3" /></>,
  printer: <><path d="M7 9V4h10v5" /><rect x="4" y="9" width="16" height="7" rx="1.5" /><path d="M7 14h10v6H7z" /></>,
  download: <><path d="M12 4v10" /><path d="m8 10 4 4 4-4" /><path d="M5 20h14" /></>,
  filter: <><path d="M4 6h16M7 12h10M10 18h4" /></>,
  edit: <><path d="M4 20h4L19 9l-4-4L4 16v4Z" /><path d="m14 6 4 4" /></>,
  trash: <><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 7 8.5 6 8.5-6" /></>,
  retry: <><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" /><path d="M16 16h5v5" /></>,
  /* Email Hub */
  inbox: <><path d="M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5" /><path d="M5.6 5.5h12.8l2.1 8v4.5a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3.5 18v-4.5l2.1-8Z" /></>,
  send: <><path d="M21 3 10.5 13.5" /><path d="m21 3-6.5 18-4-7.5L3 9.5 21 3Z" /></>,
  archive: <><rect x="3" y="4" width="18" height="4.5" rx="1" /><path d="M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5" /><path d="M10 12.5h4" /></>,
  star: <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z" />,
  reply: <><path d="M9.5 6 4 11.5 9.5 17" /><path d="M4 11.5h9.5a6.5 6.5 0 0 1 6.5 6.5v.5" /></>,
  replyAll: <><path d="M8 6 2.5 11.5 8 17" /><path d="M13 6 7.5 11.5 13 17" /><path d="M7.5 11.5h7a6.5 6.5 0 0 1 6.5 6.5v.5" /></>,
  forward: <><path d="M14.5 6 20 11.5 14.5 17" /><path d="M20 11.5h-9.5A6.5 6.5 0 0 0 4 18v.5" /></>,
  paperclip: <path d="m20 11.5-8 8a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" />,
  note: <><path d="M5 3.5h10l4 4V20a.5.5 0 0 1-.5.5h-13A.5.5 0 0 1 5 20V3.5Z" /><path d="M14.5 3.5V8h4.5" /><path d="M8.5 12.5h7M8.5 16h4.5" /></>,
  link: <><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1-1" /></>,
  panel: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></>,
  back: <><path d="M19 12H5" /><path d="m11 18-6-6 6-6" /></>,
  sync: <><path d="M20 11a8 8 0 0 0-14.3-4.6L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.3 4.6L20 16" /><path d="M20 20v-4h-4" /></>,
  unread: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 7 8.5 6 8.5-6" /><circle cx="19" cy="5" r="2.6" fill="currentColor" stroke="none" /></>,
  shield: <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6L12 3Z" />,
  listBullet: <><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" fill="currentColor" /><circle cx="4.5" cy="12" r="1" fill="currentColor" /><circle cx="4.5" cy="18" r="1" fill="currentColor" /></>,
  listNumber: <><path d="M10 6h10M10 12h10M10 18h10" /><path d="M4 4.5h1.5V9M4 9h3M4 14.5c0-.8.7-1.5 1.5-1.5S7 13.7 7 14.5c0 1.2-3 2-3 3.5h3" /></>,
  signature: <><path d="M3 17c3-1 4-9 6-9s-1 9 1.5 9 2.5-4 4-4 1 3 2.5 3 2-1 3-1" /><path d="M3 21h18" /></>,
  phone: <path d="M5 4h3.5l1.8 4.5-2.3 1.4a11 11 0 0 0 6.1 6.1l1.4-2.3L20 15.5V19a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1Z" />,
  pin: <><path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  copy: <><rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" /><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5" /></>,
  share: <><circle cx="18" cy="5.5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="18.5" r="2.5" /><path d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1" /></>,
  invoice: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  eyeOff: <><path d="M3 3l18 18" /><path d="M10.6 5.2A9.6 9.6 0 0 1 12 5c5 0 8.5 4.5 9.5 7a13 13 0 0 1-2.7 3.7M6.6 6.7C4.6 8 3.2 10 2.5 12c1 2.5 4.5 7 9.5 7 1.9 0 3.6-.6 5-1.5" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>,
  sliders: <><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5s1.2-6.2 3.6-8.5Z" /></>,
  building: <><path d="M4.5 20.5V5.5l8-2.5v17.5M12.5 9.5h7v11" /><path d="M3 20.5h18M7.5 8h2M7.5 11.5h2M7.5 15h2M15.5 13h1M15.5 16.5h1" /></>,
}

export function Icon({ name, size = 18, strokeWidth = 1.8 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  )
}

// Eigen pictogrammen voor YeluStudio (eenvoudige lijntekeningen, 20x20).
import { useId, type JSX } from 'react';

const P = (d: JSX.Element) => (props: { size?: number }) => (
  <svg width={props.size ?? 20} height={props.size ?? 20} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d}
  </svg>
);

export const Icon = {
  styles: P(<><path d="M4 15.5L10 3l6 12.5" /><path d="M6.2 11h7.6" /><path d="M15.5 2.5v3M14 4h3" /></>),
  history: P(<><path d="M3.5 10a6.5 6.5 0 1 0 2-4.7" /><path d="M3 3.5v3.5h3.5" /><path d="M10 6.5V10l2.5 1.8" /></>),
  actions: P(<><path d="M7 4.5v11l8.5-5.5z" /><path d="M3 4.5v11" strokeOpacity={0.6} /></>),
  brush: P(<><path d="M14.5 3.5l2 2-7 7-2.5.5.5-2.5z" /><path d="M7 13c-2 0-3 1.5-3 3.5 1.5 0 3.5-.5 4-2.5" /></>),
  eraser: P(<><path d="M8 16h8" /><path d="M3.5 12.5l7-7 5 5-5.5 5.5H7.5z" /><path d="M7 9l4.5 4.5" /></>),
  eyedropper: P(<><path d="M12.5 4.5l3 3" /><path d="M14 3l3 3-2 2-3-3z" /><path d="M12 6.5l-7 7-.5 2.5 2.5-.5 7-7" /></>),
  info: P(<><circle cx="10" cy="10" r="6.8" /><path d="M10 9v4.5M10 6.3v.4" strokeWidth="1.7" /></>),
  art: P(<><rect x="3" y="3" width="14" height="14" rx="3" /><path d="M3.5 7.5c4-4 7 3 13-1.5M3.5 11.5c4-4 7 3 13-1.5" /><path d="M3.5 15c4-4 7 3 13-1.5V15a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2z" fill="currentColor" stroke="none" fillOpacity={0.6} /></>),
  design: P(<><path d="M4 3h8.5L17 7.5V17H4z" /><path d="M12.5 3v4.5H17" fill="currentColor" fillOpacity={0.6} /><path d="M8 14.2l2.6-6 2.6 6M8.9 12.2h3.4" /></>),
  template: P(<><rect x="3" y="3" width="14" height="14" rx="1.5" /><path d="M3 11.5h14M10 11.5V17" /><path d="M3.5 11l4-4.5 3 3 2-1.8 4 3.3z" fill="currentColor" stroke="none" fillOpacity={0.6} /></>),
  swatches: P(<><rect x="3" y="3" width="6" height="6" fill="currentColor" fillOpacity={0.6} /><rect x="11" y="3" width="6" height="6" /><rect x="3" y="11" width="6" height="6" /><rect x="11" y="11" width="6" height="6" fill="currentColor" fillOpacity={0.3} /></>),
  pin: P(<><path d="M7.5 3.5h5l-.7 5 2.7 2.7h-9l2.7-2.7z" /><path d="M10 11.2v5.3" /></>),
  ruler: P(<><path d="M2.8 13.2L13.2 2.8l4 4L6.8 17.2z" /><path d="M5.6 10.4l1.6 1.6M8 8l2.2 2.2M10.4 5.6l1.6 1.6" /></>),
  note: P(<><path d="M4 3.5h12v9h-4.5L8 16.5v-4H4z" fill="currentColor" fillOpacity={0.35} /><path d="M7 6.5h6M7 9.3h4" /></>),
  hand: P(<><path d="M6 11V6.5a1.2 1.2 0 012.4 0V10" /><path d="M8.4 9.5V4.8a1.2 1.2 0 012.4 0v4.7" /><path d="M10.8 9.5V5.6a1.2 1.2 0 012.4 0v5" /><path d="M13.2 10.5V8a1.2 1.2 0 012.4 0v4c0 3-2 5-5 5-2.2 0-3.4-1-4.6-3L4.2 11a1.1 1.1 0 011.8-1.2L7 11" /></>),
  zoom: P(<><circle cx="8.5" cy="8.5" r="5" /><path d="M12.3 12.3L17 17" /><path d="M6.5 8.5h4M8.5 6.5v4" /></>),
  marquee: P(<><path d="M3.5 6V3.5H6M8.5 3.5h3M14 3.5h2.5V6M16.5 8.5v3M16.5 14v2.5H14M11.5 16.5h-3M6 16.5H3.5V14M3.5 11.5v-3" /></>),
  ellipse: P(<path d="M10 3.5a7.5 6.5 0 017.5 6.5M17.5 10a7.5 6.5 0 01-7.5 6.5M10 16.5A7.5 6.5 0 012.5 10M2.5 10A7.5 6.5 0 0110 3.5" strokeDasharray="2.6 2" />),
  lasso: P(<><path d="M6.5 13.5C3.5 12.3 2.5 10 3.2 8 4.4 4.5 9.5 3 13.5 4.5c3.5 1.3 4 4.5 2 6.5-1.6 1.6-4.4 2.4-7 2.4" /><path d="M8.5 13.4c-1 .1-2 .9-1.6 2 .4 1 1.8 1.1 2.1.2" /><path d="M9 15.6l-.6 1.9" /></>),
  polylasso: P(<><path d="M4 14L3 6l6-3 7.5 4-2 7.5L8 13" /><path d="M8 13l-1.2 4" /></>),
  wand: P(<><path d="M3.5 16.5l9-9" /><path d="M11 6l1.5 1.5" /><path d="M14 2.5v2M14 9.5v2M17.5 7h-2M10.5 7h-2M16.4 4.6l-1.2 1.2M16.4 9.4l-1.2-1.2M11.6 4.6l1.2 1.2" /></>),
  gradient: P(<><rect x="3" y="4" width="14" height="12" rx="1" /><path d="M6 4v12M9 4v12" strokeOpacity={0.75} /><path d="M12 4v12" strokeOpacity={0.45} /><path d="M15 4v12" strokeOpacity={0.2} /></>),
  bucket: P(<><path d="M4.5 9.5l5-5 6 6-5 5a1.4 1.4 0 01-2 0l-4-4a1.4 1.4 0 010-2z" /><path d="M4.5 9.5h11" /><path d="M7.5 2.5l2 2" /><path d="M16.5 13s1.5 1.8 1.5 2.8a1.5 1.5 0 01-3 0c0-1 1.5-2.8 1.5-2.8z" /></>),
  magLasso: P(<><path d="M6.5 13.5C3.5 12.3 2.5 10 3.2 8 4.4 4.5 9.5 3 13.5 4.5c3.5 1.3 4 4.5 2 6.5-1.6 1.6-4.4 2.4-7 2.4" /><path d="M12 13.5v3.5M15 12.5v4.5M12 15h3" /></>),
  objSel: P(<><rect x="3" y="5" width="11" height="10" rx="1" strokeDasharray="2 1.6" /><path d="M8.5 8.5l7.5 3-3.2 1.2L11.5 16z" /><path d="M15.5 2.5v3M14 4h3" strokeOpacity={0.7} /></>),
  quickSel: P(<><path d="M13.5 3.5l3 3-6 6-3.5 1 1-3.5z" /><path d="M3 13.5c0 1.8 1.2 3 3 3" strokeDasharray="1.8 1.5" /><path d="M3 10.5a4 4 0 014-4" strokeDasharray="1.8 1.5" /></>),
  move: P(<><path d="M10 2.5v15M2.5 10h15" /><path d="M8 4.5l2-2 2 2M8 15.5l2 2 2-2M4.5 8l-2 2 2 2M15.5 8l2 2-2 2" /></>),
  patch: P(<><path d="M4 6.5c1.5-2 4-2.5 6-1.5s3.5 3 2.5 5.5-4 3.5-6.5 2.5S2.5 8.5 4 6.5z" strokeDasharray="2 1.6" /><path d="M12.5 12.5l4.5 4.5M14 17h3v-3" /></>),
  caMove: P(<><rect x="3" y="3" width="7" height="7" strokeDasharray="2 1.6" /><rect x="10" y="10" width="7" height="7" /><path d="M7 13.5v3.5M5.5 15.5h3M13.5 7H17M15.5 5.5v3" strokeOpacity={0.7} /></>),
  redEye: P(<><path d="M2.5 10s3-5 7.5-5 7.5 5 7.5 5-3 5-7.5 5-7.5-5-7.5-5z" /><circle cx="10" cy="10" r="2.6" /><path d="M10 8.6v2.8M8.6 10h2.8" strokeOpacity={0.6} /></>),
  circle: P(<circle cx="10" cy="10" r="6.5" strokeDasharray="2.6 2" />),
  pencil: P(<><path d="M13.5 3.5l3 3-9 9-4 1 1-4z" /><path d="M11.5 5.5l3 3" /><path d="M4.5 12.5l3 3" strokeOpacity={0.6} /></>),
  colorReplace: P(<><path d="M14.5 3.5l2 2-7 7-2.5.5.5-2.5z" /><path d="M3 16.5h4.5" /><path d="M10 16.5h7" strokeDasharray="1.6 1.4" /></>),
  bgEraser: P(<><path d="M3.5 12.5l7-7 5 5-5.5 5.5H7.5z" /><path d="M7 9l4.5 4.5" /><path d="M13.5 15.5h4M15.5 13.5v4" /></>),
  magicEraser: P(<><path d="M3 12.5l6-6 4.5 4.5-5 5H6.5z" /><path d="M14 2.5v2.5M12.8 3.8h2.5M17 6.5v2M16 7.5h2" /></>),
  blurTool: P(<path d="M10 2.5c3 4 5 6.8 5 9.5a5 5 0 01-10 0c0-2.7 2-5.5 5-9.5z" />),
  sharpenTool: P(<><path d="M10 2.5l3.5 14h-7z" /><path d="M10 2.5v14" strokeOpacity={0.5} /></>),
  smudge: P(<><path d="M7 17v-5.5L5.2 8.8a1.1 1.1 0 011.9-1.1L8.5 10V4a1.1 1.1 0 012.2 0v5.5" /><path d="M10.7 9.5V5.5a1.1 1.1 0 012.2 0v5.5M12.9 10.5V8a1.1 1.1 0 012.2 0v4.5c0 2.5-1.5 4.5-4 4.5H7" /></>),
  sponge: P(<><rect x="3.5" y="6" width="13" height="9" rx="3" /><circle cx="7.5" cy="9.5" r="1" /><circle cx="12" cy="11.5" r="1.2" /><circle cx="10" cy="8.5" r=".6" /></>),
  stamp: P(<><path d="M8 3.5h4l-.6 5h-2.8z" /><path d="M4 11.5a1 1 0 011-1h10a1 1 0 011 1v2H4z" /><path d="M5 16.5h10" /></>),
  spot: P(<><circle cx="9" cy="11" r="5.2" strokeDasharray="2.2 1.8" /><circle cx="9" cy="11" r="1.4" fill="currentColor" stroke="none" /><path d="M15 2.5v4M13 4.5h4" /></>),
  patternStamp: P(<><path d="M8 3h4l-.6 4.5h-2.8z" /><path d="M4 10a1 1 0 011-1h10a1 1 0 011 1v1.5H4z" /><path d="M5 14.5h2v2H5zM9 14.5h2v2H9zM13 14.5h2v2h-2z" fill="currentColor" stroke="none" /></>),
  mixer: P(<><path d="M14.5 3.5l2 2-6.5 6.5-2.5.5.5-2.5z" /><path d="M5.2 11.2c1.6 2.2 2.4 3.2 2.4 4.2a2.4 2.4 0 01-4.8 0c0-1 .8-2 2.4-4.2z" /><path d="M10.5 16.5c1.5-1.4 3 .9 5.5-.6" /></>),
  removeBrush: P(<><path d="M12.5 4.5l3 3-6.5 6.5-3.2.4.3-3.3z" /><path d="M3 16.8h9" strokeDasharray="2 1.6" /><path d="M4.5 2.5v4M2.5 4.5h4" /></>),
  histBrush: P(<><path d="M3.2 8.5a6.5 6.5 0 111 5.2" /><path d="M2.6 4.8l.6 3.9 3.8-.8" /><path d="M9.7 6.2v4l2.8 1.6" /></>),
  lock: P(<><rect x="4.5" y="9" width="11" height="8" rx="1.5" /><path d="M7 9V6.5a3 3 0 016 0V9" /></>),
  lockAlpha: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M3 3h4.7v4.7H3zM12.3 3H17v4.7h-4.7zM7.7 7.7h4.6v4.6H7.7zM3 12.3h4.7V17H3zM12.3 12.3H17V17h-4.7z" fill="currentColor" stroke="none" fillOpacity={0.55} /></>),
  alignLeft: P(<><path d="M3 2.5v15" /><rect x="5.5" y="4.5" width="11" height="4" /><rect x="5.5" y="11.5" width="6.5" height="4" /></>),
  alignCenterH: P(<><path d="M10 2.5v15" strokeOpacity={0.6} /><rect x="4" y="4.5" width="12" height="4" /><rect x="6.7" y="11.5" width="6.6" height="4" /></>),
  alignRight: P(<><path d="M17 2.5v15" /><rect x="3.5" y="4.5" width="11" height="4" /><rect x="8" y="11.5" width="6.5" height="4" /></>),
  alignTop: P(<><path d="M2.5 3h15" /><rect x="4.5" y="5.5" width="4" height="11" /><rect x="11.5" y="5.5" width="4" height="6.5" /></>),
  alignCenterV: P(<><path d="M2.5 10h15" strokeOpacity={0.6} /><rect x="4.5" y="4" width="4" height="12" /><rect x="11.5" y="6.7" width="4" height="6.6" /></>),
  alignBottom: P(<><path d="M2.5 17h15" /><rect x="4.5" y="3.5" width="4" height="11" /><rect x="11.5" y="8" width="4" height="6.5" /></>),
  distH: P(<><rect x="8" y="5" width="4" height="10" /><path d="M3 3v14M17 3v14" /></>),
  distV: P(<><rect x="5" y="8" width="10" height="4" /><path d="M3 3h14M3 17h14" /></>),
  magnet: P(<><path d="M4.5 3v7a5.5 5.5 0 0011 0V3h-3.6v7a1.9 1.9 0 01-3.8 0V3z" /><path d="M4.5 6h3.6M11.9 6h3.6" /></>),
  quickMask: P(<><rect x="2.8" y="4" width="14.4" height="12" rx="1" /><circle cx="10" cy="10" r="3.4" strokeDasharray="1.8 1.5" /></>),
  heal: P(<><rect x="2.8" y="7" width="14.4" height="6" rx="3" transform="rotate(-45 10 10)" /><path d="M8.6 8.6l2.8 2.8M10 7.2l2.8 2.8M7.2 10l2.8 2.8" strokeOpacity={0.6} /></>),
  dodge: P(<><circle cx="10" cy="7" r="4" /><path d="M10 11v6.5" /></>),
  burn: P(<><path d="M10 17.5v-5" /><path d="M5.5 12.5c0-3 2-5.5 4.5-5.5s4.5 2.5 4.5 5.5z" /><path d="M7.5 7.5L6 4.5M12.5 7.5l1.5-3M10 7V3.5" /></>),
  text: P(<><path d="M4 4.5V3h12v1.5M10 3v14M7.5 17h5" /></>),
  vtext: P(<><path d="M3 5.5V4h9v1.5M7.5 4v9.5M5.5 13.5h4" /><path d="M15.5 3v14M13.5 15l2 2 2-2" /></>),
  rectShape: P(<rect x="3.5" y="5" width="13" height="10" rx="1" fill="currentColor" fillOpacity=".35" />),
  ellipseShape: P(<ellipse cx="10" cy="10" rx="7" ry="5.5" fill="currentColor" fillOpacity=".35" />),
  polyShape: P(<path d="M10 3l6.7 4.8-2.5 7.7H5.8L3.3 7.8z" fill="currentColor" fillOpacity=".35" />),
  lineShape: P(<path d="M4 16L16 4" strokeWidth="2" />),
  customShape: P(<path d="M10 16.5C6 13.6 3.5 11.2 3.5 8.4 3.5 6.3 5 5 6.8 5c1.4 0 2.5.8 3.2 2 .7-1.2 1.8-2 3.2-2 1.8 0 3.3 1.3 3.3 3.4 0 2.8-2.5 5.2-6.5 8.1z" fill="currentColor" fillOpacity=".35" />),
  pen: P(<><path d="M10 2.5l5 6-2.5 7h-5L5 8.5z" /><path d="M10 2.5v6.3" /><circle cx="10" cy="10" r="1.2" /><path d="M7.5 17.5h5" /></>),
  direct: P(<path d="M5.5 2.5l9 7-4.2.6 2.6 5.2-1.8.9-2.6-5.2-3 3z" />),
  pathSel: P(<path d="M5.5 2.5l9 7-4.2.6 2.6 5.2-1.8.9-2.6-5.2-3 3z" fill="currentColor" />),
  freePen: P(<><path d="M10 2.5l5 6-2.5 7h-5L5 8.5z" /><path d="M10 2.5v6.3" /><path d="M2.5 17.5c2-2 3.5 1 5.5-1s3.5 1 5.5-1" /></>),
  curvPen: P(<><path d="M10 2.5l5 6-2.5 7h-5L5 8.5z" /><path d="M10 2.5v6.3" /><path d="M3 17c3-3 11-3 14 0" /></>),
  addAnchor: P(<><path d="M9 2.5l4.5 5.5-2.2 6.5H6.7L4.5 8z" /><path d="M9 2.5v5.8" /><path d="M15 13v5M12.5 15.5h5" /></>),
  delAnchor: P(<><path d="M9 2.5l4.5 5.5-2.2 6.5H6.7L4.5 8z" /><path d="M9 2.5v5.8" /><path d="M12.5 15.5h5" /></>),
  convertPoint: P(<><path d="M3 15l7-10 7 10" /><rect x="8.5" y="3.5" width="3" height="3" /><path d="M5 9.5h10" strokeOpacity={0.6} /></>),
  path: P(<><path d="M3 15c2-8 6-10 9-8s3 6 5 2" /><rect x="1.8" y="13.8" width="2.4" height="2.4" /><rect x="15.8" y="7.8" width="2.4" height="2.4" /></>),
  pathToSel: P(<><circle cx="10" cy="10" r="6.5" strokeDasharray="2.2 2" /></>),
  selToPath: P(<><path d="M4 10a6 6 0 1 0 12 0a6 6 0 1 0-12 0" /><rect x="2.8" y="8.8" width="2.4" height="2.4" fill="currentColor" /><rect x="14.8" y="8.8" width="2.4" height="2.4" fill="currentColor" /></>),
  fillPath: P(<><circle cx="10" cy="10" r="6.5" fill="currentColor" fillOpacity={0.55} /></>),
  strokePath: P(<><circle cx="10" cy="10" r="6.5" strokeWidth={2.6} /></>),
  rotate: P(<><path d="M15.5 10a5.5 5.5 0 11-1.6-3.9" /><path d="M14.5 3v3.5H11" /></>),
  eye: P(<><path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z" /><circle cx="10" cy="10" r="2.2" /></>),
  eyeOff: P(<><path d="M3 3l14 14" /><path d="M8 5a8 8 0 012-.4c5 0 8 5.4 8 5.4a14 14 0 01-2.3 2.8M12 15.2a7 7 0 01-2 .3c-5 0-8-5.5-8-5.5a14 14 0 013-3.4" /></>),
  folder: P(<path d="M2.5 6.5V15a1 1 0 001 1h13a1 1 0 001-1V8a1 1 0 00-1-1H9.5L8 5H3.5a1 1 0 00-1 1z" />),
  folderOpen: P(<><path d="M2.5 15V5.5a1 1 0 011-1H8l1.5 2h6a1 1 0 011 1V9" /><path d="M2.5 15l2.2-5.3a1 1 0 01.9-.7h11.2a.7.7 0 01.6 1L15.3 15a1 1 0 01-.9.6H3a.5.5 0 01-.5-.6z" /></>),
  plus: P(<path d="M10 4v12M4 10h12" />),
  record: P(<circle cx="10" cy="10" r="5" fill="currentColor" />),
  stop: P(<rect x="5.5" y="5.5" width="9" height="9" rx="1" fill="currentColor" />),
  play: P(<path d="M7 4.5v11l8.5-5.5z" fill="currentColor" />),
  pause: P(<><rect x="6" y="4.5" width="2.6" height="11" rx="0.6" fill="currentColor" /><rect x="11.4" y="4.5" width="2.6" height="11" rx="0.6" fill="currentColor" /></>),
  batch: P(<><rect x="3" y="7" width="10" height="9" rx="1" /><path d="M6 4.5h10.5V13" /></>),
  trash: P(<><path d="M4 6h12" /><path d="M8 6V4h4v2" /><path d="M5.5 6l.8 10h7.4l.8-10" /></>),
  mask: P(<><rect x="3" y="4" width="14" height="12" rx="1" /><circle cx="10" cy="10" r="3.2" /></>),
  group: P(<><path d="M2.5 6.5V15a1 1 0 001 1h13a1 1 0 001-1V8a1 1 0 00-1-1H9.5L8 5H3.5a1 1 0 00-1 1z" /><path d="M10 9.5v4M8 11.5h4" /></>),
  clip: P(<><path d="M6 4v7a4 4 0 004 4h6" /><path d="M13 12l3 3-3 3" /></>),
  link: P(<><path d="M8.5 11.5l3-3" /><path d="M7 9.5l-1.5 1.5a2.5 2.5 0 003.5 3.5L10.5 13" /><path d="M13 10.5l1.5-1.5A2.5 2.5 0 0011 5.5L9.5 7" /></>),
  swap: P(<><path d="M4 6.5h6a4 4 0 0 1 4 4V16" /><path d="M7 3.5l-3 3 3 3M11 13l3 3 3-3" /></>),
  search: P(<><circle cx="9" cy="9" r="5" /><path d="M12.8 12.8L16.5 16.5" /></>),
  chevronRight: P(<path d="M8 5l5 5-5 5" />),
  comps: P(<><rect x="3" y="3.5" width="10" height="8" rx="1" /><path d="M6 14h10a1 1 0 0 0 1-1V6.5" /><path d="M5.5 9.5l2-2.5 1.6 1.8L10 8l1 1.5" /></>),
  artboard: P(<><rect x="5" y="5" width="10" height="10" /><path d="M5 2.5v1.2M15 2.5v1.2M5 16.3v1.2M15 16.3v1.2M2.5 5h1.2M2.5 15h1.2M16.3 5h1.2M16.3 15h1.2" /></>),
  chevronLeft: P(<path d="M12 5l-5 5 5 5" />),
  refresh: P(<><path d="M16 10a6 6 0 1 1-1.8-4.3" /><path d="M16.5 3v3.5H13" /></>),
  exportFile: P(<><path d="M10 12.5V3.5M6.8 6.5L10 3.3l3.2 3.2" /><path d="M4 11v5h12v-5" /></>),
  chevronDown: P(<path d="M5 8l5 5 5-5" />),
  close: P(<path d="M5 5l10 10M15 5L5 15" />),
  warning: P(<><path d="M10 3l8 14H2z" /><path d="M10 8v4M10 14.5v.5" /></>),
};

/** Het YeluStudio-logo: "Ys." in TeX Gyre Heros Bold (vrije Helvetica-variant, GUST-licentie), omgezet naar vormen; zelfde ontwerp als build/icon.svg. */
const YS_PATH = 'M121.4 81H100L82.3 122L63.3 81H42L72.8 139.5V173.9H91.9V139.5Z M182.1 153.5V152.6C182.1 144.7 177.7 138.8 168.6 136.2L146.1 129.7C141.1 128.3 139.8 127.1 139.8 124.3C139.8 120.5 143.9 117.9 150.2 117.9C158.7 117.9 162.9 121 163 127.2H180.2C180 112.7 168.8 103.9 150.3 103.9C132.8 103.9 122 112.7 122 126.9C122 135.3 124.3 139.8 137 143.8L158.3 150.4C162.8 151.8 164.3 153.2 164.3 155.1C164.3 159.3 159.3 161 151.1 161C142.9 161 138.6 159.5 137 152.1H119.6C120.1 167.1 131.2 175 152.1 175C171.4 175 182.1 167.4 182.1 153.5Z M214 173.9V155.3H194.9V173.9Z';
/** Eigen pictogrammen per soort aanpassingslaag. */
export const ADJUST_ICONS = {
  curves: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M3.5 16.5C8 16 7 5 16.5 3.5" /></>),
  levels: P(<><path d="M3 15.5h14" /><path d="M4 15.5L8 9l3 3 2.5-6 2.5 9.5" strokeOpacity={0.55} /><path d="M4 17.5l1-1.5 1 1.5zM9.5 17.5l1-1.5 1 1.5zM14.5 17.5l1-1.5 1 1.5z" fill="currentColor" /></>),
  exposure: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M3.5 16.5l13-13" /><path d="M5.5 7.5h4M7.5 5.5v4M11.5 13.5h3" /></>),
  hsl: P(<><circle cx="10" cy="10" r="6.5" /><path d="M10 3.5v6.5l5.6 3.2M10 10l-5.6 3.2" /></>),
  colorBalance: P(<><path d="M10 3v14M6 17h8" /><path d="M3.5 6.5h13" /><path d="M3.5 6.5L2 11a1.8 1.8 0 003 0zM16.5 6.5L15 11a1.8 1.8 0 003 0z" /></>),
  blackWhite: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M3.5 16.5L16.5 3.5V16.5z" fill="currentColor" stroke="none" /></>),
  lut: P(<><path d="M10 2.8l6.3 3.6v7.2L10 17.2l-6.3-3.6V6.4z" /><path d="M3.7 6.4L10 10l6.3-3.6M10 10v7.2" /></>),
  brightnessContrast: P(<><circle cx="10" cy="10" r="4" /><path d="M10 6a4 4 0 010 8z" fill="currentColor" /><path d="M10 2.2v1.6M10 16.2v1.6M2.2 10h1.6M16.2 10h1.6M4.5 4.5l1.1 1.1M14.4 14.4l1.1 1.1M15.5 4.5l-1.1 1.1M5.6 14.4l-1.1 1.1" /></>),
  modelCurves: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M3.5 16.5C7 12 12 14 16.5 3.5M3.5 13C8 13 9 7 16.5 7" /></>),
  vibrance: P(<><path d="M10 16.5L3 5h14z" /><path d="M6.2 10h7.6" /></>),
  photoFilter: P(<><circle cx="10" cy="11" r="5.5" /><path d="M7 3.5h6M10 3.5v2" /><path d="M6.5 13.5l6-6" strokeOpacity={0.6} /></>),
  channelMixer: P(<><circle cx="7.6" cy="8" r="4" /><circle cx="12.4" cy="8" r="4" /><circle cx="10" cy="12.2" r="4" /></>),
  selectiveColor: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M3.5 3.5l13 13M16.5 3.5l-13 13" /></>),
  gradientMap: P(<><rect x="3" y="6" width="14" height="8" rx="1" /><path d="M6 6v8M8.5 6v8M10.5 6v8M12 6v8M13.2 6v8M14.2 6v8M15.2 6v8" strokeOpacity={0.8} /></>),
  invert: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M10 3.5h6.5v13H10a6.5 6.5 0 010-13" fill="currentColor" stroke="none" fillOpacity={0.9} /></>),
  posterize: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M3.5 13.5h3.5V10h3.5V6.5H14V3.5" /></>),
  threshold: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M3.5 13.5H10v-7h6.5" /></>),
  clarity: P(<><path d="M10 3l6.5 7L10 17l-6.5-7z" /><path d="M10 7l2.8 3-2.8 3-2.8-3z" /></>),
  dehaze: P(<><path d="M3 6.5h9M14.5 6.5H17M3 10h3M8.5 10H17M3 13.5h10M15.5 13.5H17" /></>),
  shadowsHighlights: P(<><circle cx="10" cy="10" r="6.8" /><path d="M10 3.2a6.8 6.8 0 000 13.6z" fill="currentColor" stroke="none" /></>),
  grain: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M6 6.2v.1M9.2 7.6v.1M13 5.8v.1M6.6 10.6v.1M11 10.4v.1M14.2 9.4v.1M5.8 14.2v.1M9.4 13.6v.1M13.2 13.8v.1" strokeWidth={1.9} /></>),
  matchColor: P(<><rect x="2.5" y="4" width="8.5" height="7" rx="1" /><rect x="9" y="9.5" width="8.5" height="7" rx="1" /><path d="M13.2 4.2h2.6v2.6" /></>),
  fillColor: P(<rect x="3.5" y="3.5" width="13" height="13" rx="1.5" fill="currentColor" />),
  fillGradient: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M3.5 13.5h13M3.5 11h13M3.5 9h13" strokeOpacity={0.6} /><path d="M3.5 14h13v2.5h-13z" fill="currentColor" /></>),
  fillPattern: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M7.7 3.5v13M12.3 3.5v13M3.5 7.7h13M3.5 12.3h13" /></>),
  fillArt: P(<><rect x="3" y="3" width="14" height="14" rx="1" /><path d="M3.5 8c4-4.5 7 3 13-1.5M3.5 12c4-4.5 7 3 13-1.5M3.5 16c4-4.5 7 3 13-1.5" /></>),
};

export function AdjustIcon({ type, size }: { type: keyof typeof ADJUST_ICONS; size?: number }) {
  const C = ADJUST_ICONS[type];
  return <C size={size} />;
}

export function Logo({ size = 56 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" aria-label="YeluStudio" role="img">
      <defs>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2c3440" /><stop offset="1" stopColor="#14171c" /></linearGradient>
      </defs>
      <rect x="8" y="8" width="240" height="240" rx="56" fill={`url(#${id}b)`} />
      <rect x="8.5" y="8.5" width="239" height="239" rx="55.5" fill="none" stroke="#fff" strokeOpacity="0.08" />
      <path d={YS_PATH} fill="#f2f5fa" />
    </svg>
  );
}

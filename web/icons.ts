const paths = {
  play: "M9 3H4a1 1 0 0 0-1 1v5h6zM21 9V4a1 1 0 0 0-1-1h-5v6zM3 15v5a1 1 0 0 0 1 1h5v-6zM15 15h6v6h-6z",
  code: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
  search: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM16 16l5 5",
  moon: "M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4",
  swap: "M3 7h17l-4-4m5 14H4l4 4M20 7l-4 4M4 17l4-4",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  down: "m6 9 6 6 6-6",
  next: "m9 6 6 6-6 6",
  block: "m12 2 9 5v10l-9 5-9-5V7zm0 10 9-5m-9 5L3 7m9 5v10",
  pick: "m3 21 13-13m-6-4c4-1 9 3 10 6l2 6c-4-5-9-9-16-11zm-7 17-1-1 10-11 3 3z",
  camera: "M3 6h4l2-3h6l2 3h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  back: "M3 5v6h6m-6 0a9 9 0 1 1 2 7",
  undo: "M9 4 3 10l6 6M3 10h11a7 7 0 0 1 7 7v2",
  redo: "m15 4 6 6-6 6m6-6H10a7 7 0 0 0-7 7v2",
  erase: "M4 17a2 2 0 0 1 0-3L14 4a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3L11 21H8zm4-7 7 7m-4 4h10",
  sample: "m14 5 5 5m-2-2 4-4a1.4 1.4 0 0 0-2-2l-4 4m-1 1L4 17l-1 4 4-1L17 10",
  grid: "M3 3h18v18H3zM3 9h18M3 15h18M9 3v18m6-18v18",
  expand: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l2-2",
  copy: "M9 9h12v12H9zM5 15H3V3h12v2",
  brush: "M9 13 18.7 3.3a1.6 1.6 0 0 1 2.3 2.3L12 16m-3-3a4 4 0 0 0-5 4c0 2-1 3-2 4 8 1 12-2 10-5z",
  pen: "m16 4 4 4M4 16 17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1z",
  send: "m3 10 18-7-7 18-3-8zm8 3L21 3",
  check: "m5 12 5 5L20 7",
  run: "M6 4.5v15L20 12z",
  activity: "M2 12h5l3-9 4 18 3-9h5",
  arrow: "M3 12h18m-6-6 6 6-6 6",
  up: "M6 18 18 6M7 6h11v11",
  close: "M5 5l14 14M5 19 19 5",
  wallet: "M3 8h17v12H3V6l14-3v5m3 4h-5v4h5",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  drop: "M12 2C9 7 5 10 5 14a7 7 0 1 0 14 0c0-4-4-7-7-12Z",
  cross: "M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M12 2v6m0 8v6M2 12h6m8 0h6",
  sliders: "M3 7h2m4 0h12M3 17h12m4 0h2M9 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m10 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  gas: "M3 21h12M5 21V4h8v17M5 10h8m0 3h2c4 0 0 6 4 6 1 0 2-1 2-3V8l-4-4m2 2v4h2",
  layers: "m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"
}
export type Icon = keyof typeof paths
export const icon = (name: Icon, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`
export const logo = `<svg width="33" height="34" viewBox="0 0 36 36" fill="none" aria-hidden="true">
  <path d="M1 24 18 33 35 24v4L18 37 1 28Z" fill="#4F2AD3"/>
  <path d="M1 16 18 25 35 16v5L18 30 1 21Z" fill="#7147F8"/>
  <path d="M1 9 18 0 35 9 18 18Z" fill="#926AFF"/><path d="M1 9 18 18v4L1 13Z" fill="#7147F8"/><path d="M35 9 18 18v4l17-9Z" fill="#512BCA"/>
  <path d="m10 9 8-4 8 4-8 4Z" fill="white"/>
</svg>`

import type vi from './vi'

const en: typeof vi = {
  app: {
    title: 'PixelForge',
    badge: 'Sprint 1 · preview',
  },
  toolbar: {
    open: 'Open image',
    zoomOut: 'Zoom out',
    zoomIn: 'Zoom in',
    actualSize: '1:1',
    grid: 'Grid',
    target: 'Target',
    convert: 'Convert',
    export: 'Export PNG',
  },
  convert: {
    title: 'Convert',
    target: 'Target resolution',
    resize: 'Resize algorithm',
    colorCount: 'Colors',
    dither: 'Dithering',
    run: 'Convert',
  },
  resizeAlgo: {
    nearest: 'Nearest',
    bilinear: 'Bilinear',
    bicubic: 'Bicubic',
    lanczos: 'Lanczos',
  },
  ditherOpt: {
    none: 'None',
    'floyd-steinberg': 'Floyd–Steinberg',
    bayer: 'Bayer',
    atkinson: 'Atkinson',
    sierra: 'Sierra',
  },
  tools: {
    label: 'Tools',
    pencil: 'Pencil',
    eraser: 'Eraser',
    pan: 'Pan',
    zoom: 'Zoom',
  },
  canvas: {
    emptyTitle: 'No image',
    emptyHint: 'Click “Open image” in the toolbar, or drag & drop a PNG/JPG here',
  },
  panel: {
    imageInfo: 'Image info',
    name: 'Name',
    size: 'Size',
    statusLabel: 'Status',
    original: 'Original',
    converted: 'Converted',
    empty: 'No image opened yet.',
    palette: 'Palette',
    paletteSoon: 'Color extraction & management — planned for Phase 4.',
    sprintNoteTitle: 'Sprint 1 · preview',
    sprintNote:
      'Import + canvas display run in the browser. The Convert step runs in Rust (command image_convert_preview) so it needs a native build — see IMPLEMENTATION.md.',
  },
  status: {
    ready: 'Ready — open a PNG/JPG image to begin.',
    opened: 'Opened {name} — {w}×{h}',
    converted: 'Converted → {w}×{h}',
    exported: 'Exported → {name}',
    busy: 'Working…',
  },
  theme: {
    label: 'Theme',
    light: 'Light',
    dark: 'Dark',
    'high-contrast': 'High contrast',
  },
  lang: {
    label: 'Language',
  },
  error: {
    'native-unavailable': 'This feature needs a native build (Tauri + Rust).',
    'unsupported-format': 'Unsupported format. Please choose PNG or JPG.',
    decode: 'Could not decode the image.',
    invalidArg: 'Invalid argument.',
    notFound: 'Resource not found.',
    io: 'File read/write error.',
    limit: 'Limit exceeded.',
    internal: 'An internal error occurred.',
    unknown: 'An error occurred.',
  },
}

export default en

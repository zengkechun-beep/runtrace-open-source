/**
 * 线性图标：内联 SVG 路径（Lucide 风格，24×24 视框）。
 * 通过 data URI 作为 CSS 背景渲染，避免打包位图与字体。
 * 约束：只用线性图标，不使用 emoji / 随机 Unicode 字符。
 */

export const ICON_INK = '#223F40'
export const ICON_MUTED = '#61736C'
export const ICON_ACCENT = '#237B65'
export const ICON_LIGHT = '#FFFEF9'
export const ICON_COVER_SUB = '#D2DFCC'
export const ICON_GOLD = '#946B35'
export const ICON_ARROW = '#AEBBAE'

const PATHS = {
  house: ['m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M9 22V12h6v10'],
  flag: ['M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z', 'M4 22v-7'],
  footprints: [
    'M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z',
    'M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z',
    'M16 17h4',
    'M4 13h4'
  ],
  'user-round': ['M20 21a8 8 0 0 0-16 0', 'M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z', 'm21 21-4.3-4.3'],
  'arrow-right': ['M5 12h14', 'm12 5 7 7-7 7'],
  'arrow-up-right': ['M7 17 17 7', 'M7 7h10v10'],
  'chevron-right': ['m9 18 6-6-6-6'],
  'chevron-left': ['m15 18-6-6 6-6'],
  'chevron-down': ['m6 9 6 6 6-6'],
  bookmark: ['m19 21-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z'],
  plus: ['M5 12h14', 'M12 5v14'],
  refresh: [
    'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
    'M21 3v5h-5',
    'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
    'M8 16H3v5'
  ],
  map: [
    'M14.1 5.55a2 2 0 0 0 1.8 0l3.65-1.83A1 1 0 0 1 21 4.62v12.76a1 1 0 0 1-.55.9l-4.56 2.27a2 2 0 0 1-1.78 0l-4.22-2.1a2 2 0 0 0-1.78 0l-3.66 1.83A1 1 0 0 1 3 19.38V6.62a1 1 0 0 1 .55-.9l4.56-2.27a2 2 0 0 1 1.78 0z',
    'M15 5.76v15',
    'M9 3.24v15'
  ],
  medal: [
    'M7.21 15 2.66 7.14a2 2 0 0 1 .13-2.2L4.4 2.8A2 2 0 0 1 6 2h12a2 2 0 0 1 1.6.8l1.6 2.14a2 2 0 0 1 .14 2.2L16.79 15',
    'M11 12 5.12 2.2',
    'm13 12 5.88-9.8',
    'M8 7h8',
    'M12 22a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z',
    'M12 18v-2h-.5'
  ],
  award: ['M12 15a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z', 'M8.2 13.9 7 22l5-3 5 3-1.2-8.1'],
  images: [
    'M18 22H4a2 2 0 0 1-2-2V6',
    'm22 13-1.3-1.3a2.41 2.41 0 0 0-3.4 0L11 18',
    'M12 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
    'M6 2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z'
  ],
  archive: ['M2 3h20v5H2z', 'M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8', 'M10 12h4'],
  sliders: [
    'M4 21v-7',
    'M4 10V3',
    'M12 21v-9',
    'M12 8V3',
    'M20 21v-5',
    'M20 12V3',
    'M2 14h4',
    'M10 8h4',
    'M18 16h4'
  ],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 16v-4', 'M12 8h.01'],
  pencil: ['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z'],
  camera: [
    'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z',
    'M12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z'
  ],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  ticket: [
    'M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z',
    'M13 5v2',
    'M13 17v2',
    'M13 11v2'
  ],
  share: [
    'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
    'M6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
    'M18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
    'm8.59 13.51 6.83 3.98',
    'm15.41 6.51-6.82 3.98'
  ],
  pin: [
    'M20 10c0 4.99-5.54 10.19-7.4 11.8a1 1 0 0 1-1.2 0C9.54 20.19 4 14.99 4 10a8 8 0 0 1 16 0',
    'M12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z'
  ],
  check: ['M20 6 9 17l-5-5'],
  trash: ['M3 6h18', 'M8 6V4h8v2', 'M6 6l1 16h10l1-16', 'M10 11v6', 'M14 11v6'],
  star: ['m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z']
}

export function hasIcon(name) {
  return Object.prototype.hasOwnProperty.call(PATHS, name)
}

/**
 * 生成可直接放进 CSS background-image 的 data URI。
 * @param {string} name 图标名
 * @param {string} color 描边颜色
 * @param {number} stroke 描边宽度（24 视框内）
 */
export function iconDataUri(name, color = ICON_INK, stroke = 1.75) {
  const paths = PATHS[name]
  if (!paths) {
    return ''
  }
  const body = paths
    .map((d) => `<path d="${d}"/>`)
    .join('')
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" ` +
    `stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">` +
    `${body}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export default { iconDataUri, hasIcon, ICON_INK, ICON_MUTED, ICON_ACCENT, ICON_LIGHT, ICON_COVER_SUB, ICON_GOLD }

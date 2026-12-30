/**
 * The product's own stroke icon set — path data lifted from the Design System
 * artboard. Stroke-based, 20px grid, 1.2px weight, one visual voice.
 * No icon font, no emoji, no third-party set.
 */

export type IconName =
  | 'search'
  | 'sort'
  | 'filter'
  | 'watch'
  | 'alert'
  | 'chart'
  | 'grid'
  | 'split'
  | 'expand'
  | 'download'
  | 'event'
  | 'venue'
  | 'chevronDown'
  | 'arrowLeft'
  | 'info'
  | 'columns'
  | 'plus'
  | 'rotation'
  | 'book'

const PATHS: Record<IconName, string> = {
  search: 'M9 9m-6 0a6 6 0 1 0 12 0a6 6 0 1 0 -12 0 M13.5 13.5 L17.5 17.5',
  sort: 'M6 4 V16 M3 13 L6 16 L9 13 M12 4 H18 M12 8 H16 M12 12 H14',
  filter: 'M2.5 4 H17.5 L11.5 11 V16.5 L8.5 15 V11 Z',
  watch: 'M10 2.5 L12.3 7.4 L17.5 8.1 L13.7 11.8 L14.7 17 L10 14.5 L5.3 17 L6.3 11.8 L2.5 8.1 L7.7 7.4 Z',
  alert: 'M10 2.5 A5.5 5.5 0 0 1 15.5 8 V12 L17 15 H3 L4.5 12 V8 A5.5 5.5 0 0 1 10 2.5 Z M8 15 A2 2 0 0 0 12 15',
  chart: 'M2.5 17 V3 M2.5 17 H17.5 M5.5 13 V16 M8.5 7 V16 M11.5 10 V16 M14.5 4 V16',
  grid: 'M2.5 2.5 H17.5 V17.5 H2.5 Z M2.5 7.5 H17.5 M2.5 12.5 H17.5 M7.5 2.5 V17.5 M12.5 2.5 V17.5',
  split: 'M2.5 3.5 H17.5 V16.5 H2.5 Z M12.5 3.5 V16.5',
  expand: 'M3 8 V3 H8 M12 3 H17 V8 M17 12 V17 H12 M8 17 H3 V12',
  download: 'M10 3 V12.5 M6 9 L10 13 L14 9 M3.5 16.5 H16.5',
  event: 'M2.5 12 L6 12 L8 5 L11 16 L13 9.5 L15 12 L17.5 12',
  venue:
    'M4 6 A2 2 0 1 0 4 6.01 M16 6 A2 2 0 1 0 16 6.01 M10 15 A2 2 0 1 0 10 15.01 M4.8 7.6 L9.2 13.4 M15.2 7.6 L10.8 13.4 M6 6 H14',
  chevronDown: 'M5 8 L10 13 L15 8',
  arrowLeft: 'M8.5 4 L3 10 L8.5 16 M3 10 H17',
  info: 'M10 10m-7.5 0a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0 -15 0 M10 6.2 V11 M10 13.6 V13.7',
  columns: 'M2 4 H18 M2 10 H18 M2 16 H11',
  plus: 'M10 4 V16 M4 10 H16',
  rotation: 'M3.5 8.5 A6.7 6.7 0 0 1 16 7 M16.3 3 V7.2 H12.1 M16.5 11.5 A6.7 6.7 0 0 1 4 13 M3.7 17 V12.8 H7.9',
  book: 'M10 2.5 V17.5 M7.3 4.5 H5 M7.3 8.2 H2.5 M7.3 11.9 H4 M7.3 15.6 H3 M12.7 4.5 H16 M12.7 8.2 H14.5 M12.7 11.9 H17.5 M12.7 15.6 H15.5',
}

export function Icon({
  name,
  size = 14,
  color = 'currentColor',
  width = 1.2,
  className,
}: {
  name: IconName
  size?: number
  color?: string
  width?: number
  className?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}

/** The product mark. */
export function BrandMark({ size = 17, color = 'var(--accent)' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 17 17" fill="none" aria-hidden="true">
      <rect x="0.5" y="0.5" width="16" height="16" stroke={color} strokeWidth="1" />
      <path d="M3.5 12.5 L6 8.5 L8.5 10 L13.5 4" stroke={color} strokeWidth="1.2" strokeLinecap="square" />
      <path d="M3.5 4.5 L5 4.5" stroke="#565E6A" strokeWidth="1.2" />
    </svg>
  )
}

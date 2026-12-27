/** Filter-bar select: the terminal's control face over a real Radix menu. */
import type { ReactNode } from 'react'
import { Icon } from '@/components/primitives/Icon'
import { Label } from '@/components/primitives'
import { INK } from '@/design/state'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu'

export interface FilterOption<T extends string> {
  value: T
  label: string
}

export function FilterMenu<T extends string>({
  label,
  value,
  options,
  selected,
  onToggle,
  single,
  dashed,
  icon,
  reset,
}: {
  label: string
  /** What the closed control reads. */
  value?: string
  options: readonly FilterOption<T>[]
  selected: readonly T[]
  onToggle: (value: T) => void
  /** One choice at a time; the menu closes on pick. */
  single?: boolean
  dashed?: boolean
  icon?: ReactNode
  reset?: { label: string; run: () => void }
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="sel-ctl" style={dashed ? { borderStyle: 'dashed' } : undefined}>
        {icon}
        <Label>{label}</Label>
        {value !== undefined ? <span className="n text-[10.5px] text-ink">{value}</span> : null}
        <Icon name="chevronDown" size={8} color={INK.dim} width={1.4} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={selected.includes(option.value)}
            onSelect={single ? undefined : (event) => event.preventDefault()}
            onCheckedChange={() => onToggle(option.value)}
          >
            {option.label}
          </DropdownMenuCheckboxItem>
        ))}
        {reset ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={reset.run}>{reset.label}</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

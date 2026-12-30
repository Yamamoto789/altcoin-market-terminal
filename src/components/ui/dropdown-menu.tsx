/**
 * shadcn/ui-style dropdown over Radix, restyled for the terminal.
 * Used by the Rotation filter bar selects and the column picker — the two
 * places where a real menu beats a bespoke popover.
 */
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const DropdownMenu = DropdownMenuPrimitive.Root
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger

export function DropdownMenuContent({
  className,
  sideOffset = 4,
  align = 'start',
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        sideOffset={sideOffset}
        align={align}
        className={cn(
          'z-50 min-w-[170px] rounded-[1px] border border-rule-2 bg-panel-2 py-1',
          'shadow-[0_6px_22px_rgba(0,0,0,0.6)]',
          'compact:max-h-(--radix-dropdown-menu-content-available-height) compact:overflow-y-auto',
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
}

export function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof DropdownMenuPrimitive.Label>) {
  return (
    <DropdownMenuPrimitive.Label
      className={cn(
        'px-[10px] pt-[7px] pb-[5px] font-sans text-[10px] tracking-[0.01em] text-ink-3 uppercase',
        className,
      )}
      {...props}
    />
  )
}

export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof DropdownMenuPrimitive.Item>) {
  return (
    <DropdownMenuPrimitive.Item
      className={cn(
        'flex cursor-pointer items-center justify-between gap-3 px-[10px] py-[5px]',
        'font-mono text-[10.5px] text-ink-2 outline-none select-none',
        'data-[highlighted]:bg-[#151B22] data-[highlighted]:text-ink-hi data-[highlighted]:shadow-[inset_2px_0_0_var(--color-focus)]',
        className,
      )}
      {...props}
    />
  )
}

export function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      className={cn(
        'flex cursor-pointer items-center gap-[9px] px-[10px] py-[5px]',
        'font-mono text-[10.5px] text-ink-2 outline-none select-none',
        'data-[highlighted]:bg-[#151B22] data-[highlighted]:text-ink-hi data-[highlighted]:shadow-[inset_2px_0_0_var(--color-focus)]',
        className,
      )}
      {...props}
    >
      <span className="flex h-[9px] w-[9px] shrink-0 items-center justify-center border border-rule-2 bg-[#0D1116]">
        <DropdownMenuPrimitive.ItemIndicator>
          <span className="block h-[5px] w-[5px] bg-accent" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

export function DropdownMenuSeparator({ className, ...props }: ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return <DropdownMenuPrimitive.Separator className={cn('my-1 h-px bg-rule', className)} {...props} />
}

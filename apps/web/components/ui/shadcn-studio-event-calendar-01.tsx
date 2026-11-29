'use client'

/**
 * shadcn-studio "event-calendar-01", ported to Tailwind 3 and Falcon.
 *
 * Changes from the original: v4-only class syntax written the v3 way
 * (arbitrary `var(--x)` values, data-[...] and [&:has(...)] variants,
 * `ring-[3px]`, `!` prefixes); colors come from the scoped shadcn tokens of
 * the `falcon-shadcn` class in app/globals.css, which the root and every
 * portaled popup carry; the root fills its parent instead of 100dvh and the
 * views scroll inside it, with no outline around the card; "New event"
 * only shows with `onEventCreate`; the M, W and D shortcuts skip modifier
 * keys, menus and dialogs; `toolbar` adds a slot next to the view menu; the
 * date and view can be controlled (`currentDate`/`onCurrentDateChange`,
 * `view`/`onViewChange`) so a side panel stays in sync; two more event
 * colors (indigo, orange) and a solid swatch per color for legends.
 * Animations use tailwindcss-animate.
 */

// React Imports
import { forwardRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

// Third-party Imports
import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { Menu as MenuPrimitive } from '@base-ui/react/menu'
import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { cva, type VariantProps } from 'class-variance-authority'
import {
  addDays,
  addHours,
  addMonths,
  addWeeks,
  areIntervalsOverlapping,
  differenceInMinutes,
  eachDayOfInterval,
  eachHourOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  getHours,
  getMinutes,
  isBefore,
  isPast,
  isSameDay,
  isSameMonth,
  isToday,
  isWithinInterval,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subMonths,
  subWeeks
} from 'date-fns'

// Util Imports
import { cn } from '@/lib/utils'
import { PlusIcon, CalendarClockIcon, ChevronLeftIcon, ChevronRightIcon, ChevronDownIcon } from "lucide-react"

// ---- Button ----
const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 [&:not([aria-haspopup])]:active:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-[3px] aria-[invalid=true]:ring-destructive/20 dark:aria-[invalid=true]:border-destructive/50 dark:aria-[invalid=true]:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground data-[popup-open]:bg-muted dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80 aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-8 gap-1.5 px-2.5 [&:has([data-icon=inline-end])]:pr-2 [&:has([data-icon=inline-start])]:pl-2",
        xs: "h-6 gap-1 rounded-md px-2 text-xs [[data-slot=button-group]_&]:rounded-lg [&:has([data-icon=inline-end])]:pr-1.5 [&:has([data-icon=inline-start])]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-md px-2.5 text-[0.8rem] [[data-slot=button-group]_&]:rounded-lg [&:has([data-icon=inline-end])]:pr-1.5 [&:has([data-icon=inline-start])]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 [&:has([data-icon=inline-end])]:pr-2 [&:has([data-icon=inline-start])]:pl-2",
        icon: "size-8",
        "icon-xs":
          "size-6 rounded-md [[data-slot=button-group]_&]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 rounded-md [[data-slot=button-group]_&]:rounded-lg",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

// forwardRef: on React 18 a trigger's `render` element needs the ref, or menus cannot find their anchor.
const Button = forwardRef<HTMLButtonElement, ButtonPrimitive.Props & VariantProps<typeof buttonVariants>>(function Button(
  { className, variant = "default", size = "default", ...props },
  ref
) {
  return (
    <ButtonPrimitive
      ref={ref}
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
})

// ---- Dropdown menu ----
function DropdownMenu({ ...props }: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}

function DropdownMenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}

function DropdownMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  className,
  ...props
}: MenuPrimitive.Popup.Props &
  Pick<
    MenuPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          className={cn("falcon-shadcn z-50 max-h-[var(--available-height)] w-[var(--anchor-width)] min-w-32 origin-[var(--transform-origin)] overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[open]:animate-in data-[open]:fade-in-0 data-[open]:zoom-in-95 data-[closed]:animate-out data-[closed]:overflow-hidden data-[closed]:fade-out-0 data-[closed]:zoom-out-95", className )}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: MenuPrimitive.Item.Props & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "group/dropdown-menu-item relative flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm outline-none select-none focus:bg-accent focus:text-accent-foreground data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[inset=true]:pl-7 data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[variant=destructive]:[&>svg]:text-destructive",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground group-focus/dropdown-menu-item:text-accent-foreground",
        className
      )}
      {...props}
    />
  )
}

// ---- Popover ----
function Popover({ ...props }: PopoverPrimitive.Root.Props) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({ ...props }: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  align = "center",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn(
            "falcon-shadcn z-50 flex w-72 origin-[var(--transform-origin)] flex-col gap-2.5 rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[open]:animate-in data-[open]:fade-in-0 data-[open]:zoom-in-95 data-[closed]:animate-out data-[closed]:fade-out-0 data-[closed]:zoom-out-95",
            className
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  )
}

// ---- Hooks ----
export function useCurrentTimeIndicator(currentDate: Date, view: 'day' | 'week', startHour = 0, endHour = 24) {
  const [currentTimePosition, setCurrentTimePosition] = useState(0)
  const [currentTimeVisible, setCurrentTimeVisible] = useState(false)

  useEffect(() => {
    const calculateTimePosition = () => {
      const now = new Date()
      const totalMinutes = (now.getHours() - startHour) * 60 + now.getMinutes()
      const dayEndMinutes = (endHour - startHour) * 60

      const position = (totalMinutes / dayEndMinutes) * 100

      const isCurrentTimeVisible =
        view === 'day'
          ? isSameDay(now, currentDate)
          : isWithinInterval(now, {
              start: startOfWeek(currentDate, { weekStartsOn: 0 }),
              end: endOfWeek(currentDate, { weekStartsOn: 0 })
            })

      setCurrentTimePosition(position)
      setCurrentTimeVisible(isCurrentTimeVisible)
    }

    calculateTimePosition()

    const interval = setInterval(calculateTimePosition, 60000)

    return () => clearInterval(interval)
  }, [currentDate, view, startHour, endHour])

  return { currentTimePosition, currentTimeVisible }
}

interface EventVisibilityOptions {
  eventHeight: number
  eventGap: number
}

interface EventVisibilityResult {
  contentRef: React.RefObject<HTMLDivElement>
  getVisibleEventCount: (totalEvents: number) => number
}

export function useEventVisibility({ eventHeight, eventGap }: EventVisibilityOptions): EventVisibilityResult {
  const contentRef = useRef<HTMLDivElement>(null)
  const observerRef = useRef<ResizeObserver | null>(null)
  const [contentHeight, setContentHeight] = useState<number | null>(null)

  useLayoutEffect(() => {
    if (!contentRef.current) return

    const updateHeight = () => {
      if (contentRef.current) {
        setContentHeight(contentRef.current.clientHeight)
      }
    }

    updateHeight()

    if (!observerRef.current) {
      observerRef.current = new ResizeObserver(() => {
        updateHeight()
      })
    }

    observerRef.current.observe(contentRef.current)

    return () => {
      observerRef.current?.disconnect()
    }
  }, [])

  const getVisibleEventCount = useMemo(() => {
    return (totalEvents: number): number => {
      if (!contentHeight) return totalEvents

      const maxEvents = Math.floor(contentHeight / (eventHeight + eventGap))

      if (totalEvents <= maxEvents) {
        return totalEvents
      }

      return maxEvents > 0 ? maxEvents - 1 : 0
    }
  }, [contentHeight, eventHeight, eventGap])

  return { contentRef, getVisibleEventCount }
}

// ---- Calendar cell ----
interface CalendarCellProps {
  time?: number
  children?: React.ReactNode
  className?: string
  onClick?: (event: React.MouseEvent<HTMLDivElement>) => void
}

export function CalendarCell({ time, children, className, onClick }: CalendarCellProps) {
  const formattedTime =
    time !== undefined
      ? `${Math.floor(time)}:${Math.round((time - Math.floor(time)) * 60)
          .toString()
          .padStart(2, '0')}`
      : undefined

  return (
    <div
      onClick={onClick}
      className={cn('flex h-full flex-col overflow-hidden px-0.5 py-1 sm:px-1', className)}
      title={formattedTime}
    >
      {children}
    </div>
  )
}

// ---- Shared types & helpers ----
export const EventHeight = 29
export const EventGap = 4
export const WeekCellsHeight = 72
export const StartHour = 0
export const EndHour = 24
export const DefaultStartHour = 9

export type EventColor = 'family' | 'business' | 'personal' | 'holiday' | 'etc' | 'indigo' | 'orange'

export type CalendarEvent = {
  id: string
  title: string
  description?: string
  start: Date
  end: Date
  allDay?: boolean
  color?: EventColor
  location?: string
  /** The layer the event belongs to (Falcon's calendar types: earnings, macro and so on). */
  type?: string
  /** Lower comes first in a month cell, ahead of the all-day and time order. */
  order?: number
}

export type CalendarView = 'month' | 'week' | 'day'

export function getEventColorClasses(color: CalendarEvent['color']): string {
  switch (color) {
    case 'family':
      return 'bg-amber-200/50 text-amber-950/80 dark:bg-amber-400/25 dark:text-amber-200 shadow-amber-700/[0.08]'
    case 'business':
      return 'bg-violet-200/50 text-violet-950/80 dark:bg-violet-400/25 dark:text-violet-200 shadow-violet-700/[0.08]'
    case 'personal':
      return 'bg-rose-200/50 text-rose-950/80 dark:bg-rose-400/25 dark:text-rose-200 shadow-rose-700/[0.08]'
    case 'holiday':
      return 'bg-emerald-200/50 text-emerald-950/80 dark:bg-emerald-400/25 dark:text-emerald-200 shadow-emerald-700/[0.08]'
    case 'indigo':
      return 'bg-indigo-200/50 text-indigo-950/80 dark:bg-indigo-400/25 dark:text-indigo-200 shadow-indigo-700/[0.08]'
    case 'orange':
      return 'bg-orange-200/50 text-orange-950/80 dark:bg-orange-400/25 dark:text-orange-200 shadow-orange-700/[0.08]'
    case 'etc':
    default:
      return 'bg-sky-200/50 text-sky-950/80 dark:bg-sky-400/25 dark:text-sky-200 shadow-sky-700/[0.08]'
  }
}

/** A solid square in an event color, for legends and layer lists. */
export function getEventSwatchClasses(color: CalendarEvent['color']): string {
  switch (color) {
    case 'family':
      return 'bg-amber-400 border-amber-500 dark:bg-amber-400/80'
    case 'business':
      return 'bg-violet-400 border-violet-500 dark:bg-violet-400/80'
    case 'personal':
      return 'bg-rose-400 border-rose-500 dark:bg-rose-400/80'
    case 'holiday':
      return 'bg-emerald-400 border-emerald-500 dark:bg-emerald-400/80'
    case 'indigo':
      return 'bg-indigo-400 border-indigo-500 dark:bg-indigo-400/80'
    case 'orange':
      return 'bg-orange-400 border-orange-500 dark:bg-orange-400/80'
    case 'etc':
    default:
      return 'bg-sky-400 border-sky-500 dark:bg-sky-400/80'
  }
}

/** Ring and text in an event color, for a layer that is switched off. */
export function getEventOutlineClasses(color: CalendarEvent['color']): string {
  switch (color) {
    case 'family':
      return 'border-amber-500'
    case 'business':
      return 'border-violet-500'
    case 'personal':
      return 'border-rose-500'
    case 'holiday':
      return 'border-emerald-500'
    case 'indigo':
      return 'border-indigo-500'
    case 'orange':
      return 'border-orange-500'
    case 'etc':
    default:
      return 'border-sky-500'
  }
}

export function getBorderRadiusClasses(isFirstDay: boolean, isLastDay: boolean): string {
  if (isFirstDay && isLastDay) return 'rounded-sm'
  if (isFirstDay) return 'rounded-l-sm rounded-tr-none rounded-br-none'
  if (isLastDay) return 'rounded-r-sm rounded-tl-none rounded-bl-none'

  return 'rounded-none'
}

/**
 * Extend the bar into the next day cell (right only) so multi-day events read as one
 * continuous strip across the month grid instead of visibly breaking at each cell border.
 */
export function getMonthViewBleedClasses(spansRight: boolean): string {
  if (!spansRight) return ''

  return cn(
    'overflow-visible',
    "after:absolute after:top-0 after:bottom-0 after:left-full after:z-0 after:w-[calc(0.125rem+1px+0.125rem)] after:rounded-none after:bg-inherit after:content-[''] sm:after:w-[calc(0.25rem+1px+0.25rem)]"
  )
}

export function getMonthViewEventPaddingClasses(spansLeft: boolean, spansRight: boolean): string {
  if (!spansLeft && !spansRight) return 'px-1 sm:px-2'

  return cn(!spansLeft && 'pl-1 sm:pl-2', !spansRight && 'pr-1 sm:pr-2', spansLeft && 'pl-0', spansRight && 'pr-0')
}

export function isMultiDayEvent(event: CalendarEvent): boolean {
  return event.allDay || event.start.getDate() !== event.end.getDate()
}

export function getEventsForDay(events: CalendarEvent[], day: Date): CalendarEvent[] {
  return events.filter(event => isSameDay(day, event.start)).sort((a, b) => a.start.getTime() - b.start.getTime())
}

export function sortEvents(events: CalendarEvent[]): CalendarEvent[] {
  return [...events].sort((a, b) => {
    const rank = (a.order ?? 0) - (b.order ?? 0)
    if (rank) return rank

    const aIsMultiDay = isMultiDayEvent(a)
    const bIsMultiDay = isMultiDayEvent(b)

    if (aIsMultiDay && !bIsMultiDay) return -1
    if (!aIsMultiDay && bIsMultiDay) return 1

    return a.start.getTime() - b.start.getTime()
  })
}

export function getSpanningEventsForDay(events: CalendarEvent[], day: Date): CalendarEvent[] {
  return events.filter(event => {
    if (!isMultiDayEvent(event)) return false

    return !isSameDay(day, event.start) && (isSameDay(day, event.end) || (day > event.start && day < event.end))
  })
}

export function getAllEventsForDay(events: CalendarEvent[], day: Date): CalendarEvent[] {
  return events.filter(
    event => isSameDay(day, event.start) || isSameDay(day, event.end) || (day > event.start && day < event.end)
  )
}


interface PositionedEvent {
  event: CalendarEvent
  top: number
  height: number
  left: number
  width: number
  zIndex: number
}

// ---- Event item ----
const formatEventTime = (date: Date) => format(date, getMinutes(date) === 0 ? 'ha' : 'h:mma').toLowerCase()

interface EventWrapperProps {
  event: CalendarEvent
  isFirstDay?: boolean
  isLastDay?: boolean
  onClick?: (e: React.MouseEvent) => void
  className?: string
  children: React.ReactNode
}

function EventWrapper({ event, isFirstDay = true, isLastDay = true, onClick, className, children }: EventWrapperProps) {
  return (
    <button
      className={cn(
        'focus-visible:border-ring focus-visible:ring-ring/50 flex h-full w-full text-left font-medium transition outline-none select-none focus-visible:ring-[3px] data-[past-event]:line-through',
        getEventColorClasses(event.color),
        getBorderRadiusClasses(isFirstDay, isLastDay),
        className
      )}
      data-calendar-event
      data-past-event={isPast(event.end) || undefined}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

interface EventItemProps {
  event: CalendarEvent
  view: 'month' | 'week' | 'day'
  onClick?: (e: React.MouseEvent) => void
  showTime?: boolean
  isFirstDay?: boolean
  isLastDay?: boolean
  spansLeft?: boolean
  spansRight?: boolean
  children?: React.ReactNode
  className?: string
}

export function EventItem({
  event,
  view,
  onClick,
  showTime,
  isFirstDay = true,
  isLastDay = true,
  spansLeft = false,
  spansRight = false,
  children,
  className
}: EventItemProps) {
  const durationMinutes = useMemo(() => differenceInMinutes(event.end, event.start), [event.start, event.end])

  const getEventTime = () => {
    if (event.allDay) return 'All day'
    if (durationMinutes < 45) return formatEventTime(event.start)

    return `${formatEventTime(event.start)} - ${formatEventTime(event.end)}`
  }

  if (view === 'month') {
    const monthContent =
      children ??
      (isFirstDay ? (
        <span className='truncate'>
          {!event.allDay && (
            <span className='truncate font-normal opacity-70 sm:text-[11px]'>{formatEventTime(event.start)} </span>
          )}
          {event.title}
        </span>
      ) : null)

    return (
      <div className='relative mt-[var(--event-gap)] w-full'>
        <EventWrapper
          event={event}
          isFirstDay={isFirstDay}
          isLastDay={isLastDay}
          onClick={onClick}
          className={cn(
            'relative h-[var(--event-height)] w-full min-w-0 items-center overflow-hidden text-[10px] sm:text-xs',
            getMonthViewBleedClasses(spansRight),
            getMonthViewEventPaddingClasses(spansLeft, spansRight),
            className
          )}
        >
          {monthContent ? (
            <span className='relative z-10 block min-w-0 flex-1 truncate overflow-hidden'>{monthContent}</span>
          ) : (
            <span className='sr-only'>{event.title}</span>
          )}
        </EventWrapper>
      </div>
    )
  }

  return (
    <EventWrapper
      event={event}
      isFirstDay={isFirstDay}
      isLastDay={isLastDay}
      onClick={onClick}
      className={cn(
        'px-1 py-1 backdrop-blur-md sm:px-2',
        durationMinutes < 45 ? 'items-center' : 'flex-col',
        view === 'week' ? 'text-[10px] sm:text-xs' : 'text-xs',
        className
      )}
    >
      {durationMinutes < 45 ? (
        <div className='truncate'>
          {event.title} {showTime && <span className='opacity-70'>{formatEventTime(event.start)}</span>}
        </div>
      ) : (
        <>
          <div className='truncate font-medium'>{event.title}</div>
          {showTime && <div className='truncate font-normal opacity-70 sm:text-[11px]'>{getEventTime()}</div>}
        </>
      )}
    </EventWrapper>
  )
}

// ---- Month view ----
interface MonthViewProps {
  currentDate: Date
  events: CalendarEvent[]
  onEventSelect: (event: CalendarEvent) => void
  onEventCreate: (startTime: Date) => void
}

export function MonthView({ currentDate, events, onEventSelect, onEventCreate }: MonthViewProps) {
  const weeks = useMemo(() => {
    const monthStart = startOfMonth(currentDate)
    const monthEnd = endOfMonth(monthStart)
    const calendarStart = startOfWeek(monthStart, { weekStartsOn: 0 })
    const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 0 })

    const days = eachDayOfInterval({ start: calendarStart, end: calendarEnd })
    const result: Date[][] = []
    let week: Date[] = []

    for (let i = 0; i < days.length; i++) {
      week.push(days[i])

      if (week.length === 7 || i === days.length - 1) {
        result.push(week)
        week = []
      }
    }

    return result
  }, [currentDate])

  const weekdays = useMemo(
    () => Array.from({ length: 7 }).map((_, i) => format(addDays(startOfWeek(new Date()), i), 'EEE')),
    []
  )

  const handleEventClick = (event: CalendarEvent, e: React.MouseEvent) => {
    e.stopPropagation()
    // An event picked from a "+N more" list closes that list, so it does not stay open behind the event's own card.
    setOpenPopoverDay(null)
    onEventSelect(event)
  }

  const [openPopoverDay, setOpenPopoverDay] = useState<string | null>(null)

  const handleCellClick = (day: Date, event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement

    if (target.closest('[data-calendar-event]') || target.closest('[data-slot^="popover-"]')) return

    const startTime = new Date(day)

    startTime.setHours(DefaultStartHour, 0, 0)
    onEventCreate(startTime)
  }

  const [isMounted, setIsMounted] = useState(false)

  const { contentRef, getVisibleEventCount } = useEventVisibility({
    eventHeight: EventHeight,
    eventGap: EventGap
  })

  useEffect(() => {
    setIsMounted(true)
  }, [])

  return (
    <div data-slot='month-view' className='flex min-h-0 flex-1 flex-col'>
      <div className='border-border/70 grid grid-cols-7 border-b'>
        {weekdays.map(day => (
          <div key={day} className='text-muted-foreground/70 py-2 text-center text-sm'>
            {day}
          </div>
        ))}
      </div>
      <div className='grid flex-1 auto-rows-fr'>
        {weeks.map((week, weekIndex) => (
          <div key={`week-${weekIndex}`} className='grid grid-cols-7 [&:last-child>*]:border-b-0'>
            {week.map((day, dayIndex) => {
              const dayEvents = getEventsForDay(events, day)
              const spanningEvents = getSpanningEventsForDay(events, day)
              const isCurrentMonth = isSameMonth(day, currentDate)
              const allDayEvents = [...spanningEvents, ...dayEvents]
              const allEvents = getAllEventsForDay(events, day)

              const isReferenceCell = weekIndex === 0 && dayIndex === 0

              const visibleCount = isMounted ? getVisibleEventCount(allDayEvents.length) : undefined
              const hasMore = visibleCount !== undefined && allDayEvents.length > visibleCount
              const remainingCount = hasMore ? allDayEvents.length - visibleCount : 0

              return (
                <div
                  key={day.toString()}
                  className='group border-border/70 data-[outside-cell]:bg-muted/25 data-[outside-cell]:text-muted-foreground/70 border-r border-b last:border-r-0'
                  data-today={isToday(day) || undefined}
                  data-outside-cell={!isCurrentMonth || undefined}
                >
                  <CalendarCell className='overflow-visible' onClick={event => handleCellClick(day, event)}>
                    <div className='group-data-[today]:bg-primary group-data-[today]:text-primary-foreground mt-1 inline-flex size-6 items-center justify-center rounded-full text-sm'>
                      {format(day, 'd')}
                    </div>
                    <div
                      ref={isReferenceCell ? contentRef : null}
                      className='min-h-[calc((var(--event-height)+var(--event-gap))*2)] overflow-visible sm:min-h-[calc((var(--event-height)+var(--event-gap))*3)] lg:min-h-[calc((var(--event-height)+var(--event-gap))*4)]'
                    >
                      {sortEvents(allDayEvents).map((event, index) => {
                        const isFirstDay = isSameDay(day, event.start)
                        const isLastDay = isSameDay(day, event.end)
                        const spansRight = !isLastDay && dayIndex < 6
                        const spansLeft = !isFirstDay && dayIndex > 0
                        const isHidden = isMounted && !!visibleCount && index >= visibleCount

                        if (!visibleCount) return null

                        return (
                          <div
                            key={isFirstDay ? event.id : `spanning-${event.id}-${day.toISOString().slice(0, 10)}`}
                            className='w-full aria-[hidden=true]:hidden'
                            aria-hidden={isHidden ? 'true' : undefined}
                          >
                            <EventItem
                              event={event}
                              view='month'
                              onClick={e => handleEventClick(event, e)}
                              isFirstDay={isFirstDay}
                              isLastDay={isLastDay}
                              spansLeft={spansLeft}
                              spansRight={spansRight}
                            />
                          </div>
                        )
                      })}

                      {hasMore && (
                        <Popover
                          open={openPopoverDay === format(day, 'yyyy-MM-dd')}
                          onOpenChange={open => setOpenPopoverDay(open ? format(day, 'yyyy-MM-dd') : null)}
                        >
                          <PopoverTrigger
                            render={
                              <button
                                className='focus-visible:border-ring focus-visible:ring-ring/50 text-muted-foreground hover:text-foreground hover:bg-muted/50 mt-[var(--event-gap)] flex h-[var(--event-height)] w-full items-center overflow-hidden px-1 text-left text-[10px] backdrop-blur-md transition outline-none select-none focus-visible:ring-[3px] sm:px-2 sm:text-xs'
                                onClick={e => e.stopPropagation()}
                              />
                            }
                          >
                            <span>
                              + {remainingCount} <span className='max-sm:sr-only'>more</span>
                            </span>
                          </PopoverTrigger>
                          <PopoverContent
                            align='center'
                            className='max-w-52 p-3'
                            style={{ '--event-height': `${EventHeight}px` } as React.CSSProperties}
                          >
                            <div className='space-y-2'>
                              <div className='text-sm font-medium'>{format(day, 'EEE d')}</div>
                              <div className='space-y-1'>
                                {sortEvents(allEvents).map(event => (
                                  <EventItem
                                    key={event.id}
                                    onClick={e => handleEventClick(event, e)}
                                    event={event}
                                    view='month'
                                    isFirstDay={isSameDay(day, event.start)}
                                    isLastDay={isSameDay(day, event.end)}
                                  />
                                ))}
                              </div>
                            </div>
                          </PopoverContent>
                        </Popover>
                      )}
                    </div>
                  </CalendarCell>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

// ---- Day view ----
interface DayViewProps {
  currentDate: Date
  events: CalendarEvent[]
  onEventSelect: (event: CalendarEvent) => void
  onEventCreate: (startTime: Date) => void
}

export function DayView({ currentDate, events, onEventSelect, onEventCreate }: DayViewProps) {
  const hours = useMemo(() => {
    const dayStart = startOfDay(currentDate)

    return eachHourOfInterval({ start: addHours(dayStart, StartHour), end: addHours(dayStart, EndHour - 1) })
  }, [currentDate])

  const dayEvents = useMemo(() => {
    return events
      .filter(
        event =>
          isSameDay(currentDate, event.start) ||
          isSameDay(currentDate, event.end) ||
          (currentDate > event.start && currentDate < event.end)
      )
      .sort((a, b) => a.start.getTime() - b.start.getTime())
  }, [currentDate, events])

  const allDayEvents = useMemo(() => dayEvents.filter(event => event.allDay || isMultiDayEvent(event)), [dayEvents])

  const timeEvents = useMemo(() => dayEvents.filter(event => !event.allDay && !isMultiDayEvent(event)), [dayEvents])

  const positionedEvents = useMemo(() => {
    const result: PositionedEvent[] = []
    const dayStart = startOfDay(currentDate)

    const sortedEvents = [...timeEvents].sort((a, b) => {
      if (a.start < b.start) return -1
      if (a.start > b.start) return 1

      return differenceInMinutes(b.end, b.start) - differenceInMinutes(a.end, a.start)
    })

    const columns: { event: CalendarEvent; end: Date }[][] = []

    sortedEvents.forEach(event => {
      const adjustedStart = isSameDay(currentDate, event.start) ? event.start : dayStart
      const adjustedEnd = isSameDay(currentDate, event.end) ? event.end : addHours(dayStart, 24)

      const startHour = getHours(adjustedStart) + getMinutes(adjustedStart) / 60
      const endHour = getHours(adjustedEnd) + getMinutes(adjustedEnd) / 60
      const top = (startHour - StartHour) * WeekCellsHeight
      const height = (endHour - startHour) * WeekCellsHeight

      let columnIndex = 0
      let placed = false

      while (!placed) {
        const col = columns[columnIndex] || []

        if (col.length === 0) {
          columns[columnIndex] = col
          placed = true
        } else {
          const overlaps = col.some(c =>
            areIntervalsOverlapping(
              { start: adjustedStart, end: adjustedEnd },
              { start: c.event.start, end: c.event.end }
            )
          )

          if (!overlaps) placed = true
          else columnIndex++
        }
      }

      const currentColumn = columns[columnIndex] || []

      columns[columnIndex] = currentColumn
      currentColumn.push({ event, end: adjustedEnd })

      const width = columnIndex === 0 ? 1 : 1 - columnIndex * 0.1
      const left = columnIndex === 0 ? 0 : columnIndex * 0.1

      result.push({ event, top, height, left, width, zIndex: 10 + columnIndex })
    })

    return result
  }, [currentDate, timeEvents])

  const handleEventClick = (event: CalendarEvent, e: React.MouseEvent) => {
    e.stopPropagation()
    onEventSelect(event)
  }

  const showAllDaySection = allDayEvents.length > 0

  const { currentTimePosition, currentTimeVisible } = useCurrentTimeIndicator(currentDate, 'day', StartHour, EndHour)

  return (
    <div data-slot='day-view' className='flex shrink-0 flex-col'>
      {showAllDaySection && (
        <div className='border-border/70 bg-muted/50 border-t'>
          <div className='grid grid-cols-[3rem_1fr] sm:grid-cols-[4rem_1fr]'>
            <div className='relative'>
              <span className='text-muted-foreground/70 absolute bottom-0 left-0 h-6 w-16 max-w-full pe-2 text-right text-[10px] sm:pe-4 sm:text-xs'>
                All day
              </span>
            </div>
            <div className='border-border/70 relative border-r p-1 last:border-r-0'>
              {allDayEvents.map(event => (
                <EventItem
                  key={`spanning-${event.id}`}
                  onClick={e => handleEventClick(event, e)}
                  event={event}
                  view='month'
                  isFirstDay={isSameDay(currentDate, event.start)}
                  isLastDay={isSameDay(currentDate, event.end)}
                >
                  <div>{event.title}</div>
                </EventItem>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className='border-border/70 grid flex-1 grid-cols-[3rem_1fr] border-t sm:grid-cols-[4rem_1fr]'>
        <div>
          {hours.map((hour, index) => (
            <div
              key={hour.toString()}
              className='border-border/70 relative h-[var(--week-cells-height)] border-b last:border-b-0'
            >
              {index > 0 && (
                <span className='bg-background text-muted-foreground/70 absolute -top-3 left-0 flex h-6 w-16 max-w-full items-center justify-end pe-2 text-[10px] sm:pe-4 sm:text-xs'>
                  {format(hour, 'h a')}
                </span>
              )}
            </div>
          ))}
        </div>

        <div className='relative'>
          {positionedEvents.map(positionedEvent => (
            <div
              key={positionedEvent.event.id}
              className='absolute z-10 px-0.5'
              style={{
                top: `${positionedEvent.top}px`,
                height: `${positionedEvent.height}px`,
                left: `${positionedEvent.left * 100}%`,
                width: `${positionedEvent.width * 100}%`,
                zIndex: positionedEvent.zIndex
              }}
            >
              <div className='h-full w-full'>
                <EventItem
                  event={positionedEvent.event}
                  view='day'
                  onClick={e => handleEventClick(positionedEvent.event, e)}
                  showTime
                />
              </div>
            </div>
          ))}

          {currentTimeVisible && (
            <div
              className='pointer-events-none absolute right-0 left-0 z-20'
              style={{ top: `${currentTimePosition}%` }}
            >
              <div className='relative flex items-center'>
                <div className='bg-primary absolute -left-1 h-2 w-2 rounded-full'></div>
                <div className='bg-primary h-0.5 w-full'></div>
              </div>
            </div>
          )}

          {hours.map(hour => {
            const hourValue = getHours(hour)

            return (
              <div
                key={hour.toString()}
                className='border-border/70 relative h-[var(--week-cells-height)] border-b last:border-b-0'
              >
                {[0, 1, 2, 3].map(quarter => (
                  <CalendarCell
                    key={`${hour.toString()}-${quarter}`}
                    time={hourValue + quarter * 0.25}
                    className={cn(
                      'absolute h-[calc(var(--week-cells-height)/4)] w-full',
                      quarter === 0 && 'top-0',
                      quarter === 1 && 'top-[calc(var(--week-cells-height)/4)]',
                      quarter === 2 && 'top-[calc(var(--week-cells-height)/4*2)]',
                      quarter === 3 && 'top-[calc(var(--week-cells-height)/4*3)]'
                    )}
                    onClick={() => {
                      const startTime = new Date(currentDate)

                      startTime.setHours(hourValue)
                      startTime.setMinutes(quarter * 15)
                      onEventCreate(startTime)
                    }}
                  />
                ))}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ---- Week view ----
interface WeekViewProps {
  currentDate: Date
  events: CalendarEvent[]
  onEventSelect: (event: CalendarEvent) => void
  onEventCreate: (startTime: Date) => void
}

export function WeekView({ currentDate, events, onEventSelect, onEventCreate }: WeekViewProps) {
  const days = useMemo(() => {
    const weekStart = startOfWeek(currentDate, { weekStartsOn: 0 })
    const weekEnd = endOfWeek(currentDate, { weekStartsOn: 0 })

    return eachDayOfInterval({ start: weekStart, end: weekEnd })
  }, [currentDate])

  const weekStart = useMemo(() => startOfWeek(currentDate, { weekStartsOn: 0 }), [currentDate])

  const hours = useMemo(() => {
    const dayStart = startOfDay(currentDate)

    return eachHourOfInterval({ start: addHours(dayStart, StartHour), end: addHours(dayStart, EndHour - 1) })
  }, [currentDate])

  const allDayEvents = useMemo(() => {
    return events
      .filter(event => event.allDay || isMultiDayEvent(event))
      .filter(event =>
        days.some(
          day => isSameDay(day, event.start) || isSameDay(day, event.end) || (day > event.start && day < event.end)
        )
      )
  }, [events, days])

  const processedDayEvents = useMemo(() => {
    return days.map(day => {
      const dayEvents = events.filter(event => {
        if (event.allDay || isMultiDayEvent(event)) return false

        return isSameDay(day, event.start) || isSameDay(day, event.end) || (event.start < day && event.end > day)
      })

      const sortedEvents = [...dayEvents].sort((a, b) => {
        if (a.start < b.start) return -1
        if (a.start > b.start) return 1

        return differenceInMinutes(b.end, b.start) - differenceInMinutes(a.end, a.start)
      })

      const positionedEvents: PositionedEvent[] = []
      const dayStart = startOfDay(day)
      const columns: { event: CalendarEvent; end: Date }[][] = []

      sortedEvents.forEach(event => {
        const adjustedStart = isSameDay(day, event.start) ? event.start : dayStart
        const adjustedEnd = isSameDay(day, event.end) ? event.end : addHours(dayStart, 24)

        const startHour = getHours(adjustedStart) + getMinutes(adjustedStart) / 60
        const endHour = getHours(adjustedEnd) + getMinutes(adjustedEnd) / 60
        const top = (startHour - StartHour) * WeekCellsHeight
        const height = (endHour - startHour) * WeekCellsHeight

        let columnIndex = 0
        let placed = false

        while (!placed) {
          const col = columns[columnIndex] || []

          if (col.length === 0) {
            columns[columnIndex] = col
            placed = true
          } else {
            const overlaps = col.some(c =>
              areIntervalsOverlapping(
                { start: adjustedStart, end: adjustedEnd },
                { start: c.event.start, end: c.event.end }
              )
            )

            if (!overlaps) placed = true
            else columnIndex++
          }
        }

        const currentColumn = columns[columnIndex] || []

        columns[columnIndex] = currentColumn
        currentColumn.push({ event, end: adjustedEnd })

        const width = columnIndex === 0 ? 1 : 1 - columnIndex * 0.1
        const left = columnIndex === 0 ? 0 : columnIndex * 0.1

        positionedEvents.push({ event, top, height, left, width, zIndex: 10 + columnIndex })
      })

      return positionedEvents
    })
  }, [days, events])

  const handleEventClick = (event: CalendarEvent, e: React.MouseEvent) => {
    e.stopPropagation()
    onEventSelect(event)
  }

  const showAllDaySection = allDayEvents.length > 0

  const { currentTimePosition, currentTimeVisible } = useCurrentTimeIndicator(currentDate, 'week', StartHour, EndHour)

  return (
    <div data-slot='week-view' className='flex min-h-full shrink-0 flex-col'>
      <div className='bg-background/80 border-border/70 sticky top-0 z-30 grid grid-cols-8 border-b backdrop-blur-md'>
        <div className='text-muted-foreground/70 py-2 text-center text-sm'>
          <span className='max-[479px]:sr-only'>{format(new Date(), 'O')}</span>
        </div>
        {days.map(day => (
          <div
            key={day.toString()}
            className='data-[today]:text-foreground text-muted-foreground/70 py-2 text-center text-sm data-[today]:font-medium'
            data-today={isToday(day) || undefined}
          >
            <span className='sm:hidden' aria-hidden='true'>
              {format(day, 'E')[0]} {format(day, 'd')}
            </span>
            <span className='max-sm:hidden'>{format(day, 'EEE dd')}</span>
          </div>
        ))}
      </div>

      {showAllDaySection && (
        <div className='border-border/70 bg-muted/50 border-b'>
          <div className='grid grid-cols-8'>
            <div className='border-border/70 relative border-r'>
              <span className='text-muted-foreground/70 absolute bottom-0 left-0 h-6 w-16 max-w-full pe-2 text-right text-[10px] sm:pe-4 sm:text-xs'>
                All day
              </span>
            </div>
            {days.map((day, dayIndex) => {
              const dayAllDayEvents = allDayEvents.filter(
                event =>
                  isSameDay(day, event.start) || (day > event.start && day < event.end) || isSameDay(day, event.end)
              )

              return (
                <div
                  key={day.toString()}
                  className='border-border/70 relative border-r p-1 last:border-r-0'
                  data-today={isToday(day) || undefined}
                >
                  {dayAllDayEvents.map(event => {
                    const isFirstDay = isSameDay(day, event.start)
                    const isFirstVisibleDay = dayIndex === 0 && isBefore(event.start, weekStart)
                    const shouldShowTitle = isFirstDay || isFirstVisibleDay

                    return (
                      <EventItem
                        key={`spanning-${event.id}`}
                        onClick={e => handleEventClick(event, e)}
                        event={event}
                        view='month'
                        isFirstDay={isFirstDay}
                        isLastDay={isSameDay(day, event.end)}
                      >
                        <div className={cn('truncate', !shouldShowTitle && 'invisible')} aria-hidden={!shouldShowTitle}>
                          {event.title}
                        </div>
                      </EventItem>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className='grid flex-1 grid-cols-8'>
        <div className='border-border/70 grid auto-cols-fr border-r'>
          {hours.map((hour, index) => (
            <div
              key={hour.toString()}
              className='border-border/70 relative min-h-[var(--week-cells-height)] border-b last:border-b-0'
            >
              {index > 0 && (
                <span className='bg-background text-muted-foreground/70 absolute -top-3 left-0 flex h-6 w-16 max-w-full items-center justify-end pe-2 text-[10px] sm:pe-4 sm:text-xs'>
                  {format(hour, 'h a')}
                </span>
              )}
            </div>
          ))}
        </div>

        {days.map((day, dayIndex) => (
          <div
            key={day.toString()}
            className='border-border/70 relative grid auto-cols-fr border-r last:border-r-0'
            data-today={isToday(day) || undefined}
          >
            {(processedDayEvents[dayIndex] ?? []).map(positionedEvent => (
              <div
                key={positionedEvent.event.id}
                className='absolute z-10 px-0.5'
                style={{
                  top: `${positionedEvent.top}px`,
                  height: `${positionedEvent.height}px`,
                  left: `${positionedEvent.left * 100}%`,
                  width: `${positionedEvent.width * 100}%`,
                  zIndex: positionedEvent.zIndex
                }}
                onClick={e => e.stopPropagation()}
              >
                <div className='h-full w-full'>
                  <EventItem
                    event={positionedEvent.event}
                    view='week'
                    onClick={e => handleEventClick(positionedEvent.event, e)}
                    showTime
                  />
                </div>
              </div>
            ))}

            {currentTimeVisible && isToday(day) && (
              <div
                className='pointer-events-none absolute right-0 left-0 z-20'
                style={{ top: `${currentTimePosition}%` }}
              >
                <div className='relative flex items-center'>
                  <div className='bg-primary absolute -left-1 h-2 w-2 rounded-full'></div>
                  <div className='bg-primary h-[2px] w-full'></div>
                </div>
              </div>
            )}
            {hours.map(hour => {
              const hourValue = getHours(hour)

              return (
                <div
                  key={hour.toString()}
                  className='border-border/70 relative min-h-[var(--week-cells-height)] border-b last:border-b-0'
                >
                  {[0, 1, 2, 3].map(quarter => (
                    <CalendarCell
                      key={`${hour.toString()}-${quarter}`}
                      time={hourValue + quarter * 0.25}
                      className={cn(
                        'absolute h-[calc(var(--week-cells-height)/4)] w-full',
                        quarter === 0 && 'top-0',
                        quarter === 1 && 'top-[calc(var(--week-cells-height)/4)]',
                        quarter === 2 && 'top-[calc(var(--week-cells-height)/4*2)]',
                        quarter === 3 && 'top-[calc(var(--week-cells-height)/4*3)]'
                      )}
                      onClick={() => {
                        const startTime = new Date(day)

                        startTime.setHours(hourValue)
                        startTime.setMinutes(quarter * 15)
                        onEventCreate(startTime)
                      }}
                    />
                  ))}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

// ---- Event calendar ----
export interface EventCalendar01Props {
  events: CalendarEvent[]
  initialView?: CalendarView
  className?: string
  onEventSelect?: (event: CalendarEvent) => void
  /** Shows "New event" and makes empty cells create one. Hidden when absent. */
  onEventCreate?: (startTime: Date) => void
  /** Next to the view menu (filters, for one). */
  toolbar?: React.ReactNode
  /** Controlled date; pair with onCurrentDateChange. */
  currentDate?: Date
  onCurrentDateChange?: (date: Date) => void
  /** Controlled view; pair with onViewChange. */
  view?: CalendarView
  onViewChange?: (view: CalendarView) => void
}

const EventCalendar01 = ({
  events,
  initialView = 'month',
  className,
  onEventSelect = () => {},
  onEventCreate,
  toolbar,
  currentDate: dateProp,
  onCurrentDateChange,
  view: viewProp,
  onViewChange
}: EventCalendar01Props) => {
  const createEvent = onEventCreate ?? (() => {})
  const [ownDate, setOwnDate] = useState(() => new Date())
  const [ownView, setOwnView] = useState<CalendarView>(initialView)
  const currentDate = dateProp ?? ownDate
  const view = viewProp ?? ownView
  const dateRef = useRef(currentDate)
  dateRef.current = currentDate
  const setCurrentDate = (next: Date | ((current: Date) => Date)) => {
    const value = typeof next === 'function' ? next(dateRef.current) : next
    if (dateProp === undefined) setOwnDate(value)
    onCurrentDateChange?.(value)
  }
  const viewChange = useRef(onViewChange)
  viewChange.current = onViewChange
  const controlledView = viewProp !== undefined
  const setView = useCallback(
    (next: CalendarView) => {
      if (!controlledView) setOwnView(next)
      viewChange.current?.(next)
    },
    [controlledView]
  )

  const goToToday = () => setCurrentDate(new Date())

  const goToPrevious = () => {
    setCurrentDate(current => {
      if (view === 'month') return subMonths(current, 1)
      if (view === 'week') return subWeeks(current, 1)

      return addDays(current, -1)
    })
  }

  const goToNext = () => {
    setCurrentDate(current => {
      if (view === 'month') return addMonths(current, 1)
      if (view === 'week') return addWeeks(current, 1)

      return addDays(current, 1)
    })
  }

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Never with a modifier held (Ctrl+K, Ctrl+P and the like), while typing, or inside a menu or dialog.
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest('[role=dialog],[role=menu],[role=listbox],[role=combobox]')))
      ) {
        return
      }

      switch (e.key.toLowerCase()) {
        case 'm':
          setView('month')
          break
        case 'w':
          setView('week')
          break
        case 'd':
          setView('day')
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown)

    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [setView])

  const viewTitle = useMemo(() => {
    if (view === 'month') return format(currentDate, 'MMMM yyyy')

    if (view === 'week') {
      const start = startOfWeek(currentDate, { weekStartsOn: 0 })
      const end = endOfWeek(currentDate, { weekStartsOn: 0 })

      return isSameMonth(start, end)
        ? format(start, 'MMMM yyyy')
        : `${format(start, 'MMM')} - ${format(end, 'MMM yyyy')}`
    }

    return format(currentDate, 'EEE MMMM d, yyyy')
  }, [currentDate, view])

  return (
    <section className={cn('falcon-shadcn flex h-full min-h-0 flex-col text-foreground', className)}>
      <div className='flex min-h-0 flex-1 flex-col'>
        <div className='flex min-h-0 flex-1 flex-col'>
          <div
            className='flex min-h-0 flex-1 flex-col'
            style={
              {
                '--event-height': `${EventHeight}px`,
                '--event-gap': `${EventGap}px`,
                '--week-cells-height': `${WeekCellsHeight}px`
              } as React.CSSProperties
            }
          >
            <div className='flex items-center justify-between gap-1 pb-3'>
              <div className='flex items-center gap-1 max-sm:justify-between sm:gap-4'>
                <div className='flex items-center gap-1'>
                  {onEventCreate ? (
                    <>
                      <Button className='max-sm:hidden md:max-lg:h-8' onClick={() => onEventCreate(addHours(startOfDay(currentDate), DefaultStartHour))}>
                        <PlusIcon
                        />
                        <span>New event</span>
                      </Button>
                      <Button size='icon-sm' className='sm:hidden' aria-label='New event' onClick={() => onEventCreate(addHours(startOfDay(currentDate), DefaultStartHour))}>
                        <PlusIcon
                        />
                      </Button>
                    </>
                  ) : null}
                  <Button variant='outline' className='max-sm:hidden md:max-lg:h-8' onClick={goToToday}>
                    <CalendarClockIcon
                    />
                    <span>Today</span>
                  </Button>
                  <Button variant='outline' size='icon-sm' className='sm:hidden' onClick={goToToday} aria-label='Today'>
                    <CalendarClockIcon
                    />
                  </Button>
                </div>
              </div>
              <div className='flex items-center gap-1'>
                <Button variant='ghost' size='icon-sm' onClick={goToPrevious} aria-label='Previous'>
                  <ChevronLeftIcon
                  />
                </Button>
                <h2 className='text-sm font-semibold sm:text-lg md:text-xl'>{viewTitle}</h2>
                <Button variant='ghost' size='icon-sm' onClick={goToNext} aria-label='Next'>
                  <ChevronRightIcon
                  />
                </Button>
              </div>
              <div className='flex items-center gap-2'>
                {toolbar}
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button variant='outline' className='max-sm:!h-8'>
                        <span>
                          <span className='sm:hidden' aria-hidden='true'>
                            {view.charAt(0).toUpperCase()}
                          </span>
                          <span className='max-sm:sr-only'>{view.charAt(0).toUpperCase() + view.slice(1)}</span>
                        </span>
                        <ChevronDownIcon className='-me-1 opacity-60' />
                      </Button>
                    }
                  />
                  <DropdownMenuContent align='end' className='min-w-32'>
                    <DropdownMenuItem onClick={() => setView('month')}>
                      Month <DropdownMenuShortcut>M</DropdownMenuShortcut>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setView('week')}>
                      Week <DropdownMenuShortcut>W</DropdownMenuShortcut>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setView('day')}>
                      Day <DropdownMenuShortcut>D</DropdownMenuShortcut>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
            <div className='flex min-h-0 flex-1 flex-col overflow-auto'>
              {view === 'month' && (
                <MonthView
                  currentDate={currentDate}
                  events={events}
                  onEventSelect={onEventSelect}
                  onEventCreate={createEvent}
                />
              )}
              {view === 'week' && (
                <WeekView
                  currentDate={currentDate}
                  events={events}
                  onEventSelect={onEventSelect}
                  onEventCreate={createEvent}
                />
              )}
              {view === 'day' && (
                <DayView
                  currentDate={currentDate}
                  events={events}
                  onEventSelect={onEventSelect}
                  onEventCreate={createEvent}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export default EventCalendar01

// The Kanban board. dnd-kit reports what is dragged and where it is dropped; the data change
// itself is useMoveDeal. Works with mouse, touch (press and hold) and keyboard (grip button).
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import { CalendarDays, GripVertical, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { formatDate, formatDay } from '../../lib/format.js'
import { formatMoney } from '../../lib/money.js'
import { DEAL_STAGE, isOverdue, useMoveDeal, usePendingMoves } from './deals.js'

const STAGES = Object.keys(DEAL_STAGE)

// The pointer decides which column is meant. With the keyboard there is no pointer.
const findColumn = (args) => (args.pointerCoordinates ? pointerWithin(args) : closestCenter(args))

// Left and right arrow jump to the neighbouring column (the default moves 25 pixels).
function nextColumn(event, { context }) {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.code]
  if (!step) return undefined
  event.preventDefault()
  const current = STAGES.indexOf(context.over?.id ?? context.active?.data.current?.deal.stage)
  const rect = context.droppableRects.get(STAGES[current + step])
  return rect && { x: rect.left, y: rect.top }
}

const stageOf = (over) => DEAL_STAGE[over.id].label
const titleOf = (active) => active.data.current.deal.title
const accessibility = {
  screenReaderInstructions: {
    draggable: 'Press space to pick up the deal, the left and right arrow keys to choose a stage, space to drop it, escape to cancel.',
  },
  announcements: {
    onDragStart: ({ active }) => `Picked up ${titleOf(active)}.`,
    onDragOver: ({ active, over }) => (over ? `${titleOf(active)} is over ${stageOf(over)}.` : undefined),
    onDragEnd: ({ active, over }) => (over ? `${titleOf(active)} was dropped in ${stageOf(over)}.` : `${titleOf(active)} was not moved.`),
    onDragCancel: ({ active }) => `Cancelled. ${titleOf(active)} was not moved.`,
  },
}

function CardBody({ deal, title, corner }) {
  const overdue = isOverdue(deal)
  const closed = !DEAL_STAGE[deal.stage].open
  const day = closed ? formatDate(deal.closedAt) : formatDay(deal.expectedClosingDate)
  return (
    <>
      <div className="flex items-start justify-between gap-1">
        <p className="min-w-0 text-sm font-medium break-words text-slate-900">{title}</p>
        {corner}
      </div>
      <p className="mt-0.5 truncate text-xs text-slate-500">{deal.customer.name}</p>
      <p className="mt-2 text-sm font-semibold break-words text-slate-900">{formatMoney(deal.amount)}</p>
      {day && (
        <p className={`mt-1 flex items-center gap-1 text-xs ${overdue ? 'font-medium text-red-700' : 'text-slate-500'}`}>
          <CalendarDays aria-hidden="true" className="size-3.5 shrink-0" />
          {closed ? 'Closed ' : overdue ? 'Overdue, ' : ''}
          {day}
        </p>
      )}
      <p className="mt-1 truncate text-xs text-slate-500">
        {deal.assignedMember.user.name}
        {deal.assignedMember.isActive ? '' : ' (deactivated)'}
      </p>
    </>
  )
}

function DealCard({ deal, organizationId, saving }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({
    id: deal.id,
    data: { deal },
    disabled: saving,
  })

  return (
    <li
      ref={setNodeRef}
      {...listeners}
      aria-busy={saving || undefined}
      className={`rounded-lg border border-slate-200 bg-white p-3 shadow-xs select-none ${
        isDragging ? 'opacity-40' : saving ? 'opacity-70' : 'cursor-grab touch-manipulation hover:border-slate-300'
      }`}
    >
      <CardBody
        deal={deal}
        title={
          <Link to={`/app/${organizationId}/deals/${deal.id}`} draggable={false} className="hover:text-indigo-700">
            {deal.title}
          </Link>
        }
        corner={
          saving ? (
            <Loader2 role="img" aria-label="Saving" className="size-4 shrink-0 animate-spin text-slate-400" />
          ) : (
            <button
              ref={setActivatorNodeRef}
              type="button"
              {...attributes}
              aria-label={`Move ${deal.title}`}
              className="-m-1 shrink-0 cursor-grab rounded p-1 text-slate-400 hover:text-slate-600 focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              <GripVertical aria-hidden="true" className="size-4" />
            </button>
          )
        }
      />
    </li>
  )
}

function Column({ column, organizationId, pendingIds }) {
  const { setNodeRef, isOver } = useDroppable({ id: column.stage })
  const { label } = DEAL_STAGE[column.stage]
  const hidden = column.count - column.deals.length

  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={`flex w-64 shrink-0 flex-col rounded-xl border p-2 transition-colors lg:w-auto lg:min-w-41 lg:flex-1 lg:shrink ${
        isOver ? 'border-indigo-400 bg-indigo-50' : 'border-transparent bg-slate-100'
      }`}
    >
      <header className="px-1 pt-1 pb-3">
        <h2 className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-900">
          {label}
          <span className="font-medium text-slate-500">{column.count}</span>
        </h2>
        <p className="mt-0.5 text-sm break-words text-slate-600">{formatMoney(column.totalAmount)}</p>
      </header>
      <ul className="min-h-32 flex-1 space-y-2">
        {column.deals.map((deal) => (
          <DealCard key={deal.id} deal={deal} organizationId={organizationId} saving={pendingIds.includes(deal.id)} />
        ))}
      </ul>
      {hidden > 0 && <p className="px-1 pt-3 text-xs text-slate-500">{hidden} more. Use the search to find them.</p>}
    </section>
  )
}

export function PipelineBoard({ organizationId, columns }) {
  const [dragged, setDragged] = useState(null)
  const pendingIds = usePendingMoves(organizationId)
  const move = useMoveDeal(organizationId, {
    onError: (error, deal) => toast.error(`${deal.title} was moved back to ${DEAL_STAGE[deal.stage].label}. ${error.message}`),
  })
  const sensors = useSensors(
    // A few pixels of movement first, so a click on the title still opens the deal.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Press and hold, so swiping still scrolls the page.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: nextColumn }),
  )

  const onDragEnd = ({ active, over }) => {
    setDragged(null)
    const { deal } = active.data.current
    if (over && over.id !== deal.stage) move.mutate({ deal, stage: over.id })
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={findColumn}
      accessibility={accessibility}
      onDragStart={({ active }) => setDragged(active.data.current.deal)}
      onDragCancel={() => setDragged(null)}
      onDragEnd={onDragEnd}
    >
      <div className="flex gap-3 overflow-x-auto pb-4">
        {columns.map((column) => (
          <Column key={column.stage} column={column} organizationId={organizationId} pendingIds={pendingIds} />
        ))}
      </div>
      {/* The card under the pointer. No drop animation: it would fly back to the old column. */}
      <DragOverlay dropAnimation={null}>
        {dragged && (
          <div className="cursor-grabbing rounded-lg border border-indigo-300 bg-white p-3 shadow-lg">
            <CardBody deal={dragged} title={dragged.title} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}

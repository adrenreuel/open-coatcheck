// Small toast in the style of shadcn's Sonner toast.
import { cn } from '@/lib/utils'

export function Toast({ toast, onAction }) {
  return (
    <div
      role="status"
      data-toast
      className={cn(
        'fixed bottom-6 left-1/2 z-[70] flex -translate-x-1/2 items-center gap-4 rounded-lg border bg-popover px-4 py-3 text-sm font-medium text-popover-foreground shadow-lg transition-all duration-200',
        toast ? 'pointer-events-auto translate-y-0 opacity-100' : 'pointer-events-none translate-y-4 opacity-0'
      )}
    >
      <span>{toast?.msg}</span>
      {toast?.undo && (
        <button data-toast onClick={onAction} className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground">
          Undo
        </button>
      )}
    </div>
  )
}

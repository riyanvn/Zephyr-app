import { useEffect, useId, useRef, useState } from 'react'
import { buttonClass, FieldBox, inputClass, primaryClass } from './fields'

/** Asks for the date of an action before it is saved. It starts at today; Escape or Go back does nothing. */
export default function DateDialog({
  title,
  today,
  onConfirm,
  onClose,
}: {
  title: string
  today: string
  onConfirm: (day: string) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [day, setDay] = useState(today)
  useEffect(() => ref.current?.showModal(), [])

  return (
    <dialog
      ref={ref}
      // Chrome fires `close` a frame late, by which time the next question may already be due.
      // So Escape (`cancel`) and Go back dismiss at once; `close` covers any other way of closing.
      onCancel={onClose}
      onClose={onClose}
      aria-labelledby={titleId}
      className="m-auto w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-oat-border bg-white p-5 text-ink shadow-xl backdrop:bg-black/40"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (day) onConfirm(day)
        }}
        className="space-y-4"
      >
        <h2 id={titleId} className="font-display text-lg font-semibold">
          {title}
        </h2>
        <FieldBox label="Date" hint="Leave it to record today's date, or pick the day it really happened.">
          <input
            type="date"
            required
            max={today}
            value={day}
            onChange={(e) => setDay(e.target.value)}
            className={inputClass}
          />
        </FieldBox>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              ref.current?.close()
              onClose()
            }}
            className={buttonClass}
          >
            Go back
          </button>
          <button type="submit" className={primaryClass}>
            Confirm
          </button>
        </div>
      </form>
    </dialog>
  )
}

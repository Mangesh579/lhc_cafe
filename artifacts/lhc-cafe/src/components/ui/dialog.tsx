import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"

// One popup behaviour for the whole app (CLAUDE.md "UI rules"; docs/ui-audit.md):
// - the panel is never taller or wider than the visible screen (dvh, with a margin), at any zoom;
// - the title bar (DialogHeader) sticks to the top and the button row (DialogFooter) to the bottom; only the middle scrolls;
// - the page behind does not scroll (Radix), Esc closes, a click outside closes unless something was typed: then it asks;
// - the first field gets the cursor (Radix), Enter in a one-line field presses the footer's Save / Add button.

const Dialog = DialogPrimitive.Root

const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = DialogPrimitive.Portal

const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-black/80  data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

// Enter presses the footer's last button only when it plainly saves; never a red button or one that cancels, voids or closes.
const ENTER_SAVES = /^(save|add|create|update|record|apply|send|rename|change)\b/i

function pressSaveOnEnter(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "Enter" || e.defaultPrevented || e.shiftKey || e.nativeEvent.isComposing) return
  const t = e.target
  if (!(t instanceof HTMLInputElement) || ["checkbox", "radio", "button", "submit", "file", "reset"].includes(t.type)) return
  if (t.form) return // a real <form> submits on Enter by itself
  const root = e.currentTarget
  if (root.querySelector("textarea")) return // not a one-line form
  const buttons = root.querySelectorAll<HTMLButtonElement>("[data-dialog-footer] button")
  const save = buttons[buttons.length - 1]
  if (!save || save.disabled || save.className.includes("destructive") || !ENTER_SAVES.test(save.textContent?.trim() ?? "")) return
  e.preventDefault()
  save.click()
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { bodyClassName?: string }
>(({ className, bodyClassName, children, onInput, onKeyDown, onPointerDownOutside, ...props }, ref) => {
  const typed = React.useRef(false)
  const closeRef = React.useRef<HTMLButtonElement>(null)
  const [askDiscard, setAskDiscard] = React.useState(false)
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          "fixed left-[50%] top-[50%] z-50 flex w-[calc(100vw-1rem)] max-w-lg max-h-[calc(100dvh-1rem)] translate-x-[-50%] translate-y-[-50%] flex-col overflow-hidden rounded-lg border bg-background shadow-lg duration-200 sm:w-[calc(100vw-2rem)] sm:max-h-[calc(100dvh-3rem)] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]",
          className
        )}
        onInput={(e) => { typed.current = true; onInput?.(e) }}
        onKeyDown={(e) => { onKeyDown?.(e); pressSaveOnEnter(e) }}
        onPointerDownOutside={(e) => {
          onPointerDownOutside?.(e)
          if (!e.defaultPrevented && typed.current) { e.preventDefault(); setAskDiscard(true) }
        }}
        {...props}
      >
        <div data-dialog-body className={cn("grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain p-6 [&>*]:min-w-0", bodyClassName)}>
          {children}
        </div>
        {askDiscard && (
          <div role="alertdialog" aria-labelledby="discard-typed" className="absolute inset-x-0 bottom-0 z-30 flex flex-wrap items-center justify-end gap-2 border-t bg-background p-4 shadow-[0_-4px_12px_rgba(0,0,0,0.08)]">
            <p id="discard-typed" className="mr-auto text-sm font-medium">Discard what you typed?</p>
            <button type="button" autoFocus onClick={() => setAskDiscard(false)} className="h-10 rounded-md border px-4 text-sm font-medium hover:bg-accent">Keep editing</button>
            <button type="button" onClick={() => closeRef.current?.click()} className="h-10 rounded-md bg-destructive px-4 text-sm font-medium text-destructive-foreground hover:bg-destructive/90">Discard and close</button>
          </div>
        )}
        <DialogPrimitive.Close ref={closeRef} title="Close" className="absolute right-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-md opacity-70 ring-offset-background transition-opacity hover:bg-accent hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none">
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  )
})
DialogContent.displayName = DialogPrimitive.Content.displayName

// Sticks to the top of the scrolling middle; the negative margins undo the body's p-6 so it covers the edge.
const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "sticky -top-6 z-10 -mx-6 -mt-6 flex flex-col space-y-1.5 bg-background px-6 pb-2 pr-14 pt-6 text-left",
      className
    )}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

// Sticks to the bottom, so Save and Cancel are always on screen however long the form is.
const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-dialog-footer
    className={cn(
      "sticky -bottom-6 z-10 -mx-6 -mb-6 flex flex-col-reverse gap-2 border-t bg-background px-6 pb-6 pt-3 sm:flex-row sm:justify-end sm:gap-0 sm:space-x-2",
      className
    )}
    {...props}
  />
)
DialogFooter.displayName = "DialogFooter"

// A heading inside a long form, so it reads as parts instead of one endless column; it spans a grid's full width.
const DialogSection = ({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) => (
  <h3 className={cn("col-span-full mt-2 border-b pb-1 text-sm font-semibold text-foreground first:mt-0", className)} {...props} />
)
DialogSection.displayName = "DialogSection"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      "text-lg font-semibold leading-tight tracking-tight",
      className
    )}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogSection,
  DialogTitle,
  DialogDescription,
}

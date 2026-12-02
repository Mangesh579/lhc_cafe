"use client"

import * as React from "react"
import * as LabelPrimitive from "@radix-ui/react-label"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const labelVariants = cva(
  "text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
)

const CONTROLS = "input:not([type=hidden]),select,textarea,button[role=combobox]"

// QA 2026-12-02: about 150 labels in the app were written without htmlFor, so tapping a label did nothing and a screen reader
// could not name the field. A label without htmlFor now links itself to the first field after it in the same box, when that
// field has no label or aria-label of its own (a label with htmlFor is left alone).
const Label = React.forwardRef<
  React.ElementRef<typeof LabelPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root> &
    VariantProps<typeof labelVariants>
>(({ className, htmlFor, ...props }, ref) => {
  const own = React.useRef<HTMLLabelElement | null>(null)
  const autoId = React.useId()
  const [linked, setLinked] = React.useState<string | undefined>(undefined)
  React.useEffect(() => {
    if (htmlFor || !own.current?.parentElement) return
    const label = own.current
    const field = [...label.parentElement!.querySelectorAll<HTMLElement>(CONTROLS)]
      .find(el => label.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
    if (!field || field.getAttribute("aria-label") || ((field as HTMLInputElement).labels?.length ?? 0) > 0) return
    if (!field.id) field.id = `f${autoId.replace(/:/g, "")}`
    setLinked(field.id)
  }, [htmlFor, autoId])
  return (
    <LabelPrimitive.Root
      ref={(el) => { own.current = el; if (typeof ref === "function") ref(el); else if (ref) ref.current = el }}
      htmlFor={htmlFor ?? linked}
      className={cn(labelVariants(), className)}
      {...props}
    />
  )
})
Label.displayName = LabelPrimitive.Root.displayName

export { Label }

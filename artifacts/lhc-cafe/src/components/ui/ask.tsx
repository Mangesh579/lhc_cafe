import * as React from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

// The app's own confirm and prompt boxes (UI pass 2), in place of the browser's window.confirm and window.prompt, whose
// buttons only say OK and Cancel. They answer like the browser's: askConfirm -> true / false; askText -> the typed text
// (trimmed) or null when cancelled, so a call site keeps what it does and only gains words. <AskHost /> is mounted once
// in App.tsx.
//   if (!(await askConfirm({ title: "Check out Ram?", body: "The room becomes Dirty.", confirm: "Check out" }))) return;
//   const why = await askText({ title: "Void this payment", label: "Reason", confirm: "Void payment", danger: true });

type Common = {
  title: string
  body?: React.ReactNode
  confirm: string            // the button, named for the action ("Void this payment"), never "OK" or "Yes"
  cancel?: string            // default "Cancel"
  danger?: boolean           // a red button, and the words "This cannot be undone." when undoable is false
  undoable?: boolean
}
type TextOpts = Common & { label: string; hint?: string; placeholder?: string; initial?: string; optional?: boolean; long?: boolean }
type Request = { kind: "confirm"; opts: Common; done: (v: boolean) => void } | { kind: "text"; opts: TextOpts; done: (v: string | null) => void }

let show: ((r: Request) => void) | null = null
const queue: Request[] = []
const send = (r: Request) => { if (show) show(r); else queue.push(r) }

export function askConfirm(opts: Common): Promise<boolean> {
  return new Promise(done => send({ kind: "confirm", opts, done }))
}
export function askText(opts: TextOpts): Promise<string | null> {
  return new Promise(done => send({ kind: "text", opts, done }))
}

// A reprint by someone who may reprint without approval: the reason asked the same way everywhere. The bill prints as a Copy of Original, as before.
export const askReprint = (what: string) =>
  askText({ title: `Reprint ${what}?`, body: "It prints marked as a Copy of Original, and the reprint is logged.", label: "Reason for the reprint", placeholder: "e.g. the guest lost the first copy", confirm: "Reprint" })

// The server asked for a reason (an override): its message, a reason box, and the action again.
export const askReason = (message: string, confirm: string) =>
  askText({ title: "A reason is needed", body: message, label: "Reason", confirm })

export function AskHost() {
  const [req, setReq] = React.useState<Request | null>(null)
  const [text, setText] = React.useState("")
  React.useEffect(() => {
    show = (r) => { setText(r.kind === "text" ? r.opts.initial ?? "" : ""); setReq(r) }
    const first = queue.shift(); if (first) show(first)
    return () => { show = null }
  }, [])
  const finish = (ok: boolean) => {
    if (!req) return
    if (req.kind === "confirm") req.done(ok)
    else req.done(ok ? text.trim() : null)
    setReq(null)
    const next = queue.shift(); if (next) setTimeout(() => show?.(next), 0)
  }
  if (!req) return null
  const o = req.opts
  const needsText = req.kind === "text" && !req.opts.optional && !text.trim()
  return (
    <Dialog open onOpenChange={(open) => { if (!open) finish(false) }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{o.title}</DialogTitle>
          {(o.body || (o.danger && o.undoable === false)) && (
            <DialogDescription asChild>
              <div className="space-y-1 whitespace-pre-line text-sm text-muted-foreground">
                {o.body}
                {o.danger && o.undoable === false && <p className="font-medium text-foreground">This cannot be undone.</p>}
              </div>
            </DialogDescription>
          )}
        </DialogHeader>
        {req.kind === "text" && (
          <form className="space-y-1" onSubmit={(e) => { e.preventDefault(); if (!needsText) finish(true) }}>
            <Label htmlFor="ask-text">{req.opts.label}{req.opts.optional ? <span className="font-normal text-muted-foreground"> (optional)</span> : null}</Label>
            {req.opts.long
              ? <Textarea id="ask-text" value={text} onChange={(e) => setText(e.target.value)} placeholder={req.opts.placeholder} className="min-h-20" />
              : <Input id="ask-text" value={text} onChange={(e) => setText(e.target.value)} placeholder={req.opts.placeholder} autoComplete="off" />}
            {req.opts.hint && <p className="text-xs text-muted-foreground">{req.opts.hint}</p>}
          </form>
        )}
        <DialogFooter className="items-center">
          {needsText && <p className="text-sm text-muted-foreground sm:mr-auto">{req.kind === "text" && !req.opts.label.endsWith("?") ? `Type the ${req.opts.label.toLowerCase()} first.` : "Type your answer first."}</p>}
          <Button variant="outline" onClick={() => finish(false)}>{o.cancel ?? "Cancel"}</Button>
          <Button variant={o.danger ? "destructive" : "default"} disabled={needsText} onClick={() => finish(true)}>{o.confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

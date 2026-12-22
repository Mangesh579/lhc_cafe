// The small "?" next to a page or tab title: opens that page's Help topic (lib/help.ts)
import { Link } from "wouter";
import { HelpCircle } from "lucide-react";
import { HELP_FOR, HELP_TOPICS, helpHref } from "@/lib/help";

export function HelpLink({ page, className = "" }: { page: string; className?: string }) {
  const slug = HELP_FOR[page];
  const topic = HELP_TOPICS.find(t => t.slug === slug);
  if (!topic) return null;
  return (
    <Link href={helpHref(topic.slug)} aria-label={`Help: ${topic.title}`} title={`Help: ${topic.title}`}
      className={`inline-flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring print:hidden ${className}`}>
      <HelpCircle className="h-4 w-4" aria-hidden="true" />
    </Link>
  );
}

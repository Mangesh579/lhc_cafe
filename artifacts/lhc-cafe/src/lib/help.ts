// In-app Help (Build 3 Part B, procedure 6 ढ): the user manual is the Markdown files in docs/help/, one per topic, in the
// order of docs/help/topics.json. They are bundled at build time, so Help works whatever the API's state. Since help-guides
// they are the Help page's "Technical documents" (the task guides come first); the titles and "?" links are in
// lib/helpTopics.ts. api-server's helpTopics.test.ts checks every file is listed, loads and is not empty, and that HELP_FOR
// names real topics.
import { TOPIC_TITLES } from "@/lib/helpTopics";
export { HELP_FOR, helpHref } from "@/lib/helpTopics";

const files = import.meta.glob("../../../../docs/help/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

export type HelpTopic = { slug: string; title: string; body: string };
export const HELP_TOPICS: HelpTopic[] = TOPIC_TITLES.map(t => {
  const key = Object.keys(files).find(k => k.endsWith(`/${t.slug}.md`));
  return { ...t, body: key ? files[key] : "" };
});

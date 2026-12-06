// Attendance punches (app scan 2026-12-06): a punch must change the person's state, so a double tap cannot save two "in"
// punches and break the day's in/out pairs. Days are Nepal days (YYYY-MM-DD).
export function punchProblem(type: "in" | "out", last: { punchType: "in" | "out"; day: string } | null, today: string): string | null {
  if (type === "in") {
    // an "in" left open on an earlier day (forgot to punch out) does not block today's "in"
    if (last?.punchType === "in" && last.day === today) return "You are already punched in.";
    return null;
  }
  if (!last || last.punchType !== "in") return "You are not punched in.";
  return null;
}

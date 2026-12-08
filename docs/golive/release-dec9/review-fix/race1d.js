// Two people post the same LHC day at the same moment, on real PostgreSQL: the answers of each pair.
const L = require("./lib");
(async () => {
  await L.start("2027-05-21T03:00:00Z"); await L.logins();
  for (const d of ["2027-05-16", "2027-05-17", "2027-05-18", "2027-05-19"]) {
    const rs = await Promise.all([L.call("AC", "POST", `/gl/days/${d}/post`, { note: "race a" }), L.call("A", "POST", `/gl/days/${d}/post`, { note: "race b" })]);
    console.log(`${process.env.TAG} ${d}: ${rs.map(r => `${r.s}${r.s >= 400 ? ` "${String(r.b?.error ?? r.b).slice(0, 70)}"` : ""}`).join(" | ")}`);
  }
  const [n] = (await L.call("AC", "GET", "/gl/days")).b.days.filter(x => x.day === "2027-05-16");
  console.log(`${process.env.TAG} 2027-05-16 now: ${n?.status}`);
  L.stop();
})().catch(e => { console.error(e); L.stop(); });

// A stand-in for Resend's API on 127.0.0.1:4010: records every email the API sends (nothing leaves the machine)
const http = require("http"); const fs = require("fs");
const FILE = __dirname + `/out/emails-${process.env.DB}.jsonl`;
module.exports = function startCapture() {
  const srv = http.createServer((req, res) => { let b = ""; req.on("data", c => (b += c)); req.on("end", () => {
    fs.appendFileSync(FILE, JSON.stringify({ at: new Date().toISOString(), method: req.method, url: req.url, body: (() => { try { return JSON.parse(b); } catch { return b; } })() }) + "\n");
    res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "captured-" + Date.now() }));
  }); });
  return new Promise(r => srv.listen(Number(process.env.CAPTURE_PORT || 4010), "127.0.0.1", () => r(srv)));
};

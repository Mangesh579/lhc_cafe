import app from "./app";
import { logger } from "./lib/logger";
import { startFxJob } from "./lib/fx";
import { startIcalJob } from "./lib/icalSync";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  startFxJob(); // step 10 H1: the NRB USD rate, refilled at start-up and retried hourly until today's is stored
  startIcalJob(); // step 10 H4: the platforms' calendars, every 15 minutes per feed (ICAL_JOB=off stops it)
});

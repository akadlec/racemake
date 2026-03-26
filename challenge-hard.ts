import { Hono } from "hono";

interface TelemetryFrame {
  ts: number;
  lap: number;
  pos: number; // 0.0 - 1.0
  spd: number;
  thr: number;
  brk: number;
  str: number;
  gear: number;
  rpm: number;
  tyres: { fl: number; fr: number; rl: number; rr: number };
}

// in-memory store, wiped on each ingest
let frames: TelemetryFrame[] = [];

// Spa sector boundaries (normalised track pos)
const SECTOR_SPLITS = [0.333, 0.667];

function sector(pos: number) {
  if (pos < SECTOR_SPLITS[0]) return 1;
  if (pos < SECTOR_SPLITS[1]) return 2;
  return 3;
}

function avg(arr: number[]) {
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function stddev(arr: number[]) {
  const m = avg(arr);
  return Math.sqrt(avg(arr.map((x) => (x - m) ** 2)));
}

function r(n: number, dp = 3) {
  return Math.round(n * 10 ** dp) / 10 ** dp;
}

// filter out stationary frames (pit stop / car parked)
function isParked(f: TelemetryFrame, prev?: TelemetryFrame) {
  if (f.spd >= 5) return false;
  return !prev || Math.abs(f.pos - prev.pos) < 0.001;
}

function getLapFrames() {
  const byLap = new Map<number, TelemetryFrame[]>();
  const lastSeen = new Map<number, TelemetryFrame>();

  for (const f of frames) {
    const prev = lastSeen.get(f.lap);
    if (!isParked(f, prev)) {
      if (!byLap.has(f.lap)) byLap.set(f.lap, []);
      byLap.get(f.lap)!.push(f);
    }
    lastSeen.set(f.lap, f);
  }

  // drop out-lap
  byLap.delete(0);

  // drop the last lap if it never crossed the line
  const maxLap = Math.max(...byLap.keys());
  const lastLapFrames = byLap.get(maxLap) ?? [];
  if (Math.max(...lastLapFrames.map((f) => f.pos)) < 0.99) {
    byLap.delete(maxLap);
  }

  return byLap;
}

function summariseLap(lapNumber: number, lf: TelemetryFrame[]) {
  const lapTime = r(lf[lf.length - 1].ts - lf[0].ts);

  const s1 = lf.filter((f) => sector(f.pos) === 1);
  const s2 = lf.filter((f) => sector(f.pos) === 2);
  const s3 = lf.filter((f) => sector(f.pos) === 3);

  const sectorTime = (sf: TelemetryFrame[]) =>
    sf.length >= 2 ? r(sf[sf.length - 1].ts - sf[0].ts) : 0;

  const speeds = lf.map((f) => f.spd);

  return {
    lapNumber,
    lapTime,
    sectors: [
      { sector: 1, time: sectorTime(s1) },
      { sector: 2, time: sectorTime(s2) },
      { sector: 3, time: sectorTime(s3) },
    ],
    avgSpeed: r(avg(speeds), 1),
    maxSpeed: Math.max(...speeds),
  };
}

function diagnose(sectorFrames: TelemetryFrame[]): string {
  const maxTyre = (f: TelemetryFrame) =>
    Math.max(f.tyres.fl, f.tyres.fr, f.tyres.rl, f.tyres.rr);

  if (sectorFrames.some((f) => maxTyre(f) > 110)) return "tyre_overheat";
  if (sectorFrames.some((f) => f.brk > 0.8 && f.spd > 200)) return "heavy_braking";
  if (avg(sectorFrames.map((f) => f.thr)) < 0.6) return "low_throttle";
  if (stddev(sectorFrames.map((f) => f.spd)) > 40) return "inconsistency";
  return "inconsistency";
}

function coachingLine(issue: string, s: number) {
  switch (issue) {
    case "tyre_overheat":
      return `Sector ${s} — tyres are gone. You're overheating the fronts and losing grip mid-corner. Smooth inputs on entry, stop fighting the car on exit.`;
    case "heavy_braking":
      return `Sector ${s} — you're arriving too hot. That late braking isn't buying you anything. Get it done earlier, trail it in, carry more speed through.`;
    case "low_throttle":
      return `Sector ${s} is where you're leaving time. Throttle's too flat on exit — you need to be back on it by the apex. Commit and drive it out.`;
    default:
      return `Sector ${s} — pace is all over the place. Pick a line and stick to it. Consistency beats heroics every time.`;
  }
}

const app = new Hono();

app.post("/ingest", async (c) => {
  const body = await c.req.json();
  if (!Array.isArray(body)) return c.json({ error: "expected array" }, 400);

  frames = body as TelemetryFrame[];

  const laps = new Set(frames.map((f) => f.lap)).size;
  return c.json({ laps, frames: frames.length });
});

app.get("/laps", (c) => {
  if (!frames.length) return c.json({ error: "no data" }, 400);

  const byLap = getLapFrames();
  const summaries = [...byLap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([lap, lf]) => summariseLap(lap, lf));

  return c.json(summaries);
});

app.get("/analysis", (c) => {
  if (!frames.length) return c.json({ error: "no data" }, 400);

  const byLap = getLapFrames();
  if (byLap.size < 2) return c.json({ error: "need at least 2 complete laps" }, 400);

  const summaries = [...byLap.entries()].map(([lap, lf]) => summariseLap(lap, lf));

  const best = summaries.reduce((a, b) => (a.lapTime < b.lapTime ? a : b));
  const worst = summaries.reduce((a, b) => (a.lapTime > b.lapTime ? a : b));

  // which sector cost the most time vs the best lap?
  const bestSectors = best.sectors;
  const worstSectors = worst.sectors;
  const problemSector = worstSectors
    .map((s, i) => ({ s: s.sector, diff: s.time - bestSectors[i].time }))
    .reduce((a, b) => (a.diff > b.diff ? a : b)).s;

  const problematicFrames = byLap.get(worst.lapNumber)!.filter(
    (f) => sector(f.pos) === problemSector
  );
  const issue = diagnose(problematicFrames);

  return c.json({
    bestLap: { lapNumber: best.lapNumber, lapTime: best.lapTime },
    worstLap: { lapNumber: worst.lapNumber, lapTime: worst.lapTime, delta: r(worst.lapTime - best.lapTime) },
    problemSector,
    issue,
    coachingMessage: coachingLine(issue, problemSector),
  });
});

Bun.serve({ fetch: app.fetch, port: 3003 });
console.log("PitGPT running on http://localhost:3003");

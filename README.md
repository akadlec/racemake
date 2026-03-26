🏁 **RACEMAKE PRODUCT ENGINEER CHALLENGE — HARD**
=================================================

## Context
PitGPT is an AI race engineer. Our recorder samples simulator telemetry at 10 Hz and sends it to a provider API, which converts frames into lap analysis and coaching insights. This stint is at Spa-Francorchamps (Porsche 963 LMdh, dry, 24 °C).

Telemetry frames live in `telemetry.json` and include:
- `ts` (seconds), `lap`, `pos` (track position 0–1)
- `spd` (km/h), `thr` (0–1), `brk` (0–1), `str` (–1 to 1)
- `gear`, `rpm`
- `tyres` temps `{ fl, fr, rl, rr }`

## Your Task
Build a Bun/Hono API that ingests this telemetry and returns analysis.

### Endpoints
1) **POST `/ingest`**  
   - Accept the raw telemetry array from `telemetry.json`.  
   - Store it in memory.  
   - Respond with `{ laps: number, frames: number }`.

2) **GET `/laps`**  
   - Return one entry per completed lap:  
     `{ lapNumber, lapTime, sectors: [{ sector, time }], avgSpeed, maxSpeed }`.  
   - Sector boundaries (Spa): S1→S2 at ~0.333, S2→S3 at ~0.667.

3) **GET `/analysis`**  
   - Compare each lap to the best lap in the stint.  
   - Identify the worst sector of the worst lap and classify the issue:  
     - `heavy_braking` — brake > 0.8 while speed > 200  
     - `low_throttle` — average throttle in sector < 0.6  
     - `tyre_overheat` — any tyre temp > 110  
     - `inconsistency` — speed standard deviation > 40  
   - Respond with:  
     ```
     {
       bestLap: { lapNumber, lapTime },
       worstLap: { lapNumber, lapTime, delta },
       problemSector: number,
       issue: string,
       coachingMessage: string // PitGPT voice
     }
     ```

### Edge Cases
- Out-lap (lap 0 starts mid-track) — exclude.  
- Final lap may be incomplete (no return to ~0.0) — exclude.  
- Stationary/pit frames (speed < 5 and track position unchanged) — skip.

### Coaching Voice
Use PitGPT radio style: short, direct sentences.  
Example: “Sector 2 is killing your lap — fronts are overheating. Smooth exit throttle.”

## How to Run
```bash
bun install hono
bun run challenge-hard.ts
```

## Quick Test
```bash
curl -X POST http://localhost:3000/ingest \
  -H "Content-Type: application/json" \
  -d @telemetry.json

curl http://localhost:3000/laps
curl http://localhost:3000/analysis
```

## What We’re Looking For
- Working API from raw telemetry.  
- Correct handling of out-lap, incomplete lap, and stationary frames.  
- Production-style structure.  
- Analysis that matches the telemetry and issue rules above.

## Submit
Email code + example curl output to `weare@racemake.com`.  
Subject: `RACEMAKE – Engineer – [Your Name]`.

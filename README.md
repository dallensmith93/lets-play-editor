# Let’s Play Editor

A local-first gaming video editor with **Episode editor** and **Create Shorts** workspaces. Next.js/TypeScript provides the interface; FastAPI, SQLite, a persistent background queue, and FFmpeg do the actual work. Source footage is never overwritten. Exports are real, downloadable H.264/AAC MP4s. Nothing publishes to social accounts.

## Start on Windows

Requirements: Python 3.11–3.13, Node.js 22+, and FFmpeg with ffprobe. Run these commands from this repository:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
powershell -NoProfile -ExecutionPolicy Bypass -File tools/install-ffmpeg.ps1
Copy-Item .env.example .env
Set-Location frontend
npm ci
Set-Location ..
powershell -NoProfile -ExecutionPolicy Bypass -File tools/start.ps1
```

Open **http://127.0.0.1:3000**. The launcher starts hidden local processes, writes logs to `data/`, and checks readiness. To stop processes created by the launcher:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/stop.ps1
```

Alternatively, run two terminals from the repository root:

```powershell
# Terminal 1: one backend process, including its background worker
.\.venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

```powershell
# Terminal 2
Set-Location frontend
npm run dev
```

On macOS/Linux use `.venv/bin/python`, install `ffmpeg` and `ffprobe` with your package manager, and run the same Python/Next commands. `FFMPEG_PATH` and `FFPROBE_PATH` can point to existing installations. The Windows installer downloads an essentials build from Gyan; binaries are ignored by Git. The app also recognizes `imageio-ffmpeg`, but **ffprobe is required separately**.

## The Shorts pipeline

1. **Import footage.** MP4, MOV, and MKV are accepted. Uploads use 4 MiB chunks, commit offsets to disk, and resume when you reselect the same file after interruption. Files are not read entirely into browser or backend memory. Media metadata includes individual audio tracks.
2. **Transcribe or import a transcript.** Expand *Original footage & transcript tools*. Choose the commentary track and run local transcription, or import timestamped JSON. Generate a lightweight H.264 proxy if the original container/codec does not play in the browser.
3. **Find moments.** Choose raw footage, an edited episode, or manual selection. With a configured provider, *Suggest moments* uses cached transcripts and audio-activity evidence. Frame sharing is off by default. Job results are reviewable; click *Load suggestions* to add them. Manual creation works without AI.
4. **Choose layout.** Fill/crop, full gameplay over a blurred background, facecam above gameplay, or a freely arranged split. Gameplay and facecam fit without stretching. In split mode drag regions and resize using their lower-right handles. Choose an embedded facecam region directly on the source or upload a separate recording. Positive offset means `facecam time = source time + offset`; coverage is validated.
5. **Edit.** Details provides source trims, surrounding-footage restoration, split at playhead, optional truthful text hooks, volume, audio-track selection, and manual zoom. Captions offers clean, boxed, and active-word styles, font/color/size/position, common profanity masking, and correction of source segment/word timestamps. Crop keyframes interpolate across the Short’s timeline.
6. **Preview.** Timeline playback traverses the selected original source intervals. *Preview complete Short* renders a complete 360 × 640 MP4 using the same framing, caption, audio, and cut pipeline as export. This is the authoritative preview; live browser playback is an editing aid.
7. **Export.** Export one Short, or approve several and use *Export approved*. Each export includes `video.mp4`, `captions.srt`, `edit-plan.json`, and `metadata.json` with your editable title/description/hook. Downloads appear beneath the editor. Exports are tracked across projects referencing the same library media; overlapping moments trigger a warning.

Save project commits every edit to SQLite. Undo/redo operates within the current browser session; saved projects persist across restarts. Changing a Short’s start/end bounds intentionally switches it to a continuous source selection, restoring any intervening episode cuts. Shorts created from an edited episode initially preserve its kept source intervals, even when the selected moment crosses cuts.

## Optional local transcription

```powershell
.\.venv\Scripts\python.exe -m pip install faster-whisper
```

Set `WHISPER_MODEL=base` and `WHISPER_DEVICE=cpu` in `.env`, then restart the backend. The first transcription downloads model weights; subsequent speech processing stays local. Word timestamps and punctuation come from actual model output and can need correction. Select a microphone track when available. Transcripts are cached by media ID and audio-track number; subsequent edits do not retranscribe. The default source transcript uses track 0. Generating proposals on another track uses that track’s cached transcript.

Imported transcript JSON uses **original source seconds**:

```json
{
  "segments": [
    {
      "start": 12.0,
      "end": 14.5,
      "text": "That was close!",
      "words": [
        {"start": 12.0, "end": 12.3, "text": "That"},
        {"start": 12.4, "end": 12.7, "text": "was"},
        {"start": 12.8, "end": 14.0, "text": "close!"}
      ]
    }
  ]
}
```

A segment-only transcript is supported, but active-word highlighting requires word timestamps. Editing an entire sentence clears existing word timing; editing individual words retains timing. Existing Shorts can explicitly reuse the cached source transcript in the Captions tab.

## Optional AI analysis and framing

Copy `.env.example` to `.env`, then configure an OpenAI-compatible **chat completions** provider:

```dotenv
AI_BASE_URL=https://api.openai.com/v1
AI_API_KEY=your-key
AI_MODEL=your-supported-model
AI_SEND_FRAMES=false
```

Restart the backend after changes. A local compatible server can use `AI_BASE_URL=http://127.0.0.1:1234/v1`; a key is optional for localhost. The configured model must support JSON-object responses. For visual analysis, use a vision-capable model and explicitly set `AI_SEND_FRAMES=true`.

Starting AI analysis sends timestamped transcript excerpts, edit settings, and audio-activity markers to this endpoint. With frame sharing enabled, up to eight 640px JPEG samples are added to full-source analysis. AI framing sends at most six sampled JPEGs from the selected Short, and returns reviewable crop keyframes, caption position, confidence, and warnings. No full recording or audio is sent to the analysis provider. Analysis works in 15-minute windows and does not claim exhaustive gameplay understanding.

Suggestions are untrusted structured data. All intervals, bounds, confidence values, region coordinates, and crop keyframes are validated. Provider text never becomes a shell command; FFmpeg is invoked with argument arrays. Source analysis is separate from deterministic rendering. The app never silently substitutes silence removal for AI editing. Missing transcription/provider capabilities produce explicit errors and manual editing remains available.

## Full-episode workspace

Choose the episode goal, target runtime, style, intensity, and preservation settings. Generate a timestamped AI removal plan from the cached commentary and available evidence. Review reasons, confidence, and time saved; adjust boundaries, restore a cut, or mark it always kept. Restored/locked decisions are protected when requesting revisions. Add manual cuts without AI. Use timeline playback or a rendered preview, then export a source-resolution MP4, remapped SRT, JSON plan, and removed-section notes. The source frame rate is retained where practical.

The first version focuses on reviewable cut plans. Automatic episode opening montages, narrative voiceover suggestions, semantic chapter/title generation for full episodes, and selective game/microphone mixing are not implemented. Episode export metadata contains your project name, goal, removal summary, and an initial chapter. Individual source audio tracks can be selected for Shorts; episode export currently uses the first audio track. No tracks are automatically mixed.

## Persistence and job recovery

`data/editor.sqlite` stores projects, uploads, transcripts, analysis evidence, jobs, and export history. `data/media/` contains originals and optional proxies. `data/exports/` contains separate render jobs, including editable snapshots. Ignore this directory in source control and back it up separately if desired.

One backend worker serializes long tasks, reports FFmpeg media-time progress and transcription position, and supports cancellation and retry. AI calls show window-based progress; they do not fabricate a token-level percentage. On restart, interrupted running jobs return to the queue and rerender from their saved snapshots in unique attempt folders, so an abandoned FFmpeg process cannot overwrite a retry. Finished artifacts are published only after verification. Analysis completion never overwrites concurrent project edits: applying a stale result returns a conflict. Canceling FFmpeg jobs kills the subprocess; in-progress model loading/inference and provider calls may finish their current operation before cancellation is observed.

Bind both servers to localhost. Requests from third-party origins or unexpected hostnames are rejected. This is a single-user desktop service, not an authenticated multi-user internet deployment. Disk use can be substantial: rendering retains the original, a source-resolution intermediate for each selected interval, and the final file. Preview/export intermediates are removed after successful rendering; failed/cancelled job files remain for inspection. No automatic source cleanup occurs.

## Verification

```powershell
.\.venv\Scripts\python.exe -m pytest tests -q
Set-Location frontend
npm run typecheck
npm run build
# With backend + frontend running; uses installed Chrome on Windows:
npx playwright test
```

The integration suite creates synthetic 30fps footage with two audio tracks and renders real files. It checks resumable upload conflicts, timestamp validation, cut restoration, episode-to-source mapping, subtitle remapping, all four vertical layouts, output dimensions/duration, audio/video start and end alignment, downloads, duplicate warnings, batch cancellation/retry, restart recovery, unavailable-provider errors, and validation of simulated provider responses. Browser verification uploads footage, imports a real timestamped fixture, creates and frames a Short, corrects details, renders a preview, downloads MP4, reloads saved edits, and checks mobile overflow. Test data is isolated from the user library; browser fixtures live in ignored `data/browser-test/`.

AI result quality requires your own footage and configured models; it cannot be established by synthetic media or simulated provider responses. Hour-long recording performance and GPU transcription have not been benchmarked. Cropping warnings estimate lost frame width, and sampled AI frame inspection can miss important action between samples. Review the complete rendered Short before export. Safe-area guides are generic and may differ by platform.

Processing implementation references: [FFmpeg filters](https://www.ffmpeg.org/ffmpeg-filters.html), [FFmpeg command reference](https://ffmpeg.org/ffmpeg.html), [FastAPI](https://fastapi.tiangolo.com/), and [faster-whisper](https://github.com/SYSTRAN/faster-whisper).

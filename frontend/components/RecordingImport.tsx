"use client";

import { useEffect, useRef, useState } from "react";

const local = "http://127.0.0.1:3000";
const hosted = "https://letsplayeditor.netlify.app";
const setup =
  "https://github.com/dallensmith93/lets-play-editor#start-on-windows";

export type EpisodeCut = { start: number; end: number };
type Draft = Record<string, EpisodeCut[]>;
const fileKey = (f: File) => JSON.stringify([f.name, f.size, f.lastModified]);
export function HostedImport() {
  const [recordings, setRecordings] = useState<File[]>([]);
  const [selected, setSelected] = useState<File | null>(null);
  const recording =
    selected && recordings.includes(selected) ? selected : recordings[0];
  const [duration, setDuration] = useState(0);
  const [bounds, setBounds] = useState({ start: 0, end: 0 });
  const [draft, setDraft] = useState<Draft>({});
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<{ files: File[]; cuts: EpisodeCut[][] } | null>(null);
  useEffect(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("episode-cut-draft") || "{}",
      );
      if (saved && typeof saved === "object") setDraft(saved);
    } catch {}
  }, []);
  const cuts = recording ? draft[fileKey(recording)] || [] : [];
  function saveCuts(next: EpisodeCut[]) {
    if (!recording) return;
    const updated = { ...draft, [fileKey(recording)]: next };
    setDraft(updated);
    try {
      localStorage.setItem("episode-cut-draft", JSON.stringify(updated));
      setMessage("Cuts saved in this browser.");
    } catch {
      setMessage(
        "Browser storage is unavailable. Keep this tab open until you transfer the edit.",
      );
    }
  }
  function addCut() {
    if (
      !Number.isFinite(bounds.start) ||
      !Number.isFinite(bounds.end) ||
      bounds.start < 0 ||
      bounds.end > duration ||
      bounds.end <= bounds.start ||
      cuts.some((c) => bounds.start < c.end && bounds.end > c.start)
    ) {
      setMessage("Choose a non-overlapping range within the recording.");
      return;
    }
    const next = [...cuts, bounds].sort((a, b) => a.start - b.start);
    if (next.reduce((n, c) => n + c.end - c.start, 0) >= duration) {
      setMessage("Keep at least part of this recording.");
      return;
    }
    saveCuts(next);
  }
  const [preview, setPreview] = useState("");
  const [message, setMessage] = useState("");
  const child = useRef<Window | null>(null);
  const timeout = useRef(0);

  useEffect(() => {
    if (!recording) return;
    const url = URL.createObjectURL(recording);
    setPreview(url);
    setDuration(0);
    setBounds({ start: 0, end: 0 });
    return () => URL.revokeObjectURL(url);
  }, [recording]);
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== local || event.source !== child.current) return;
      if (event.data === "studio-ready" && session.current) {
        child.current?.postMessage(
          {
            type: "studio-recording",
            recording: session.current.files[0],
            recordings: session.current.files,
            cuts: session.current.cuts,
          },
          local,
        );
      } else if (event.data === "studio-received") {
        clearTimeout(timeout.current);
        setMessage(
          "Your recording is ready in the editor tab. Choose Import recording there.",
        );
      }
    }
    window.addEventListener("message", receive);
    return () => {
      clearTimeout(timeout.current);
      window.removeEventListener("message", receive);
    };
  }, []);

  function openEditor() {
    clearTimeout(timeout.current);
    session.current = {
      files: [...recordings],
      cuts: recordings.map((f) => draft[fileKey(f)] || []),
    };
    child.current = window.open(local + "/?import=recording", "_blank");
    setMessage(
      child.current
        ? "Connecting to the editor on your computer…"
        : "Allow the editor tab to open, then try again.",
    );
    if (child.current)
      timeout.current = window.setTimeout(() => {
        setMessage(
          "The local editor did not respond. Start it using the setup instructions below, then choose Open in editor again.",
        );
      }, 8000);
  }

  return (
    <main style={{ maxWidth: 760, margin: "8vh auto", padding: "0 24px" }}>
      <h1>Episode editor</h1>
      <p>
        Import recordings, arrange them, and mark sections to cut. Open the
        episode in your local studio to render the MP4.
      </p>
      <label className="button primary" style={{ cursor: "pointer" }}>
        Import footage
        <input
          aria-label="Import footage"
          type="file"
          multiple
          accept=".mp4,.mov,.mkv"
          onChange={(event) => {
            const selected = Array.from(event.target.files || []);
            if (selected.length) {
              setRecordings(selected);
              setSelected(selected[0]);
              setMessage("");
            }
          }}
        />
      </label>
      {recording && (
        <section>
          <h2>{recording.name}</h2>
          <label>
            Preview recording
            <select
              value={recordings.indexOf(recording)}
              onChange={(e) => setSelected(recordings[Number(e.target.value)])}
            >
              {recordings.map((f, i) => (
                <option key={i} value={i}>
                  {i + 1}. {f.name}
                </option>
              ))}
            </select>
          </label>
          <RecordingOrder files={recordings} change={setRecordings} />
          <video
            key={preview}
            src={preview || undefined}
            ref={video}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              setDuration(Number.isFinite(d) ? d : 0);
            }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.paused) return;
              const cut = cuts.find(
                (c) => v.currentTime >= c.start && v.currentTime < c.end,
              );
              if (cut) v.currentTime = cut.end;
            }}
            controls
            style={{ width: "100%", maxHeight: "45vh" }}
            onError={() =>
              setMessage(
                "This browser cannot preview this format. Open it in the editor to generate a compatible preview.",
              )
            }
          />
          <section>
            <h3>Episode cuts</h3>
            <p>
              {duration.toFixed(1)}s original ?{" "}
              {Math.max(
                0,
                duration - cuts.reduce((n, c) => n + c.end - c.start, 0),
              ).toFixed(1)}
              s kept in this recording
            </p>
            <div className="form-grid">
              {(["start", "end"] as const).map((key) => (
                <label key={key}>
                  Cut {key} (seconds)
                  <input
                    type="number"
                    min={0}
                    max={duration}
                    step=".01"
                    value={bounds[key]}
                    onChange={(e) =>
                      setBounds({ ...bounds, [key]: Number(e.target.value) })
                    }
                  />
                  <button
                    className="button secondary compact"
                    onClick={() =>
                      setBounds({
                        ...bounds,
                        [key]: Number(
                          (video.current?.currentTime || 0).toFixed(2),
                        ),
                      })
                    }
                  >
                    Use playhead
                  </button>
                </label>
              ))}
            </div>
            <button
              className="button secondary"
              disabled={!duration}
              onClick={addCut}
            >
              Add cut
            </button>
            <ul>
              {cuts.map((c, i) => (
                <li key={i}>
                  {c.start}s ? {c.end}s{" "}
                  <button
                    className="text-button"
                    onClick={() => saveCuts(cuts.filter((_, j) => j !== i))}
                  >
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <button className="button primary" onClick={openEditor}>
            Open episode in local editor
          </button>
        </section>
      )}
      <p role="status">{message}</p>
      <p>
        <a className="text-button" href={setup}>
          Local editor setup
        </a>{" "}
        ·{" "}
        <a className="text-button" href={local}>
          Open local studio
        </a>
      </p>
    </main>
  );
}

export function LocalImport({
  onImport,
}: {
  onImport: (files: File[], cuts: EpisodeCut[][]) => Promise<unknown>;
}) {
  const [cutPlan, setCutPlan] = useState<EpisodeCut[][]>([]);
  const [files, setFiles] = useState<File[]>([]);
  useEffect(() => {
    const parentWindow = window.opener;
    if (
      !parentWindow ||
      new URLSearchParams(location.search).get("import") !== "recording"
    )
      return;
    function receive(event: MessageEvent) {
      if (
        event.origin !== hosted ||
        event.source !== parentWindow ||
        event.data?.type !== "studio-recording" ||
        !(event.data.recording instanceof File)
      )
        return;
      const list = event.data.recordings ?? [event.data.recording];
      if (
        !Array.isArray(list) ||
        !list.length ||
        !list.every((f) => f instanceof File)
      )
        return;
      setCutPlan(Array.isArray(event.data.cuts) ? event.data.cuts : []);
      setFiles(list);
      parentWindow.postMessage("studio-received", hosted);
    }
    window.addEventListener("message", receive);
    parentWindow.postMessage("studio-ready", hosted);
    return () => window.removeEventListener("message", receive);
  }, []);
  return (
    files.length > 0 && (
      <div className="alert notice">
        <span>{files.map((f) => f.name).join(" ? ")}</span>
        <button
          className="button primary"
          onClick={() => {
            setFiles([]);
            void onImport(files, cutPlan);
          }}
        >
          Import recording
        </button>
      </div>
    )
  );
}

export function RecordingOrder({
  files,
  change,
}: {
  files: File[];
  change: (files: File[]) => void;
}) {
  if (files.length < 2) return null;
  function move(index: number, delta: number) {
    const next = [...files];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    change(next);
  }
  return (
    <section>
      <h3>Playback order</h3>
      <ol>
        {files.map((file, index) => (
          <li key={index}>
            {file.name}{" "}
            <button disabled={index === 0} onClick={() => move(index, -1)}>
              Move up
            </button>{" "}
            <button
              disabled={index === files.length - 1}
              onClick={() => move(index, 1)}
            >
              Move down
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

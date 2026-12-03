"use client";

import { useEffect, useRef, useState } from "react";

const local = "http://127.0.0.1:3000";
const hosted = "https://letsplayeditor.netlify.app";
const setup =
  "https://github.com/dallensmith93/lets-play-editor#start-on-windows";

export function HostedImport() {
  const [recordings, setRecordings] = useState<File[]>([]);
  const recording = recordings[0];
  const [preview, setPreview] = useState("");
  const [message, setMessage] = useState("");
  const child = useRef<Window | null>(null);
  const timeout = useRef(0);

  useEffect(() => {
    if (!recording) return;
    const url = URL.createObjectURL(recording);
    setPreview(url);
    function receive(event: MessageEvent) {
      if (event.origin !== local || event.source !== child.current) return;
      if (event.data === "studio-ready") {
        child.current?.postMessage(
          { type: "studio-recording", recording, recordings },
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
      URL.revokeObjectURL(url);
      clearTimeout(timeout.current);
      window.removeEventListener("message", receive);
    };
  }, [recording, recordings]);

  function openEditor() {
    clearTimeout(timeout.current);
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
      <h1>Let’s Play Editor</h1>
      <p>
        Select one or more recordings to edit together. The editor on your
        computer handles editing and MP4 export.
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
              setMessage("");
            }
          }}
        />
      </label>
      {recording && (
        <section>
          <h2>{recording.name}</h2>
          <RecordingOrder files={recordings} change={setRecordings} />
          <video
            key={preview}
            src={preview || undefined}
            controls
            style={{ width: "100%", maxHeight: "45vh" }}
            onError={() =>
              setMessage(
                "This browser cannot preview this format. Open it in the editor to generate a compatible preview.",
              )
            }
          />
          <button className="button primary" onClick={openEditor}>
            Open in editor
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
  onImport: (files: File[]) => Promise<unknown>;
}) {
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
            void onImport(files);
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

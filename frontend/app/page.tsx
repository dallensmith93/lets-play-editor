"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleHelp,
  Clapperboard,
  Clock3,
  Download,
  Film,
  FolderOpen,
  Gamepad2,
  Layers3,
  LoaderCircle,
  Maximize2,
  MonitorPlay,
  Pause,
  Play,
  Plus,
  Redo2,
  Save,
  Scissors,
  Settings2,
  ShieldCheck,
  Sparkles,
  Undo2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import Canvas from "../components/Canvas";
import {
  type EpisodeCut,
  HostedImport,
  LocalImport,
  RecordingOrder,
} from "../components/RecordingImport";
import CaptionEditor from "../components/CaptionEditor";
import {
  api,
  Capabilities,
  Cut,
  Export,
  Interval,
  Job,
  kept,
  lengthOf,
  localTime,
  Media,
  Project,
  Region,
  Short,
  sourceTime,
  shortCaptions,
  time,
} from "../lib/types";

type Detail = {
  project: Project;
  media: Media;
  transcript: { segments: Short["captions"]; origin: string };
  exports: Export[];
  duplicates: { short_id: string; export_id: string; overlap: number }[];
};
const layouts = [
  { id: "crop", name: "Fill the frame", detail: "Cropped gameplay", icon: "▯" },
  { id: "fit", name: "Keep it all", detail: "Blurred background", icon: "▤" },
  {
    id: "facecam",
    name: "Facecam + game",
    detail: "Stacked layout",
    icon: "▣",
  },
  { id: "split", name: "Your layout", detail: "Arrange freely", icon: "◫" },
] as const;
const uuid = () => crypto.randomUUID().replaceAll("-", "");
const clone = <T,>(a: T): T => structuredClone(a);

export default function Home() {
  return process.env.NEXT_PUBLIC_HOSTED_STUDIO === "true" ? (
    <HostedImport />
  ) : (
    <LocalEditor />
  );
}

function LocalEditor() {
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [workspace, setWorkspace] = useState<"shorts" | "episode" | "library">(
    "episode",
  );
  const [library, setLibrary] = useState<{
    media: Media[];
    projects: Project[];
  }>({ media: [], projects: [] });
  const [project, setProject] = useState<Project | null>(null),
    [detail, setDetail] = useState<Detail | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null),
    [jobs, setJobs] = useState<Job[]>([]);
  const [activeId, setActiveId] = useState(""),
    [panel, setPanel] = useState("Layout"),
    [safe, setSafe] = useState(true);
  const [source, setSource] = useState<"raw" | "episode" | "manual">("raw"),
    [duration, setDuration] = useState("30–60 seconds"),
    [custom, setCustom] = useState(45);
  const [selection, setSelection] = useState({ start: 0, end: 30 }),
    [current, setCurrent] = useState(0),
    [playing, setPlaying] = useState(false);
  const [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [history, setHistory] = useState<Project[]>([]),
    [future, setFuture] = useState<Project[]>([]);
  const [uploads, setUploads] = useState<{
      name: string;
      progress: number;
    } | null>(null),
    [uploadRole, setUploadRole] = useState<"source" | "facecam">("source");
  const [selectFace, setSelectFace] = useState(false),
    [preview, setPreview] = useState<string | null>(null),
    [revision, setRevision] = useState("");
  const [transcriptSearch, setTranscriptSearch] = useState(""),
    [expandedJobs, setExpandedJobs] = useState(false);
  const [track, setTrack] = useState(0),
    [cropPosition, setCropPosition] = useState({ x: 0.5, y: 0.5 });
  const player = useRef<HTMLVideoElement>(null),
    file = useRef<HTMLInputElement>(null),
    transcriptFile = useRef<HTMLInputElement>(null);
  const projectRef = useRef(project),
    dirtyRef = useRef(dirty),
    attachedFace = useRef<string | null>(null);
  projectRef.current = project;
  dirtyRef.current = dirty;
  const active = project?.shorts.find((s) => s.id === activeId),
    media = detail?.media;
  const sourceDuration = media?.metadata?.duration || 0;
  const episodeSpans = project ? kept(project.cuts, sourceDuration) : [];
  const episodeDuration = episodeSpans.reduce((a, i) => a + i.end - i.start, 0);
  const spans =
    workspace === "shorts" && active
      ? active.intervals.length
        ? active.intervals
        : [active]
      : workspace === "episode"
        ? episodeSpans
        : [{ start: 0, end: sourceDuration }];
  const spansRef = useRef(spans);
  spansRef.current = spans;

  const refreshLibrary = useCallback(async () => {
    setLibrary(await api("/library"));
  }, []);
  const loadVersion = useRef(0);
  async function load(id: string) {
    const version = ++loadVersion.current;
    const d = await api<Detail>(`/projects/${id}`);
    if (version !== loadVersion.current) return;
    requestedPreview.current = null;
    setDetail(d);
    setProject(d.project);
    setDirty(false);
    setHistory([]);
    setFuture([]);
    setActiveId(d.project.shorts[0]?.id || "");
    setCurrent(d.project.shorts[0]?.start || 0);
    setPlaying(false);
    setPreview(null);
    setSelection({ start: 0, end: Math.min(30, d.media.metadata!.duration) });
    localStorage.setItem("lpe-project", id);
  }
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api<{ capabilities: Capabilities }>("/health"),
      api<{ media: Media[]; projects: Project[] }>("/library"),
    ])
      .then(async ([h, l]) => {
        if (cancelled) return;
        setCaps(h.capabilities);
        setLibrary(l);
        const last = localStorage.getItem("lpe-project");
        if (last && l.projects.some((p) => p.id === last)) await load(last);
      })
      .catch(
        (e) =>
          !cancelled &&
          setError(
            "Cannot connect to the local backend. Start it on port 8000. " +
              e.message,
          ),
      );
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const j = await api<Job[]>("/jobs?compact=true");
        if (!gone) setJobs(j);
      } catch {
      } finally {
        if (!gone) timer = setTimeout(poll, document.hidden ? 10000 : 1500);
      }
    };
    poll();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, []);
  const seen = useRef(new Set<string>()),
    requestedPreview = useRef<string | null>(null);
  useEffect(() => {
    for (const j of jobs) {
      if (j.status === "complete" && !seen.current.has(j.id)) {
        seen.current.add(j.id);
        if (
          j.kind === "preview" &&
          j.id === requestedPreview.current &&
          j.project_id === projectRef.current?.id
        )
          setPreview(j.id);
        if (
          ["export", "transcribe", "proxy"].includes(j.kind) &&
          j.project_id === projectRef.current?.id
        )
          api<Detail>(`/projects/${j.project_id}`)
            .then((d) => {
              if (projectRef.current?.id === d.project.id) setDetail(d);
            })
            .catch(() => {});
        if (j.kind === "ingest") refreshLibrary();
      }
    }
  }, [jobs, refreshLibrary]);
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);
  useEffect(() => {
    if (!player.current) return;
    if (playing) player.current.play().catch(() => setPlaying(false));
    else player.current.pause();
  }, [playing]);

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }
  function edit(update: (p: Project) => void) {
    const latest = projectRef.current;
    if (!latest) return;
    requestedPreview.current = null;
    setHistory((h) => [...h.slice(-39), clone(latest)]);
    setFuture([]);
    const next = clone(latest);
    update(next);
    projectRef.current = next;
    dirtyRef.current = true;
    setProject(next);
    setDirty(true);
    setPreview(null);
  }
  function change(patch: Partial<Short>) {
    edit((p) => {
      const s = p.shorts.find((s) => s.id === activeId);
      if (s) Object.assign(s, patch);
    });
  }
  function undo() {
    if (!project || !history.length) return;
    setFuture((f) => [clone(project), ...f]);
    setProject({ ...history.at(-1)!, revision: project.revision });
    setHistory((h) => h.slice(0, -1));
    setDirty(true);
    setPreview(null);
  }
  function redo() {
    if (!project || !future.length) return;
    setHistory((h) => [...h, clone(project)]);
    setProject({ ...future[0], revision: project.revision });
    setFuture((f) => f.slice(1));
    setDirty(true);
    setPreview(null);
  }
  async function save() {
    const p = projectRef.current;
    if (!p) return null;
    if (!dirtyRef.current) return p;
    const saved = await api<Project>(`/projects/${p.id}`, p, "PUT");
    if (projectRef.current && projectRef.current !== p) {
      const latest = { ...projectRef.current, revision: saved.revision };
      setProject(latest);
      projectRef.current = latest;
      setDirty(true);
      dirtyRef.current = true;
      setNotice("Snapshot saved; newer edits are still unsaved");
      return saved;
    }
    setProject(saved);
    projectRef.current = saved;
    setDirty(false);
    dirtyRef.current = false;
    setNotice("Project saved locally");
    return saved;
  }
  async function queue(kind: string, extra: Record<string, unknown> = {}) {
    const saved = await save();
    if (!saved) return;
    const j = await api<Job>(`/projects/${saved.id}/jobs`, { kind, ...extra });
    setJobs((js) => [j, ...js]);
    if (kind === "preview") requestedPreview.current = j.id;
    setExpandedJobs(true);
    setNotice(
      kind === "preview"
        ? "Rendering the complete preview…"
        : "Job added to the local queue",
    );
  }
  function seek(t: number) {
    setCurrent(t);
    if (player.current) player.current.currentTime = t;
    setPreview(null);
  }
  function chooseShort(s: Short) {
    requestedPreview.current = null;
    setActiveId(s.id);
    setPlaying(false);
    seek(s.intervals[0]?.start ?? s.start);
    setSelectFace(false);
    setPreview(null);
  }
  function onTime() {
    const v = player.current;
    if (!v) return;
    const ranges = spansRef.current;
    if (playing && ranges.length) {
      const i = ranges.findIndex(
        (s) => v.currentTime >= s.start - 0.05 && v.currentTime < s.end,
      );
      if (i < 0) {
        const next = ranges.find((s) => s.start > v.currentTime);
        if (next) v.currentTime = next.start;
        else {
          v.pause();
          setPlaying(false);
          v.currentTime = ranges[0].start;
        }
      }
    }
    setCurrent(v.currentTime);
  }
  function splitShort() {
    if (!active) return;
    const offset = localTime(spans, current),
      length = lengthOf(active);
    if (offset < 0.2 || length - offset < 0.2)
      throw new Error("Move the playhead inside the Short before splitting");
    function slice(a: number, b: number) {
      let cursor = 0;
      const result: Interval[] = [];
      for (const i of spans) {
        const len = i.end - i.start,
          x = Math.max(a, cursor),
          y = Math.min(b, cursor + len);
        if (y > x)
          result.push({
            start: i.start + x - cursor,
            end: i.start + y - cursor,
          });
        cursor += len;
      }
      return result;
    }
    const left = slice(0, offset),
      right = slice(offset, length);
    edit((p) => {
      const s = p.shorts.find((s) => s.id === active.id)!;
      s.start = left[0].start;
      s.end = left.at(-1)!.end;
      s.intervals = left;
      s.keyframes = s.keyframes.filter((k) => k.time < offset);
      s.approved = false;
      p.shorts.push({
        ...clone(active),
        id: uuid(),
        title: active.title + " · part 2",
        start: right[0].start,
        end: right.at(-1)!.end,
        intervals: right,
        approved: false,
        keyframes: active.keyframes
          .filter((k) => k.time >= offset)
          .map((k) => ({ ...k, time: k.time - offset })),
      });
    });
    setNotice("Split into two editable Shorts");
  }

  async function ingest(selected: File) {
    const key = `lpe-upload:${selected.name}:${selected.size}:${selected.lastModified}`;
    let id = localStorage.getItem(key),
      state: { id: string; offset: number; status: string; job_id?: string };
    try {
      state = id
        ? await api(`/uploads/${id}`)
        : await api("/uploads", { name: selected.name, size: selected.size });
    } catch {
      state = await api("/uploads", {
        name: selected.name,
        size: selected.size,
      });
    }
    id = state.id;
    localStorage.setItem(key, id);
    setUploads({ name: selected.name, progress: state.offset / selected.size });
    for (let offset = state.offset; offset < selected.size;) {
      const chunk = selected.slice(offset, offset + 4 * 1024 ** 2);
      const response = await fetch(`/api/uploads/${id}?offset=${offset}`, {
        method: "PUT",
        body: chunk,
      });
      if (!response.ok)
        throw new Error("Upload paused. Select the same file again to resume.");
      state = await response.json();
      offset = state.offset;
      setUploads({ name: selected.name, progress: offset / selected.size });
    }
    const job = await api<Job>(`/uploads/${id}/complete`, {});
    setJobs((js) => [job, ...js]);
    await waitForJob(job);
    localStorage.removeItem(key);
    return id;
  }
  async function waitForJob(job: Job) {
    let result = job;
    while (!["complete", "failed", "cancelled"].includes(result.status)) {
      await new Promise((r) => setTimeout(r, 700));
      result = await api(`/jobs/${job.id}`);
    }
    if (result.status !== "complete") throw new Error(result.message);
    return result;
  }
  async function upload(files: File[], plan?: EpisodeCut[][]) {
    const ids: string[] = [];
    for (const file of files) ids.push(await ingest(file));
    let id = ids[0];
    let name = files[0].name.replace(/\.[^.]+$/, "");
    if (ids.length > 1) {
      name = name.slice(0, 150) + " + " + (ids.length - 1) + " more";
      const job = await api<Job>("/sequences", { media_ids: ids, name });
      setUploads(null);
      setBusy("Combining recordings");
      await waitForJob(job);
      id = job.id;
    }
    await refreshLibrary();
    if (!plan && uploadRole === "facecam") {
      attachedFace.current = id;
      change({ facecam_id: id, facecam_offset: 0 });
      setNotice("Facecam uploaded. Adjust its synchronization offset.");
    } else {
      await save();
      const p = await api<Project>("/projects", {
        media_id: id,
        name,
      });
      if (plan?.some((group) => group.length)) {
        const { media } = await api<{ media: Media[] }>("/library");
        let offset = 0;
        for (const [i, key] of ids.entries()) {
          const duration = media.find((m) => m.id === key)!.metadata!.duration;
          for (const c of plan[i] || [])
            p.cuts.push({
              id: uuid(),
              start: offset + c.start,
              end: offset + Math.min(duration, c.end),
              reason: "Browser episode cut",
              confidence: 1,
              removed: true,
              locked: false,
            });
          offset += duration;
        }
        await api("/projects/" + p.id, p, "PUT");
      }
      await load(p.id);
      if (plan || workspace === "library") setWorkspace("episode");
      setNotice("Footage ready to edit.");
    }
    setUploads(null);
  }
  async function manualShort() {
    const saved = await save();
    if (!saved) return;
    const short = await api<Short>(`/projects/${saved.id}/shorts`, {
      ...selection,
      source,
    });
    await load(saved.id);
    setActiveId(short.id);
    seek(short.start);
    setWorkspace("shorts");
  }
  async function importTranscript(selected: File) {
    if (!media) return;
    const data = JSON.parse(await selected.text());
    await api(
      `/media/${media.id}/transcript`,
      {
        segments: Array.isArray(data) ? data : data.segments,
        audio_track: track,
      },
      "PUT",
    );
    setDetail(await api(`/projects/${project!.id}`));
    setNotice("Timestamped transcript imported and cached");
  }
  async function apply(job: Job) {
    if (!project) return;
    await save();
    const p = await api<Project>(`/jobs/${job.id}/apply`, {
      expected_revision: projectRef.current!.revision,
    });
    await load(p.id);
    setNotice("Suggestions loaded. Review and adjust each one before export.");
  }
  const projectJobs = jobs.filter(
    (j) => !project || j.project_id === project.id || j.kind === "ingest",
  );
  const pending = projectJobs.filter((j) =>
    ["queued", "running"].includes(j.status),
  );
  const exportJobs = projectJobs.filter(
    (j) => j.kind === "export" && j.status === "complete",
  );
  const shortLocal = active ? localTime(spans, current) : 0,
    previewLength =
      workspace === "shorts" && active ? lengthOf(active) : episodeDuration;
  const lost =
    active?.layout === "crop" && media?.metadata
      ? Math.max(
          0,
          1 -
            1080 /
              1920 /
              ((media.metadata.width * active.game.w) /
                (media.metadata.height * active.game.h)),
        )
      : 0;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" aria-label="Let's Play Editor home">
          <div className="brand-mark">
            <Gamepad2 size={24} />
          </div>
          <div>
            let’s play<span>EDITOR</span>
          </div>
        </a>
        <div className="sidebar-label">YOUR STUDIO</div>
        <button
          className={`nav-item ${workspace === "library" ? "active" : ""}`}
          onClick={() => setWorkspace("library")}
        >
          <FolderOpen size={18} /> Media library{" "}
          <span>{library.media.length}</span>
        </button>
        <button
          className={`nav-item ${workspace === "episode" ? "active" : ""}`}
          onClick={() => {
            requestedPreview.current = null;
            setPreview(null);
            setWorkspace("episode");
            setPlaying(false);
            seek(0);
          }}
        >
          <Film size={18} /> Episode editor
        </button>
        <button
          className={`nav-item ${workspace === "shorts" ? "active" : ""}`}
          onClick={() => {
            requestedPreview.current = null;
            setPreview(null);
            setWorkspace("shorts");
            setPlaying(false);
            if (active) seek(active.start);
          }}
        >
          <Scissors size={18} /> Create Shorts{" "}
          <span className="new-tag">NEW</span>
        </button>
        <div className="sidebar-divider" />
        <div className="sidebar-label">PROJECTS</div>
        <div className="project-links">
          {library.projects.map((p) => (
            <button
              key={p.id}
              className={project?.id === p.id ? "current" : ""}
              onClick={() =>
                run("Opening project", async () => {
                  await save();
                  await load(p.id);
                })
              }
            >
              <span className="project-dot" />
              {p.name}
            </button>
          ))}
          {!library.projects.length && (
            <p className="hint">Your next great episode starts here.</p>
          )}
        </div>
        <div className="sidebar-bottom">
          <div className="local-badge">
            <ShieldCheck size={17} />
            <div>
              Made here. Stays here.<small>Local-first media processing</small>
            </div>
          </div>
          <button
            className="nav-item"
            onClick={() => {
              setExpandedJobs((v) => !v);
              setNotice(
                "Configure local transcription and optional AI in the project’s .env file. See README for setup.",
              );
            }}
          >
            <CircleHelp size={17} /> Setup & activity
          </button>
          <div className="creator">
            <div className="avatar">LP</div>
            <div>
              Creator workspace<small>Let’s make a good story.</small>
            </div>
          </div>
        </div>
      </aside>
      <main className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            Your studio <span>/</span>{" "}
            <strong>
              {workspace === "shorts"
                ? "Create Shorts"
                : workspace === "episode"
                  ? "Episode editor"
                  : "Media library"}
            </strong>
          </div>
          <div className="row">
            <span className="local-status">
              <i /> Local workspace
            </span>
            <button
              className="icon-button"
              aria-label="Show jobs"
              onClick={() => setExpandedJobs((v) => !v)}
            >
              <Layers3 size={18} />
              {pending.length > 0 && <b>{pending.length}</b>}
            </button>
          </div>
        </header>
        <div className="page-heading">
          <div>
            <div className="eyebrow">
              {workspace === "shorts"
                ? "SMALL CLIPS. BIG MOMENTS."
                : workspace === "episode"
                  ? "KEEP THE STORY. LOSE THE DOWNTIME."
                  : "ALL YOUR ADVENTURES, IN ONE PLACE."}
            </div>
            <h1>
              {workspace === "shorts"
                ? "Make the moment a Short."
                : workspace === "episode"
                  ? "Shape your next episode."
                  : "Your media library."}
            </h1>
            <p>
              {workspace === "shorts"
                ? "Find the good stuff. Frame it your way. Make it worth the replay."
                : workspace === "episode"
                  ? "A tighter edit that still sounds like you."
                  : "Original footage, shared transcripts, and every editable project."}
            </p>
          </div>
          <button
            className="button secondary"
            onClick={() => {
              setUploadRole("source");
              file.current?.click();
            }}
          >
            <Upload size={16} /> Import footage
          </button>
        </div>
        {pendingFiles.length > 0 && (
          <div className="card" style={{ padding: 16 }}>
            <RecordingOrder files={pendingFiles} change={setPendingFiles} />
            <button
              className="button primary"
              onClick={() => {
                const files = pendingFiles;
                setPendingFiles([]);
                run("Importing recordings", () => upload(files));
              }}
            >
              Combine recordings
            </button>
            <button onClick={() => setPendingFiles([])}>Cancel</button>
          </div>
        )}
        <LocalImport
          onImport={(recording, plan) =>
            run("Importing footage", () => upload(recording, plan))
          }
        />
        <input
          multiple={uploadRole === "source"}
          ref={file}
          type="file"
          accept=".mp4,.mov,.mkv"
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (files.length > 1) setPendingFiles(files);
            else if (files.length)
              run("Uploading footage", () => upload(files));
            e.target.value = "";
          }}
        />
        <input
          ref={transcriptFile}
          type="file"
          accept=".json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) run("Importing transcript", () => importTranscript(f));
            e.target.value = "";
          }}
        />
        {error && (
          <div className="alert error" role="alert">
            <span>{error}</span>
            <button aria-label="Dismiss error" onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {notice && !error && (
          <div className="alert notice" role="status">
            <span>{notice}</span>
            <button aria-label="Dismiss notice" onClick={() => setNotice("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {uploads && (
          <div className="upload-progress">
            <div className="row">
              <LoaderCircle className="spin" size={16} />
              <span>{uploads.name}</span>
              <strong>{Math.round(uploads.progress * 100)}%</strong>
            </div>
            <progress max="1" value={uploads.progress} />
            <small>
              Resumable upload · Select the same file to resume after an
              interruption.
            </small>
          </div>
        )}

        {workspace === "library" ? (
          <div className="library-view">
            <div className="section-heading">
              <h2>Source recordings</h2>
              <span className="pill">{library.media.length} files</span>
            </div>
            <div className="media-grid">
              {library.media.map((m) => (
                <article key={m.id} className="media-card">
                  <div className="media-art">
                    <Gamepad2 size={48} />
                    <span>
                      {m.metadata ? time(m.metadata.duration) : m.status}
                    </span>
                  </div>
                  <h3>{m.name}</h3>
                  <p>
                    {m.metadata
                      ? `${m.metadata.width} × ${m.metadata.height} · ${m.metadata.audio_tracks.length} audio tracks`
                      : "Inspecting media…"}
                  </p>
                  <button
                    className="button secondary"
                    disabled={m.status !== "ready"}
                    onClick={() =>
                      run("Creating project", async () => {
                        await save();
                        const p = await api<Project>("/projects", {
                          media_id: m.id,
                          name: m.name.replace(/\.[^.]+$/, ""),
                        });
                        await load(p.id);
                        setWorkspace("episode");
                      })
                    }
                  >
                    Open as new project <ArrowRight size={15} />
                  </button>
                </article>
              ))}
              <button
                className="media-card import-card"
                onClick={() => {
                  setUploadRole("source");
                  file.current?.click();
                }}
              >
                <Plus size={32} />
                <h3>Bring in your next adventure</h3>
                <p>MP4, MOV, or MKV · Resumable uploads</p>
              </button>
            </div>
          </div>
        ) : !project || !media ? (
          <div className="welcome">
            <div className="welcome-art">
              <div className="orb" />
              <Gamepad2 size={64} />
              <span className="floating-badge">
                <Scissors size={18} /> One recording. So many moments.
              </span>
            </div>
            <span className="pill green">
              YOUR FOOTAGE IS THE STARTING POINT
            </span>
            <h2>There’s a great story in there.</h2>
            <p>
              Import a recording to edit a full episode or create vertical
              Shorts.
              <br />
              Your original footage stays untouched, right on your computer.
            </p>
            <button
              className="button primary"
              disabled={!!busy}
              onClick={() => {
                setUploadRole("source");
                file.current?.click();
              }}
            >
              <Upload size={17} /> Import your first recording
            </button>
            <div className="welcome-features">
              <span>
                <ShieldCheck size={16} /> Private by default
              </span>
              <span>
                <Clapperboard size={16} /> Real MP4 exports
              </span>
              <span>
                <Undo2 size={16} /> Every edit is reversible
              </span>
            </div>
            <div className="capability-note">
              {caps ? (
                <>
                  FFmpeg{" "}
                  {caps.ffmpeg && caps.ffprobe ? "ready" : "needs installation"}{" "}
                  · Transcription{" "}
                  {caps.transcription ? "ready" : "optional setup"} · AI
                  analysis {caps.analysis ? "configured" : "optional setup"}
                </>
              ) : (
                "Connecting to your local studio…"
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="project-toolbar">
              <div className="project-name">
                <span className="file-icon">
                  <Film size={19} />
                </span>
                <div>
                  <input
                    aria-label="Project name"
                    value={project.name}
                    onChange={(e) =>
                      edit((p) => {
                        p.name = e.target.value;
                      })
                    }
                  />
                  <small>
                    {time(sourceDuration)} original · {media.metadata!.width} ×{" "}
                    {media.metadata!.height} <span>•</span>{" "}
                    {dirty ? "Unsaved changes" : "Saved locally"}
                  </small>
                </div>
              </div>
              <div className="row">
                <button
                  className="icon-button"
                  title="Undo"
                  aria-label="Undo"
                  disabled={!history.length}
                  onClick={undo}
                >
                  <Undo2 size={17} />
                </button>
                <button
                  className="icon-button"
                  title="Redo"
                  aria-label="Redo"
                  disabled={!future.length}
                  onClick={redo}
                >
                  <Redo2 size={17} />
                </button>
                <button
                  className="button secondary compact"
                  disabled={!!busy || !dirty}
                  onClick={() => run("Saving", save)}
                >
                  <Save size={15} /> Save project
                </button>
              </div>
            </div>

            {workspace === "shorts" && (
              <div className="workflow">
                <span className="done">
                  <Check size={13} /> Select footage
                </span>
                <i />
                <span className={project.shorts.length ? "done" : "current"}>
                  <Sparkles size={13} /> Find moments
                </span>
                <i />
                <span className={active ? "current" : ""}>
                  <Maximize2 size={13} /> Make it yours
                </span>
                <i />
                <span>
                  <Download size={13} /> Export
                </span>
              </div>
            )}

            <div
              className={`editor-grid ${workspace === "episode" ? "episode-grid" : ""}`}
            >
              <section className="moments-panel card">
                <div className="section-heading">
                  <h2>
                    {workspace === "shorts"
                      ? "Your moments"
                      : "Episode settings"}
                  </h2>
                  <span className="pill">
                    {workspace === "shorts" ? project.shorts.length : "16:9"}
                  </span>
                </div>
                {workspace === "shorts" ? (
                  <>
                    <p className="muted small">
                      A good Short tells a little story.
                    </p>
                    <label>
                      Create from
                      <select
                        value={source}
                        onChange={(e) => {
                          setSource(e.target.value as typeof source);
                          setSelection({
                            start: 0,
                            end: Math.min(
                              30,
                              e.target.value === "episode"
                                ? episodeDuration
                                : sourceDuration,
                            ),
                          });
                        }}
                      >
                        <option value="raw">Original raw footage</option>
                        <option value="episode">Edited episode</option>
                        <option value="manual">Manual source selection</option>
                      </select>
                    </label>
                    <label>
                      Preferred duration
                      <select
                        value={duration}
                        onChange={(e) => setDuration(e.target.value)}
                      >
                        <option>15–30 seconds</option>
                        <option>30–60 seconds</option>
                        <option>Custom duration</option>
                      </select>
                    </label>
                    {duration === "Custom duration" && (
                      <label>
                        Seconds
                        <input
                          type="number"
                          min="1"
                          max="600"
                          value={custom}
                          onChange={(e) => setCustom(Number(e.target.value))}
                        />
                      </label>
                    )}
                    <button
                      className="button ai-button"
                      disabled={!!busy}
                      onClick={() =>
                        run("Suggesting clips", () =>
                          queue("shorts", {
                            duration:
                              duration === "Custom duration"
                                ? `${custom} seconds`
                                : duration,
                            source: source === "episode" ? "episode" : "raw",
                            audio_track: track,
                          }),
                        )
                      }
                    >
                      <Sparkles size={16} /> Suggest moments
                    </button>
                    <p className="hint">
                      {caps?.analysis
                        ? "Uses your transcript" +
                          (caps.send_frames
                            ? " and sampled frames."
                            : " only. Frame sharing is off.")
                        : "AI needs provider setup. You can select a moment below."}{" "}
                      Duration is a preference, never padding.
                    </p>
                    <details
                      className="manual-selection"
                      open={!project.shorts.length}
                    >
                      <summary>
                        <Plus size={14} /> Select a moment manually
                      </summary>
                      <p className="hint">
                        {source === "episode"
                          ? "Use edited-episode timestamps. Cuts stay removed."
                          : "Use original source timestamps in seconds."}
                      </p>
                      <div className="form-grid">
                        <label>
                          Start
                          <input
                            aria-label="Selection start"
                            type="number"
                            step=".1"
                            min="0"
                            value={selection.start}
                            onChange={(e) =>
                              setSelection({
                                ...selection,
                                start: Number(e.target.value),
                              })
                            }
                          />
                        </label>
                        <label>
                          End
                          <input
                            aria-label="Selection end"
                            type="number"
                            step=".1"
                            value={selection.end}
                            onChange={(e) =>
                              setSelection({
                                ...selection,
                                end: Number(e.target.value),
                              })
                            }
                          />
                        </label>
                      </div>
                      <button
                        className="button secondary full"
                        disabled={!!busy}
                        onClick={() => run("Creating Short", manualShort)}
                      >
                        <Scissors size={14} /> Create Short
                      </button>
                    </details>
                    <div className="moment-list">
                      {project.shorts.map((s, i) => (
                        <button
                          className={`moment-card ${s.id === activeId ? "selected" : ""}`}
                          key={s.id}
                          onClick={() => chooseShort(s)}
                        >
                          <div className="moment-number">
                            {String(i + 1).padStart(2, "0")}
                            <span>
                              {s.approved ? (
                                <Check size={13} />
                              ) : (
                                <Play size={12} />
                              )}
                            </span>
                          </div>
                          <div className="moment-info">
                            <h3>{s.title}</h3>
                            <span>
                              {time(s.start)} – {time(s.end)}{" "}
                              <b>· {Math.round(lengthOf(s))}s</b>
                            </span>
                            <small>
                              {s.confidence === null
                                ? "Manually selected"
                                : `${Math.round(s.confidence * 100)}% confidence`}
                            </small>
                          </div>
                        </button>
                      ))}
                    </div>
                    <div className="panel-footer">
                      <button
                        className="button secondary full"
                        disabled={
                          !!busy || !project.shorts.some((s) => s.approved)
                        }
                        onClick={() =>
                          run("Batch export", async () => {
                            const saved = await save();
                            const j = await api<Job[]>(
                              `/projects/${saved!.id}/batch`,
                              {},
                            );
                            setJobs((js) => [...j, ...js]);
                            setExpandedJobs(true);
                          })
                        }
                      >
                        <Download size={15} /> Export approved (
                        {project.shorts.filter((s) => s.approved).length})
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <label>
                      Episode goal
                      <textarea
                        value={project.settings.goal}
                        onChange={(e) =>
                          edit((p) => {
                            p.settings.goal = e.target.value;
                          })
                        }
                        placeholder="Reach the Wind Temple…"
                      />
                    </label>
                    <div className="form-grid">
                      <label>
                        Target minutes
                        <input
                          type="number"
                          min="1"
                          max="180"
                          value={project.settings.target_minutes}
                          onChange={(e) =>
                            edit((p) => {
                              p.settings.target_minutes = Number(
                                e.target.value,
                              );
                            })
                          }
                        />
                      </label>
                      <label>
                        Intensity
                        <select
                          value={project.settings.intensity}
                          onChange={(e) =>
                            edit((p) => {
                              p.settings.intensity = e.target.value;
                            })
                          }
                        >
                          <option>light</option>
                          <option>balanced</option>
                          <option>aggressive</option>
                        </select>
                      </label>
                    </div>
                    <label>
                      Editing style
                      <select
                        value={project.settings.style}
                        onChange={(e) =>
                          edit((p) => {
                            p.settings.style = e.target.value;
                          })
                        }
                      >
                        <option value="relaxed">Relaxed let’s play</option>
                        <option value="story">Story focused</option>
                        <option value="funny">Funny highlights</option>
                        <option value="walkthrough">Walkthrough</option>
                      </select>
                    </label>
                    <h3>Protect the good stuff</h3>
                    {(
                      [
                        ["preserve_cutscenes", "Cutscenes"],
                        ["preserve_bosses", "Boss fights"],
                        ["preserve_discoveries", "Discoveries & dialogue"],
                      ] as const
                    ).map(([key, label]) => (
                      <label className="check" key={key}>
                        <input
                          type="checkbox"
                          checked={project.settings[key]}
                          onChange={(e) =>
                            edit((p) => {
                              p.settings[key] = e.target.checked;
                            })
                          }
                        />
                        {label}
                      </label>
                    ))}
                    <button
                      className="button ai-button"
                      disabled={!!busy}
                      onClick={() =>
                        run("Planning episode", () =>
                          queue("episode", { revision, audio_track: track }),
                        )
                      }
                    >
                      <Sparkles size={15} /> Propose edit plan
                    </button>
                    <label>
                      Request a revision
                      <textarea
                        value={revision}
                        onChange={(e) => setRevision(e.target.value)}
                        placeholder="Keep more commentary. Shorten travel…"
                      />
                    </label>
                    <div className="runtime-stats">
                      <div>
                        <strong>{time(episodeDuration)}</strong>
                        <small>Edited runtime</small>
                      </div>
                      <div>
                        <strong>
                          {time(sourceDuration - episodeDuration)}
                        </strong>
                        <small>Time saved</small>
                      </div>
                    </div>
                    <p className="hint">
                      A target is a preference. AI proposals require review.
                      Quiet gameplay is never removed solely for being quiet.
                    </p>
                  </>
                )}
              </section>

              <section className="preview-panel card">
                <div className="preview-heading">
                  <div className="row">
                    <MonitorPlay size={17} />
                    <h2>
                      {workspace === "shorts"
                        ? "The preview"
                        : "Episode preview"}
                    </h2>
                  </div>
                  {workspace === "shorts" && (
                    <span className="pill">
                      9:16 <span>·</span> 1080 × 1920
                    </span>
                  )}
                </div>
                <div
                  className={`preview-stage ${workspace === "episode" ? "wide-stage" : ""}`}
                >
                  {workspace === "shorts" && active ? (
                    <>
                      <div className="preview-topline">
                        <span>
                          <i />{" "}
                          {preview ? "RENDERED PREVIEW" : "EDITING PREVIEW"}
                        </span>
                        <button
                          className="text-button"
                          onClick={() => setSafe((v) => !v)}
                        >
                          <ShieldCheck size={13} />
                          {safe ? "Hide" : "Show"} safe areas
                        </button>
                      </div>
                      {preview ? (
                        <video
                          className="rendered-short"
                          src={`/api/exports/${preview}/preview.mp4`}
                          controls
                          autoPlay
                          playsInline
                        />
                      ) : (
                        <Canvas
                          short={active}
                          media={media}
                          faceMedia={library.media.find(
                            (m) => m.id === active.facecam_id,
                          )}
                          t={current}
                          playing={playing}
                          safe={safe}
                          change={change}
                          selectFace={selectFace}
                        />
                      )}
                      {selectFace && (
                        <p className="hint">
                          Drag and resize the selection around the embedded
                          camera.
                        </p>
                      )}
                      <div className="preview-subline">
                        <span>
                          {active.layout === "fit"
                            ? "Full frame preserved"
                            : active.layout === "split"
                              ? "Drag regions to arrange your frame"
                              : active.layout === "facecam"
                                ? "Your reaction. The gameplay."
                                : "Gameplay fills the vertical canvas"}
                        </span>
                        <button
                          className="text-button"
                          onClick={() => setPreview(null)}
                        >
                          Editing view
                        </button>
                      </div>
                    </>
                  ) : workspace === "shorts" ? (
                    <div className="empty-preview">
                      <div className="empty-phone">
                        <Scissors size={35} />
                        <span>9:16</span>
                      </div>
                      <h3>A moment worth sharing.</h3>
                      <p>
                        Choose source timestamps to create your first Short,
                        <br />
                        or let AI suggest moments after transcription.
                      </p>
                    </div>
                  ) : (
                    <>
                      <video
                        ref={player}
                        className="episode-video"
                        src={`/api/media/${media.id}/video`}
                        controls
                        onTimeUpdate={onTime}
                        onPlay={() => setPlaying(true)}
                        onPause={() => setPlaying(false)}
                      />
                      <p className="hint">
                        Use the timeline player below to review the saved cuts
                        in sequence. Render a preview to check the final MP4.
                      </p>
                      {preview && (
                        <video
                          className="episode-video"
                          src={`/api/exports/${preview}/preview.mp4`}
                          controls
                        />
                      )}
                    </>
                  )}
                </div>
                <div className="transport">
                  <button
                    className="icon-button"
                    aria-label="Back 5 seconds"
                    onClick={() =>
                      seek(
                        sourceTime(
                          spans,
                          Math.max(0, localTime(spans, current) - 5),
                        ),
                      )
                    }
                  >
                    <ArrowLeft size={16} />
                  </button>
                  <button
                    className="play-button"
                    aria-label={playing ? "Pause" : "Play"}
                    disabled={workspace === "shorts" && !active}
                    onClick={() => {
                      setPreview(null);
                      if (
                        !spans.some(
                          (s) => current >= s.start && current < s.end,
                        )
                      )
                        seek(spans[0]?.start || 0);
                      setPlaying((v) => !v);
                    }}
                  >
                    {playing ? <Pause size={18} /> : <Play size={18} />}
                  </button>
                  <button
                    className="icon-button"
                    aria-label="Forward 5 seconds"
                    onClick={() =>
                      seek(
                        sourceTime(
                          spans,
                          Math.min(
                            previewLength,
                            localTime(spans, current) + 5,
                          ),
                        ),
                      )
                    }
                  >
                    <ArrowRight size={16} />
                  </button>
                  <span className="timecode">
                    {time(localTime(spans, current))}{" "}
                    <span>/ {time(previewLength)}</span>
                  </span>
                  <div className="transport-spacer" />
                  <Volume2 size={16} />
                  <span className="muted small">Source audio</span>
                </div>
                <div className="timeline-area">
                  <div className="timeline-ruler">
                    <span>{time(spans[0]?.start || 0)}</span>
                    <span>SOURCE TIMESTAMPS</span>
                    <span>{time(spans.at(-1)?.end || sourceDuration)}</span>
                  </div>
                  <input
                    className="scrubber"
                    aria-label="Timeline playhead"
                    type="range"
                    min="0"
                    max={Math.max(
                      0.01,
                      spans.reduce((a, i) => a + i.end - i.start, 0),
                    )}
                    step=".01"
                    value={localTime(spans, current)}
                    onChange={(e) =>
                      seek(sourceTime(spans, Number(e.target.value)))
                    }
                  />
                  <div className="timeline-track">
                    {workspace === "episode" ? (
                      <>
                        {episodeSpans.map((s, i) => (
                          <div
                            key={"k" + i}
                            className="kept-region"
                            style={{
                              left: `${(s.start / sourceDuration) * 100}%`,
                              width: `${((s.end - s.start) / sourceDuration) * 100}%`,
                            }}
                          />
                        ))}
                        {project.cuts
                          .filter((c) => c.removed && !c.locked)
                          .map((c) => (
                            <div
                              className="cut-region"
                              key={c.id}
                              style={{
                                left: `${(c.start / sourceDuration) * 100}%`,
                                width: `${((c.end - c.start) / sourceDuration) * 100}%`,
                              }}
                            />
                          ))}
                      </>
                    ) : (
                      <div className="short-track">
                        <span className="track-label">
                          {active
                            ? "Selected source moment"
                            : "Select a moment to start"}
                        </span>
                      </div>
                    )}
                  </div>
                  {workspace === "shorts" && active && (
                    <div className="timeline-actions">
                      <button
                        className="text-button"
                        onClick={() =>
                          run("Splitting Short", async () => splitShort())
                        }
                      >
                        <Scissors size={13} /> Split at playhead
                      </button>
                      <span>Original files stay untouched.</span>
                    </div>
                  )}
                </div>
                <details className="source-player">
                  <summary>Original footage & transcript tools</summary>
                  {workspace === "shorts" && (
                    <video
                      ref={player}
                      src={`/api/media/${media.id}/video`}
                      controls
                      playsInline
                      preload="metadata"
                      onTimeUpdate={onTime}
                      onPlay={() => setPlaying(true)}
                      onPause={() => setPlaying(false)}
                    />
                  )}
                  <div className="row wrap">
                    <select
                      aria-label="Transcription audio track"
                      value={track}
                      onChange={(e) => setTrack(Number(e.target.value))}
                    >
                      {media.metadata!.audio_tracks.map((a, i) => (
                        <option key={i} value={i}>
                          {a.title}
                        </option>
                      ))}
                      {!media.metadata!.audio_tracks.length && (
                        <option>No audio</option>
                      )}
                    </select>
                    <button
                      className="button secondary compact"
                      disabled={!!busy}
                      onClick={() =>
                        run("Transcribing", () =>
                          queue("transcribe", { audio_track: track }),
                        )
                      }
                    >
                      Transcribe locally
                    </button>
                    <button
                      className="button secondary compact"
                      onClick={() => transcriptFile.current?.click()}
                    >
                      Import transcript JSON
                    </button>
                    <button
                      className="button secondary compact"
                      disabled={!!busy}
                      onClick={() =>
                        run("Generating preview media", () => queue("proxy"))
                      }
                    >
                      Generate lightweight proxy
                    </button>
                  </div>
                  <p className="hint">
                    Transcription: {detail.transcript.origin}.{" "}
                    {caps?.transcription
                      ? "Local model available."
                      : "Install faster-whisper for automatic word timing."}{" "}
                    Proxies help with MOV/MKV files your browser cannot play.
                  </p>
                </details>
              </section>

              <section className="inspector card">
                {workspace === "shorts" ? (
                  active ? (
                    <>
                      <div className="inspector-tabs">
                        {["Layout", "Captions", "Details"].map((tab) => (
                          <button
                            key={tab}
                            className={panel === tab ? "active" : ""}
                            onClick={() => {
                              setPanel(tab);
                              setSelectFace(false);
                            }}
                          >
                            {tab}
                          </button>
                        ))}
                      </div>
                      <div className="inspector-content">
                        {panel === "Layout" ? (
                          <>
                            <div className="section-heading">
                              <h3>Give it the right frame.</h3>
                              <Maximize2 size={15} />
                            </div>
                            <p className="muted small">
                              Your footage. A different perspective.
                            </p>
                            <div className="layout-grid">
                              {layouts.map((l) => (
                                <button
                                  key={l.id}
                                  className={`layout-choice ${active.layout === l.id ? "selected" : ""}`}
                                  onClick={() => change({ layout: l.id })}
                                >
                                  <span className={`layout-icon ${l.id}`}>
                                    {l.icon}
                                  </span>
                                  <strong>{l.name}</strong>
                                  <small>{l.detail}</small>
                                  {active.layout === l.id && (
                                    <Check className="layout-check" size={13} />
                                  )}
                                </button>
                              ))}
                            </div>
                            {lost > 0.2 && (
                              <div className="crop-warning">
                                This crop hides about {Math.round(lost * 100)}%
                                of the frame width. Check HUD, subtitles, and
                                action. “Keep it all” preserves the full
                                gameplay frame.
                              </div>
                            )}
                            <h3>Gameplay source region</h3>
                            <RegionFields
                              region={active.game}
                              change={(game) => change({ game })}
                            />
                            {["facecam", "split"].includes(active.layout) && (
                              <>
                                <h3>Facecam source</h3>
                                <select
                                  value={active.facecam_id || ""}
                                  onChange={(e) =>
                                    change({
                                      facecam_id: e.target.value || null,
                                    })
                                  }
                                >
                                  <option value="">Embedded in gameplay</option>
                                  {library.media
                                    .filter(
                                      (m) =>
                                        m.status === "ready" &&
                                        m.id !== media.id,
                                    )
                                    .map((m) => (
                                      <option value={m.id} key={m.id}>
                                        {m.name}
                                      </option>
                                    ))}
                                </select>
                                <div className="row wrap">
                                  <button
                                    className="button secondary compact"
                                    onClick={() => {
                                      setUploadRole("facecam");
                                      file.current?.click();
                                    }}
                                  >
                                    Upload facecam
                                  </button>
                                  {!active.facecam_id && (
                                    <button
                                      className="button secondary compact"
                                      onClick={() => setSelectFace((v) => !v)}
                                    >
                                      {selectFace
                                        ? "Done selecting"
                                        : "Select embedded region"}
                                    </button>
                                  )}
                                </div>
                                {active.facecam_id ? (
                                  <label>
                                    Facecam offset (seconds)
                                    <input
                                      type="number"
                                      step=".01"
                                      value={active.facecam_offset}
                                      onChange={(e) =>
                                        change({
                                          facecam_offset: Number(
                                            e.target.value,
                                          ),
                                        })
                                      }
                                    />
                                    <span className="hint">
                                      Facecam time = source time + offset.
                                    </span>
                                  </label>
                                ) : (
                                  <RegionFields
                                    region={active.face}
                                    change={(face) => change({ face })}
                                  />
                                )}
                              </>
                            )}
                            {active.layout === "split" && (
                              <>
                                <h3>Canvas arrangement</h3>
                                <p className="hint">
                                  Drag and resize gameplay and facecam directly
                                  in the preview. Content is fitted to each
                                  region without stretching.
                                </p>
                                <details>
                                  <summary>Precise canvas coordinates</summary>
                                  <h4>Gameplay</h4>
                                  <RegionFields
                                    region={active.game_dest}
                                    change={(game_dest) =>
                                      change({ game_dest })
                                    }
                                  />
                                  <h4>Facecam</h4>
                                  <RegionFields
                                    region={active.face_dest}
                                    change={(face_dest) =>
                                      change({ face_dest })
                                    }
                                  />
                                </details>
                              </>
                            )}
                            {active.layout === "crop" && (
                              <>
                                <div className="section-heading">
                                  <h3>Crop keyframes</h3>
                                  <span className="pill">
                                    {active.keyframes.length}
                                  </span>
                                </div>
                                <p className="hint">
                                  Position at the playhead. Motion interpolates
                                  between keyframes.
                                </p>
                                <label>
                                  Horizontal position
                                  <input
                                    type="range"
                                    min="0"
                                    max="1"
                                    step=".01"
                                    value={cropPosition.x}
                                    onChange={(e) =>
                                      setCropPosition({
                                        ...cropPosition,
                                        x: Number(e.target.value),
                                      })
                                    }
                                  />
                                </label>
                                <label>
                                  Vertical position
                                  <input
                                    type="range"
                                    min="0"
                                    max="1"
                                    step=".01"
                                    value={cropPosition.y}
                                    onChange={(e) =>
                                      setCropPosition({
                                        ...cropPosition,
                                        y: Number(e.target.value),
                                      })
                                    }
                                  />
                                </label>
                                <button
                                  className="button secondary full"
                                  onClick={() =>
                                    change({
                                      keyframes: [
                                        ...active.keyframes.filter(
                                          (k) =>
                                            Math.abs(k.time - shortLocal) >
                                            0.01,
                                        ),
                                        {
                                          time: Number(shortLocal.toFixed(2)),
                                          ...cropPosition,
                                        },
                                      ],
                                    })
                                  }
                                >
                                  <Plus size={14} /> Add keyframe at{" "}
                                  {time(shortLocal)}
                                </button>
                                {active.keyframes.map((k, i) => (
                                  <div className="row keyframe" key={i}>
                                    <button
                                      className="timestamp"
                                      onClick={() => {
                                        seek(sourceTime(spans, k.time));
                                        setCropPosition({ x: k.x, y: k.y });
                                      }}
                                    >
                                      {k.time.toFixed(2)}s · {k.x.toFixed(2)},{" "}
                                      {k.y.toFixed(2)}
                                    </button>
                                    <button
                                      className="icon-button"
                                      aria-label="Remove keyframe"
                                      onClick={() =>
                                        change({
                                          keyframes: active.keyframes.filter(
                                            (_, j) => j !== i,
                                          ),
                                        })
                                      }
                                    >
                                      <X size={13} />
                                    </button>
                                  </div>
                                ))}
                              </>
                            )}
                            <button
                              className="button ai-button full"
                              disabled={!!busy}
                              onClick={() =>
                                run("Suggesting framing", () =>
                                  queue("framing", { short_id: active.id }),
                                )
                              }
                            >
                              <Sparkles size={14} /> Suggest crop & caption
                              placement
                            </button>
                            <p className="hint">
                              {caps?.send_frames
                                ? "Sampled frame sharing is enabled. Requires a vision-capable model."
                                : "Optional: enable AI_SEND_FRAMES in .env to share sampled JPEGs for framing suggestions."}
                            </p>
                            <label className="check">
                              <input
                                type="checkbox"
                                checked={safe}
                                onChange={(e) => setSafe(e.target.checked)}
                              />{" "}
                              Show caption & content safe areas
                            </label>
                            <p className="hint">
                              Crop warnings measure lost frame area. Use
                              optional AI framing to review sampled frames for
                              important action and HUD. Always review the full
                              clip; samples cannot guarantee what stays visible.
                            </p>
                          </>
                        ) : panel === "Captions" ? (
                          <>
                            <button
                              className="button secondary full"
                              disabled={!detail.transcript.segments.length}
                              onClick={() =>
                                change({
                                  captions: clone(
                                    shortCaptions(
                                      detail.transcript.segments,
                                      active.start,
                                      active.end,
                                    ),
                                  ),
                                })
                              }
                            >
                              Reuse cached source transcript
                            </button>
                            <CaptionEditor
                              short={active}
                              change={change}
                              seek={seek}
                            />
                          </>
                        ) : (
                          <>
                            <h3>The moment</h3>
                            <label>
                              Title
                              <input
                                value={active.title}
                                onChange={(e) =>
                                  change({ title: e.target.value })
                                }
                              />
                            </label>
                            <label>
                              Why it works
                              <textarea
                                value={active.reason}
                                onChange={(e) =>
                                  change({ reason: e.target.value })
                                }
                              />
                            </label>
                            <p className="hint">
                              {active.confidence === null
                                ? "Manual selection"
                                : `AI confidence: ${Math.round(active.confidence * 100)}%. Review setup, payoff, and reaction.`}
                            </p>
                            <label>
                              Opening text hook{" "}
                              <span className="muted">optional</span>
                              <textarea
                                maxLength={200}
                                value={active.hook}
                                onChange={(e) =>
                                  change({ hook: e.target.value })
                                }
                                placeholder="A truthful opening from this moment…"
                              />
                            </label>
                            <label>
                              Short description
                              <textarea
                                value={active.description}
                                onChange={(e) =>
                                  change({ description: e.target.value })
                                }
                              />
                            </label>
                            <h3>Trim & restore footage</h3>
                            <div className="form-grid">
                              <label>
                                Source start (s)
                                <input
                                  type="number"
                                  step=".01"
                                  value={active.start}
                                  onChange={(e) =>
                                    change({
                                      start: Number(e.target.value),
                                      intervals: [],
                                    })
                                  }
                                />
                              </label>
                              <label>
                                Source end (s)
                                <input
                                  type="number"
                                  step=".01"
                                  value={active.end}
                                  onChange={(e) =>
                                    change({
                                      end: Number(e.target.value),
                                      intervals: [],
                                    })
                                  }
                                />
                              </label>
                            </div>
                            {!!active.intervals.length && (
                              <p className="hint">
                                This Short contains {active.intervals.length}{" "}
                                source intervals. Changing bounds restores
                                continuous surrounding footage, including
                                episode cuts.
                              </p>
                            )}
                            <div className="row">
                              <button
                                className="button secondary compact"
                                onClick={() =>
                                  change({
                                    start: Math.max(0, active.start - 3),
                                    intervals: [],
                                  })
                                }
                              >
                                + 3s setup
                              </button>
                              <button
                                className="button secondary compact"
                                onClick={() =>
                                  change({
                                    end: Math.min(
                                      sourceDuration,
                                      active.end + 3,
                                    ),
                                    intervals: [],
                                  })
                                }
                              >
                                + 3s reaction
                              </button>
                            </div>
                            <h3>Audio & finishing</h3>
                            <label>
                              Audio track
                              <select
                                value={active.audio_track}
                                onChange={(e) =>
                                  change({
                                    audio_track: Number(e.target.value),
                                  })
                                }
                              >
                                {media.metadata!.audio_tracks.map((a, i) => (
                                  <option key={i} value={i}>
                                    {a.title}
                                  </option>
                                ))}
                                {!media.metadata!.audio_tracks.length && (
                                  <option value="0">No source audio</option>
                                )}
                              </select>
                            </label>
                            <label>
                              Volume · {Math.round(active.volume * 100)}%
                              <input
                                type="range"
                                min="0"
                                max="3"
                                step=".05"
                                value={active.volume}
                                onChange={(e) =>
                                  change({ volume: Number(e.target.value) })
                                }
                              />
                            </label>
                            <label>
                              Manual zoom · {active.zoom.toFixed(2)}×
                              <input
                                type="range"
                                min="1"
                                max="1.2"
                                step=".01"
                                value={active.zoom}
                                onChange={(e) =>
                                  change({ zoom: Number(e.target.value) })
                                }
                              />
                            </label>
                            <button
                              className="text-button danger"
                              onClick={() => {
                                edit((p) => {
                                  p.shorts = p.shorts.filter(
                                    (s) => s.id !== active.id,
                                  );
                                });
                                setActiveId(
                                  project.shorts.find((s) => s.id !== active.id)
                                    ?.id || "",
                                );
                              }}
                            >
                              Remove this Short
                            </button>
                          </>
                        )}
                      </div>
                      <div className="inspector-footer">
                        {detail.duplicates.some(
                          (d) => d.short_id === active.id,
                        ) && (
                          <div className="crop-warning">
                            This source moment overlaps a previously exported
                            Short. Check your downloads before exporting again.
                          </div>
                        )}
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={active.approved}
                            onChange={(e) =>
                              change({ approved: e.target.checked })
                            }
                          />{" "}
                          Approved for batch export
                        </label>
                        <button
                          className="button secondary full"
                          disabled={!!busy}
                          onClick={() =>
                            run("Rendering preview", () =>
                              queue("preview", { short_id: active.id }),
                            )
                          }
                        >
                          <Play size={15} /> Preview complete Short
                        </button>
                        <button
                          className="button primary full"
                          disabled={!!busy}
                          onClick={() =>
                            run("Exporting Short", () =>
                              queue("export", { short_id: active.id }),
                            )
                          }
                        >
                          <Download size={16} /> Export Short <span>MP4</span>
                        </button>
                        <p className="hint centered">
                          Download it. Share it when you’re ready.
                        </p>
                      </div>
                    </>
                  ) : (
                    <div className="inspector-empty">
                      <Settings2 size={28} />
                      <h3>Make it yours.</h3>
                      <p>
                        Select a moment to adjust framing, captions, and the
                        finishing touches.
                      </p>
                    </div>
                  )
                ) : (
                  <>
                    <div className="section-heading">
                      <h2>Review the edit</h2>
                      <span className="pill">{project.cuts.length}</span>
                    </div>
                    <input
                      placeholder="Search transcript…"
                      aria-label="Search transcript"
                      value={transcriptSearch}
                      onChange={(e) => setTranscriptSearch(e.target.value)}
                    />
                    <div className="episode-review">
                      {detail.transcript.segments
                        .filter((s) =>
                          s.text
                            .toLowerCase()
                            .includes(transcriptSearch.toLowerCase()),
                        )
                        .map((s, i) => (
                          <button
                            className="transcript-segment"
                            key={i}
                            onClick={() => seek(s.start)}
                          >
                            <span>{time(s.start)}</span>
                            {s.text}
                          </button>
                        ))}
                      {project.cuts.map((c, i) => (
                        <article className="cut-card" key={c.id}>
                          <div className="row">
                            <button
                              className="timestamp"
                              onClick={() => seek(c.start)}
                            >
                              {time(c.start)}–{time(c.end)}
                            </button>
                            <span
                              className={`pill ${c.confidence < 0.7 ? "amber" : ""}`}
                            >
                              {Math.round(c.confidence * 100)}%
                            </span>
                          </div>
                          <p>{c.reason}</p>
                          <div className="form-grid">
                            <label>
                              Start
                              <input
                                type="number"
                                step=".01"
                                value={c.start}
                                onChange={(e) =>
                                  edit((p) => {
                                    p.cuts[i].start = Number(e.target.value);
                                  })
                                }
                              />
                            </label>
                            <label>
                              End
                              <input
                                type="number"
                                step=".01"
                                value={c.end}
                                onChange={(e) =>
                                  edit((p) => {
                                    p.cuts[i].end = Number(e.target.value);
                                  })
                                }
                              />
                            </label>
                          </div>
                          <div className="row">
                            <button
                              className="button secondary compact"
                              onClick={() =>
                                edit((p) => {
                                  p.cuts[i].removed = !c.removed;
                                })
                              }
                            >
                              {c.removed ? "Restore" : "Remove"} ·{" "}
                              {time(c.end - c.start)}
                            </button>
                            <button
                              className={`text-button ${c.locked ? "green-text" : ""}`}
                              onClick={() =>
                                edit((p) => {
                                  p.cuts[i].locked = !c.locked;
                                })
                              }
                            >
                              {c.locked ? "Always kept" : "Always keep"}
                            </button>
                          </div>
                          {c.confidence < 0.7 && (
                            <p className="hint">
                              Uncertain edit. Review before rendering.
                            </p>
                          )}
                        </article>
                      ))}
                      {!project.cuts.length && (
                        <p className="hint">
                          No cuts yet. Generate an AI edit plan or add a manual
                          cut below.
                        </p>
                      )}
                    </div>
                    <div className="form-grid">
                      <label>
                        Cut start
                        <input
                          type="number"
                          value={selection.start}
                          onChange={(e) =>
                            setSelection({
                              ...selection,
                              start: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        Cut end
                        <input
                          type="number"
                          value={selection.end}
                          onChange={(e) =>
                            setSelection({
                              ...selection,
                              end: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                    </div>
                    <button
                      className="button secondary full"
                      onClick={() =>
                        edit((p) =>
                          p.cuts.push({
                            ...selection,
                            id: uuid(),
                            reason: "Manual cut",
                            confidence: 1,
                            removed: true,
                            locked: false,
                          }),
                        )
                      }
                    >
                      <Plus size={14} /> Add manual cut
                    </button>
                    <div className="inspector-footer">
                      <button
                        className="button secondary full"
                        disabled={!!busy}
                        onClick={() =>
                          run("Rendering episode preview", () =>
                            queue("preview"),
                          )
                        }
                      >
                        <Play size={15} /> Render edited preview
                      </button>
                      <button
                        className="button primary full"
                        disabled={!!busy}
                        onClick={() =>
                          run("Exporting episode", () => queue("export"))
                        }
                      >
                        <Download size={15} /> Export episode
                      </button>
                    </div>
                  </>
                )}
              </section>
            </div>
            {exportJobs.length > 0 && (
              <section className="exports-section card">
                <div className="section-heading">
                  <h2>
                    <ArrowDownToLine size={18} /> Ready for your next upload
                  </h2>
                  <span className="muted small">
                    Publishing is always manual.
                  </span>
                </div>
                {exportJobs.map((j) => (
                  <div className="export-row" key={j.id}>
                    <span className="export-icon">
                      <Check size={17} />
                    </span>
                    <div>
                      <strong>
                        {(j as Job & { payload?: { short?: Short } }).payload
                          ?.short?.title || project.name}
                      </strong>
                      <small>
                        MP4 ·{" "}
                        {new Date(
                          (j as Job & { created: number }).created * 1000,
                        ).toLocaleString()}
                      </small>
                    </div>
                    <div className="row wrap">
                      {j.result?.files?.map((f) => (
                        <a
                          key={f}
                          className={`button ${f.endsWith(".mp4") ? "primary" : "secondary"} compact`}
                          href={`/api/exports/${j.id}/${f}`}
                          download
                        >
                          {f.endsWith(".mp4") ? <Download size={14} /> : null}
                          {f === "video.mp4"
                            ? "Download MP4"
                            : f === "captions.srt"
                              ? "Captions"
                              : f === "edit-plan.json"
                                ? "Edit plan"
                                : "Title & description"}
                        </a>
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
        {expandedJobs && (
          <section className="jobs-section card">
            <div className="section-heading">
              <h2>Local processing queue</h2>
              <button
                className="icon-button"
                aria-label="Close processing queue"
                onClick={() => setExpandedJobs(false)}
              >
                <X size={16} />
              </button>
            </div>
            {!projectJobs.length && (
              <p className="hint">
                No jobs yet. Upload, transcription, analysis, and rendering
                progress appear here.
              </p>
            )}
            {projectJobs.slice(0, 15).map((j) => (
              <div className="job-row" key={j.id}>
                <div className="row">
                  <span className={`status-dot ${j.status}`} />
                  <strong>{j.kind}</strong>
                  <span className="pill">{j.status}</span>
                  <span className="muted small">
                    {Math.round(j.progress * 100)}%
                  </span>
                  <div className="transport-spacer" />
                  {["queued", "running"].includes(j.status) && (
                    <button
                      className="text-button"
                      onClick={() =>
                        run("Cancelling", () => api(`/jobs/${j.id}/cancel`, {}))
                      }
                    >
                      Cancel
                    </button>
                  )}
                  {["failed", "cancelled"].includes(j.status) && (
                    <button
                      className="text-button"
                      onClick={() =>
                        run("Retrying", () => api(`/jobs/${j.id}/retry`, {}))
                      }
                    >
                      Retry
                    </button>
                  )}
                  {j.status === "complete" &&
                    ["shorts", "episode", "framing"].includes(j.kind) && (
                      <button
                        className="button ai-button compact"
                        onClick={() =>
                          run("Applying suggestions", () => apply(j))
                        }
                      >
                        Load{" "}
                        {j.kind === "framing"
                          ? "framing"
                          : `suggestions (${j.result?.proposals?.length || 0})`}
                      </button>
                    )}
                </div>
                <p>{j.message}</p>
                {j.status === "running" && (
                  <progress value={j.progress} max="1" />
                )}
                {(j.result?.proposals || j.result?.framing) && (
                  <details>
                    <summary>Review saved proposals</summary>
                    <pre>
                      {JSON.stringify(
                        j.result.proposals || j.result.framing,
                        null,
                        2,
                      )}
                    </pre>
                  </details>
                )}
              </div>
            ))}
          </section>
        )}
        <footer className="page-footer">
          <span>
            <ShieldCheck size={13} /> Your source is always safe. Every edit is
            a new possibility.
          </span>
          <span>
            LET’S PLAY EDITOR <i> / </i> LOCAL STUDIO
          </span>
        </footer>
      </main>
      {busy && (
        <div className="busy-pill">
          <LoaderCircle className="spin" size={16} />
          {busy}
        </div>
      )}
    </div>
  );
}

function RegionFields({
  region,
  change,
}: {
  region: Region;
  change: (r: Region) => void;
}) {
  return (
    <div className="region-fields">
      {(["x", "y", "w", "h"] as const).map((k) => (
        <label key={k}>
          {{ x: "Left", y: "Top", w: "Width", h: "Height" }[k]} %
          <input
            type="number"
            min={k === "w" || k === "h" ? 1 : 0}
            max="100"
            step=".1"
            value={Number((region[k] * 100).toFixed(1))}
            onChange={(e) => {
              const n = Math.max(
                k === "w" || k === "h" ? 0.01 : 0,
                Math.min(1, Number(e.target.value) / 100),
              );
              const r = { ...region, [k]: n };
              if (k === "x") r.x = Math.min(n, 1 - r.w);
              if (k === "y") r.y = Math.min(n, 1 - r.h);
              if (k === "w") r.w = Math.min(n, 1 - r.x);
              if (k === "h") r.h = Math.min(n, 1 - r.y);
              change(r);
            }}
          />
        </label>
      ))}
    </div>
  );
}

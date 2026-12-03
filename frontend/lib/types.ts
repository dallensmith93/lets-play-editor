export type Interval = { start: number; end: number };
export type Word = Interval & { text: string };
export type Segment = Interval & { text: string; words: Word[] };
export type Region = { x: number; y: number; w: number; h: number };
export type Cut = Interval & {
  id: string;
  reason: string;
  confidence: number;
  removed: boolean;
  locked: boolean;
};
export type Short = Interval & {
  id: string;
  title: string;
  reason: string;
  confidence: number | null;
  hook: string;
  description: string;
  source: "raw" | "episode" | "manual";
  intervals: Interval[];
  approved: boolean;
  layout: "crop" | "fit" | "facecam" | "split";
  game: Region;
  face: Region;
  game_dest: Region;
  face_dest: Region;
  facecam_id: string | null;
  facecam_offset: number;
  keyframes: { time: number; x: number; y: number }[];
  captions: Segment[];
  caption_style: {
    enabled: boolean;
    preset: "clean" | "boxed" | "highlight";
    font: string;
    size: number;
    y: number;
    color: string;
    accent: string;
    active_word: boolean;
    profanity_filter: boolean;
  };
  audio_track: number;
  volume: number;
  zoom: number;
};
export type Settings = {
  goal: string;
  target_minutes: number;
  intensity: string;
  style: string;
  preserve_cutscenes: boolean;
  preserve_bosses: boolean;
  preserve_discoveries: boolean;
};
export type Project = {
  id: string;
  name: string;
  media_id: string;
  settings: Settings;
  cuts: Cut[];
  shorts: Short[];
  revision: number;
};
export type Media = {
  id: string;
  name: string;
  file: string;
  proxy?: string;
  status: string;
  metadata?: {
    duration: number;
    width: number;
    height: number;
    fps: string;
    audio_tracks: {
      index: number;
      title: string;
      codec: string;
      channels: number;
    }[];
  };
};
export type Export = {
  id: string;
  short_id: string | null;
  files: string[];
  created: number;
};
export type Job = {
  id: string;
  kind: string;
  project_id: string;
  status: string;
  progress: number;
  message: string;
  result?: {
    files?: string[];
    export_id?: string;
    proposals?: unknown[];
    base_revision?: number;
    framing?: {
      keyframes: { time: number; x: number; y: number }[];
      caption_y: number;
      warnings: string[];
      explanation: string;
      confidence: number;
    };
  };
};
export type Capabilities = {
  ffmpeg: boolean;
  ffprobe: boolean;
  transcription: boolean;
  analysis: boolean;
  send_frames: boolean;
  model: string;
  local_model: string;
};
export async function api<T>(
  path: string,
  body?: unknown,
  method?: string,
): Promise<T> {
  const res = await fetch("/api" + path, {
    method: method || (body === undefined ? "GET" : "POST"),
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(
      typeof data.detail === "string"
        ? data.detail
        : JSON.stringify(data.detail),
    );
  }
  return res.json();
}
export const time = (n: number) =>
  `${Math.floor(n / 60)
    .toString()
    .padStart(2, "0")}:${Math.floor(n % 60)
    .toString()
    .padStart(2, "0")}`;
export const lengthOf = (s: Short) =>
  s.intervals.length
    ? s.intervals.reduce((a, i) => a + i.end - i.start, 0)
    : s.end - s.start;
export function shortCaptions(
  segments: Segment[],
  start: number,
  end: number,
): Segment[] {
  return segments
    .filter((s) => s.end > start && s.start < end)
    .flatMap((s) =>
      s.words.length <= 6
        ? [s]
        : Array.from({ length: Math.ceil(s.words.length / 6) }, (_, i) => {
            const words = s.words.slice(i * 6, i * 6 + 6);
            return {
              start: words[0].start,
              end: words.at(-1)!.end,
              text: words.map((w) => w.text).join(" "),
              words,
            };
          }).filter((s) => s.end > start && s.start < end),
    );
}
export function kept(cuts: Cut[], duration: number): Interval[] {
  let cursor = 0;
  const result: Interval[] = [];
  for (const c of [...cuts].sort((a, b) => a.start - b.start)) {
    if (!c.removed || c.locked) continue;
    if (c.start > cursor) result.push({ start: cursor, end: c.start });
    cursor = c.end;
  }
  if (cursor < duration) result.push({ start: cursor, end: duration });
  return result;
}
export function localTime(spans: Interval[], sourceTime: number) {
  let offset = 0;
  for (const i of spans) {
    if (sourceTime >= i.start && sourceTime <= i.end)
      return offset + sourceTime - i.start;
    offset += i.end - i.start;
  }
  return 0;
}
export function sourceTime(spans: Interval[], local: number) {
  let offset = 0;
  for (const i of spans) {
    if (local <= offset + i.end - i.start) return i.start + local - offset;
    offset += i.end - i.start;
  }
  return spans.at(-1)?.end || 0;
}

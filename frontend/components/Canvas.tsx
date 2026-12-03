"use client";
import { useEffect, useRef, useState } from "react";
import type { Media, Region, Short } from "../lib/types";
import { localTime } from "../lib/types";

function VideoLayer({
  url,
  region,
  width,
  height,
  t,
  playing,
  cover = false,
  position = { x: 0.5, y: 0.5 },
}: {
  url: string;
  region: Region;
  width: number;
  height: number;
  t: number;
  playing: boolean;
  cover?: boolean;
  position?: { x: number; y: number };
}) {
  const box = useRef<HTMLDivElement>(null),
    video = useRef<HTMLVideoElement>(null);
  const [size, setSize] = useState({ w: 300, h: 400 });
  useEffect(() => {
    if (!box.current) return;
    const o = new ResizeObserver(([e]) =>
      setSize({ w: e.contentRect.width, h: e.contentRect.height }),
    );
    o.observe(box.current);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (Math.abs(v.currentTime - t) > 0.25) v.currentTime = Math.max(0, t);
    if (playing) v.play().catch(() => {});
    else v.pause();
  }, [t, playing, url]);
  const scale = (cover ? Math.max : Math.min)(
    size.w / (width * region.w),
    size.h / (height * region.h),
  );
  const w = width * scale,
    h = height * scale;
  return (
    <div ref={box} className="video-layer">
      <video
        ref={video}
        src={url}
        muted
        playsInline
        preload="metadata"
        onLoadedMetadata={() => {
          if (video.current) video.current.currentTime = t;
        }}
        style={{
          position: "absolute",
          width: w,
          height: h,
          maxWidth: "none",
          left: (size.w - w * region.w) * position.x - region.x * w,
          top: (size.h - h * region.h) * position.y - region.y * h,
        }}
      />
    </div>
  );
}

function DragBox({
  region,
  onChange,
  label,
  children,
  enabled,
}: {
  region: Region;
  onChange: (r: Region) => void;
  label: string;
  children: React.ReactNode;
  enabled: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  function start(e: React.PointerEvent, resize = false) {
    if (!enabled || !root.current) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = root.current.parentElement!.getBoundingClientRect(),
      x = e.clientX,
      y = e.clientY,
      original = { ...region };
    const target = e.currentTarget;
    function move(ev: PointerEvent) {
      const dx = (ev.clientX - x) / rect.width,
        dy = (ev.clientY - y) / rect.height;
      onChange(
        resize
          ? {
              ...original,
              w: Math.min(1 - original.x, Math.max(0.08, original.w + dx)),
              h: Math.min(1 - original.y, Math.max(0.08, original.h + dy)),
            }
          : {
              ...original,
              x: Math.max(0, Math.min(1 - original.w, original.x + dx)),
              y: Math.max(0, Math.min(1 - original.h, original.y + dy)),
            },
      );
    }
    function end() {
      target.removeEventListener("pointermove", move as EventListener);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
    }
    target.addEventListener("pointermove", move as EventListener);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
  }
  return (
    <div
      ref={root}
      className={`drag-box ${enabled ? "draggable" : ""}`}
      onPointerDown={(e) => start(e)}
      style={{
        left: `${region.x * 100}%`,
        top: `${region.y * 100}%`,
        width: `${region.w * 100}%`,
        height: `${region.h * 100}%`,
      }}
    >
      {children}
      {enabled && (
        <>
          <span className="region-label">{label}</span>
          <button
            aria-label={`Resize ${label}`}
            className="resize-handle"
            onPointerDown={(e) => start(e, true)}
          />
        </>
      )}
    </div>
  );
}

export default function Canvas({
  short,
  media,
  faceMedia,
  t,
  playing,
  safe,
  change,
  selectFace = false,
}: {
  short: Short;
  media: Media;
  faceMedia?: Media;
  t: number;
  playing: boolean;
  safe: boolean;
  change: (patch: Partial<Short>) => void;
  selectFace?: boolean;
}) {
  const meta = media.metadata!,
    url = `/api/media/${media.id}/video`,
    full = { x: 0, y: 0, w: 1, h: 1 };
  const spans = short.intervals.length ? short.intervals : [short],
    local = localTime(spans, t);
  const frames = [...short.keyframes].sort((a, b) => a.time - b.time);
  let pos = { x: 0.5, y: 0.5 };
  if (frames.length) {
    const a = [...frames].reverse().find((k) => k.time <= local) || frames[0],
      b = frames.find((k) => k.time > local) || a;
    const p = a === b ? 0 : Math.max(0, (local - a.time) / (b.time - a.time));
    pos = { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p };
  }
  const caption = short.captions.find((c) => c.start <= t && c.end > t),
    style = short.caption_style;
  const filtered = (text: string) =>
    style.profanity_filter
      ? text.replace(
          /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*)\b/gi,
          (m) => m[0] + "*".repeat(m.length - 1),
        )
      : text;
  const gameDest =
    short.layout === "split"
      ? short.game_dest
      : { x: 0, y: 0.34, w: 1, h: 0.66 };
  const faceDest =
    short.layout === "split" ? short.face_dest : { x: 0, y: 0, w: 1, h: 0.34 };
  if (selectFace)
    return (
      <div
        className="source-selection"
        style={{ aspectRatio: `${meta.width}/${meta.height}` }}
      >
        <VideoLayer
          url={url}
          region={full}
          width={meta.width}
          height={meta.height}
          t={t}
          playing={false}
        />
        <DragBox
          label="Embedded facecam"
          region={short.face}
          onChange={(face) => change({ face })}
          enabled
        >
          <div className="selection-fill" />
        </DragBox>
      </div>
    );
  return (
    <div className="phone-canvas">
      <div
        className="canvas-content"
        style={{ transform: `scale(${short.zoom})` }}
      >
        {short.layout === "fit" && (
          <div className="blur-layer">
            <VideoLayer
              url={url}
              region={full}
              width={meta.width}
              height={meta.height}
              t={t}
              playing={playing}
              cover
            />
          </div>
        )}
        {["fit", "crop"].includes(short.layout) ? (
          <VideoLayer
            url={url}
            region={short.game}
            width={meta.width}
            height={meta.height}
            t={t}
            playing={playing}
            cover={short.layout === "crop"}
            position={pos}
          />
        ) : (
          <>
            <DragBox
              label="Gameplay"
              region={gameDest}
              onChange={(game_dest) => change({ game_dest })}
              enabled={short.layout === "split"}
            >
              <VideoLayer
                url={url}
                region={short.game}
                width={meta.width}
                height={meta.height}
                t={t}
                playing={playing}
              />
            </DragBox>
            <DragBox
              label="Facecam"
              region={faceDest}
              onChange={(face_dest) => change({ face_dest })}
              enabled={short.layout === "split"}
            >
              <VideoLayer
                url={faceMedia ? `/api/media/${faceMedia.id}/video` : url}
                region={faceMedia ? full : short.face}
                width={faceMedia?.metadata?.width || meta.width}
                height={faceMedia?.metadata?.height || meta.height}
                t={faceMedia ? t + short.facecam_offset : t}
                playing={playing}
              />
            </DragBox>
          </>
        )}
      </div>
      {short.hook && local < 3 && (
        <div className="canvas-hook">{short.hook}</div>
      )}
      {style.enabled && caption && (
        <div
          className={`canvas-caption ${style.preset}`}
          style={{
            bottom: `${(1 - style.y) * 100}%`,
            fontFamily: style.font,
            fontSize: `${style.size / 10.8}cqw`,
            color: style.color,
          }}
        >
          {caption.words.length
            ? caption.words.map((w, i) => (
                <span
                  key={i}
                  style={{
                    color:
                      style.active_word && w.start <= t && w.end > t
                        ? style.accent
                        : undefined,
                  }}
                >
                  {filtered(w.text)}{" "}
                </span>
              ))
            : filtered(caption.text)}
        </div>
      )}
      {safe && (
        <div className="safe-overlay">
          <span>CAPTION & CONTENT SAFE AREA</span>
          <div className="safe-right">UI</div>
          <div className="safe-bottom">
            Keep important content above this line
          </div>
        </div>
      )}
    </div>
  );
}

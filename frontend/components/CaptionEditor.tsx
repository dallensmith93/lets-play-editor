"use client";
import { useState } from "react";
import { Short, Segment, time } from "../lib/types";
export default function CaptionEditor({
  short,
  change,
  seek,
}: {
  short: Short;
  change: (patch: Partial<Short>) => void;
  seek: (t: number) => void;
}) {
  const [expanded, setExpanded] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const cs = short.caption_style;
  const style = (patch: Partial<typeof cs>) =>
    change({ caption_style: { ...cs, ...patch } });
  function segment(index: number, patch: Partial<Segment>) {
    change({
      captions: short.captions.map((c, i) =>
        i === index ? { ...c, ...patch } : c,
      ),
    });
  }
  return (
    <>
      <div className="section-heading">
        <h3>Captions</h3>
        <label className="switch">
          <input
            type="checkbox"
            checked={cs.enabled}
            onChange={(e) => style({ enabled: e.target.checked })}
          />{" "}
          Enabled
        </label>
      </div>
      <div className="caption-presets">
        {(["clean", "boxed", "highlight"] as const).map((p) => (
          <button
            key={p}
            className={cs.preset === p ? "selected" : ""}
            onClick={() => style({ preset: p, active_word: p === "highlight" })}
          >
            <span className={p}>Your next great moment</span>
            <small>{p}</small>
          </button>
        ))}
      </div>
      <div className="form-grid">
        <label>
          Font
          <select
            value={cs.font}
            onChange={(e) => style({ font: e.target.value })}
          >
            <option>Arial</option>
            <option>Verdana</option>
            <option>Georgia</option>
          </select>
        </label>
        <label>
          Size
          <input
            type="number"
            min="24"
            max="100"
            value={cs.size}
            onChange={(e) => style({ size: Number(e.target.value) })}
          />
        </label>
        <label>
          Text color
          <input
            type="color"
            value={cs.color}
            onChange={(e) => style({ color: e.target.value })}
          />
        </label>
        <label>
          Highlight
          <input
            type="color"
            value={cs.accent}
            onChange={(e) => style({ accent: e.target.value })}
          />
        </label>
      </div>
      <label>
        Caption position{" "}
        <input
          type="range"
          min=".1"
          max=".88"
          step=".01"
          value={cs.y}
          onChange={(e) => style({ y: Number(e.target.value) })}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={cs.active_word}
          onChange={(e) => style({ active_word: e.target.checked })}
        />{" "}
        Highlight active word
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={cs.profanity_filter}
          onChange={(e) => style({ profanity_filter: e.target.checked })}
        />{" "}
        Filter common profanity in captions
      </label>
      <div className="section-heading">
        <h3>Transcript corrections</h3>
        <span className="muted">{short.captions.length} segments</span>
      </div>
      <input
        aria-label="Search captions"
        placeholder="Search actual speech…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {!short.captions.length && (
        <p className="hint">
          Generate a transcript in the media workspace, or import a timestamped
          JSON transcript. New Shorts reuse that transcript. No captions are
          invented.
        </p>
      )}
      <div className="caption-list">
        {short.captions.map(
          (c, i) =>
            c.text.toLowerCase().includes(search.toLowerCase()) && (
              <div key={i} className="caption-row">
                <div className="row">
                  <button className="timestamp" onClick={() => seek(c.start)}>
                    {time(c.start)}
                  </button>
                  <button
                    className="text-button"
                    onClick={() => setExpanded(expanded === i ? null : i)}
                  >
                    {c.words.length ? "Edit word timing" : "Segment timing"}
                  </button>
                </div>
                <textarea
                  aria-label={`Caption ${i + 1}`}
                  value={c.text}
                  onChange={(e) =>
                    segment(i, { text: e.target.value, words: [] })
                  }
                />
                {expanded === i && (
                  <>
                    <p className="hint">
                      Editing the sentence clears word timing. Edit individual
                      words below to preserve it.
                    </p>
                    <div className="form-grid">
                      <label>
                        Start (source seconds)
                        <input
                          type="number"
                          step=".01"
                          value={c.start}
                          onChange={(e) =>
                            segment(i, { start: Number(e.target.value) })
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
                            segment(i, { end: Number(e.target.value) })
                          }
                        />
                      </label>
                    </div>
                    {c.words.map((w, j) => (
                      <div className="word-row" key={j}>
                        <input
                          aria-label={`Word ${j + 1}`}
                          value={w.text}
                          onChange={(e) => {
                            const words = c.words.map((a, k) =>
                              k === j ? { ...a, text: e.target.value } : a,
                            );
                            segment(i, {
                              words,
                              text: words.map((a) => a.text).join(" "),
                            });
                          }}
                        />
                        <input
                          aria-label={`Word ${j + 1} start`}
                          type="number"
                          step=".01"
                          value={w.start}
                          onChange={(e) =>
                            segment(i, {
                              words: c.words.map((a, k) =>
                                k === j
                                  ? { ...a, start: Number(e.target.value) }
                                  : a,
                              ),
                            })
                          }
                        />
                        <input
                          aria-label={`Word ${j + 1} end`}
                          type="number"
                          step=".01"
                          value={w.end}
                          onChange={(e) =>
                            segment(i, {
                              words: c.words.map((a, k) =>
                                k === j
                                  ? { ...a, end: Number(e.target.value) }
                                  : a,
                              ),
                            })
                          }
                        />
                      </div>
                    ))}
                  </>
                )}
              </div>
            ),
        )}
      </div>
    </>
  );
}

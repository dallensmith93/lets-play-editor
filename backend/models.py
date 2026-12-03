from __future__ import annotations

import math
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator


class Model(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False, extra='forbid')


class Interval(Model):
    start: float = Field(ge=0)
    end: float = Field(gt=0)

    @model_validator(mode='after')
    def ordered(self):
        if self.end <= self.start:
            raise ValueError('End must be after start')
        return self


class Word(Interval):
    text: str = Field(max_length=200)


class Segment(Interval):
    text: str = Field(max_length=10000)
    words: list[Word] = Field(default_factory=list)


class Cut(Interval):
    id: str
    reason: str = Field(default='Manual cut', max_length=1000)
    confidence: float = Field(default=1, ge=0, le=1)
    removed: bool = True
    locked: bool = False


class Region(Model):
    x: float = Field(default=0, ge=0, le=1)
    y: float = Field(default=0, ge=0, le=1)
    w: float = Field(default=1, gt=0, le=1)
    h: float = Field(default=1, gt=0, le=1)

    @model_validator(mode='after')
    def within(self):
        if self.x + self.w > 1.00001 or self.y + self.h > 1.00001:
            raise ValueError('Region must be inside the frame')
        return self


class Keyframe(Model):
    time: float = Field(ge=0)
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)


class CaptionStyle(Model):
    enabled: bool = True
    preset: Literal['clean', 'boxed', 'highlight'] = 'clean'
    font: Literal['Arial', 'Verdana', 'Georgia'] = 'Arial'
    size: int = Field(default=58, ge=24, le=100)
    y: float = Field(default=.73, ge=.1, le=.88)
    color: str = Field(default='#FFFFFF', pattern=r'^#[0-9a-fA-F]{6}$')
    accent: str = Field(default='#C4F76A', pattern=r'^#[0-9a-fA-F]{6}$')
    active_word: bool = False
    profanity_filter: bool = False


class Short(Interval):
    id: str
    title: str = Field(default='Untitled Short', max_length=200)
    reason: str = Field(default='Manually selected source moment', max_length=2000)
    confidence: float | None = Field(default=None, ge=0, le=1)
    hook: str = Field(default='', max_length=200)
    description: str = Field(default='', max_length=2000)
    source: Literal['raw', 'episode', 'manual'] = 'manual'
    # A Short from an episode may span several kept source intervals.
    intervals: list[Interval] = Field(default_factory=list)
    approved: bool = False
    layout: Literal['crop', 'fit', 'facecam', 'split'] = 'fit'
    game: Region = Field(default_factory=Region)
    face: Region = Field(default_factory=lambda: Region(x=.75, y=0, w=.25, h=.3))
    game_dest: Region = Field(default_factory=lambda: Region(x=0, y=.36, w=1, h=.5))
    face_dest: Region = Field(default_factory=lambda: Region(x=.1, y=.05, w=.8, h=.27))
    facecam_id: str | None = None
    facecam_offset: float = Field(default=0, ge=-86400, le=86400)
    keyframes: list[Keyframe] = Field(default_factory=list)
    captions: list[Segment] = Field(default_factory=list)
    caption_style: CaptionStyle = Field(default_factory=CaptionStyle)
    audio_track: int = Field(default=0, ge=0, le=32)
    volume: float = Field(default=1, ge=0, le=3)
    zoom: float = Field(default=1, ge=1, le=1.2)


class Settings(Model):
    goal: str = Field(default='', max_length=1000)
    target_minutes: int = Field(default=25, ge=1, le=180)
    intensity: Literal['light', 'balanced', 'aggressive'] = 'balanced'
    style: Literal['relaxed', 'story', 'funny', 'walkthrough'] = 'story'
    preserve_cutscenes: bool = True
    preserve_bosses: bool = True
    preserve_discoveries: bool = True


class Project(Model):
    id: str
    name: str = Field(max_length=200)
    media_id: str
    settings: Settings = Field(default_factory=Settings)
    cuts: list[Cut] = Field(default_factory=list)
    shorts: list[Short] = Field(default_factory=list)
    revision: int = 0


def validate_intervals(intervals, duration, disjoint=True):
    previous = 0.0
    for item in sorted(intervals, key=lambda c: c.start):
        if not math.isfinite(item.start) or not math.isfinite(item.end):
            raise ValueError('Timestamps must be finite')
        if item.start < 0 or item.end <= item.start or item.end > duration + .01:
            raise ValueError(f'Invalid interval {item.start}–{item.end} for {duration}s source')
        if disjoint and item.start < previous - .001:
            raise ValueError('Intervals cannot overlap')
        previous = item.end


def kept_intervals(cuts, duration):
    validate_intervals(cuts, duration)
    result, cursor = [], 0.0
    for cut in sorted(cuts, key=lambda c: c.start):
        if not cut.removed or cut.locked:
            continue
        if cut.start > cursor:
            result.append(Interval(start=cursor, end=cut.start))
        cursor = cut.end
    if cursor < duration:
        result.append(Interval(start=cursor, end=duration))
    if not result:
        raise ValueError('The edit removes the entire source')
    return result


def short_intervals(short, duration):
    intervals = short.intervals or [Interval(start=short.start, end=short.end)]
    validate_intervals(intervals, duration)
    if intervals[0].start < short.start - .01 or intervals[-1].end > short.end + .01:
        raise ValueError('Short intervals must be inside its bounds')
    return intervals


def timeline_slice(kept, start, end):
    result, cursor = [], 0.0
    for item in kept:
        length = item.end - item.start
        a, b = max(start, cursor), min(end, cursor + length)
        if b > a:
            result.append(Interval(start=item.start + a - cursor, end=item.start + b - cursor))
        cursor += length
    if not result or end > cursor + .01:
        raise ValueError('Selection is outside the edited episode')
    return result

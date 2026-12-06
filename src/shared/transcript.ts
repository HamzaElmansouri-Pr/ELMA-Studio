import { z } from 'zod';
import { TimeSchema, add, compare, frameTime, framesFloor, seconds, subtract, time, zero } from './time.ts';
import type { Fps, Time } from './time.ts';
import { TextStyleSchema, defaultText } from './text.ts';
import type { TextStyle } from './text.ts';

const uuid = z.uuid();
const confidence = z.number().min(0).max(1);

export const WordSchema = z.strictObject({
  text: z.string().min(1).max(120), start: TimeSchema, duration: TimeSchema, confidence: confidence.optional(),
});
export const SegmentSchema = z.strictObject({
  id: uuid, start: TimeSchema, duration: TimeSchema, text: z.string().max(4000),
  confidence: confidence.optional(), words: z.array(WordSchema).max(400).optional(),
});
export const TranscriptSchema = z.strictObject({
  id: uuid, assetId: uuid, language: z.string().min(2).max(16), model: z.string().min(1).max(120),
  createdAt: z.iso.datetime(), source: z.strictObject({ size: z.number().int().nonnegative(), mtimeMs: z.number().nonnegative() }),
  segments: z.array(SegmentSchema).max(5000),
});
export type Word = z.infer<typeof WordSchema>;
export type Segment = z.infer<typeof SegmentSchema>;
export type Transcript = z.infer<typeof TranscriptSchema>;

export interface TranscriptionStatus {
  available: boolean; binary: string | null; model: string | null; modelBytes: number | null; detail: string;
}
export interface TranscriptionJob {
  id: string; assetId: string; status: 'running' | 'succeeded' | 'failed' | 'cancelled';
  phase: string; progress: number; transcript: Transcript | null; error: string | null; elapsedMs: number;
}

export const languages = ['en', 'fr', 'ar', 'ary'] as const;
export type Language = typeof languages[number];
export const languageNames: Record<Language, string> = { en: 'English', fr: 'French', ar: 'Arabic', ary: 'Moroccan Darija' };

// Darija has no dedicated Whisper token; it is transcribed through Arabic and flagged as uncertain.
export const languageSupport: Record<Language, { model: 'multilingual' | 'english-only'; note: string }> = {
  en: { model: 'english-only', note: 'Use an English-only or multilingual model.' },
  fr: { model: 'multilingual', note: 'Requires a multilingual model.' },
  ar: { model: 'multilingual', note: 'Requires a multilingual model.' },
  ary: { model: 'multilingual', note: 'No Darija token exists; Arabic output is approximate and needs correction.' },
};

const stamp = (value: Time) => {
  const total = Math.max(0, Math.round(seconds(value) * 1000));
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(Math.floor(total / 3600000))}:${pad(Math.floor(total / 60000) % 60)}:${pad(Math.floor(total / 1000) % 60)},${pad(total % 1000, 3)}`;
};

export function toSrt(segments: Segment[]): string {
  return segments.map((segment, index) =>
    `${index + 1}\n${stamp(segment.start)} --> ${stamp(add(segment.start, segment.duration))}\n${segment.text.trim()}\n`).join('\n');
}

export function toVtt(segments: Segment[]): string {
  return 'WEBVTT\n\n' + segments.map((segment, index) =>
    `${index + 1}\n${stamp(segment.start).replace(',', '.')} --> ${stamp(add(segment.start, segment.duration)).replace(',', '.')}\n${segment.text.trim()}\n`).join('\n');
}

// Cues reuse the existing text-clip contract: frame-aligned, ordered and non-overlapping.
export function transcriptCues(transcript: Transcript, fps: Fps, style?: Partial<TextStyle>): { start: Time; duration: Time; text: TextStyle }[] {
  const cues: { start: Time; duration: Time; text: TextStyle }[] = [];
  let previousEnd = zero;
  for (const segment of transcript.segments) {
    const content = segment.text.trim();
    if (!content) continue;
    const start = frameTime(framesFloor(segment.start, fps), fps);
    const end = frameTime(framesFloor(add(segment.start, segment.duration), fps), fps);
    if (compare(start, previousEnd) < 0) continue;
    if (compare(end, start) <= 0) continue;
    previousEnd = end;
    cues.push({ start, duration: subtract(end, start),
      text: TextStyleSchema.parse({ ...defaultText, content: content.slice(0, 4000), fontSize: 40, anchor: 'bottom', background: true, ...style }) });
    if (cues.length === 512) break;
  }
  return cues;
}

const fillers = new Set(['um', 'uh', 'erm', 'hmm', 'mm', 'euh', 'heu', 'ben', 'voilà', 'يعني', 'اه', 'امم']);
export interface CutSuggestion { kind: 'pause' | 'filler'; start: Time; duration: Time; reason: string; segmentIds: string[] }

// Editorial suggestions only: nothing is applied until the user issues a normal editing command.
export function suggestCuts(transcript: Transcript, fps: Fps, minimumPause = 0.7): CutSuggestion[] {
  const suggestions: CutSuggestion[] = [];
  const segments = transcript.segments;
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index];
    const next = segments[index + 1];
    if (next) {
      const gap = subtract(next.start, add(segment.start, segment.duration));
      if (seconds(gap) >= minimumPause) suggestions.push({ kind: 'pause', start: add(segment.start, segment.duration),
        duration: frameTime(framesFloor(gap, fps), fps), reason: `Silence of ${seconds(gap).toFixed(2)} s before the next segment.`, segmentIds: [segment.id, next.id] });
    }
    const words = segment.words ?? [];
    const tokens = words.length ? words : segment.text.split(/\s+/).filter(Boolean).map((text, i, all) => ({
      text, start: add(segment.start, time(BigInt(segment.duration.numerator) * BigInt(i), BigInt(segment.duration.denominator) * BigInt(all.length))),
      duration: time(BigInt(segment.duration.numerator), BigInt(segment.duration.denominator) * BigInt(all.length)) }));
    for (const word of tokens) {
      const normalized = word.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      if (fillers.has(normalized) && compare(word.duration, zero) > 0)
        suggestions.push({ kind: 'filler', start: word.start, duration: word.duration, reason: `Filler word “${word.text}”.`, segmentIds: [segment.id] });
    }
  }
  return suggestions.sort((a, b) => compare(a.start, b.start));
}

export function transcriptText(transcript: Transcript, query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return transcript.segments.filter(s => s.text.toLowerCase().includes(needle)).map(s => s.id);
}

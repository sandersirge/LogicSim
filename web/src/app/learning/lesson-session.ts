// The lesson being done: which step, what is done, hints shown, what Check said. A port of the
// logic of gui/lesson_panel.cpp without the drawing; the lesson panel shows it. Steps are also
// checked quietly whenever the circuit changes, so a finished step is noticed without Check.

import { Document } from '../engine/circuit';
import { Lesson, runCheck } from '../engine/lesson';
import { LessonProgress, Progress } from '../engine/progress';

export class LessonSession {
  step = 0;
  readonly done: boolean[];
  readonly hintsShown: number[];
  /** What Check found wrong ('' = nothing to say) */
  message = '';
  finished = false;
  private checkedRevision = -1;

  /** Starts at `step`; the steps before it count as done (a lesson continued) */
  constructor(
    readonly lesson: Lesson,
    step: number,
    private readonly progress: Progress,
    private readonly saved: () => void = () => {},
  ) {
    this.done = lesson.steps.map(() => false);
    this.hintsShown = lesson.steps.map(() => 0);
    this.step = Math.min(Math.max(step, 0), lesson.steps.length - 1);
    for (let i = 0; i < this.step; i++) this.done[i] = true;
  }

  /** Where a lesson continues: the first step not done (step 0 when it was finished before) */
  static resumeStep(lesson: Lesson, progress: LessonProgress): number {
    if (progress.completed) return 0;
    return Math.min(Math.max(progress.steps, 0), lesson.steps.length - 1);
  }

  /** The circuit to start step `step` with: the latest solution before it, or the start circuit */
  static resumeCircuit(lesson: Lesson, step: number): Document {
    for (let i = Math.min(step, lesson.steps.length) - 1; i >= 0; i--) {
      const solution = lesson.steps[i].solution;
      if (solution) return solution;
    }
    return lesson.start;
  }

  get count(): number {
    return this.lesson.steps.length;
  }
  get doneCount(): number {
    return this.done.filter((d) => d).length;
  }
  get current() {
    return this.lesson.steps[this.step];
  }
  get hasCheck(): boolean {
    return this.current.check.type !== 'none';
  }
  get isDone(): boolean {
    return this.done[this.step];
  }
  get isLast(): boolean {
    return this.step === this.count - 1;
  }
  /** Next / Finish works: the step is done, or it is only read */
  get canGoOn(): boolean {
    return this.isDone || !this.hasCheck;
  }
  /** The hints shown so far for this step */
  get hints(): string[] {
    return this.current.hints.slice(0, this.hintsShown[this.step]);
  }
  get moreHints(): boolean {
    return this.hintsShown[this.step] < this.current.hints.length;
  }

  /** The circuit "Show me" puts on the canvas: this step's solution, or the latest before it */
  solution(): Document | undefined {
    for (let i = this.step; i >= 0; i--) {
      const solution = this.lesson.steps[i].solution;
      if (solution) return solution;
    }
    return undefined;
  }

  check(doc: Document): void {
    const result = runCheck(this.current.check, doc);
    if (result.passed) this.passed();
    else this.message = result.message;
  }

  /** Checks the current step again, quietly, when the circuit changed (revision differs) */
  update(doc: Document, revision: number): boolean {
    if (revision === this.checkedRevision || this.finished) return false;
    this.checkedRevision = revision;
    if (!this.hasCheck || this.isDone) return false;
    const result = runCheck(this.current.check, doc);
    if (result.passed) {
      this.passed();
      return true;
    }
    if (this.message !== '') this.message = result.message; // keep an earlier message up to date
    return false;
  }

  next(): void {
    if (!this.canGoOn) return;
    if (!this.hasCheck && !this.isDone) this.passed(); // a step that is only read is done once read
    this.message = '';
    if (this.isLast) {
      this.finished = true;
    } else {
      this.step++;
      this.checkedRevision = -1; // check the next step against the circuit as it is
    }
  }

  back(): void {
    if (this.step > 0) {
      this.step--;
      this.message = '';
    }
  }

  showHint(): void {
    if (!this.moreHints) return;
    this.hintsShown[this.step]++;
    this.progress.hintShown(this.lesson);
    this.saved();
  }

  /** "Show me" counts as a hint; returns the circuit to put on the canvas */
  showMe(): Document | undefined {
    const solution = this.solution();
    if (solution) {
      this.progress.hintShown(this.lesson);
      this.saved();
    }
    return solution;
  }

  /** "Look at the steps again" after the end */
  review(): void {
    this.finished = false;
    this.step = 0;
  }

  private passed(): void {
    this.done[this.step] = true;
    this.message = '';
    this.progress.completeStep(this.lesson, this.step);
    this.saved();
  }
}

/** Lesson text: paragraphs separated by blank lines; a paragraph whose lines all start with '|' is
 *  a table (the first row is the header, a |---| row is skipped) */
export type Block = { kind: 'text'; text: string } | { kind: 'table'; header: string[]; rows: string[][] };

export function lessonBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const paragraph of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = paragraph.split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;
    if (lines.every((l) => l.trim().startsWith('|'))) {
      const rows = lines.filter((l) => !/^[\s|:-]+$/.test(l)).map(cells);
      if (rows.length > 0 && rows[0].length > 0) blocks.push({ kind: 'table', header: rows[0], rows: rows.slice(1) });
    } else {
      blocks.push({ kind: 'text', text: lines.join('\n') });
    }
  }
  return blocks;
}

/** "| a | b |" -> ["a", "b"] */
function cells(line: string): string[] {
  const parts = line.trim().split('|').map((c) => c.trim());
  parts.shift(); // before the first '|'
  if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

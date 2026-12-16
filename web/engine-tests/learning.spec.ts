// The lesson panel's logic and the tour, without the GUI, on the real course.
import { beforeAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

import { Course, loadCourse } from '../src/app/engine/lesson';
import { Progress, loadProgress, saveProgress } from '../src/app/engine/progress';
import { LessonSession, lessonBlocks } from '../src/app/learning/lesson-session';
import { Tour, TourState } from '../src/app/learning/tour';
import { LESSONS, readText } from './bench';

let course: Course;

beforeAll(async () => {
  const read = async (file: string) => (existsSync(join(LESSONS, file)) ? readText(join(LESSONS, file)) : null);
  course = await loadCourse(await read('course.json'), (id) => read(`${id}.json`));
});

describe('lesson session', () => {
  it('goes through a lesson: read steps, checks, hints, show me, progress', () => {
    const lesson = course.find('and-gate')!;
    const progress = new Progress();
    let saves = 0;
    const s = new LessonSession(lesson, 0, progress, () => saves++);
    let doc = lesson.start.clone();
    while (!s.finished) {
      if (s.hasCheck) {
        expect(s.canGoOn).toBe(false);
        s.check(doc);
        expect(s.isDone, `${s.step}: start circuit passes`).toBe(false);
        expect(s.message).not.toBe('');
        while (s.moreHints) s.showHint();
        expect(s.hints).toEqual(s.current.hints);
        doc = s.showMe()!.clone();
        // Noticed without Check
        expect(s.update(doc, s.step + 100)).toBe(true);
        expect(s.message).toBe('');
      }
      expect(s.canGoOn).toBe(true);
      s.next();
    }
    expect(progress.completed(lesson)).toBe(true);
    expect(progress.of(lesson.id).hints).toBeGreaterThan(0);
    expect(saves).toBeGreaterThan(0);
    // Done again, from the start
    expect(LessonSession.resumeStep(lesson, progress.of(lesson.id))).toBe(0);
    s.review();
    expect(s.finished).toBe(false);
    expect(s.step).toBe(0);
  });

  it('continues where it was left with the circuit of the last solution', () => {
    const lesson = course.lessons.find((l) => l.steps.filter((st) => st.solution).length >= 2)!;
    const progress = new Progress();
    const first = lesson.steps.findIndex((st) => st.solution);
    progress.completeStep(lesson, first);
    const step = LessonSession.resumeStep(lesson, progress.of(lesson.id));
    expect(step).toBe(first + 1);
    expect(LessonSession.resumeCircuit(lesson, step)).toBe(lesson.steps[first].solution);
    expect(LessonSession.resumeCircuit(lesson, 0)).toBe(lesson.start);
    const s = new LessonSession(lesson, step, progress);
    expect(s.done.slice(0, step).every((d) => d)).toBe(true);
    s.back();
    expect(s.step).toBe(step - 1);
  });

  it('keeps the progress format of the desktop app', () => {
    const progress = new Progress();
    progress.completeStep(course.lessons[0], 0);
    progress.tourSeen = true;
    const again = loadProgress(saveProgress(progress));
    expect(again.of(course.lessons[0].id).steps).toBe(1);
    expect(again.tourSeen).toBe(true);
  });

  it('splits lesson text into paragraphs and tables', () => {
    const blocks = lessonBlocks('First line\nsecond line\n\n| A | B | Y |\n|---|---|---|\n| 0 | 1 | 0 |\n\nLast');
    expect(blocks).toEqual([
      { kind: 'text', text: 'First line\nsecond line' },
      { kind: 'table', header: ['A', 'B', 'Y'], rows: [['0', '1', '0']] },
      { kind: 'text', text: 'Last' },
    ]);
  });
});

describe('tour', () => {
  const state = (over: Partial<TourState> = {}): TourState => ({ switches: 0, leds: 0, wires: 0, ledLit: false, running: true, ...over });

  it('goes on by itself when the user does the thing', () => {
    const tour = new Tour();
    tour.start();
    expect(tour.update(state())).toBe(false); // the welcome only waits for Next
    tour.next();
    expect(tour.current.wait).toBe('switch');
    tour.update(state({ switches: 1 })); // the baseline: a switch was there before
    expect(tour.update(state({ switches: 1 }))).toBe(false);
    expect(tour.update(state({ switches: 2 }))).toBe(true);
    expect(tour.current.wait).toBe('led');
    tour.update(state());
    expect(tour.update(state({ leds: 1 }))).toBe(true);
    tour.back();
    expect(tour.current.wait).toBe('led');
    while (tour.active) tour.next();
    expect(tour.active).toBe(false);
  });
});

// The learning mode for Angular: the course (fetched from lessons/), the user's progress (kept in
// the browser's storage, in the format of the desktop app's progress.json), the lesson being done
// and the tour. Watches the editor so finished steps and tour steps are noticed by themselves.

import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import { Course, loadCourse } from '../engine/lesson';
import { Progress, loadProgress, saveProgress } from '../engine/progress';
import { EditorService } from '../editor/editor.service';
import { LessonSession } from './lesson-session';
import { Tour, TourState } from './tour';

const PROGRESS_KEY = 'logicsim.progress';
const LESSON_KEY = 'logicsim.lesson'; // the lesson on screen, to continue it on the next visit

@Injectable({ providedIn: 'root' })
export class LearningService {
  private readonly service = inject(EditorService);
  readonly course = signal<Course | null>(null);
  readonly progress = loadProgress(read(PROGRESS_KEY));
  readonly tour = new Tour();
  /** Bumped when the progress, the lesson or the tour changed: their panels redraw */
  readonly changes = signal(0);
  /** The Learn window is open */
  readonly learnOpen = signal(false);
  /** The lesson being done */
  readonly session = signal<LessonSession | null>(null);
  private lessonOpened = -1;

  constructor() {
    // Check the lesson step quietly and move the tour on whenever the circuit changes
    effect(() => {
      this.service.changes();
      this.service.frame();
      untracked(() => this.watch());
    });
    // Another document opened: the lesson ends (its circuit is gone)
    effect(() => {
      const opened = this.service.opened();
      untracked(() => {
        if (this.session() && opened !== this.lessonOpened) this.leave();
      });
    });
  }

  /** Loads the course; continues the lesson that was on screen; the tour on the first visit */
  async init(restored: boolean, base = 'lessons/'): Promise<void> {
    const fetchText = async (file: string) => {
      try {
        const response = await fetch(base + file);
        return response.ok ? await response.text() : null;
      } catch {
        return null;
      }
    };
    // Every lesson file is asked for at once (not one after another), then read in course order
    const courseText = await fetchText('course.json');
    const requests = new Map<string, Promise<string | null>>();
    for (const id of lessonIds(courseText)) requests.set(id, fetchText(`${id}.json`));
    const course = await loadCourse(courseText, (id) => requests.get(id) ?? fetchText(`${id}.json`));
    this.course.set(course);
    const id = read(LESSON_KEY);
    const lesson = id ? course.find(id) : undefined;
    if (restored && lesson && this.service.editor.name === lesson.title) {
      // The circuit came back from the browser's storage: only the panel is needed
      this.begin(lesson.id, LessonSession.resumeStep(lesson, this.progress.of(lesson.id)));
    } else if (!this.progress.tourSeen && !restored) {
      this.startTour();
    }
    this.bump();
  }

  // ----------------------------------------------------------------------------------- Lessons

  /** Starts (or continues) a lesson; asks first when the circuit on screen has unsaved changes */
  startLesson(id: string, ask = true): void {
    const lesson = this.course()?.find(id);
    if (!lesson || (ask && !this.service.mayDiscard())) return;
    const step = LessonSession.resumeStep(lesson, this.progress.of(id));
    const circuit = LessonSession.resumeCircuit(lesson, step).clone();
    this.service.act((e) => e.load(circuit, lesson.title));
    this.begin(id, step);
    this.learnOpen.set(false);
  }

  check(): void {
    this.withSession((s) => s.check(this.service.editor.doc));
  }

  next(): void {
    this.withSession((s) => s.next());
  }

  back(): void {
    this.withSession((s) => s.back());
  }

  showHint(): void {
    this.withSession((s) => s.showHint());
  }

  showMe(): void {
    this.withSession((s) => {
      const solution = s.showMe();
      if (solution) this.service.act((e) => e.replaceDocument(solution.clone()));
    });
  }

  /** Puts the lesson's first circuit back and begins again at step 1 (undoable) */
  startOver(): void {
    const s = this.session();
    if (!s) return;
    this.service.act((e) => e.replaceDocument(s.lesson.start.clone()));
    this.begin(s.lesson.id, 0);
  }

  review(): void {
    this.withSession((s) => s.review());
  }

  /** Leaves the lesson; the circuit stays on the canvas */
  leave(): void {
    this.session.set(null);
    this.service.act((e) => e.setLocked([]));
    localStorage.removeItem(LESSON_KEY);
    this.bump();
  }

  /** Forgets which lessons were done (the tour stays seen) */
  resetProgress(): void {
    const tour = this.progress.tourSeen;
    this.progress.lessons.clear();
    this.progress.tourSeen = tour;
    this.save();
    this.bump();
  }

  // -------------------------------------------------------------------------------------- Tour

  startTour(): void {
    this.tour.start();
    // It opens by itself only until it was shown once
    if (!this.progress.tourSeen) {
      this.progress.tourSeen = true;
      this.save();
    }
    this.bump();
  }

  tourNext(): void {
    this.tour.next();
    this.bump();
  }

  tourBack(): void {
    this.tour.back();
    this.bump();
  }

  tourStop(): void {
    this.tour.stop();
    this.bump();
  }

  // ----------------------------------------------------------------------------------- Helpers

  private begin(id: string, step: number): void {
    const lesson = this.course()?.find(id);
    if (!lesson) return;
    this.lessonOpened = this.service.opened();
    this.service.act((e) => e.setLocked(lesson.locked));
    this.session.set(new LessonSession(lesson, step, this.progress, () => this.save()));
    localStorage.setItem(LESSON_KEY, id);
    this.bump();
  }

  private withSession(command: (s: LessonSession) => void): void {
    const s = this.session();
    if (!s) return;
    command(s);
    this.bump();
  }

  private watch(): void {
    const e = this.service.editor;
    let moved = false;
    const s = this.session();
    if (s && s.update(e.doc, e.revision)) moved = true;
    if (this.tour.active && this.tour.update(this.tourState())) moved = true;
    if (moved) this.bump();
  }

  private tourState(): TourState {
    const e = this.service.editor;
    const state: TourState = { switches: 0, leds: 0, wires: e.doc.main.wires.length, ledLit: false, running: e.running };
    for (const c of e.doc.main.components) {
      if (c.kind === 'switch') state.switches++;
      if (c.kind === 'led') {
        state.leds++;
        state.ledLit ||= e.editPath.length === 0 && e.pinValue(c.id, 0).isOne;
      }
    }
    return state;
  }

  private save(): void {
    try {
      localStorage.setItem(PROGRESS_KEY, saveProgress(this.progress));
    } catch {
      // Storage full or blocked: the progress lasts for this visit
    }
  }

  private bump(): void {
    this.changes.update((n) => n + 1);
  }
}

/** The lesson ids course.json lists ([] when it cannot be read; loadCourse says why) */
function lessonIds(courseText: string | null): string[] {
  try {
    const course = JSON.parse(courseText ?? '') as { topics?: { lessons?: unknown[] }[] };
    return (course.topics ?? []).flatMap((t) => (t.lessons ?? []).filter((id): id is string => typeof id === 'string'));
  } catch {
    return [];
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

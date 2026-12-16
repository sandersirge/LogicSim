// The user's progress through the course. A port of core/progress.hpp; in the browser it is kept
// in localStorage instead of a file, in the same JSON format.

import { Course, Lesson, Topic } from './lesson';

export interface LessonProgress {
  steps: number; // steps done (from the first one on)
  hints: number; // hints shown
  completed: boolean;
}

const PROGRESS_VERSION = 1;

export class Progress {
  lessons = new Map<string, LessonProgress>();
  tourSeen = false;

  of(lesson: string): LessonProgress {
    return { ...(this.lessons.get(lesson) ?? { steps: 0, hints: 0, completed: false }) };
  }

  private entry(lesson: Lesson): LessonProgress {
    let p = this.lessons.get(lesson.id);
    if (!p) {
      p = { steps: 0, hints: 0, completed: false };
      this.lessons.set(lesson.id, p);
    }
    return p;
  }

  /** Marks step `step` (0-based) done, and the lesson completed after its last step */
  completeStep(lesson: Lesson, step: number): void {
    const p = this.entry(lesson);
    p.steps = Math.min(Math.max(p.steps, step + 1, 0), lesson.steps.length);
    if (p.steps >= lesson.steps.length) p.completed = true;
  }

  hintShown(lesson: Lesson): void {
    this.entry(lesson).hints++;
  }

  /** Starts the lesson again (keeps "completed") */
  restart(lesson: Lesson): void {
    const p = this.lessons.get(lesson.id);
    if (p) {
      p.steps = 0;
      p.hints = 0;
    }
  }

  fractionOf(lesson: Lesson): number {
    const p = this.of(lesson.id);
    if (p.completed || lesson.steps.length === 0) return p.completed ? 1 : 0;
    return Math.min(Math.max(p.steps / lesson.steps.length, 0), 1);
  }

  /** Weighted by steps, so a long lesson counts more than a short one */
  fractionOfTopic(course: Course, topic: Topic): number {
    return this.weighted(topic.lessons.map((i) => course.lessons[i]));
  }

  fractionOfCourse(course: Course): number {
    return this.weighted(course.lessons);
  }

  completed(lesson: Lesson): boolean {
    return this.of(lesson.id).completed;
  }

  topicCompleted(course: Course, topic: Topic): boolean {
    return topic.lessons.length > 0 && topic.lessons.every((i) => this.completed(course.lessons[i]));
  }

  completedCount(course: Course): number {
    return course.lessons.filter((l) => this.completed(l)).length;
  }

  /** The first lesson, in topic order, that is not completed */
  next(course: Course): Lesson | undefined {
    for (const topic of course.topics) {
      for (const i of topic.lessons) {
        if (!this.completed(course.lessons[i])) return course.lessons[i];
      }
    }
    return undefined;
  }

  private weighted(lessons: Lesson[]): number {
    let done = 0;
    let total = 0;
    for (const lesson of lessons) {
      done += this.fractionOf(lesson) * lesson.steps.length;
      total += lesson.steps.length;
    }
    return total > 0 ? done / total : 0;
  }
}

export function saveProgress(progress: Progress): string {
  const lessons: Record<string, LessonProgress> = {};
  for (const id of [...progress.lessons.keys()].sort()) lessons[id] = { ...progress.lessons.get(id)! };
  return JSON.stringify({ format: 'logicsim-progress', version: PROGRESS_VERSION, tour: progress.tourSeen, lessons }, null, '\t') + '\n';
}

/** A missing or broken text gives empty progress */
export function loadProgress(text: string | null): Progress {
  const progress = new Progress();
  if (!text) return progress;
  try {
    const j = JSON.parse(text);
    if (j?.format !== 'logicsim-progress') return progress;
    progress.tourSeen = j.tour === true;
    for (const [id, p] of Object.entries((j.lessons ?? {}) as Record<string, Partial<LessonProgress>>)) {
      progress.lessons.set(id, {
        steps: Math.max(0, Number(p.steps ?? 0)), hints: Math.max(0, Number(p.hints ?? 0)), completed: p.completed === true,
      });
    }
  } catch {
    return new Progress();
  }
  return progress;
}

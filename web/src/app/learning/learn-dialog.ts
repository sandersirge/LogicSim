// The Learn window: the course's topics and lessons with their difficulty, progress bars and a
// tick in a green circle for each finished lesson and topic. A port of gui/learn.cpp.
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';

import { Lesson, Topic } from '../engine/lesson';
import { LearningService } from './learning.service';
import { StatusMark } from './status-mark';

const DIFFICULTY = ['easy', 'medium', 'hard'];

@Component({
  selector: 'app-learn-dialog',
  imports: [StatusMark],
  templateUrl: './learn-dialog.html',
  styleUrl: './learn-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnDialog {
  protected readonly learning = inject(LearningService);
  private readonly dialogRef = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  /** Topics the user opened or closed (the one with the next lesson starts open) */
  private readonly toggled = signal(new Set<string>());
  protected readonly confirmReset = signal(false);
  protected readonly DIFFICULTY = DIFFICULTY;

  protected readonly view = computed(() => {
    this.learning.changes();
    const course = this.learning.course();
    const progress = this.learning.progress;
    if (!course) return null;
    const next = progress.next(course);
    const lessonRow = (lesson: Lesson) => {
      const p = progress.of(lesson.id);
      const done = progress.completed(lesson);
      return {
        lesson,
        done,
        fraction: progress.fractionOf(lesson),
        action: done ? 'Review' : p.steps > 0 ? 'Continue' : 'Start',
        tip: `${p.steps} of ${lesson.steps.length} steps done` + (p.hints > 0 ? `, ${p.hints} hint${p.hints === 1 ? '' : 's'} used` : ''),
      };
    };
    const topicRow = (topic: Topic, index: number) => {
      const holdsNext = !!next && topic.lessons.some((i) => course.lessons[i] === next);
      return {
        topic,
        number: index + 1,
        empty: topic.lessons.length === 0,
        open: holdsNext !== this.toggled().has(topic.id),
        done: progress.topicCompleted(course, topic),
        fraction: progress.fractionOfTopic(course, topic),
        lessons: topic.lessons.map((i) => lessonRow(course.lessons[i])),
      };
    };
    const finished = progress.completedCount(course);
    return {
      topics: course.topics.map(topicRow),
      total: course.lessons.length,
      finished,
      fraction: progress.fractionOfCourse(course),
      next,
      nextLabel: next && (progress.of(next.id).steps > 0 || finished > 0) ? 'Continue' : 'Start the course',
      warnings: course.warnings,
      anyProgress: progress.lessons.size > 0,
    };
  });

  constructor() {
    effect(() => {
      const dialog = this.dialogRef().nativeElement;
      if (this.learning.learnOpen() && !dialog.open) {
        this.confirmReset.set(false);
        dialog.showModal?.();
      } else if (!this.learning.learnOpen() && dialog.open) {
        dialog.close();
      }
    });
  }

  protected toggle(id: string): void {
    this.toggled.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected start(id: string): void {
    this.learning.startLesson(id);
  }

  protected reset(): void {
    this.learning.resetProgress();
    this.confirmReset.set(false);
  }

  protected percent(fraction: number): string {
    return `${Math.round(fraction * 100)}%`;
  }

  protected closed(): void {
    this.learning.learnOpen.set(false);
  }
}

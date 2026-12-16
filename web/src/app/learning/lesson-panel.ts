// The panel of the lesson being done: the step's explanation, Check (with what is still wrong),
// hints that get more specific, "Show me", Back / Next, and a "Lesson complete" screen at the end.
// A port of gui/lesson_panel.cpp.
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { LearningService } from './learning.service';
import { lessonBlocks } from './lesson-session';
import { StatusMark } from './status-mark';

@Component({
  selector: 'app-lesson-panel',
  imports: [StatusMark],
  templateUrl: './lesson-panel.html',
  styleUrl: './lesson-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LessonPanel {
  protected readonly learning = inject(LearningService);

  protected readonly view = computed(() => {
    this.learning.changes();
    const s = this.learning.session();
    if (!s) return null;
    const course = this.learning.course();
    const progress = this.learning.progress;
    const hints = progress.of(s.lesson.id).hints;
    return {
      title: s.lesson.title,
      step: s.step,
      count: s.count,
      doneCount: s.doneCount,
      finished: s.finished,
      stepTitle: s.current.title,
      blocks: lessonBlocks(s.current.text),
      hasCheck: s.hasCheck,
      done: s.isDone,
      message: s.message,
      canGoOn: s.canGoOn,
      last: s.isLast,
      hints: s.hints,
      moreHints: s.moreHints,
      hintCount: s.current.hints.length,
      hintsShown: s.hintsShown[s.step],
      showMe: !s.moreHints && !!s.solution(),
      usedHints: hints === 0 ? 'Without any hints.' : `With ${hints} hint${hints === 1 ? '' : 's'}.`,
      next: course ? progress.next(course) : undefined,
    };
  });
}

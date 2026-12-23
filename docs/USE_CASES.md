# Use cases and rules

## 1. Career walkthrough (voice)

**The visitor asks for a summary of the work history.** The agent talks about every job, oldest first,
and the portfolio moves through the tabs as it speaks.

- The first tab opens before the agent starts describing that job.
- Each later tab opens when the agent starts on that job, not while the previous one is still being heard.
- The open tab is always visible, at any window size, even when its details scroll.
- Voice is audio only: neither side's words are written in the chat.
- The agent keeps going on its own until the last job. It never waits silently for the visitor.
- If the visitor interrupts, the walkthrough stops and the agent answers them. After a mere noise, or if asked to
  go on, it resumes from the job it was on.

Covered by `tests/portfolioNavigator.test.js`.

## 2. One job (voice or text)

**The visitor or the agent mentions a specific job.** Its tab opens. A consulting company opens the shared
consulting tab, scrolled to that company.

## 3. Several jobs (text)

A typed answer arrives all at once, so the first job it discusses is the one opened.

## Rule: personal content is never committed

This repository is public. Names of employers, work history, resume text, logos and similar content must not
appear in any commit: not in code, comments, tests, docs or images. The API serves all of it at runtime from
its own `Files/` folder, which git ignores. Use fictional companies in tests and examples.

# School Vault: instructions for Claude

General project rules (Expo SDK 58, Expo Router, EAS, commands and checks) are in `AGENTS.md`. Follow both files.

## Every feature ships with its Help Center guide

Whenever you build or change a feature, screen, workspace (role) tool, payment or access-code flow, or any other user-facing behaviour in School Vault, add or update its step-by-step guide in `src/data/helpCenterRegistry.ts` **in the same task**. A task that changes what students see is not done until its guide matches.

The in-app Help Center (`src/app/help`) and SchoolVault AI both read this one file: the assistant gets the list of guide ids in its instructions and the guides that match each "how do I…" question. A missing or stale guide means students and the AI give wrong steps.

- Write what the student sees: the same button and screen names, in the same order, as the app shows them. Check the screen's code rather than guessing.
- One guide per thing a student wants to do. Fill in `role`, `category`, `keywords` (words a student might search with), `summary` and `steps`, plus `notes` for limits and fixes, `relatedScreenRoute` and `relatedScreenLabel` when the feature has a screen, and `related` guide ids.
- Keep `id`s stable and never reuse an old one: links, the assistant and saved chats use them.
- When a feature is removed or renamed, rewrite or remove its guide. Never write a guide for something that isn't built; say plainly that it isn't available yet instead.
- A new screen the assistant should open goes in `SCREENS` in `src/services/ai/screens.ts` and `APP_SCREENS` in `src/services/ai/types.ts`, so its guide maps to an `open_screen` button.
- Editing guides needs no new `CHAT_VERSION`; changing the assistant's instructions or tools does (`src/services/ai/prompt.ts`).
- Search the Help Center for the words a student would type and check the guide comes up (the search is `src/utils/helpSearch.ts`).

## Keep the to-do list current

`docs/todo.md` lists everything that has been asked for or found and isn't built yet. Update it in the same task:

- When you build an item, take it off the list.
- When the user asks for something you don't build straight away, or you find a fix you don't make, add it.
- Put anything for applicants (the Applicant workspace's **Admission** tab) under the **Admission tab** heading at the top, never mixed in with the other sections.
- Help Center guides that are still missing go under "Help Center: guides still missing" until they're written.

## Two review passes before every report

Before the final report on a pull request (this one and every later one), trace the change end to end and run at least two review passes. Say in the report what each pass checked, what it found and fixed, and which tests actually ran.

- **Pass 1, on the screens:** keyboard avoidance (no text box, list or Send button behind the keyboard, and no blank gap above it, in screens and in bottom sheets), clipping in scroll views and flex layouts (cards, shadows and buttons cut off), safe-area insets, the loading, error and empty states, and store-build gating (with `EXPO_PUBLIC_STORE_BUILD=true` there are no prices, checkout or code redemption).
- **Pass 2, on the whole diff:** regressions, missed exports and migrations, and that `docs/todo.md` and this file are followed (the Help Center guide, the to-do list).

End the report with the exact steps to merge, deploy and test on the phone. Items marked Parked in `docs/todo.md` (such as the IJMB, JUPEB and DE packs, extra question sources and the heavy paid workspaces) stay parked until the user says to build them.

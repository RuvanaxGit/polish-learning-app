# Align the app UI with the Figma Make prototype

**Status (2026-12-27):** U.1–U.5 accepted by the owner; U.6 implemented, awaiting review. Result and remaining differences: D-68 in `docs/DECISIONS.md`.

## Context

The Figma prototype is the visual specification (D-30), but the app looks different: other colours and font, a top menu instead of a sidebar, and different layouts on desktop and mobile. Phases 2–4 were built without Figma access, using Nuxt UI defaults, and D-64, D-65 and D-66 recorded the differences as accepted deviations. The Figma source is now readable, so exact values are available.

**Outcome:** every screen follows the prototype on desktop and mobile. Behaviour, API, database and dependencies do not change.

**Basis:** prototype `App.tsx` and `index.css` read through the Figma MCP, the owner's five screenshots, and the current Vue source. The running app was not opened for this comparison; step U.1 starts with "before" screenshots.

**Owner decisions (2026-12-27)**
- Streak, mature cards, recall rate, and "reviewed today" stay out until Phase 5.
- The "Daily review goal" slot shows **new cards today** (used / daily limit), from existing data.
- The menu goes on the **left**, as in the Figma screenshots (the request said "right").

## Part 1. Differences

### Global theme

| | Figma | App now |
|---|---|---|
| Primary colour | Indigo 600, hover 700 | Nuxt UI default green |
| Neutral colour | Slate | Nuxt UI default neutral |
| Page background | Warm off-white `#f8f7f4`; sidebar `#fbfaf8` | Plain white |
| Dark mode | None | Follows the OS, so a dark-mode PC gets a dark app |
| Font | DM Sans 400–700, tight heading tracking | No font set |
| Cards | 22 px or 16 px radius, slate border, soft shadow | Small radius, ring, no shadow |
| Buttons, inputs | 12 px radius, about 44 px high | 6 px radius, about 32 px high |
| Page title | 30 px, 36 px from `sm`, semibold | 24 px |
| Status colours | Amber learning, indigo review, emerald, rose | Default warning, primary, info, error |

### Shell

| | Figma | App now |
|---|---|---|
| Desktop menu (≥1024 px) | Fixed 250 px left sidebar: logo tile "Ł", 4 links, Review badge, goal card, Settings, user card | Sticky top bar with 5 buttons and Sign out |
| Desktop top row | 68 px: section title left, "Quick search ⌘K" right | None |
| Mobile | Top bar with logo and round menu button; fixed bottom tab bar (Dashboard, Search, Saved, Review with badge) | Same top bar, icons only; no bottom bar |
| Content width | 1180 dashboard, 1120 vocabulary, 940 search, 920 details, 780 review | 768 everywhere |

### Screens

| Screen | Figma | App now |
|---|---|---|
| Dashboard | Date, "Dzień dobry, {name}", subtitle; 68 px search box with the arrow button inside; dark `#29284d` "Daily review" card; streak; 4 stat cards; Recently saved | "Dashboard" and "Welcome"; separate input and button; plain card with 3 tiles; no recent words |
| Word search | Joined search box; "Analysis for…"; card with indigo border: large lemma, translation, tags; two columns "You searched" / "Grammar"; tinted save area with 3 option cards; View details and Save side by side | Separate button; small lemma; stacked rows; save area without tint; Details in the footer |
| My vocabulary | "Your collection" eyebrow; one filter row; table with uppercase header and status pills; separate cards below 1280 px | Plain title; filters in a 3-column grid; the table also on mobile, with columns folded |
| Details | Hero card with tags, 48 px lemma, translation; one card with collapsible sections; examples in grey boxes | Plain header; separate cards; examples with a left border |
| Review | "End review" and progress on top; tall centred card with the button inside; white rating buttons with coloured text, 2×2 on mobile; full screen on mobile | Title and counts; button below the card; tinted buttons, 4 across; normal navigation on mobile |
| Settings, login, saved-word page | No frames | Will use the new theme; the saved-word page follows Details |

## Part 2. Plan

Six steps. Each stops for owner review; the next starts only after approval. Nothing is committed unless asked.

### U.1 Theme
- Take "before" screenshots of every page. Copy this plan to `.claude/plans/ui-figma-alignment.md`.
- New `app/app.config.ts`: primary `indigo`, neutral `slate`, success `emerald`, warning `amber`, error `rose`, info `sky`; radius, height and shadow overrides for card, button, input, select, textarea, badge, alert and modal. Styling lives here, not repeated in pages.
- `app/assets/css/main.css`: `--font-sans: "DM Sans"`, `--ui-primary` at indigo 600, page background token, selection colour, reveal animation (off for reduced motion).
- `nuxt.config.ts`: `ui.colorMode: false` (light only) and font weights. `@nuxt/fonts` already ships with Nuxt UI and self-hosts the files; the build needs network access to fetch them. Russian and Ukrainian text falls back to the system font, as in the Figma preview.

### U.2 Shell and navigation
- Rewrite `app/layouts/default.vue`; add `app/components/shell/{AppLogo,AppSidebar,AppTopbar,MobileNav,NewCardsToday,UserMenu}.vue`. One shared link list keeps the current `isActive` section logic.
- User card: initials, name, email, and a "⋯" menu with **Sign out**. The mobile menu button opens a panel with new cards today, Settings, and Sign out.
- Quick search opens `/search` and focuses the field; ⌘K on Mac, Ctrl+K elsewhere.
- New `app/composables/use-review-counts.ts`: one shared state for the badge, sidebar card and dashboard, using `useReviewApi().queue(0)`. It refreshes on navigation and after saving settings. The review page feeds it from its own queue, so `/review` makes no extra request; older responses are dropped.
- Badge = review cards due now, hidden at 0. New cards today = `dailyNewLimit − newRemaining` of `dailyNewLimit`.

### U.3 Dashboard
- New `app/components/SearchBox.vue` (large and normal), used here and in U.4. It keeps `prepareSearchQuery` validation and the error text.
- Greeting with the date in the user's time zone. Dark "Daily review" card with the due count and Start review. Beside it, a "Today" card with Learning and New cards left; Phase 5 can put the streak there.
- Recently saved: 3 items and the saved-word total from the existing `useVocabularyApi().list({ sort: 'added', limit: 3 })`, plus View all.
- Keep every current state: loading, error with retry, time zone, nothing due, limit reached.

### U.4 Word search and Details
- `search.vue`, `LexemeResult.vue`, `SaveWord.vue`, `GrammarTags.vue`: the Figma card structure. All readings of a form are listed in the Grammar column.
- `dictionary/[lexemeId].vue`, `MeaningsList.vue`, `ParadigmView.vue`, `ParadigmTable.vue`: hero card and collapsible sections; Meanings open, Grammatical forms closed as in Figma.

### U.5 My vocabulary and saved-word page
- `vocabulary/index.vue`: replace `UTable` with one responsive list: table-like rows from 1280 px, cards below. One set of elements, so nothing is duplicated for screen readers or tests.
- Search, part of speech and sort come first; the PRD filters (lemma/form, language, archived) go in a second row.
- Restyle `StateBadge.vue`, `DeleteButton.vue` and `vocabulary/[id].vue`.

### U.6 Review, remaining pages, closeout
- `review.vue`, `ReviewCard.vue`, `RatingButtons.vue`: Figma layout. On mobile the top bar and tab bar are hidden and End review leads to the dashboard. Queue, retry and keyboard logic stay untouched.
- Check settings, login and dialogs with the new theme.
- Docs: new decision D-68 (replaces the layout and theme parts of D-64, D-65, D-66), risks R-17 and R-18, `ARCHITECTURE.md` page and layout notes, project status in `AGENTS.md`.

### What will still differ from Figma

| Item | Reason |
|---|---|
| No audio buttons | D-20 |
| No streak, stat cards, "reviewed today", "~6 min" | Phase 5, or no data |
| No "Mature" status or status filter | The API has neither (D-63) |
| No "1 / 12" or progress bar in review; Due, Learning and New counts instead | The API does not return a session total |
| No example sentence on review cards, no morphology note, no "A2 learner" | No such data |
| No Save button on Details | Not in the PRD; saving stays in search results |
| Examples stay under their meaning | They belong to a meaning in the data |
| AI label, Report, editable translation and extra filters stay | Required by the PRD |
| Some light grey, amber and green text is one shade darker | PRD contrast target, WCAG AA (4.5:1) |

## Verification

- **Each step:** `pnpm lint`, `pnpm typecheck`, and the affected Playwright specs on desktop and mobile. E2E keeps the forced fake LLM provider, so there are no paid calls.
- **Visual check in each step:** app screenshots at 1440 px and 390 px next to the prototype, plus 360 px for horizontal overflow. The owner gets the screenshots with the step report.
- **Tests that must change because the UI changes:** `auth.spec.ts` (heading, greeting, Sign out in a menu), `dashboard.spec.ts` (new-cards hint), `dictionary.spec.ts` (nav label, opening Grammatical forms), `review.spec.ts` (no navigation on mobile). Keep existing `data-testid` values; no behavioural check is removed.
- **New tests:** sidebar on desktop and tab bar on mobile, badge and new-card numbers matching the review page, quick-search shortcut, Recently saved.
- **Closeout (U.6):** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`. Needs the Docker test database.

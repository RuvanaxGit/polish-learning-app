import { FormEvent, ReactNode, useState } from "react";

type Screen = "dashboard" | "search" | "vocabulary" | "details" | "review";
type IconName =
  | "home"
  | "search"
  | "bookmark"
  | "cards"
  | "settings"
  | "arrow"
  | "sparkle"
  | "flame"
  | "trend"
  | "volume"
  | "check"
  | "chevron"
  | "book"
  | "clock"
  | "more"
  | "menu"
  | "close"
  | "trash";

const iconPaths: Record<IconName, ReactNode> = {
  home: (
    <>
      <path d="m3 10.7 9-7.5 9 7.5" />
      <path d="M5 9.5V21h14V9.5M9 21v-7h6v7" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </>
  ),
  bookmark: <path d="M6 4.8A1.8 1.8 0 0 1 7.8 3h8.4A1.8 1.8 0 0 1 18 4.8V21l-6-3.7L6 21Z" />,
  cards: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2.5" />
      <path d="M9 7h6M9 11h6" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3V2.8h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  arrow: (
    <>
      <path d="M5 12h14M14 7l5 5-5 5" />
    </>
  ),
  sparkle: (
    <path d="m12 2 1.5 5.3L19 9l-5.5 1.7L12 16l-1.5-5.3L5 9l5.5-1.7ZM19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7Z" />
  ),
  flame: (
    <path d="M12.4 2.8c.8 4-2 5.2-3.6 7.3-1.4 1.8-1.3 4 .2 5.5-.1-2.1 1.1-3.4 2.5-4.6-.1 2.6 2.1 3.2 2.1 5.6 1.2-.9 1.9-2.4 1.7-4 1.6 1.4 2.7 3.2 2.7 5.3 0 2.8-2.5 4.9-6 4.9s-6-2.1-6-4.9c0-5.7 5.7-7.2 6.4-15.1Z" />
  ),
  trend: (
    <>
      <path d="m3 17 5-5 4 4 8-9" />
      <path d="M15 7h5v5" />
    </>
  ),
  volume: (
    <>
      <path d="M6 10H3v4h3l4 4V6Z" />
      <path d="M14 9a4 4 0 0 1 0 6M17 6a8 8 0 0 1 0 12" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  book: (
    <>
      <path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H11v18H6.5A2.5 2.5 0 0 0 4 22Z" />
      <path d="M20 4.5A2.5 2.5 0 0 0 17.5 2H13v18h4.5A2.5 2.5 0 0 1 20 22Z" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  menu: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </>
  ),
  close: (
    <>
      <path d="m6 6 12 12M18 6 6 18" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6" />
    </>
  ),
};

function Icon({
  name,
  size = 20,
  className = "",
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {iconPaths[name]}
    </svg>
  );
}

const navItems: { id: Screen; label: string; icon: IconName }[] = [
  { id: "dashboard", label: "Dashboard", icon: "home" },
  { id: "search", label: "Word search", icon: "search" },
  { id: "vocabulary", label: "My vocabulary", icon: "bookmark" },
  { id: "review", label: "Review", icon: "cards" },
];

function Logo() {
  return (
    <div className="flex items-center gap-3">
      <div className="grid size-9 place-items-center rounded-xl bg-indigo-600 text-[15px] font-bold text-white shadow-[0_4px_12px_rgba(79,70,229,.25)]">
        Ł
      </div>
      <span className="text-[17px] font-semibold tracking-[-0.02em] text-slate-900">Słówko</span>
    </div>
  );
}

function Sidebar({
  screen,
  detailsSource,
  navigate,
}: {
  screen: Screen;
  detailsSource: "search" | "vocabulary";
  navigate: (s: Screen) => void;
}) {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[250px] flex-col border-r border-slate-200/80 bg-[#fbfaf8] px-4 pb-5 pt-6 lg:flex">
      <div className="px-3">
        <Logo />
      </div>
      <nav className="mt-10 space-y-1" aria-label="Main navigation">
        {navItems.map((item) => {
          const active = item.id === screen || (screen === "details" && item.id === detailsSource);
          return (
            <button
              key={item.id}
              onClick={() => navigate(item.id)}
              className={`group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${active ? "bg-white text-indigo-700 shadow-[0_1px_3px_rgba(15,23,42,.07)] ring-1 ring-slate-200/80" : "text-slate-500 hover:bg-white/70 hover:text-slate-900"}`}
            >
              <Icon
                name={item.icon}
                size={19}
                className={active ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-600"}
              />
              {item.label}
              {item.id === "review" && (
                <span className="ml-auto rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                  12
                </span>
              )}
            </button>
          );
        })}
      </nav>
      <div className="mt-auto">
        <div className="mx-1 mb-4 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-indigo-800">
            <Icon name="sparkle" size={15} /> DAILY REVIEW GOAL
          </div>
          <div className="mb-2 flex items-baseline gap-1.5">
            <strong className="text-xl text-slate-900">8</strong>
            <span className="text-xs text-slate-500">of 10 reviews completed</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-indigo-100">
            <div className="h-full w-4/5 rounded-full bg-indigo-500" />
          </div>
        </div>
        <button className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-500 hover:bg-white hover:text-slate-900">
          <Icon name="settings" size={19} /> Settings
        </button>
        <div className="mt-3 flex items-center gap-3 border-t border-slate-200/70 px-3 pt-5">
          <div className="grid size-9 place-items-center rounded-full bg-slate-800 text-xs font-semibold text-white">
            AK
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-slate-800">Alex K.</p>
            <p className="text-xs text-slate-400">A2 learner</p>
          </div>
          <Icon name="more" size={18} className="ml-auto text-slate-400" />
        </div>
      </div>
    </aside>
  );
}

function MobileNav({
  screen,
  detailsSource,
  navigate,
}: {
  screen: Screen;
  detailsSource: "search" | "vocabulary";
  navigate: (s: Screen) => void;
}) {
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 flex h-[calc(74px+env(safe-area-inset-bottom))] items-start justify-around border-t border-slate-200 bg-white/95 px-2 pb-[env(safe-area-inset-bottom)] pt-2 backdrop-blur lg:hidden"
      aria-label="Mobile navigation"
    >
      {navItems.map((item) => {
        const active = item.id === screen || (screen === "details" && item.id === detailsSource);
        return (
          <button
            key={item.id}
            onClick={() => navigate(item.id as Screen)}
            className={`relative flex min-w-[70px] flex-col items-center gap-1 py-1 text-[11px] font-medium ${active ? "text-indigo-600" : "text-slate-400"}`}
          >
            {active && <span className="absolute -top-2 h-0.5 w-8 rounded-full bg-indigo-600" />}
            <Icon name={item.icon} size={21} />
            <span>{item.id === "vocabulary" ? "Saved" : item.label.replace("Word ", "")}</span>
            {item.id === "review" && (
              <span className="absolute right-3 top-0 grid size-4 place-items-center rounded-full bg-indigo-600 text-[9px] text-white">
                12
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

function Topbar({ title }: { title?: string }) {
  return (
    <header className="flex h-[68px] items-center justify-between border-b border-slate-200/70 bg-white/70 px-5 backdrop-blur md:px-8 lg:border-0 lg:bg-transparent xl:px-10">
      <div className="lg:hidden">
        <Logo />
      </div>
      <div className="hidden lg:block">
        {title && <p className="text-sm font-medium text-slate-500">{title}</p>}
      </div>
      <div className="flex items-center gap-2.5">
        <button className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500 shadow-sm sm:flex">
          <span className="font-medium">Quick search</span>
          <kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px]">⌘ K</kbd>
        </button>
        <button
          className="grid size-9 place-items-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm lg:hidden"
          aria-label="Open menu"
        >
          <Icon name="menu" size={18} />
        </button>
      </div>
    </header>
  );
}

function SearchBox({
  initial = "",
  large = false,
  onSearch,
}: {
  initial?: string;
  large?: boolean;
  onSearch: (q: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) onSearch(value.trim());
  };
  return (
    <form
      onSubmit={submit}
      className={`group flex items-center rounded-2xl border bg-white shadow-[0_8px_30px_rgba(15,23,42,.06)] transition focus-within:border-indigo-300 focus-within:ring-4 focus-within:ring-indigo-100/70 ${large ? "h-16 px-2 sm:h-[68px]" : "h-13 px-1.5"}`}
    >
      <Icon name="search" size={large ? 22 : 19} className="ml-3 shrink-0 text-slate-400" />
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className={`min-w-0 flex-1 bg-transparent px-3 text-slate-900 outline-none placeholder:text-slate-400 ${large ? "text-base sm:text-[17px]" : "text-sm"}`}
        placeholder="Search any Polish word or form…"
        aria-label="Search Polish vocabulary"
      />
      <button
        className={`grid shrink-0 place-items-center rounded-xl bg-indigo-600 text-white shadow-sm transition hover:bg-indigo-700 ${large ? "size-11" : "size-10"}`}
        aria-label="Search"
      >
        <Icon name="arrow" size={19} />
      </button>
    </form>
  );
}

function StatCard({
  icon,
  value,
  label,
  note,
  accent,
}: {
  icon: IconName;
  value: string;
  label: string;
  note: string;
  accent: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,.03)]">
      <div className={`mb-5 grid size-9 place-items-center rounded-xl ${accent}`}>
        <Icon name={icon} size={18} />
      </div>
      <div className="text-2xl font-semibold tracking-[-0.03em] text-slate-900">{value}</div>
      <div className="mt-1 text-sm font-medium text-slate-700">{label}</div>
      <div className="mt-1 text-xs text-slate-400">{note}</div>
    </div>
  );
}

const recentWords = [
  { word: "zachwycać się", translation: "восхищаться", tag: "verb", time: "12 min ago" },
  { word: "niezwykły", translation: "необычный", tag: "adjective", time: "Yesterday" },
  { word: "wędrówka", translation: "путешествие, поход", tag: "noun", time: "Yesterday" },
];

function Dashboard({
  navigate,
  runSearch,
}: {
  navigate: (s: Screen) => void;
  runSearch: (q: string) => void;
}) {
  return (
    <div className="mx-auto max-w-[1180px] px-5 pb-28 pt-6 md:px-8 md:pt-10 lg:pb-12 xl:px-10">
      <div className="mb-8 md:mb-10">
        <p className="mb-2 text-sm font-medium text-indigo-600">Tuesday, 18 June</p>
        <h1 className="text-[30px] font-semibold tracking-[-0.04em] text-slate-950 sm:text-4xl">
          Dzień dobry, Alex
        </h1>
        <p className="mt-2 text-sm text-slate-500 sm:text-base">
          What would you like to learn today?
        </p>
      </div>
      <div className="max-w-3xl">
        <label className="mb-2.5 block text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
          Look up a Polish word
        </label>
        <SearchBox large onSearch={runSearch} />
      </div>
      <div className="mt-8 grid gap-5 lg:grid-cols-[1.55fr_1fr]">
        <section className="relative overflow-hidden rounded-[22px] bg-[#29284d] p-6 text-white shadow-[0_12px_35px_rgba(40,39,75,.18)] sm:p-8">
          <div className="absolute -right-16 -top-20 size-56 rounded-full border border-white/10" />
          <div className="absolute -right-6 -top-10 size-36 rounded-full border border-white/10" />
          <div className="relative">
            <div className="mb-8 flex items-center justify-between">
              <span className="rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-indigo-100">
                Daily review
              </span>
              <span className="text-xs text-indigo-200">~ 6 min</span>
            </div>
            <h2 className="text-2xl font-semibold tracking-[-0.03em]">12 words are ready</h2>
            <p className="mt-2 max-w-sm text-sm leading-6 text-indigo-100/75">
              Keep your memory strong with a quick, focused review.
            </p>
            <div className="mt-8 flex items-center gap-4">
              <button
                onClick={() => navigate("review")}
                className="flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-indigo-950 shadow-sm transition hover:bg-indigo-50"
              >
                Start review <Icon name="arrow" size={17} />
              </button>
              <span className="text-xs text-indigo-200">32 reviewed today</span>
            </div>
          </div>
        </section>
        <section className="rounded-[22px] border border-amber-200/60 bg-[#fffbf2] p-6 sm:p-7">
          <div className="flex items-start justify-between">
            <div className="grid size-11 place-items-center rounded-2xl bg-amber-100 text-amber-600">
              <Icon name="flame" size={23} />
            </div>
            <span className="text-xs font-medium text-amber-700">Personal best: 18</span>
          </div>
          <p className="mt-6 text-3xl font-semibold tracking-[-0.04em] text-slate-900">7 days</p>
          <p className="mt-1 text-sm text-slate-500">Current learning streak</p>
          <div className="mt-5 flex justify-between">
            {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
              <div key={i} className="flex flex-col items-center gap-2">
                <span
                  className={`grid size-6 place-items-center rounded-full ${i < 6 ? "bg-amber-400 text-white" : "border border-amber-200 bg-white text-amber-500"}`}
                >
                  {i < 6 ? (
                    <Icon name="check" size={13} />
                  ) : (
                    <span className="size-1 rounded-full bg-amber-300" />
                  )}
                </span>
                <span className="text-[10px] font-medium text-slate-400">{d}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
      <section className="mt-8">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold tracking-[-0.02em] text-slate-900">
              Your vocabulary
            </h2>
            <p className="mt-1 text-xs text-slate-400">A snapshot of your progress</p>
          </div>
          <button className="text-xs font-semibold text-indigo-600 hover:text-indigo-800">
            View insights
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
          <StatCard
            icon="book"
            value="428"
            label="Saved words"
            note="Vocabulary entries"
            accent="bg-indigo-50 text-indigo-600"
          />
          <StatCard
            icon="check"
            value="286"
            label="Mature cards"
            note="67% of review cards"
            accent="bg-emerald-50 text-emerald-600"
          />
          <StatCard
            icon="cards"
            value="84%"
            label="Recall rate"
            note="+3% this month"
            accent="bg-sky-50 text-sky-600"
          />
          <StatCard
            icon="trend"
            value="46"
            label="New review cards"
            note="+46 this week"
            accent="bg-violet-50 text-violet-600"
          />
        </div>
      </section>
      <section className="mt-9">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-[-0.02em] text-slate-900">
            Recently saved
          </h2>
          <button className="text-xs font-semibold text-indigo-600">View all</button>
        </div>
        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
          {recentWords.map((item, i) => (
            <button
              key={item.word}
              onClick={() => navigate("details")}
              className={`flex w-full items-center gap-4 px-4 py-4 text-left transition hover:bg-slate-50 sm:px-5 ${i ? "border-t border-slate-100" : ""}`}
            >
              <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-slate-50 text-slate-400">
                <Icon name="bookmark" size={17} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-slate-900">{item.word}</span>
                  <span className="hidden rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500 sm:inline">
                    {item.tag}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-sm text-slate-500">{item.translation}</p>
              </div>
              <span className="hidden text-xs text-slate-400 sm:block">{item.time}</span>
              <Icon name="chevron" size={17} className="text-slate-300" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function Tag({ children, indigo = false }: { children: ReactNode; indigo?: boolean }) {
  return (
    <span
      className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${indigo ? "bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-100" : "bg-slate-100 text-slate-500"}`}
    >
      {children}
    </span>
  );
}

type VocabularyWord = {
  id: number;
  word: string;
  translation: string;
  part: "Verb" | "Noun" | "Adjective" | "Adverb";
  grammar: string[];
  status: "New" | "Learning" | "Review" | "Mature";
  added: string;
  addedLabel: string;
  nextReview: string;
  nextReviewLabel: string;
};

const initialVocabulary: VocabularyWord[] = [
  {
    id: 1,
    word: "zachwycać się",
    translation: "восхищаться",
    part: "Verb",
    grammar: ["imperfective", "reflexive"],
    status: "Learning",
    added: "2024-06-18",
    addedLabel: "Today",
    nextReview: "2024-06-19T09:00:00",
    nextReviewLabel: "Tomorrow",
  },
  {
    id: 2,
    word: "wędrówka",
    translation: "путешествие, поход",
    part: "Noun",
    grammar: ["feminine", "singular"],
    status: "Review",
    added: "2024-06-17",
    addedLabel: "Yesterday",
    nextReview: "2024-06-21T09:00:00",
    nextReviewLabel: "In 3 days",
  },
  {
    id: 3,
    word: "niezwykły",
    translation: "необычный, удивительный",
    part: "Adjective",
    grammar: ["masculine", "positive"],
    status: "Mature",
    added: "2024-06-14",
    addedLabel: "14 Jun",
    nextReview: "2024-07-02T09:00:00",
    nextReviewLabel: "In 14 days",
  },
  {
    id: 4,
    word: "pójść",
    translation: "пойти, сходить",
    part: "Verb",
    grammar: ["perfective", "irregular"],
    status: "New",
    added: "2024-06-12",
    addedLabel: "12 Jun",
    nextReview: "2024-06-18T18:00:00",
    nextReviewLabel: "Today",
  },
  {
    id: 5,
    word: "ostrożnie",
    translation: "осторожно",
    part: "Adverb",
    grammar: ["manner"],
    status: "Mature",
    added: "2024-06-09",
    addedLabel: "9 Jun",
    nextReview: "2024-07-12T09:00:00",
    nextReviewLabel: "In 24 days",
  },
  {
    id: 6,
    word: "przyzwyczajenie",
    translation: "привычка",
    part: "Noun",
    grammar: ["neuter", "singular"],
    status: "Learning",
    added: "2024-06-04",
    addedLabel: "4 Jun",
    nextReview: "2024-06-20T09:00:00",
    nextReviewLabel: "In 2 days",
  },
];

const statusStyles: Record<VocabularyWord["status"], string> = {
  New: "bg-slate-100 text-slate-600",
  Learning: "bg-amber-50 text-amber-700",
  Review: "bg-indigo-50 text-indigo-700",
  Mature: "bg-emerald-50 text-emerald-700",
};

function VocabularyScreen({
  navigate,
  notify,
}: {
  navigate: (s: Screen) => void;
  notify: (m: string) => void;
}) {
  const [words, setWords] = useState(initialVocabulary);
  const [search, setSearch] = useState("");
  const [part, setPart] = useState("All");
  const [status, setStatus] = useState("All");
  const [sort, setSort] = useState("added");
  const [pendingRemove, setPendingRemove] = useState<VocabularyWord | null>(null);

  const filteredWords = words
    .filter(
      (item) =>
        (part === "All" || item.part === part) &&
        (status === "All" || item.status === status) &&
        `${item.word} ${item.translation}`.toLowerCase().includes(search.toLowerCase()),
    )
    .sort((a, b) => {
      if (sort === "alphabetical") return a.word.localeCompare(b.word, "pl");
      if (sort === "review") return a.nextReview.localeCompare(b.nextReview);
      return b.added.localeCompare(a.added);
    });

  const removeWord = () => {
    if (!pendingRemove) return;
    setWords((current) => current.filter((word) => word.id !== pendingRemove.id));
    notify(`${pendingRemove.word} removed from vocabulary`);
    setPendingRemove(null);
  };

  const clearFilters = () => {
    setSearch("");
    setPart("All");
    setStatus("All");
  };

  return (
    <div className="mx-auto max-w-[1120px] px-5 pb-28 pt-6 md:px-8 md:pt-8 lg:pb-12 xl:px-10">
      <div className="mb-7 flex items-end justify-between gap-4">
        <div>
          <p className="mb-2 text-sm font-medium text-indigo-600">Your collection</p>
          <h1 className="text-[30px] font-semibold tracking-[-0.04em] text-slate-950 sm:text-4xl">
            My vocabulary
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            {words.length} saved {words.length === 1 ? "word" : "words"} ·{" "}
            {words.filter((word) => word.status === "Mature").length} mature cards
          </p>
        </div>
      </div>

      {words.length === 0 ? (
        <section className="rounded-[22px] border border-slate-200 bg-white px-6 py-16 text-center shadow-[0_4px_20px_rgba(15,23,42,.04)] sm:py-20">
          <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-indigo-50 text-indigo-600">
            <Icon name="bookmark" size={22} />
          </div>
          <h2 className="mt-5 text-lg font-semibold text-slate-900">Your vocabulary is empty</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-slate-500">
            Look up a Polish word and save it here. Saved words can become FSRS review cards.
          </p>
          <button
            onClick={() => navigate("search")}
            className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Icon name="search" size={17} /> Search for a word
          </button>
        </section>
      ) : (
        <>
          <div className="mb-5 rounded-2xl border border-slate-200 bg-white p-3 shadow-[0_1px_3px_rgba(15,23,42,.03)] sm:p-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(220px,1fr)_160px_160px_190px]">
              <label className="relative block">
                <span className="sr-only">Search saved vocabulary</span>
                <Icon
                  name="search"
                  size={18}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50/60 pl-10 pr-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-indigo-300 focus:bg-white focus:ring-4 focus:ring-indigo-100/60"
                  placeholder="Search saved words…"
                />
              </label>
              <label>
                <span className="sr-only">Filter by part of speech</span>
                <select
                  value={part}
                  onChange={(event) => setPart(event.target.value)}
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-600 outline-none focus:border-indigo-300 focus:ring-4 focus:ring-indigo-100/60"
                >
                  <option value="All">All parts of speech</option>
                  <option value="Verb">Verbs</option>
                  <option value="Noun">Nouns</option>
                  <option value="Adjective">Adjectives</option>
                  <option value="Adverb">Adverbs</option>
                </select>
              </label>
              <label>
                <span className="sr-only">Filter by FSRS status</span>
                <select
                  value={status}
                  onChange={(event) => setStatus(event.target.value)}
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-600 outline-none focus:border-indigo-300 focus:ring-4 focus:ring-indigo-100/60"
                >
                  <option value="All">All FSRS statuses</option>
                  <option value="New">New</option>
                  <option value="Learning">Learning</option>
                  <option value="Review">Review</option>
                  <option value="Mature">Mature</option>
                </select>
              </label>
              <label>
                <span className="sr-only">Sort vocabulary</span>
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value)}
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-600 outline-none focus:border-indigo-300 focus:ring-4 focus:ring-indigo-100/60"
                >
                  <option value="added">Sort: Date added</option>
                  <option value="alphabetical">Sort: A–Z</option>
                  <option value="review">Sort: Next review</option>
                </select>
              </label>
            </div>
          </div>

          {filteredWords.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white px-5 py-14 text-center">
              <p className="font-medium text-slate-800">No matching words</p>
              <p className="mt-1 text-sm text-slate-500">Try changing your search or filters.</p>
              <button
                onClick={clearFilters}
                className="mt-4 min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Clear filters
              </button>
            </div>
          ) : (
            <>
              <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white xl:block">
                <div className="grid grid-cols-[minmax(190px,1.2fr)_minmax(160px,1fr)_150px_125px_80px_44px] items-center gap-4 border-b border-slate-100 bg-slate-50/60 px-5 py-3 text-[11px] font-semibold uppercase tracking-[.08em] text-slate-400">
                  <span>Polish</span>
                  <span>Translation</span>
                  <span>Grammar</span>
                  <span>FSRS status</span>
                  <span>Next review</span>
                  <span />
                </div>
                {filteredWords.map((item) => (
                  <div
                    key={item.id}
                    className="grid grid-cols-[minmax(190px,1.2fr)_minmax(160px,1fr)_150px_125px_80px_44px] items-center gap-4 border-b border-slate-100 px-5 py-4 last:border-0 hover:bg-slate-50/70"
                  >
                    <button onClick={() => navigate("details")} className="min-w-0 text-left">
                      <span className="block truncate text-sm font-semibold text-slate-900">
                        {item.word}
                      </span>
                      <span className="mt-0.5 block text-xs text-slate-400">
                        Added {item.addedLabel.toLowerCase()}
                      </span>
                    </button>
                    <button
                      onClick={() => navigate("details")}
                      className="truncate text-left text-sm text-slate-600"
                    >
                      {item.translation}
                    </button>
                    <div className="flex min-w-0 flex-wrap gap-1">
                      <Tag>{item.part.toLowerCase()}</Tag>
                      <Tag>{item.grammar[0]}</Tag>
                    </div>
                    <span
                      className={`w-fit rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusStyles[item.status]}`}
                    >
                      {item.status}
                    </span>
                    <span className="text-xs text-slate-500">{item.nextReviewLabel}</span>
                    <button
                      onClick={() => setPendingRemove(item)}
                      className="grid size-10 place-items-center rounded-xl text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                      aria-label={`Remove ${item.word}`}
                    >
                      <Icon name="trash" size={17} />
                    </button>
                  </div>
                ))}
              </div>

              <div className="space-y-3 xl:hidden">
                {filteredWords.map((item) => (
                  <article
                    key={item.id}
                    className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,.03)]"
                  >
                    <button
                      onClick={() => navigate("details")}
                      className="w-full p-4 pr-14 text-left"
                    >
                      <div className="flex min-w-0 items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="truncate text-base font-semibold text-slate-900">
                            {item.word}
                          </h2>
                          <p className="mt-1 truncate text-sm text-slate-500">{item.translation}</p>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold ${statusStyles[item.status]}`}
                        >
                          {item.status}
                        </span>
                      </div>
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        <Tag>{item.part.toLowerCase()}</Tag>
                        {item.grammar.map((tag) => (
                          <Tag key={tag}>{tag}</Tag>
                        ))}
                      </div>
                      <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-400">
                        <Icon name="clock" size={14} />
                        <span>
                          Next review:{" "}
                          <strong className="font-medium text-slate-600">
                            {item.nextReviewLabel}
                          </strong>
                        </span>
                      </div>
                    </button>
                    <button
                      onClick={() => setPendingRemove(item)}
                      className="absolute bottom-2.5 right-2.5 grid size-11 place-items-center rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      aria-label={`Remove ${item.word}`}
                    >
                      <Icon name="trash" size={17} />
                    </button>
                  </article>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {pendingRemove && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/25 p-5 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="remove-title"
        >
          <div className="w-full max-w-sm rounded-[22px] border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="grid size-10 place-items-center rounded-xl bg-rose-50 text-rose-600">
              <Icon name="trash" size={19} />
            </div>
            <h2 id="remove-title" className="mt-5 text-lg font-semibold text-slate-900">
              Remove “{pendingRemove.word}”?
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              This removes the saved word and its review card. This action cannot be undone.
            </p>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                onClick={() => setPendingRemove(null)}
                className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={removeWord}
                className="min-h-11 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700"
              >
                Remove word
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SearchScreen({
  query,
  runSearch,
  navigate,
  notify,
}: {
  query: string;
  runSearch: (q: string) => void;
  navigate: (s: Screen) => void;
  notify: (m: string) => void;
}) {
  const [selection, setSelection] = useState<"lemma" | "form" | "both">("lemma");
  return (
    <div className="mx-auto max-w-[940px] px-5 pb-28 pt-6 md:px-8 md:pt-8 lg:pb-12">
      <div className="mb-8">
        <h1 className="mb-5 text-2xl font-semibold tracking-[-0.03em] text-slate-950">
          Word search
        </h1>
        <SearchBox initial={query} onSearch={runSearch} />
      </div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-slate-500">
          Analysis for{" "}
          <strong className="font-semibold text-slate-800">“{query || "poszedłem"}”</strong>
        </p>
        <span className="text-xs text-slate-400">Inflected form found</span>
      </div>
      <article className="rounded-[22px] border border-indigo-200/80 bg-white shadow-[0_8px_30px_rgba(15,23,42,.055)]">
        <div className="border-b border-slate-100 p-5 sm:p-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-400">Dictionary form</span>
                <Tag indigo>lemma</Tag>
              </div>
              <h2 className="text-[30px] font-semibold tracking-[-0.04em] text-slate-950 sm:text-4xl">
                pójść
              </h2>
              <p className="mt-2 text-lg text-slate-600">пойти, сходить</p>
            </div>
            <button
              className="grid size-10 shrink-0 place-items-center rounded-full border border-slate-200 text-slate-500 hover:bg-slate-50"
              aria-label="Play pronunciation"
            >
              <Icon name="volume" size={19} />
            </button>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <Tag>verb</Tag>
            <Tag>perfective</Tag>
            <Tag>irregular</Tag>
          </div>
        </div>
        <div className="grid sm:grid-cols-2">
          <div className="border-b border-slate-100 p-5 sm:border-b-0 sm:border-r sm:p-7">
            <p className="text-[11px] font-semibold uppercase tracking-[.12em] text-slate-400">
              You searched
            </p>
            <p className="mt-2 text-xl font-semibold text-slate-900">{query || "poszedłem"}</p>
            <p className="mt-1 text-sm text-slate-500">
              пошёл <span className="text-slate-300">·</span> masculine
            </p>
          </div>
          <div className="p-5 sm:p-7">
            <p className="text-[11px] font-semibold uppercase tracking-[.12em] text-slate-400">
              Grammar
            </p>
            <p className="mt-2 text-sm font-medium text-slate-800">
              past tense, 1st person singular, masculine
            </p>
            <p className="mt-1 text-sm text-slate-500">
              from the lemma <span className="font-medium text-indigo-600">pójść</span>
            </p>
          </div>
        </div>
        <div className="border-t border-slate-100 bg-slate-50/60 p-5 sm:p-7">
          <div className="mb-4">
            <p className="text-sm font-semibold text-slate-800">Choose what to save</p>
            <p className="mt-1 text-xs text-slate-500">
              Save the dictionary form, the exact form you searched, or link both together.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {(
              [
                ["lemma", "Save lemma", "pójść · dictionary form"],
                ["form", "Save inflected form", `${query || "poszedłem"} · exact form`],
                ["both", "Save both", `pójść + ${query || "poszedłem"}`],
              ] as const
            ).map(([id, label, sub]) => (
              <button
                key={id}
                onClick={() => setSelection(id)}
                aria-pressed={selection === id}
                className={`flex min-h-16 items-center gap-3 rounded-xl border p-3 text-left transition ${selection === id ? "border-indigo-400 bg-white ring-2 ring-indigo-100" : "border-slate-200 bg-white hover:border-slate-300"}`}
              >
                <span
                  className={`grid size-4 shrink-0 place-items-center rounded-full border ${selection === id ? "border-indigo-600" : "border-slate-300"}`}
                >
                  {selection === id && <span className="size-2 rounded-full bg-indigo-600" />}
                </span>
                <span>
                  <span className="block text-xs font-semibold text-slate-800">{label}</span>
                  <span className="mt-0.5 block text-[11px] text-slate-400">{sub}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              onClick={() => navigate("details")}
              className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              View details
            </button>
            <button
              onClick={() =>
                notify(
                  selection === "both"
                    ? "Lemma and form saved"
                    : selection === "form"
                      ? "Inflected form saved"
                      : "pójść saved to vocabulary",
                )
              }
              className="flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              <Icon name="bookmark" size={16} />{" "}
              {selection === "both"
                ? "Save lemma & form"
                : selection === "form"
                  ? "Save inflected form"
                  : "Save lemma"}
            </button>
          </div>
        </div>
      </article>
      <div className="mt-5 flex gap-3 rounded-xl bg-indigo-50/70 p-4 text-sm leading-5 text-indigo-800">
        <Icon name="sparkle" size={18} className="mt-0.5 shrink-0" />
        <p>
          <strong className="font-semibold">Morphology note.</strong> “Poszedłem” is the
          first-person masculine past form of the lemma “pójść”.
        </p>
      </div>
    </div>
  );
}

function Collapsible({
  title,
  badge,
  children,
  open = false,
}: {
  title: string;
  badge?: string;
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details className="group border-b border-slate-100 last:border-0" open={open}>
      <summary className="flex cursor-pointer list-none items-center justify-between py-5 text-sm font-semibold text-slate-800">
        <span className="flex items-center gap-2">
          {title}
          {badge && <Tag>{badge}</Tag>}
        </span>
        <Icon
          name="chevron"
          size={17}
          className="rotate-90 text-slate-400 transition group-open:-rotate-90"
        />
      </summary>
      <div className="pb-6">{children}</div>
    </details>
  );
}

function DetailsScreen({
  navigate,
  notify,
  backTo,
}: {
  navigate: (s: Screen) => void;
  notify: (m: string) => void;
  backTo: "search" | "vocabulary";
}) {
  return (
    <div className="mx-auto max-w-[920px] px-5 pb-28 pt-5 md:px-8 lg:pb-12">
      <button
        onClick={() => navigate(backTo)}
        className="mb-6 flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-900"
      >
        <Icon name="arrow" size={16} className="rotate-180" />{" "}
        {backTo === "vocabulary" ? "Back to vocabulary" : "Back to search"}
      </button>
      <section className="rounded-[22px] border border-slate-200 bg-white p-6 shadow-[0_4px_20px_rgba(15,23,42,.04)] sm:p-8">
        <div className="flex items-start justify-between gap-5">
          <div>
            <div className="mb-3 flex flex-wrap gap-2">
              <Tag>verb</Tag>
              <Tag>perfective</Tag>
              <Tag>irregular</Tag>
            </div>
            <h1 className="text-4xl font-semibold tracking-[-0.045em] text-slate-950 sm:text-5xl">
              pójść
            </h1>
            <p className="mt-3 text-xl text-slate-600">пойти, сходить</p>
          </div>
          <button
            className="grid size-11 shrink-0 place-items-center rounded-full border border-slate-200 text-indigo-600 hover:bg-indigo-50"
            aria-label="Play pronunciation"
          >
            <Icon name="volume" size={20} />
          </button>
        </div>
        <div className="mt-7">
          <button
            onClick={() => notify("pójść saved to vocabulary")}
            className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Icon name="bookmark" size={16} /> Save word
          </button>
        </div>
      </section>
      <div className="mt-5 rounded-[22px] border border-slate-200 bg-white px-6 sm:px-8">
        <Collapsible title="Meanings" badge="2" open>
          <div className="space-y-5">
            <div className="grid grid-cols-[26px_1fr] gap-2">
              <span className="text-sm font-semibold text-indigo-600">1.</span>
              <div>
                <p className="text-sm font-medium text-slate-800">
                  пойти куда-либо пешком; отправиться, уйти
                </p>
                <p className="mt-1 text-sm leading-5 text-slate-500">
                  Однократное завершённое движение в определённом направлении.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-[26px_1fr] gap-2">
              <span className="text-sm font-semibold text-indigo-600">2.</span>
              <div>
                <p className="text-sm font-medium text-slate-800">
                  сходить куда-либо; выбрать или начать что-либо
                </p>
                <p className="mt-1 text-sm leading-5 text-slate-500">
                  Употребляется, когда речь идёт о посещении места или выборе дальнейшего пути.
                </p>
              </div>
            </div>
          </div>
        </Collapsible>
        <Collapsible title="Examples" badge="3" open>
          <div className="space-y-3">
            {[
              ["Wczoraj poszedłem do kina.", "Вчера я пошёл в кино."],
              ["Chcesz pójść ze mną na spacer?", "Хочешь пойти со мной на прогулку?"],
              ["Muszę już pójść do domu.", "Мне уже нужно идти домой."],
            ].map(([pl, ru]) => (
              <div key={pl} className="group flex items-start gap-3 rounded-xl bg-slate-50 p-4">
                <button
                  className="mt-0.5 text-slate-400 group-hover:text-indigo-600"
                  aria-label={`Play ${pl}`}
                >
                  <Icon name="volume" size={16} />
                </button>
                <div>
                  <p className="text-sm font-medium text-slate-800">{pl}</p>
                  <p className="mt-1 text-sm text-slate-500">{ru}</p>
                </div>
              </div>
            ))}
          </div>
        </Collapsible>
        <Collapsible title="Grammatical forms" badge="past tense">
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
            {[
              ["ja", "poszedłem / poszłam"],
              ["ty", "poszedłeś / poszłaś"],
              ["on / ona", "poszedł / poszła"],
              ["my", "poszliśmy / poszłyśmy"],
              ["wy", "poszliście / poszłyście"],
              ["oni / one", "poszli / poszły"],
            ].map(([person, form]) => (
              <div key={person} className="border-b border-slate-100 pb-2">
                <span className="block text-xs text-slate-400">{person}</span>
                <span className="font-medium text-slate-700">{form}</span>
              </div>
            ))}
          </div>
        </Collapsible>
        <Collapsible title="Usage notes">
          <p className="text-sm leading-6 text-slate-600">
            <strong>Pójść</strong> — глагол совершенного вида, обозначающий однократное завершённое
            действие. Для регулярного или продолжающегося движения используются{" "}
            <span className="font-medium text-indigo-600">iść</span> или{" "}
            <span className="font-medium text-indigo-600">chodzić</span>.
          </p>
        </Collapsible>
      </div>
    </div>
  );
}

const reviewCards = [
  {
    word: "zachwycać się",
    type: "verb · imperfective",
    translation: "восхищаться",
    example: "Zawsze zachwycam się widokiem gór.",
    exampleRu: "Я всегда восхищаюсь видом гор.",
  },
  {
    word: "wędrówka",
    type: "noun · feminine",
    translation: "путешествие, поход",
    example: "Wędrówka zajęła nam cztery godziny.",
    exampleRu: "Поход занял у нас четыре часа.",
  },
  {
    word: "niezwykły",
    type: "adjective",
    translation: "необычный, удивительный",
    example: "To było niezwykłe spotkanie.",
    exampleRu: "Это была необычная встреча.",
  },
];

function ReviewScreen({ onFinish }: { onFinish: () => void }) {
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const card = reviewCards[index % reviewCards.length];
  const answer = () => {
    setRevealed(false);
    if (index >= 11) onFinish();
    else setIndex((i) => i + 1);
  };
  return (
    <div className="h-[100dvh] overflow-hidden bg-[#f8f7f4] px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-[max(12px,env(safe-area-inset-top))] sm:px-6 lg:h-auto lg:min-h-[calc(100vh-68px)] lg:overflow-visible lg:px-8 lg:pb-10 lg:pt-1">
      <div className="mx-auto flex h-full max-w-[780px] flex-col lg:h-auto">
        <div className="mb-3 flex shrink-0 items-center justify-between sm:mb-5">
          <button
            onClick={onFinish}
            className="flex min-h-11 items-center gap-2 rounded-lg pr-3 text-sm font-medium text-slate-500 hover:text-slate-900"
          >
            <Icon name="close" size={18} /> End review
          </button>
          <span className="text-sm font-medium text-slate-500">
            <strong className="text-slate-800">{index + 1}</strong> / 12
          </span>
        </div>
        <div className="mb-3 h-1.5 shrink-0 overflow-hidden rounded-full bg-slate-200 sm:mb-5">
          <div
            className="h-full rounded-full bg-indigo-500 transition-all duration-500"
            style={{ width: `${((index + 1) / 12) * 100}%` }}
          />
        </div>
        <div
          className={`flex min-h-0 flex-1 flex-col rounded-[22px] border bg-white shadow-[0_16px_45px_rgba(15,23,42,.08)] transition sm:rounded-[26px] lg:min-h-[390px] lg:flex-none ${revealed ? "border-indigo-200" : "border-slate-200"}`}
        >
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-4 text-center sm:p-8 lg:p-10">
            <div className="mb-3 flex items-center gap-2 sm:mb-4">
              <Tag>{card.type}</Tag>
              <button
                className="grid size-8 place-items-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-indigo-600"
                aria-label="Play word"
              >
                <Icon name="volume" size={17} />
              </button>
            </div>
            <h1 className="text-[30px] font-semibold tracking-[-0.045em] text-slate-950 sm:text-5xl">
              {card.word}
            </h1>
            {!revealed ? (
              <p className="mt-4 text-sm text-slate-400">Recall the Russian translation</p>
            ) : (
              <div className="mt-4 w-full animate-[fadeIn_.25s_ease-out] border-t border-slate-100 pt-4 sm:mt-6 sm:pt-5">
                <p className="text-xl font-medium text-indigo-700 sm:text-2xl">
                  {card.translation}
                </p>
                <div className="mx-auto mt-3 max-w-lg rounded-xl bg-slate-50 p-3 text-left sm:mt-5 sm:p-4">
                  <p className="text-sm font-medium text-slate-800">{card.example}</p>
                  <p className="mt-1.5 text-sm text-slate-500">{card.exampleRu}</p>
                </div>
              </div>
            )}
          </div>
          {!revealed && (
            <div className="shrink-0 border-t border-slate-100 p-4 sm:p-6">
              <button
                onClick={() => setRevealed(true)}
                className="mx-auto flex w-full max-w-xs items-center justify-center rounded-xl bg-indigo-600 py-3.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
              >
                Show answer
              </button>
              <p className="mt-2 hidden text-center text-[11px] text-slate-400 sm:block">
                Press Space to reveal
              </p>
            </div>
          )}
        </div>
        {revealed && (
          <div className="mt-3 shrink-0 animate-[fadeIn_.25s_ease-out] sm:mt-5">
            <p className="mb-2 text-center text-xs font-medium text-slate-500 sm:mb-3">
              How well did you remember?
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ["Again", "< 1 min", "rose"],
                ["Hard", "3 days", "amber"],
                ["Good", "8 days", "indigo"],
                ["Easy", "18 days", "emerald"],
              ].map(([label, time, color]) => (
                <button
                  key={label}
                  onClick={answer}
                  className={`review-${color} min-h-14 rounded-xl border bg-white px-3 py-3 text-center shadow-sm transition hover:-translate-y-0.5 hover:shadow-md`}
                >
                  <span className="block text-sm font-semibold">{label}</span>
                  <span className="mt-0.5 block text-[11px] text-slate-400">Next: {time}</span>
                </button>
              ))}
            </div>
            <div className="mt-4 hidden items-center justify-center gap-4 text-[10px] text-slate-400 sm:flex">
              <span>1 Again</span>
              <span>2 Hard</span>
              <span>3 Good</span>
              <span>4 Easy</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Toast({ message }: { message: string }) {
  return (
    <div className="fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-xl bg-slate-900 px-4 py-3 text-sm font-medium text-white shadow-xl lg:bottom-7">
      <span className="grid size-5 place-items-center rounded-full bg-emerald-500">
        <Icon name="check" size={13} />
      </span>
      {message}
    </div>
  );
}

export default function App() {
  const [screen, setScreen] = useState<Screen>("dashboard");
  const [detailsSource, setDetailsSource] = useState<"search" | "vocabulary">("search");
  const [query, setQuery] = useState("poszedłem");
  const [toast, setToast] = useState("");
  const navigate = (next: Screen) => {
    if (next === "details") {
      setDetailsSource(screen === "vocabulary" ? "vocabulary" : "search");
    }
    setScreen(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const runSearch = (q: string) => {
    setQuery(q);
    navigate("search");
  };
  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  };
  const titles: Record<Screen, string> = {
    dashboard: "Overview",
    search: "Dictionary",
    vocabulary: "My vocabulary",
    details: "Dictionary / pójść",
    review: "Review session",
  };

  return (
    <div className="min-h-screen bg-[#f8f7f4] text-slate-800">
      <Sidebar screen={screen} detailsSource={detailsSource} navigate={navigate} />
      <div className="min-h-screen lg:pl-[250px]">
        {screen === "review" ? (
          <div className="hidden lg:block">
            <Topbar title={titles[screen]} />
          </div>
        ) : (
          <Topbar title={titles[screen]} />
        )}
        <main>
          {screen === "dashboard" && <Dashboard navigate={navigate} runSearch={runSearch} />}
          {screen === "vocabulary" && <VocabularyScreen navigate={navigate} notify={notify} />}
          {screen === "search" && (
            <SearchScreen query={query} runSearch={runSearch} navigate={navigate} notify={notify} />
          )}
          {screen === "details" && (
            <DetailsScreen navigate={navigate} notify={notify} backTo={detailsSource} />
          )}
          {screen === "review" && <ReviewScreen onFinish={() => navigate("dashboard")} />}
        </main>
      </div>
      {screen !== "review" && (
        <MobileNav screen={screen} detailsSource={detailsSource} navigate={navigate} />
      )}
      {toast && <Toast message={toast} />}
    </div>
  );
}

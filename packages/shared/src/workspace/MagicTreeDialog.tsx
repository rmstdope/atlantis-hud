import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode
} from "react";
import type { MageStanding, SkillStanding, StandingKind } from "../magicStanding";
import type { MagicBranch, MagicPrerequisite, MagicSkillNode, MagicTree } from "../magicTree";
import { DialogFrame } from "./DialogFrame";
import { STANDING_CHIP, standingWords } from "./standingChip";
import { MagePicker } from "./MagePicker";
import { buildMagicGraph, type MagicTreeView } from "./magicGraphLayout";
import { MagicGraphView, type MagicGraphHandle } from "./MagicGraphView";
import type { Viewport } from "./mapViewport";
import { nextMagicTreeMark } from "../magicTreeKeys";

/**
 * The magic study tree: all seventy magic skills grouped into branch cards, so what a skill needs
 * before it can be studied is answerable inside the application rather than only in the rules text.
 *
 * Two views of the same seventy skills, chosen from the header. `docs/ui/ah-gjbs-shape-branches.html`
 * is the branch cards; `docs/ui/ah-gjbs.2-whole-graph.html` is the whole graph, the honest drawing
 * of a DAG thirty-eight skills wide in its middle tier, which cannot reflow and so always needs
 * panning. The box grows for the graph and shrinks back for the cards - decided with the navigator
 * knowing that the resize is visible.
 *
 * **One current skill across both views**, held here in `highlighted`: light a skill in the graph
 * and Branches opens scrolled to its row; follow a crossing chip in Branches and the graph comes up
 * centred on it. The view choice and the graph's pan and zoom live above this component, in
 * `AppShell`, because they outlive the dialog; the light does not, and dies with it.
 *
 * **Tinted for one mage at a time** (`ah-67h8`), whenever a report is loaded: every skill says
 * whether he knows it and can still raise it, knows it and is stuck, has it at the game's
 * maximum, may begin it now, or cannot begin it at all. Both views are tinted from the same
 * `SkillStanding`s, so the toggle never changes what you are told, only how it is drawn. With no
 * report the tree is the untinted reference page `ah-gjbs.1` ships.
 *
 * The frame - the backdrop, the
 * dismiss guard and the two heights that must move together - is `GameDataDialog`'s, on purpose:
 * the two reference dialogs should not drift apart.
 */
export function MagicTreeDialog({
  tree,
  initialTag,
  view,
  onView,
  graphViewport,
  onGraphViewport,
  onOpenGameData,
  onDismiss,
  mages = [],
  picked = null,
  onPick,
  label = (regionId) => regionId,
  reportLoaded = false
}: {
  tree: MagicTree;
  /** The skill to scroll to and pick out, or null to open at the top. */
  initialTag: string | null;
  /** Which view is showing. Lives in `AppShell` so it outlives the dialog. */
  view: MagicTreeView;
  onView: (view: MagicTreeView) => void;
  /** The graph's pan and zoom, or null before it has ever been placed. Also `AppShell`'s. */
  graphViewport: Viewport | null;
  onGraphViewport: (viewport: Viewport) => void;
  /** Opens a skill in the game data dictionary. */
  onOpenGameData: (entryId: string) => void;
  onDismiss: () => void;
  /** The faction's mages, adepts first. Empty when no report is loaded or none has studied magic. */
  mages?: readonly MageStanding[];
  /** The mage the tree is tinted for, or null for the untinted reference page. */
  picked?: MageStanding | null;
  onPick?: (unitId: string) => void;
  /** How a region id reads to a player. `AppShell`'s `hexLabel`. */
  label?: (regionId: string) => string;
  /**
   * Whether a report is loaded at all. An empty `mages` means two different things - no report, or
   * a report whose units have never studied magic - and the two empty states say different things.
   */
  reportLoaded?: boolean;
}) {
  const [highlighted, setHighlighted] = useState<string | null>(() => initialTag);
  const graph = useMemo(() => buildMagicGraph(tree), [tree]);
  const graphHandle = useRef<MagicGraphHandle | null>(null);
  const showingGraph = view === "graph";
  const litSkill = highlighted === null ? null : (tree.byTag.get(highlighted) ?? null);

  // Focus returns where it was summoned from, for the reason `GameDataDialog` documents: this
  // opens from the command palette, which itself opens from the orders editor, and without the
  // return trip dismissing it would leave the caret nowhere. Captured during the first render,
  // because by the time this component's effects run the frame's `focusOnOpen` - a child's
  // effect, so it runs first - has already moved focus in here, which is also the premise this
  // whole block rests on.
  const summonedFrom = useRef<Element | null>(null);
  if (summonedFrom.current === null) {
    summonedFrom.current = typeof document === "undefined" ? null : document.activeElement;
  }
  useEffect(() => {
    return () => {
      const current = document.activeElement;
      if (
        (current === null || current === document.body) &&
        summonedFrom.current instanceof HTMLElement
      ) {
        summonedFrom.current.focus();
      }
    };
  }, []);

  // Keyed on `highlighted` rather than on `initialTag`: following a crossing chip must move the
  // view to the skill it names, and an effect keyed on the prop would fire only on open.
  //
  // Keyed on the view as well, because toggling back to Branches does not remount the dialog - it
  // swaps the body - so an effect keyed on `highlighted` alone never runs for the cards that have
  // just appeared, and the skill the graph was lighting is only found when it happens to be on
  // screen already. The cards are a vertically scrolling layout: with a mage picked every row
  // carries a chip, the body grows beyond the viewport, and "happens to be on
  // screen" stops being true (ah-67h8).
  //
  // A move made with the keyboard scrolls only as far as it must (ah-0unf): re-centring on every
  // press would make the list jump under a player walking it a row at a time. Everything else - a
  // chip followed, the tree opened on a skill, a view switch - still centres.
  const cards = useRef<HTMLDivElement | null>(null);
  const scrollBlock = useRef<ScrollLogicalPosition>("center");
  useEffect(() => {
    const block = scrollBlock.current;
    scrollBlock.current = "center";
    if (highlighted === null) {
      return;
    }
    const row = cards.current?.querySelector(
      `[data-testid="magic-tree-skill-${CSS.escape(highlighted)}"]`
    );
    row?.scrollIntoView({ block, inline: "center" });
  }, [highlighted, view]);

  // The keyboard walk of the Branches view (ah-0unf, `docs/ui/ah-0unf-keyboard.html`). The mark is
  // `highlighted` itself, never a second one, and focus follows it onto the skill's name: so Enter
  // is the name button's own click, and Tab carries on from the marked row. Listened for on the
  // whole box, because the arrows must work from the close button and the view toggle too.
  //
  // `keyed` only decides the ring: any key in the box turns it on, any pointer press turns it off,
  // so a player who never touches the keyboard never sees it.
  const [keyed, setKeyed] = useState(false);
  const markFromKeys = (tag: string) => {
    if (tag !== highlighted) {
      scrollBlock.current = "nearest";
      setHighlighted(tag);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    setKeyed(true);
    if (showingGraph || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    // The mage picker keeps its own keys: the arrows there are about the mage, not the mark.
    if (event.target instanceof Element && event.target.closest('[aria-haspopup="menu"], [role="menu"]') !== null) {
      return;
    }
    const next = nextMagicTreeMark(tree, highlighted, event.key);
    if (next === null) {
      return;
    }
    // Handled even when the mark cannot move, so the key never scrolls the list instead.
    event.preventDefault();
    markFromKeys(next);
    cards.current
      ?.querySelector<HTMLButtonElement>(`[data-testid="magic-tree-name-${CSS.escape(next)}"]`)
      ?.focus({ preventScroll: true });
  };
  // Tab landing on a skill's name marks it, so the keyboard and the mark always agree. Only a
  // keyboard focus counts: a click on a name opens the dictionary and has no business marking.
  const onNameFocus = (tag: string, event: FocusEvent<HTMLButtonElement>) => {
    if (event.currentTarget.matches(":focus-visible")) {
      markFromKeys(tag);
    }
  };

  return (
    <DialogFrame
      label="Magic study tree"
      onDismiss={onDismiss}
      layer="z-40"
      placement="top"
      backdropTestId="magic-tree-backdrop"
      testId="magic-tree-dialog"
      onKeyDown={onKeyDown}
      onPointerDown={() => setKeyed(false)}
      // 10vh below, matching the frame's `top` placement (ah-vwdi). The two must be changed together:
      // top offset + max height must leave a real margin, or the dialog runs to the screen edge.
      // theme.css caps every modal at 90vh, but as a `:where()` default at zero specificity
      // (ah-y4zb) - so this 80vh simply wins, with no `!` needed.
      boxClassName={`grid grid-rows-[auto_auto_1fr] rounded border border-brass/60 bg-panel-raised text-pane whitespace-normal shadow-xl ${
        // The graph is 1366 world units wide and cannot reflow, so its box opens out - and takes
        // a real height rather than a maximum, because `fitGraph` fits into the height it is
        // given and a box that sized to its content would fit the graph into its own answer.
        showingGraph
          ? "h-[80vh] w-[94vw]"
          : "max-h-[80vh] w-[64rem] max-w-[94vw]"
      }`}
      barClassName="flex-wrap items-center gap-2 border-b border-edge px-2 py-1.5"
      // Focus starts inside the dialog rather than behind it, as `ShortcutHelp` and the dictionary
      // both do. Without it `aria-modal="true"` is a claim the dialog does not keep: opening on F3
      // from the document body would leave focus in the background, and a keyboard user would tab
      // through the whole workspace to reach the tree's own controls.
      close={{ testId: "magic-tree-close", label: "Close magic study tree", look: "compact", focusOnOpen: true }}
      bar={
        <>
          <span className="text-brass">Magic study tree</span>
          <div className="flex overflow-hidden rounded border border-brass/60">
            <ViewButton
              testId="magic-tree-view-branches"
              pressed={!showingGraph}
              onClick={() => onView("branches")}
            >
              Branches
            </ViewButton>
            <ViewButton
              testId="magic-tree-view-graph"
              pressed={showingGraph}
              onClick={() => onView("graph")}
            >
              Whole graph
            </ViewButton>
          </div>
          {picked === null || onPick === undefined ? null : (
            <>
              <MagePicker mages={mages} picked={picked} label={label} onPick={onPick} />
              <span data-testid="magic-tree-tally" className="rounded border border-edge bg-panel px-1 text-ink-dim">
                {tally(picked)}
              </span>
            </>
          )}
          {showingGraph ? (
            <>
              <ZoomButton
                testId="magic-tree-zoom-in"
                label="Zoom in"
                onClick={() => graphHandle.current?.zoomBy(1)}
              >
                +
              </ZoomButton>
              <ZoomButton
                testId="magic-tree-zoom-out"
                label="Zoom out"
                onClick={() => graphHandle.current?.zoomBy(-1)}
              >
                −
              </ZoomButton>
              <ZoomButton
                testId="magic-tree-zoom-fit"
                label="Zoom to fit"
                onClick={() => graphHandle.current?.fitAll()}
              >
                ⤢
              </ZoomButton>
            </>
          ) : null}
          {showingGraph && litSkill !== null ? (
            // Said out loud, because the same click does two things depending on what is already
            // lit - which is exactly the behaviour a reader cannot guess. It wraps to a second line
            // on a narrow window rather than being dropped.
            <span data-testid="magic-tree-lit" className="flex items-center gap-1 rounded border border-select bg-select/10 px-1 text-ink">
              {litSkill.name}
              <span className="text-ink-dim">— click again to open in the dictionary</span>
              <button
                type="button"
                data-testid="magic-tree-show-all"
                onClick={() => setHighlighted(null)}
                className="rounded border border-select px-1 text-select hover:bg-select/15"
              >
                Show all
              </button>
            </span>
          ) : null}
          <span className="text-ink-dim">
            {tree.skillCount} skills{showingGraph ? ` · ${graph.tiers.length} tiers` : ""}
          </span>
          <span className="flex-1" />
        </>
      }
    >
      {/*
        One grid row, however many banners are in it: the box is `grid-rows-[auto_auto_1fr]`, and
        a banner rendered as a sibling would take the `1fr` meant for the tree itself.
      */}
      <div>
        {picked !== null ? null : reportLoaded ? (
          // The two kinds of nothing are different facts, and saying neither would make them
          // look like the same one. The tree itself is still drawn, untinted: it is the
          // reference page whether or not a report is loaded.
          <p
            data-testid="magic-tree-no-mages"
            className="m-0 border-b border-edge bg-panel px-3 py-1.5 text-ink-dim"
          >
            None of your units has studied magic. A unit becomes a mage by studying force,
            pattern or spirit.
          </p>
        ) : (
          <p
            data-testid="magic-tree-no-report"
            className="m-0 border-b border-edge bg-panel px-3 py-1.5 text-ink-dim"
          >
            No turn report is loaded. The tree shows every magic skill and what it stands on.
            Load a report and it will also show what your own mages know.
          </p>
        )}

        {picked === null || picked.missing.length === 0 ? null : (
          // About the picked mage only, and about what he holds: the ruleset we scraped is
          // missing two magic skills reports do name, and a player holding one must not
          // conclude the tree is simply wrong.
          <p
            data-testid="magic-tree-missing"
            className="m-0 border-b border-warn/60 bg-warn/10 px-3 py-1.5 text-warn"
          >
            {missingLine(picked)}
          </p>
        )}

        {/*
          Stated once, under the header, rather than once per card: ten cards fit on one screen,
          and the same sentence ten times reads as decoration. `rules/magic_skills`: magic skills
          "cannot be learnt to a higher level than the skills they depend upon".
        */}
        <p
          data-testid="magic-tree-cap"
          className="m-0 border-b border-brass/60 bg-panel px-3 py-1.5 text-ink-dim"
        >
          A magic skill can never rise above the skills it stands on — the levels below are
          floors to begin, and ceilings thereafter.
        </p>
      </div>

      {/*
        Cards flow in one vertical column at every width.
      */}
      {showingGraph ? (
        // Panning is the transform, so the body must not scroll: a scrollable body fights the
        // drag, and the arrow keys would scroll it instead of panning the graph.
        <div className="min-h-0 overflow-hidden p-0">
          <MagicGraphView
            graph={graph}
            lit={highlighted}
            standing={picked?.byTag ?? null}
            onLight={setHighlighted}
            onOpenGameData={onOpenGameData}
            viewport={graphViewport}
            onViewport={onGraphViewport}
            handleRef={graphHandle}
          />
        </div>
      ) : (
        <div ref={cards} className="min-h-0 overflow-y-auto p-3">
          {tree.branches.map((branch) => (
            <Card
              key={branch.key}
              branch={branch}
              highlighted={highlighted}
              keyed={keyed}
              standing={picked?.byTag ?? null}
              onOpenGameData={onOpenGameData}
              onFollow={setHighlighted}
              onNameFocus={onNameFocus}
            />
          ))}
        </div>
      )}
    </DialogFrame>
  );
}

/** One half of the segmented view toggle. Pressed rather than selected: it is a two-state button. */
function ViewButton({
  testId,
  pressed,
  onClick,
  children
}: {
  testId: string;
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={pressed}
      onClick={onClick}
      className={`px-2 py-0.5 ${pressed ? "bg-brass/10 text-brass" : "text-ink-dim hover:bg-panel hover:text-ink"}`}
    >
      {children}
    </button>
  );
}

/** The same glyphs and the same names the map's own zoom controls use, so the two do not disagree. */
function ZoomButton({
  testId,
  label,
  onClick,
  children
}: {
  testId: string;
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      title={label}
      onClick={onClick}
      className="rounded border border-select px-1.5 text-select hover:bg-select/15"
    >
      {children}
    </button>
  );
}

function Card({
  branch,
  highlighted,
  keyed,
  standing,
  onOpenGameData,
  onFollow,
  onNameFocus
}: {
  branch: MagicBranch;
  highlighted: string | null;
  /** Whether the keyboard is in use, which rings the current skill as well as filling it. */
  keyed: boolean;
  /** Where the picked mage stands in each skill, or null for the untinted reference page. */
  standing: ReadonlyMap<string, SkillStanding> | null;
  onOpenGameData: (entryId: string) => void;
  onFollow: (tag: string) => void;
  onNameFocus: (tag: string, event: FocusEvent<HTMLButtonElement>) => void;
}) {
  // Indentation is relative to the card's own shallowest skill, so a branch whose root sits at
  // depth 1 does not open one step in from the left edge of its own box.
  const floor = Math.min(...branch.skills.map((skill) => skill.depth));
  return (
    <section
      data-testid={`magic-tree-branch-${branch.key}`}
      className={`mb-3 rounded border bg-panel-raised px-2 py-1.5 ${
        // The apprenticeship is set apart, because it is not a foundation and nothing builds on it.
        branch.key === "MANI" || branch.key === "ITEM_GRANTED"
          ? "border-dashed border-brass/60"
          : "border-brass/60"
      }`}
    >
      <h3 className="m-0 text-pane-xs uppercase tracking-[0.08em] text-brass">{branch.title}</h3>
      {branch.blurb === null ? null : <p className="m-0 mb-1 text-ink-dim">{branch.blurb}</p>}
      {branch.skills.map((skill) => (
        <Skill
          key={skill.tag}
          skill={skill}
          floor={floor}
          highlighted={highlighted === skill.tag}
          keyed={keyed}
          standing={standing?.get(skill.tag) ?? null}
          onOpenGameData={onOpenGameData}
          onFollow={onFollow}
          onNameFocus={onNameFocus}
        />
      ))}
    </section>
  );
}

function Skill({
  skill,
  floor,
  highlighted,
  keyed,
  standing,
  onOpenGameData,
  onFollow,
  onNameFocus
}: {
  skill: MagicSkillNode;
  floor: number;
  highlighted: boolean;
  keyed: boolean;
  /** Where the picked mage stands in this one skill, or null when nothing is tinted. */
  standing: SkillStanding | null;
  onOpenGameData: (entryId: string) => void;
  onFollow: (tag: string) => void;
  onNameFocus: (tag: string, event: FocusEvent<HTMLButtonElement>) => void;
}) {
  const style = standing === null ? null : ROW_STYLE[standing.kind];
  return (
    <div
      data-testid={`magic-tree-skill-${skill.tag}`}
      // An inline indent rather than a Tailwind class: the depth is a number, and a class name
      // built from one is a class Tailwind's scanner never sees and so never emits. The 5px is the
      // gap between the left edge and the text, and it is added here rather than as a `pl-`
      // utility because an inline `paddingLeft` would win over one anyway.
      style={{ paddingLeft: `calc(${(skill.depth - floor) * 0.75}rem + 5px)` }}
      className={`flex items-baseline gap-1.5 rounded py-0.5 hover:bg-panel ${skillRowMark(
        highlighted,
        keyed
      )}${
        style === null
          ? `border-l-4 border-transparent ${highlighted ? "text-ink" : "text-ink-soft"}`
          : `${style.edge} ${style.row}`
      }`}
    >
      <button
        type="button"
        data-testid={`magic-tree-name-${skill.tag}`}
        onClick={() => onOpenGameData(skill.id)}
        onFocus={(event) => onNameFocus(skill.tag, event)}
        // `min-w-0` so the name is the flex item that gives: it is the only part of the row that
        // loses nothing by taking a second line, and every chip beside it is `nowrap`.
        className="min-w-0 bg-transparent p-0 text-left text-select underline-offset-2 hover:underline"
      >
        {skill.name}
      </button>
      <span
        className={`text-pane-xs whitespace-nowrap ${style === null ? "text-ink-dim" : style.meta}`}
      >
        {skill.tag}
      </span>
      {skill.learnable ? null : (
        <span className="text-pane-xs whitespace-nowrap rounded border border-edge px-1 text-ink-dim">
          not learnable
        </span>
      )}
      <Gate prerequisites={skill.within} meta={style === null ? "text-ink-dim" : style.meta} />
      {standing === null || standing.kind === "locked" || standing.kind === "unlearnable" ? null : (
        // Locked takes no chip and keeps its gate text: what is missing is the reason for showing
        // a locked row at all.
        <span
          data-testid={`magic-tree-standing-${skill.tag}`}
          className={`text-pane-xs whitespace-nowrap rounded border px-1 ${
            ROW_STYLE[standing.kind].chip
          }`}
        >
          {standingWords(standing)}
        </span>
      )}
      {skill.crossing.map((need, at) => (
        <button
          key={need.tag}
          type="button"
          data-testid={`magic-tree-chip-${skill.tag}-${need.tag}`}
          title={`also needs ${need.name} at level ${need.level}`}
          onClick={() => onFollow(need.tag)}
          // `ml-auto` on the first one only, so the crossing pills sit at the right edge of the row
          // and line up down the card. A second one follows it on the normal gap.
          className={`text-pane-xs whitespace-nowrap rounded border border-crossing-edge bg-crossing-fill px-1 text-crossing-ink hover:text-ink ${
            at === 0 ? "ml-auto" : ""
          }`}
        >
          +{need.tag} {need.level}
        </button>
      ))}
    </div>
  );
}

/**
 * How the current skill's row is marked: the soft blue fill it has always had, plus a ring while
 * the keyboard is in use (ah-0unf). Inset, so a row wrapped onto two lines is ringed whole and the
 * scrolling body clips none of it. A whole literal, for Tailwind's scanner.
 */
export function skillRowMark(highlighted: boolean, keyed: boolean): string {
  if (!highlighted) {
    return "";
  }
  return keyed ? "bg-select/15 ring-2 ring-inset ring-select " : "bg-select/15 ";
}

/**
 * The five states, each separated from the other four by shape as well as by colour, so they read
 * for somebody who cannot tell green from amber and in a monochrome print.
 *
 * `meta` is the tag and the gate: dim on every row except a locked one, which fades as a whole and
 * so needs full-strength ink underneath to stay readable through the fade (ah-yqzq).
 *
 * Locked takes no edge rather than a fifth border style: four patterns, and the fifth state is the
 * absence of one. It takes no chip either - what is missing is the reason for showing the row.
 *
 * Every class name here is a whole literal string, which is load-bearing: Tailwind's scanner reads
 * source text, so a name built by interpolation is one it never sees and never emits.
 */
const ROW_STYLE: Record<StandingKind, { edge: string; row: string; meta: string; chip: string }> = {
  known: {
    edge: "border-l-4 border-solid border-ok",
    row: "text-ink",
    meta: "text-ink-dim",
    chip: STANDING_CHIP.known
  },
  ceiling: {
    edge: "border-l-4 border-double border-warn",
    row: "text-ink",
    meta: "text-ink-dim",
    chip: STANDING_CHIP.ceiling
  },
  maxed: {
    edge: "border-l-4 border-dotted border-ink-soft",
    row: "text-ink",
    meta: "text-ink-dim",
    chip: STANDING_CHIP.maxed
  },
  open: {
    edge: "border-l-4 border-dashed border-select",
    row: "text-ink-soft",
    meta: "text-ink-dim",
    chip: STANDING_CHIP.open
  },
  locked: {
    edge: "border-l-4 border-transparent",
    row: "text-ink-dim opacity-55",
    meta: "text-ink",
    chip: STANDING_CHIP.locked
  },
  unlearnable: {
    edge: "border-l-4 border-dashed border-edge",
    row: "text-ink-dim",
    meta: "text-ink-dim",
    chip: STANDING_CHIP.locked
  }
};

/** The header tally, in a fixed order and with a zero count left out entirely. */
function tally(picked: MageStanding): string {
  const words: [StandingKind, string][] = [
    ["known", "known"],
    ["ceiling", "at ceiling"],
    ["maxed", "at maximum"],
    ["open", "can study"],
    ["locked", "locked"],
    ["unlearnable", "not learnable"]
  ];
  return words
    .filter(([kind]) => picked.counts[kind] > 0)
    .map(([kind, word]) => `${picked.counts[kind]} ${word}`)
    .join(" · ");
}

/** What the mage knows that this tree cannot draw, because the ruleset we hold lacks the skill. */
function missingLine(picked: MageStanding): string {
  if (picked.missing.length === 1) {
    return `${picked.name} knows ${picked.missing[0].name}, which this tree cannot show: it is not in the ruleset we hold.`;
  }
  return `${picked.name} knows ${picked.missing.length} skills this tree cannot show: they are not in the ruleset we hold.`;
}

/**
 * The within-branch prerequisites, as plain text rather than links: they name skills already
 * visible in the same card, a line or two above.
 */
function Gate({
  prerequisites,
  meta
}: {
  prerequisites: readonly MagicPrerequisite[];
  /** The row's own colour for its small print - dim, or full ink under a locked row's fade. */
  meta: string;
}) {
  if (prerequisites.length === 0) {
    return null;
  }
  return (
    <span className={`text-pane-xs whitespace-nowrap ${meta}`}>
      {prerequisites.map((need) => `${need.tag} ${need.level}`).join(", ")}
    </span>
  );
}

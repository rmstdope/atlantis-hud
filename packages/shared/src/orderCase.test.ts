import { describe, expect, it } from "vitest";

import {
  bareWords,
  buildVocabulary,
  isKeyword,
  keywordCaseChanges,
  keywordJustFinished,
  keywordsEndedByEnter,
  uppercaseKeywords,
  uppercaseLine,
} from "./orderCase";

const vocabulary = buildVocabulary([
  "MOVE",
  "N",
  "NW",
  "NAME",
  "UNIT",
  "STUDY",
  "COMBAT",
  "GIVE",
  "ALL",
  "SILV",
  "LONGBOW",
]);

const texts = (line: string): string[] => bareWords(line, "origins").map((word) => word.text);

describe("bareWords", () => {
  it("finds the words of a plain order line", () => {
    expect(texts("move n nw")).toEqual(["move", "n", "nw"]);
  });

  it("never looks inside a quoted name", () => {
    expect(texts('name unit "seven of eight"')).toEqual(["name", "unit"]);
  });

  it("stops at a comment", () => {
    expect(texts("study combat ; cheaper here")).toEqual(["study", "combat"]);
  });

  it("treats an unterminated quote as swallowing the rest of the line", () => {
    expect(texts('name unit "seven of')).toEqual(["name", "unit"]);
  });

  it("ignores a token that is not all letters", () => {
    expect(texts("give 2042 all silv")).toEqual(["give", "all", "silv"]);
  });

  it("looks past a repeat prefix", () => {
    expect(texts("@move n")).toEqual(["move", "n"]);
  });

  it("reports the span of each word", () => {
    expect(bareWords("move n", "origins")).toEqual([
      { from: 0, to: 4, text: "move" },
      { from: 5, to: 6, text: "n" },
    ]);
  });

  it("looks past trailing punctuation", () => {
    expect(texts("give all silv,")).toEqual(["give", "all", "silv"]);
  });
});

describe("isKeyword", () => {
  it("matches a word the rules know", () => {
    expect(isKeyword("move", vocabulary)).toBe(true);
  });

  it("matches a plural by stripping a trailing s", () => {
    expect(isKeyword("longbows", vocabulary)).toBe(true);
  });

  it("does not match a word the rules do not know", () => {
    expect(isKeyword("frobnicate", vocabulary)).toBe(false);
  });
});

describe("uppercaseLine", () => {
  it("uppercases the keywords and leaves the names alone", () => {
    expect(uppercaseLine('name unit "seven of eight"', vocabulary, "origins")).toBe(
      'NAME UNIT "seven of eight"'
    );
  });

  it("uppercases a plural item", () => {
    expect(uppercaseLine("give 2 longbows", buildVocabulary(["GIVE", "LONGBOW"]), "origins")).toBe(
      "GIVE 2 LONGBOWS"
    );
  });

  it("leaves a word the rules do not know", () => {
    expect(uppercaseLine("move frobnicate", vocabulary, "origins")).toBe("MOVE frobnicate");
  });

  it("returns the line unchanged when nothing matches", () => {
    expect(uppercaseLine("; just a comment", vocabulary, "origins")).toBe("; just a comment");
  });
});

describe("uppercaseKeywords", () => {
  it("uppercases every line of a block", () => {
    expect(uppercaseKeywords("move n\nstudy combat", vocabulary, "origins")).toBe("MOVE N\nSTUDY COMBAT");
  });

  it("returns the text unchanged when nothing matches", () => {
    expect(uppercaseKeywords("; nothing\n; here", vocabulary, "origins")).toBe("; nothing\n; here");
  });
});

describe("keywordJustFinished", () => {
  it("finds the word just finished", () => {
    expect(keywordJustFinished("move", 4, vocabulary, "origins")).toEqual({ from: 0, to: 4, upper: "MOVE" });
  });

  it("finds nothing inside a quote", () => {
    expect(keywordJustFinished('name "move', 10, vocabulary, "origins")).toBeNull();
  });

  it("finds nothing in a comment", () => {
    expect(keywordJustFinished("; move", 6, vocabulary, "origins")).toBeNull();
  });

  it("finds nothing when the word is not a keyword", () => {
    expect(keywordJustFinished("frobnicate", 10, vocabulary, "origins")).toBeNull();
  });

  it("looks past trailing punctuation the player typed", () => {
    expect(keywordJustFinished("move n,", 7, vocabulary, "origins")).toEqual({ from: 5, to: 6, upper: "N" });
  });

  it("finds nothing when another word stands between the caret and the keyword", () => {
    expect(keywordJustFinished("move frobnicate", 15, vocabulary, "origins")).toBeNull();
  });

  it("finds nothing when the caret is mid-word", () => {
    expect(keywordJustFinished("move n", 2, vocabulary, "origins")).toBeNull();
  });
});

describe("keywordsEndedByEnter", () => {
  // ah-el6jv: Enter at the end of an untouched lower-case order shouted only its last word.
  it("shouts every keyword of an untouched line, not only the one before the caret", () => {
    expect(keywordsEndedByEnter("@give 0 all silv", 16, vocabulary, "origins")).toEqual([
      { from: 1, to: 5, insert: "GIVE" },
      { from: 8, to: 11, insert: "ALL" },
      { from: 12, to: 16, insert: "SILV" }
    ]);
  });

  it("leaves the text after the caret alone, since it moves to the new line", () => {
    expect(keywordsEndedByEnter("move n", 4, vocabulary, "origins")).toEqual([
      { from: 0, to: 4, insert: "MOVE" }
    ]);
  });

  it("does not shout a word the caret splits", () => {
    // `study` is a keyword, so only the caret-side filter keeps it unshouted.
    expect(keywordsEndedByEnter("study", 2, vocabulary, "origins")).toEqual([]);
  });

  it("asks for nothing on a line already in upper case", () => {
    expect(keywordsEndedByEnter("GIVE 0 ALL SILV", 15, vocabulary, "origins")).toEqual([]);
  });

  it("keeps quoted names and comments as written", () => {
    expect(keywordsEndedByEnter('name unit "move" ; study', 24, vocabulary, "origins")).toEqual([
      { from: 0, to: 4, insert: "NAME" },
      { from: 5, to: 9, insert: "UNIT" }
    ]);
  });
});

describe("keywordCaseChanges", () => {
  const vocabulary = buildVocabulary(["MOVE", "N", "STUDY", "COMBAT"]);

  it("returns a span per keyword that is not already upper case", () => {
    expect(keywordCaseChanges("move n\nstudy combat", vocabulary, null, "origins")).toEqual([
      { from: 0, to: 4, insert: "MOVE" },
      { from: 5, to: 6, insert: "N" },
      { from: 7, to: 12, insert: "STUDY" },
      { from: 13, to: 19, insert: "COMBAT" }
    ]);
  });

  it("returns nothing when the block is already upper case", () => {
    expect(keywordCaseChanges("MOVE N", vocabulary, null, "origins")).toEqual([]);
  });

  it("leaves the word the caret is inside alone", () => {
    expect(keywordCaseChanges("study combat\nmove", vocabulary, 17, "origins")).toEqual([
      { from: 0, to: 5, insert: "STUDY" },
      { from: 6, to: 12, insert: "COMBAT" }
    ]);
  });

  it("protects a caret at the head of a word", () => {
    expect(keywordCaseChanges("move n", vocabulary, 0, "origins")).toEqual([{ from: 5, to: 6, insert: "N" }]);
  });
});

describe("the selected world's comment boundary", () => {
  const vocabulary = buildVocabulary(["WORK", "GUARD", "MOVE"]);

  it("shouts a Trident keyword that a comment is attached to", () => {
    // Trident `rules/orders`: the semicolon ends the word, so `work` is the keyword.
    expect(uppercaseLine("work;paying the guard", vocabulary, "trident")).toBe(
      "WORK;paying the guard"
    );
    expect(bareWords("work;note", "trident").map((word) => word.text)).toEqual(["work"]);
  });

  it("leaves a New Origins word with a semicolon in the middle of it alone", () => {
    // New Origins `rules/orders`: a comment only starts where the semicolon is not in the middle
    // of a word - so `work;note` is one word, and not the keyword WORK.
    // No comment ever starts, so what follows is order text rather than prose - which is why
    // `guard` is still shouted and `work;paying` is not.
    expect(uppercaseLine("work;paying the guard", vocabulary, "origins")).toBe(
      "work;paying the GUARD"
    );
    expect(bareWords("work;note", "origins").map((word) => word.text)).toEqual([]);
    // One at the end of a word still comments, in both worlds.
    expect(uppercaseLine("work ;note", vocabulary, "origins")).toBe("WORK ;note");
  });

  it("stops at a semicolon that opens the line, in both worlds", () => {
    // The regression this pins: a comment line's prose is not order text, so nothing in it is a
    // keyword to shout at - and the `;***` region banner is a comment line too.
    for (const syntax of ["origins", "trident"] as const) {
      expect(bareWords(";Scout heading north, work later", syntax)).toEqual([]);
      expect(uppercaseLine(";Scout heading north, work later", vocabulary, syntax)).toBe(
        ";Scout heading north, work later"
      );
      expect(uppercaseLine(";*** plain (1,1) move ***", vocabulary, syntax)).toBe(
        ";*** plain (1,1) move ***"
      );
      // And one that opens a token mid-line, after a word that is already finished.
      expect(uppercaseLine("work ;and move later", vocabulary, syntax)).toBe(
        "WORK ;and move later"
      );
    }
  });

  it("comments after a closed quote, in both worlds", () => {
    // A semicolon following a finished quoted name is not in the middle of a word, so it starts a
    // comment under both rules - `NAME UNIT "Scouts";north` carries a comment, not an argument.
    for (const syntax of ["origins", "trident"] as const) {
      expect(uppercaseLine('NAME UNIT "Scouts";work later', vocabulary, syntax)).toBe(
        'NAME UNIT "Scouts";work later'
      );
    }
  });

  it("defaults to New Origins when no world is named", () => {
    expect(uppercaseLine("work;note", vocabulary, "origins")).toBe("work;note");
  });
});

// ah-dh3x4: `rules/describe` and `rules/name` end in free text - "[new description]", "[new
// name]" - which is the player's prose, not order syntax, so a word in it that happens to be a
// keyword ("of", from an item name like "potion of healing") must keep the case it was typed in.
describe("free-text arguments of DESCRIBE and NAME", () => {
  const prose = buildVocabulary(["DESCRIBE", "NAME", "UNIT", "OBJECT", "OF", "MOVE"]);

  it("leaves an unquoted description exactly as typed", () => {
    expect(uppercaseLine("describe unit Outlaw of Sherwood", prose, "origins")).toBe(
      "DESCRIBE UNIT Outlaw of Sherwood"
    );
    expect(uppercaseLine("DESCRIBE UNIT Outlaw of Sherwood", prose, "origins")).toBe(
      "DESCRIBE UNIT Outlaw of Sherwood"
    );
  });

  it("leaves the description alone on an indented line, as inside a FORM block", () => {
    expect(uppercaseLine("  describe unit Outlaw of Sherwood", prose, "origins")).toBe(
      "  DESCRIBE UNIT Outlaw of Sherwood"
    );
  });

  it("leaves an unquoted name exactly as typed, behind a repeat prefix too", () => {
    expect(uppercaseKeywords("@name object Move of the Day", prose, "origins")).toBe(
      "@NAME OBJECT Move of the Day"
    );
  });

  it("does not shout a keyword just finished inside a description", () => {
    const line = "DESCRIBE UNIT Outlaw of";
    expect(keywordJustFinished(line, line.length, prose, "origins")).toBeNull();
  });

  it("offers no case change inside a description", () => {
    expect(
      keywordCaseChanges("move\nDESCRIBE UNIT Outlaw of Sherwood", prose, null, "origins")
    ).toEqual([{ from: 0, to: 4, insert: "MOVE" }]);
  });

  it("still cases the order and its target while they are typed", () => {
    expect(keywordJustFinished("describe", 8, prose, "origins")).toEqual({
      from: 0,
      to: 8,
      upper: "DESCRIBE",
    });
    expect(keywordJustFinished("DESCRIBE unit", 13, prose, "origins")).toEqual({
      from: 9,
      to: 13,
      upper: "UNIT",
    });
  });

  it("takes a quoted name as the whole free text, so a word after the closing quote is cased", () => {
    expect(uppercaseLine('name unit "Seven of Nine" move', prose, "origins")).toBe(
      'NAME UNIT "Seven of Nine" MOVE'
    );
  });

  it("keeps casing keywords on other orders", () => {
    expect(uppercaseLine("move of", prose, "origins")).toBe("MOVE OF");
  });
});

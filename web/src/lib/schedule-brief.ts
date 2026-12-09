/**
 * The schedule brief parser is shared verbatim with the server (src/schedule-brief.ts validates
 * the ```schedule fence the controller stores; the transcript draws the same fence as a card), so
 * the canonical module lives in src/ and this file only re-exports it, as lib/trace.ts does.
 */
export * from "../../../src/schedule-brief";

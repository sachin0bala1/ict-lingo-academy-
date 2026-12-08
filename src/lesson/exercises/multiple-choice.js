// Multiple-choice options in a per-attempt random order, graded by option id (CA-M3).
// The order comes from a seeded RNG, so re-rendering the same exercise in the same
// attempt keeps it; a new attempt gets a new seed and usually a new order.
import { hashSeed, mulberry32, shuffle } from '../../core/rng.js';

export function orderOptions(options, seedText) {
  return shuffle(options, mulberry32(hashSeed(seedText)));
}

export function gradeMultipleChoice(exercise, optionId) {
  const chosen = exercise.options.find((o) => o.id === optionId);
  return { correct: Boolean(chosen && chosen.isCorrect), why: chosen ? chosen.why : '' };
}

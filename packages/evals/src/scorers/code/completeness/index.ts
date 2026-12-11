import { createScorer } from '@mastra/core/evals';
import nlp from 'compromise';
import { getTextContentFromMastraDBMessage } from '../../utils';
import { getInputText, getStepOutputText, isAgentRun } from '../step-text';

function normalizeString(str: string): string {
  // Remove diacritics and convert to lowercase
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function extractElements(doc: any): string[] {
  // Get more specific elements and ensure they're arrays
  const nouns = doc.nouns().out('array') || [];
  const verbs = doc.verbs().toInfinitive().out('array') || [];
  const topics = doc.topics().out('array') || [];
  const terms = doc.terms().out('array') || [];

  // Fixed locale, so that scores don't depend on the machine's default locale
  const wordSegmenter = new Intl.Segmenter('en', { granularity: 'word' });

  // Helper function to clean and split terms
  const cleanAndSplitTerm = (term: string): string[] => {
    // First normalize the string, then recompose it, because Japanese only splits correctly in its composed form
    const normalized = normalizeString(term).normalize('NFC');

    const runs =
      normalized
        .replace(/([a-z])([A-Z])/g, '$1 $2') // Split camelCase
        // Latin words, or letters and numerals of another script with their marks, or digits of another script
        .match(/[a-z0-9]+|(?:(?![\p{scx=Latin}\p{scx=Common}])[\p{L}\p{Nl}\p{No}]\p{M}*)+|\p{Nd}+/gu) ?? [];

    // Split on word boundaries, also in scripts without spaces such as Japanese, Chinese, and Thai
    return runs.flatMap(run => Array.from(wordSegmenter.segment(run), part => part.segment));
  };

  // Process all elements
  const processedTerms = [
    ...nouns.flatMap(cleanAndSplitTerm),
    ...verbs.flatMap(cleanAndSplitTerm),
    ...topics.flatMap(cleanAndSplitTerm),
    ...terms.flatMap(cleanAndSplitTerm),
  ];

  // Remove duplicates
  return [...new Set(processedTerms)];
}

function calculateCoverage({ original, simplified }: { original: string[]; simplified: string[] }): number {
  if (original.length === 0) {
    return simplified.length === 0 ? 1 : 0;
  }

  const simplifiedByLength = new Map<number, Set<string>>();
  for (const word of simplified) {
    const term = normalizeString(word);
    let terms = simplifiedByLength.get(term.length);
    if (!terms) {
      terms = new Set();
      simplifiedByLength.set(term.length, terms);
    }
    terms.add(term);
  }

  const covered = original.filter(element => {
    const term = normalizeString(element);
    const length = term.length;
    if (simplifiedByLength.get(length)?.has(term)) return true;
    // Short terms require an exact match.
    if (length <= 3) return false;

    for (const [candidateLength, candidates] of simplifiedByLength) {
      // Same-length terms can only match exactly, and other lengths need over 60% overlap.
      if (candidateLength === length || Math.min(length, candidateLength) / Math.max(length, candidateLength) <= 0.6) {
        continue;
      }
      for (const candidate of candidates) {
        if (candidateLength > length ? candidate.includes(term) : term.includes(candidate)) return true;
      }
    }
    return false;
  });
  return covered.length / original.length;
}

export function createCompletenessScorer() {
  return createScorer({
    id: 'completeness-scorer',
    name: 'Completeness Scorer',
    description:
      'Leverage the nlp method from "compromise" to extract elements from the input and output and calculate the coverage.',
    type: 'agent',
  })
    .preprocess(async ({ run }) => {
      if (run.input == null || run.output == null) {
        throw new Error('Inputs cannot be null or undefined');
      }

      const agentRun = isAgentRun(run);
      const input = getInputText(run.input);
      const output = agentRun
        ? run.output.map(i => getTextContentFromMastraDBMessage(i)).join(', ')
        : getStepOutputText(run.output);

      const inputDoc = nlp(input.trim());
      const outputDoc = nlp(output.trim());

      // Extract and log elements
      const inputElements = extractElements(inputDoc);
      const outputElements = extractElements(outputDoc);

      const outputSet = new Set(outputElements);
      return {
        inputElements,
        outputElements,
        missingElements: inputElements.filter(e => !outputSet.has(e)),
        elementCounts: {
          input: inputElements.length,
          output: outputElements.length,
        },
      };
    })
    .generateScore(({ results }) => {
      const inputElements = results.preprocessStepResult?.inputElements;
      const outputElements = results.preprocessStepResult?.outputElements;

      return calculateCoverage({
        original: inputElements,
        simplified: outputElements,
      });
    });
}

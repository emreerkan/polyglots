// What a person who never opens a terminal cannot follow (N-60). Shared by the
// tests of the settings, of their routes and of their code; it imports nothing,
// so each of the three programs can have it.

/** A command to type. Of the agents by their small names with something after, since "ChatGPT" and "Claude" are products. */
export const COMMAND =
  /polyglots (review|translate|fetch|setup|config|serve|rules|tm|glossary|template|locale|doctor|models|stats|split|lint|usage-stats)\b|\b(agy|codex|claude) (-{1,2}[a-z]|(login|logout|auth|mcp|exec|config|install|update|doctor|plugin|setup-token)\b)|ollama (pull|serve|run)|config set|npm /

/** The engine's own words: names in the config, and what its checks, Node and the system say. */
export const ENGINE_WORDS =
  /defaultLocale|reviewProvider|defaultDraftEngine|batchSize|consistencyTtlDays|wporgUsername|usageStats|problemReports|fetchDir|Invalid (config|JSON|option|input)|not valid JSON|Unexpected (token|end)|Expected .* in JSON|must be one of|must contain|, got "|(^|\s)--[a-z]|\bE[A-Z]{4,}\b|SECRET|Secret value|is not a function|undefined/

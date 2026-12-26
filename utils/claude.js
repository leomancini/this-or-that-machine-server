import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-opus-5-6";

// Asks Claude for an answer that matches a JSON schema, and returns it parsed.
export async function askClaude({ system, prompt, schema }) {
  // Reads ANTHROPIC_API_KEY from the environment.
  const anthropic = new Anthropic();
  let reason;

  // Claude can very occasionally miss the schema; asking again usually works.
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await anthropic.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // If a safety filter declines by mistake, retry on another Claude model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema }
      },
      ...(system ? { system } : {}),
      messages: [{ role: "user", content: prompt }]
    });

    reason = response.stop_reason;
    if (reason === "end_turn") {
      const text = response.content.filter((block) => block.type === "text");
      return JSON.parse(text.at(-1).text);
    }
    if (reason !== "schema_enforcement_failed") break;
  }

  throw new Error(`Claude stopped early: ${reason}`);
}

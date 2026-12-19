import type { ZodObject } from "zod";
import { z } from "zod";

import { Config } from "../types.js";

import { KnockClient } from "./knock-client.js";

export interface KnockToolDefinition {
  /**
   * The method name of the tool. This is a machine-readable string.
   */
  method: string;
  /**
   * The name of the tool. This can be used to reference the tool in the code.
   * A descriptive LLM-readable string.
   */
  name: string;

  /**
   * A descriptive prompt explaining the tool's purpose, including examples where useful.
   */
  description: string;

  /**
   * A descriptive prompt explaining the tool's purpose, usage and input parameters.
   * Ths is intended to be used by the underlying LLM.
   */
  fullDescription: string;

  /**
   * The Zod schema for the input parameters of the tool
   */
  parameters?: ZodObject<any>;
  /**
   * The actual implementation of the tool.
   */
  execute: (
    knockClient: KnockClient,
    config: Config
  ) => (input: any) => Promise<unknown>;
}

export interface KnockTool extends Omit<KnockToolDefinition, "execute"> {
  bindExecute: (
    knockClient: KnockClient,
    config: Config
  ) => (input: any) => Promise<unknown>;
}

// A successful tool can also return { message, error }. Tag only caught failures
// without changing the fields seen by other adapters.
const toolFailure = Symbol.for("@knocklabs/agent-toolkit/toolFailure");

export const isToolFailure = (
  value: unknown
): value is { message: string; error: unknown } =>
  typeof value === "object" && value !== null && toolFailure in value;

const trimLines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");

export const KnockTool = (
  args: Omit<KnockToolDefinition, "fullDescription">
): KnockTool => {
  const { execute, ...restOfArgs } = args;
  const parameters = restOfArgs.parameters
    ? restOfArgs.parameters
    : z.object({});

  const schemaEntries = Object.entries(parameters.shape);

  const argsStr =
    schemaEntries.length === 0
      ? "Takes no arguments"
      : schemaEntries
          .map(([key, value]) => {
            return `- ${key}: ${(value as any).description || ""}`;
          })
          .join("\n");

  const fullDescription = trimLines(`
  Tool name:
  ${args.name}
  Description:
  ${args.description}.
  Arguments:
  ${argsStr}
  `);

  return {
    ...restOfArgs,
    parameters,
    fullDescription,
    bindExecute:
      (knockClient: KnockClient, config: Config) => async (input: any) => {
        try {
          return await execute(knockClient, config)(input);
        } catch (error: unknown) {
          console.error(error);

          const message =
            error instanceof Error
              ? `An error occurred with the call to the Knock API: ${error.message}`
              : "An unknown error occurred with the call to the Knock API.";
          return Object.defineProperty({ message, error }, toolFailure, {
            value: true,
          });
        }
      },
  };
};

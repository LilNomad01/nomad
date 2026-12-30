import type { z } from "zod";

export type StructuredRequest<T> = { instructions: string; input: string; images?: string[]; name: string; schema: z.ZodType<T>; projectId?: string | null; /** which daily bucket this run counts in (default conversation) */ purpose?: import("@nomad/security").Purpose; /** how hard to think: quick for small talk, deep for strategy (default normal) */ depth?: Depth };
export type Depth = "quick" | "normal" | "deep";
/** The brain's only dependency on a model. Tests replace it with a scripted double. */
export interface LLM { structured<T>(r: StructuredRequest<T>): Promise<T>; /** set when a backup brain answered */ takeNote?(): string }

/**
 * The open 3D lab, as the conversation sees it. While the lab is on screen, what the owner says first meets the lab:
 * a plain command it understands is done on the spot (no wait for the brain), and anything else goes to the brain
 * with the real state of the scene, so the GPT acts on what is actually there and the lab confirms what it did.
 */
export const labBridge: {
  /** Done here, now: the text of what changed on screen. null = not a quick command, or a part it cannot find. */
  intent: ((text: string) => string | null) | null;
  /** The scene in one block for the brain: model, parts, selection, explosion, opacities, hidden parts, camera. */
  context: (() => string) | null;
} = { intent: null, context: null };

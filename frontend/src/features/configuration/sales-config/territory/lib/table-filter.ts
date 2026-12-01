import type { NodeDto } from "../schemas/territory.schema";

export type LayerSelection = Record<number, string>;

/**
 * Dropdown options for a column in Sales Setup › Table View:
 * - Level 1 lists every top-level entry (e.g. National).
 * - Deeper levels list only the direct children of the entry picked in the level above
 *   (National → Division → Territory → Base Point → Route → Market).
 */
export function optionsForLayer(
  nodes: readonly NodeDto[],
  level: number,
  selection: LayerSelection,
): NodeDto[] {
  if (level <= 1) return nodes.filter((node) => node.level === 1);
  const parentId = selection[level - 1];
  if (!parentId) return [];
  return nodes.filter((node) => node.level === level && node.parentId === parentId);
}

/**
 * Updates one layer's dropdown selection and clears every deeper layer below it
 * so stale child picks are never kept when a parent changes.
 */
export function selectLayerFilter(
  selection: LayerSelection,
  level: number,
  nodeId: string,
): LayerSelection {
  const next: LayerSelection = {};
  for (const [key, value] of Object.entries(selection)) {
    const lvl = Number(key);
    if (lvl < level && value) next[lvl] = value;
  }
  if (nodeId) next[level] = nodeId;
  return next;
}

/**
 * Drops stale ids (e.g. after deleting/moving a node or switching business units)
 * while preserving the valid prefix of the cascading chain.
 */
export function sanitizeLayerFilter(
  nodes: readonly NodeDto[],
  selection: LayerSelection,
): LayerSelection {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const levels = Object.keys(selection)
    .map(Number)
    .filter((lvl) => lvl >= 1 && Number.isInteger(lvl))
    .sort((a, b) => a - b);
  const next: LayerSelection = {};
  for (const lvl of levels) {
    const id = selection[lvl];
    const node = id ? byId.get(id) : undefined;
    if (!node || node.level !== lvl) break;
    if (lvl > 1 && node.parentId !== next[lvl - 1]) break;
    next[lvl] = id;
  }
  return next;
}

/**
 * Node ids visible for the active cascading selection:
 * returns `null` when nothing is selected; otherwise returns the deepest selected
 * node, its ancestors (so the stepped table columns stay aligned) and all of its
 * descendants below.
 */
export function filterByLayerSelection(
  nodes: readonly NodeDto[],
  selection: LayerSelection,
): Set<string> | null {
  const clean = sanitizeLayerFilter(nodes, selection);
  const levels = Object.keys(clean).map(Number).sort((a, b) => a - b);
  if (levels.length === 0) return null;

  const deepestId = clean[levels[levels.length - 1]];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const childrenOf = new Map<string, NodeDto[]>();
  for (const node of nodes) {
    const list = childrenOf.get(node.parentId ?? "") ?? [];
    list.push(node);
    childrenOf.set(node.parentId ?? "", list);
  }

  const visible = new Set<string>();
  for (let current: NodeDto | undefined = byId.get(deepestId); current; current = current.parentId ? byId.get(current.parentId) : undefined) {
    visible.add(current.id);
  }
  const stack = [deepestId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    for (const child of childrenOf.get(id) ?? []) {
      visible.add(child.id);
      stack.push(child.id);
    }
  }
  return visible;
}

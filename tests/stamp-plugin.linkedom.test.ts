import { describe, expect, it } from 'vitest';
import { satteriStampPlugin } from '../src/config/satteri-stamp';

type Node = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
  value?: string;
};

function visitText(plugin: ReturnType<ReturnType<typeof satteriStampPlugin>>, text: string): Node[] {
  const element = Array.isArray(plugin.element) ? plugin.element[0] : plugin.element;
  const node: Node = { type: 'element', tagName: 'p', children: [{ type: 'text', value: text }] };
  element?.visit(node, {
    removeChildAt: (n: Node, i: number) => n.children?.splice(i, 1),
    insertChildAt: (n: Node, i: number, child: Node | Node[]) => {
      n.children?.splice(i, 0, ...(Array.isArray(child) ? child : [child]));
    },
  });
  return node.children ?? [];
}

describe('satteri stamp plugin', () => {
  it('rewrites ==label== into mark elements and injects four seeded filter defs once', () => {
    const factory = satteriStampPlugin({ seeds: [7, 13, 23, 41] });
    const plugin = factory();
    const first = visitText(plugin, 'before ==short== after ==a much longer label==');
    expect(first.map((n) => n.type)).toEqual(['element', 'text', 'element', 'text', 'element']);
    expect(first[0]?.tagName).toBe('svg');
    expect((first[0]?.children?.[0]?.children ?? []).map((f) => f.properties?.id)).toEqual([
      'sl-stamp-ink-1',
      'sl-stamp-ink-2',
      'sl-stamp-ink-3',
      'sl-stamp-ink-4',
    ]);
    expect(first[2]?.tagName).toBe('mark');
    expect(first[2]?.properties?.class).toBe('sl-stamp');
    expect(first[2]?.properties?.['data-long']).toBeUndefined();
    expect(first[4]?.properties?.['data-long']).toBe('');

    const second = visitText(plugin, 'another ==one==');
    expect(second[0]?.type).toBe('text');
    expect(second.some((n) => n.tagName === 'svg')).toBe(false);
  });

  it('leaves text without stamp markers alone', () => {
    const plugin = satteriStampPlugin()();
    const out = visitText(plugin, 'plain text with == mismatched marker and ===triple===');
    expect(out).toEqual([{ type: 'text', value: 'plain text with == mismatched marker and ===triple===' }]);
  });
});

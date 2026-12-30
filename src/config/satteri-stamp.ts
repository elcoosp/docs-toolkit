import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AstroIntegration } from 'astro';

export interface StampHighlightOptions {
  seeds?: number[];
  tags?: string[];
}

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  value?: string;
}

interface StampVisitorContext {
  removeChildAt(node: HastNode, index: number): void;
  insertChildAt(node: HastNode, index: number, child: HastNode | HastNode[]): void;
}

const DEFAULT_SEEDS = [7, 13, 23, 41];
const DEFAULT_TAGS = [
  'p',
  'li',
  'dd',
  'dt',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'figcaption',
  'summary',
];

function textNode(value: string): HastNode {
  return { type: 'text', value };
}

function svgNode(seeds: number[], idPrefix: string): HastNode {
  return {
    type: 'element',
    tagName: 'svg',
    properties: {
      class: 'sl-stamp-defs',
      'aria-hidden': 'true',
      width: '0',
      height: '0',
      style: 'position:absolute;width:0;height:0;overflow:hidden',
    },
    children: [
      {
        type: 'element',
        tagName: 'defs',
        properties: {},
        children: seeds.map((seed, index) => ({
          type: 'element',
          tagName: 'filter',
          properties: {
            id: `${idPrefix}-${index + 1}`,
            x: '-6%',
            y: '-6%',
            width: '112%',
            height: '112%',
            'color-interpolation-filters': 'sRGB',
          },
          children: [
            {
              type: 'element',
              tagName: 'feTurbulence',
              properties: {
                type: 'fractalNoise',
                baseFrequency: '0.055 0.085',
                numOctaves: '2',
                seed: String(seed),
                result: 'n',
              },
              children: [],
            },
            {
              type: 'element',
              tagName: 'feDisplacementMap',
              properties: {
                in: 'SourceGraphic',
                in2: 'n',
                scale: '3.4',
                xChannelSelector: 'R',
                yChannelSelector: 'G',
              },
              children: [],
            },
          ],
        })),
      },
    ],
  };
}

function createStampPlugin(options: StampHighlightOptions) {
  const seeds = [...(options.seeds ?? DEFAULT_SEEDS), ...DEFAULT_SEEDS].slice(0, 4);
  const idPrefix = 'sl-stamp-ink';
  let injected = false;

  return {
    name: 'docs-toolkit:stamp-highlight',
    element: {
      filter: options.tags ?? DEFAULT_TAGS,
      visit(node: HastNode, ctx: StampVisitorContext) {
        const children = node.children ?? [];
        for (let i = 0; i < children.length; i++) {
          const child = children[i];
          if (child.type !== 'text') continue;
          const raw = child.value ?? '';
          if (!raw.includes('==')) continue;

          const re = /(?<![=\\])==([^=\n]+?)==(?![=])/g;
          const replacement: HastNode[] = [];
          let lastIndex = 0;
          let match: RegExpExecArray | null;
          while ((match = re.exec(raw)) !== null) {
            if (match.index > lastIndex) replacement.push(textNode(raw.slice(lastIndex, match.index)));
            const label = match[1];
            replacement.push({
              type: 'element',
              tagName: 'mark',
              properties: {
                class: 'sl-stamp',
                ...(label.length > 16 ? { 'data-long': '' } : {}),
              },
              children: [textNode(label)],
            });
            lastIndex = re.lastIndex;
          }
          if (replacement.length === 0) continue;
          if (lastIndex < raw.length) replacement.push(textNode(raw.slice(lastIndex)));

          ctx.removeChildAt(node, i);
          const toInsert = injected ? replacement : [svgNode(seeds, idPrefix), ...replacement];
          injected = true;
          ctx.insertChildAt(node, i, toInsert);
          i += toInsert.length - 1;
        }
      },
    },
  };
}

export function satteriStampPlugin(options: StampHighlightOptions = {}) {
  return () => createStampPlugin(options);
}

async function loadSatteriFactory(
  rootDir: string,
): Promise<((opts?: { hastPlugins?: unknown[] }) => unknown) | null> {
  const candidates = [rootDir, process.cwd()];
  for (const dir of candidates) {
    try {
      const hostReq = createRequire(path.join(dir, 'package.json'));
      const astroEntry = hostReq.resolve('astro');
      const astroReq = createRequire(astroEntry);
      const satteriEntry = astroReq.resolve('@astrojs/markdown-satteri');
      // oxlint-disable-next-line no-await-in-loop -- candidates probed sequentially; first success wins
      const mod = await import(pathToFileURL(satteriEntry).href);
      if (typeof mod.satteri === 'function') return mod.satteri;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

export function stampHighlightIntegration(options: StampHighlightOptions = {}): AstroIntegration {
  return {
    name: 'docs-toolkit:stamp-highlight',
    hooks: {
      'astro:config:setup': async ({ config, updateConfig }) => {
        const plugin = satteriStampPlugin(options);
        const existing = config.markdown?.processor as
          | { name?: string; options?: { hastPlugins?: unknown[] } }
          | undefined;

        if (existing?.name === 'satteri' && existing.options) {
          existing.options.hastPlugins = [...(existing.options.hastPlugins ?? []), plugin];
          return;
        }

        if (!existing) {
          const rootDir = config.root ? fileURLToPath(config.root) : process.cwd();
          const satteri = await loadSatteriFactory(rootDir);
          if (satteri) {
            updateConfig({
              markdown: {
                processor: satteri({ hastPlugins: [plugin] }) as never,
              },
            });
          }
        }
      },
    },
  };
}

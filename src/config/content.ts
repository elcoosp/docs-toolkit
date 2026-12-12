import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';

type DocsSchemaOpts = NonNullable<Parameters<typeof docsSchema>[0]>;
type DocsExtend = Extract<DocsSchemaOpts['extend'], (...args: never[]) => unknown>;
type DocsSchemaCtx = Parameters<DocsExtend>[0];
type BaseSchema = ReturnType<DocsExtend>;
type BlogSchemaFn = (ctx: DocsSchemaCtx) => unknown;
interface MakeDocsOpts {
  blogSchema?: BlogSchemaFn;
}

// oxlint-disable-next-line typescript/no-explicit-any -- heterogeneous Astro collection return
export function makeDocsCollection(opts: MakeDocsOpts = {}): any {
  return defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      extend: (ctx: DocsSchemaCtx) => {
        const extraFields = {
          status: z.enum(['stable', 'experimental', 'beta', 'deprecated']).optional(),
          since: z.string().optional(),
        };
        if (!opts.blogSchema) return z.object(extraFields);
        const blog = opts.blogSchema(ctx) as
          | { extend?: (fields: Record<string, unknown>) => BaseSchema }
          | null
          | undefined;
        if (blog && typeof blog === 'object' && typeof blog.extend === 'function') {
          return blog.extend({ ...extraFields, date: z.coerce.date().default(() => new Date()) });
        }
        return blog as BaseSchema;
      },
    }),
  });
}

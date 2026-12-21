import { defineConfig, defineDocs } from 'fumadocs-mdx/config';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { remarkUiLabels } from './remark-ui-labels.mjs';

// The published docs: one folder per language under content/tutorial (see src/lib/i18n.ts).
// content/docs only keeps upstream's internal tracking and developer notes; it isn't published.
export const docs = defineDocs({
  dir: 'content/tutorial',
  docs: {
    schema: pageSchema,
    postprocess: {
      includeProcessedMarkdown: true,
    },
  },
  meta: {
    schema: metaSchema,
  },
});

export default defineConfig({
  mdxOptions: {
    remarkPlugins: (plugins) => [remarkUiLabels, ...plugins],
  },
});

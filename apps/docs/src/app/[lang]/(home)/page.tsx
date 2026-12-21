import Link from 'next/link';
import { ArrowRight, Bot, LayoutGrid, Sparkles } from 'lucide-react';
import { notFound } from 'next/navigation';
import { isDocsLanguage } from '@/lib/i18n';
import { source } from '@/lib/source';
import { siteText } from '@/lib/translations';

/** Pages listed under "Popular pages", by slug. */
const popular = [
  ['canvas', 'getting-started'],
  ['canvas', 'generate'],
  ['canvas', 'references'],
  ['canvas', 'shortcuts'],
  ['agents', 'connect'],
  ['agents', 'tools'],
];

export default async function HomePage({ params }: PageProps<'/[lang]'>) {
  const { lang } = await params;
  if (!isDocsLanguage(lang)) notFound();
  const text = siteText[lang];
  const pages = popular.map((slugs) => source.getPage(slugs, lang)).filter((page) => page !== undefined);
  const sections = [
    { icon: LayoutGrid, title: text.canvasTitle, body: text.canvasBody, cta: text.canvasCta, href: `/${lang}/docs/canvas/getting-started` },
    { icon: Bot, title: text.agentsTitle, body: text.agentsBody, cta: text.agentsCta, href: `/${lang}/docs/agents` },
  ];

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-5 pb-20 pt-10 md:px-10 md:pt-16">
      <section className="max-w-3xl">
        <div className="inline-flex items-center gap-2 text-xs font-medium text-fd-muted-foreground">
          <Sparkles className="size-3.5 text-fd-primary" />
          {text.badge}
        </div>
        <h1 className="mt-5 text-4xl font-semibold leading-tight md:text-5xl">{text.headline}</h1>
        <p className="mt-5 text-base leading-8 text-fd-muted-foreground">{text.intro}</p>
      </section>

      <section className="mt-12 grid gap-4 md:grid-cols-2">
        {sections.map(({ icon: Icon, title, body, cta, href }) => (
          <Link key={href} href={href} className="group flex flex-col rounded-2xl border bg-fd-card p-6 transition hover:border-fd-primary/50 hover:bg-fd-accent/40">
            <span className="grid size-10 place-items-center rounded-xl bg-fd-primary/10 text-fd-primary">
              <Icon className="size-5" />
            </span>
            <h2 className="mt-4 text-xl font-semibold">{title}</h2>
            <p className="mt-2 flex-1 text-sm leading-6 text-fd-muted-foreground">{body}</p>
            <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-fd-primary">
              {cta}
              <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
            </span>
          </Link>
        ))}
      </section>

      <section className="mt-14">
        <h2 className="text-lg font-semibold">{text.popular}</h2>
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {pages.map((page) => (
            <li key={page.url}>
              <Link href={page.url} className="block rounded-xl border px-4 py-3 transition hover:bg-fd-accent/40">
                <span className="block text-sm font-medium">{page.data.title}</span>
                {page.data.description ? <span className="mt-0.5 block text-xs leading-5 text-fd-muted-foreground">{page.data.description}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

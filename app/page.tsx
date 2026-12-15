export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-4 px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Web Template</h1>
      <p className="text-lg leading-8">
        This is the starter for new web builds. Replace this page by following docs/SPEC.md.
      </p>
      <p>
        <a
          className="font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2"
          href="/api/health"
        >
          Health check
        </a>
      </p>
    </main>
  );
}

export const dynamic = "force-static";

const factoryAddress = "0x11CF478F1836DC69A309977E2d2B8350CE6238fd";
const tokenAddress = "0x5b355f308ca6a275fbf17765cb1db73fff20c066";

export default function Home() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-6xl px-6 py-6 sm:px-8 sm:py-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-6">
          <a aria-label="Zonk.fun home" className="text-xl font-bold tracking-tight" href="/">
            zonk<span className="text-lime-300">.fun</span>
          </a>
          <span className="rounded-full border border-lime-300/30 px-3 py-1 text-xs font-semibold tracking-widest text-lime-200">
            QMS TESTNET
          </span>
        </header>

        <section className="grid gap-12 py-16 sm:py-24 lg:grid-cols-[1.3fr_0.7fr] lg:items-center">
          <div>
            <p className="mb-5 text-sm font-semibold uppercase tracking-[0.2em] text-lime-300">
              An experimental on-chain project
            </p>
            <h1 className="max-w-3xl text-5xl font-semibold leading-[1.05] tracking-tight sm:text-7xl">
              Built to explore tokens on QMS.
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-300">
              Zonk.fun is an experimental project on QMS Testnet. This website is informational
              only; wallet connections, token creation, buying, selling, swaps, and transaction
              execution are not available here.
            </p>
            <a
              className="mt-8 inline-flex items-center rounded-full bg-lime-300 px-5 py-3 font-semibold text-slate-950 transition hover:bg-lime-200"
              href={`https://testnet.qmsscan.io/address/${factoryAddress}`}
              rel="noopener noreferrer"
              target="_blank"
            >
              View Factory on QMSScan
            </a>
          </div>

          <aside className="rounded-3xl border border-white/10 bg-white/[0.04] p-6 sm:p-8">
            <p className="text-sm font-medium text-slate-400">Network details</p>
            <h2 className="mt-2 text-2xl font-semibold">QMS Testnet</h2>
            <dl className="mt-6 divide-y divide-white/10">
              <div className="flex justify-between gap-4 py-4">
                <dt className="text-slate-400">Chain ID</dt>
                <dd className="font-mono">19480</dd>
              </div>
              <div className="flex justify-between gap-4 py-4">
                <dt className="text-slate-400">Native asset</dt>
                <dd className="font-mono">QMS</dd>
              </div>
              <div className="py-4">
                <dt className="text-slate-400">Factory</dt>
                <dd className="mt-2 break-all font-mono text-sm text-lime-200">{factoryAddress}</dd>
              </div>
              <div className="py-4">
                <dt className="text-slate-400">Example token · ZTT</dt>
                <dd className="mt-2 break-all font-mono text-sm text-slate-200">{tokenAddress}</dd>
              </div>
            </dl>
          </aside>
        </section>

        <section className="grid gap-6 border-t border-white/10 py-10 sm:grid-cols-2 sm:py-12">
          <div>
            <p className="text-sm font-semibold uppercase tracking-widest text-lime-300">
              Project status
            </p>
            <h2 className="mt-3 text-2xl font-semibold">Testnet information, not a trading app.</h2>
          </div>
          <p className="leading-7 text-slate-300">
            Contract references on this page point to QMS Testnet. Testnet assets are for
            experimentation and should not be treated as production assets or investment products.
            Features may change as the project develops.
          </p>
        </section>

        <footer className="flex flex-col gap-2 border-t border-white/10 py-6 text-sm text-slate-400 sm:flex-row sm:justify-between">
          <span>Zonk.fun · QMS Testnet</span>
          <span>Informational website only. No transactions are available.</span>
        </footer>
      </div>
    </main>
  );
}

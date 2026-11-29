import type { ReactNode } from "react";
import { TideChart } from "../components/TideChart";

/** The plot's symbols, keyed the way a chart's symbol sheet is. */
const KEY: { term: string; body: string; mark: ReactNode }[] = [
  {
    term: "Curve",
    body: "The price the signed order accepts at each second. Solid where it has passed, dashed where it is still to come.",
    mark: (
      <>
        <path d="M2 4 L22 14" stroke="var(--color-ink)" strokeWidth="2.2" />
        <path d="M22 14 L42 14" stroke="var(--color-ink-3)" strokeWidth="1.5" strokeDasharray="4 3" />
      </>
    ),
  },
  {
    term: "Sounding",
    body: "Now. The magenta line drops to the curve and the figure beside it is the price owed at this moment, set in italic because it is still moving.",
    mark: (
      <>
        <path d="M22 1 V12" stroke="var(--color-magenta)" strokeWidth="1.6" />
        <path d="M18.5 9 H25.5 L24 16 H20 Z" fill="var(--color-magenta)" />
      </>
    ),
  },
  {
    term: "Datum",
    body: "The maker's floor (or ceiling). The price never goes past it; the deeper blue below is what the order will never accept.",
    mark: (
      <>
        <rect x="0" y="9" width="44" height="9" fill="var(--color-shoal-deep)" opacity="0.7" />
        <path d="M0 9 H44" stroke="var(--color-ink)" strokeWidth="1.6" />
      </>
    ),
  },
  {
    term: "Water",
    body: "Shoal blue from the datum up to the price now: what the maker still gets above their floor. It drains as the order ebbs.",
    mark: <rect x="0" y="5" width="44" height="13" fill="var(--color-shoal)" />,
  },
  {
    term: "Leading line",
    body: "What the AMM pays right now. Solvers fill when the curve drops to it, plus their gas.",
    mark: <path d="M0 9 H44" stroke="var(--color-ink-2)" strokeWidth="1.3" strokeDasharray="8 3 2 3" />,
  },
  {
    term: "Fix",
    body: "A fill, marked where it happened, at the price the contract computed from the signed curve.",
    mark: (
      <>
        <circle cx="22" cy="9" r="6" fill="var(--color-sheet)" stroke="var(--color-fix)" strokeWidth="1.8" />
        <circle cx="22" cy="9" r="1.8" fill="var(--color-fix)" />
      </>
    ),
  },
  {
    term: "Graduated border",
    body: "One bar per major division of time (bottom) and price (left), as on a chart's border.",
    mark: (
      <>
        <rect x="0.5" y="6.5" width="43" height="5" fill="none" stroke="var(--color-ink)" />
        <rect x="0.5" y="6.5" width="11" height="5" fill="var(--color-ink)" />
        <rect x="22" y="6.5" width="11" height="5" fill="var(--color-ink)" />
      </>
    ),
  },
];

const H = ({ children }: { children: ReactNode }) => <code className="hash text-ink">{children}</code>;

const STEPS: { who: string; what: ReactNode; how: ReactNode }[] = [
  {
    who: "Maker",
    what: "Deposits tokens into the settlement vault, once.",
    how: "ECDSA tx from the maker's own window",
  },
  {
    who: "Maker",
    what: "Signs the order in QoreX: amount, start price, floor, decay time, deadline. The signed text binds the order hash.",
    how: (
      <>
        ML-DSA-87 through <H>signArbitrary</H>. 4,627-byte signature
      </>
    ),
  },
  {
    who: "Relay",
    what: "Checks the signature off chain and streams the order to solvers. It can delay or drop an order. It can't forge or change one.",
    how: "No key, no custody",
  },
  {
    who: "Solver",
    what: (
      <>
        Watches the AMM against the curve. When the AMM pays more than the curve plus gas, it calls <H>fill(order, sig)</H>.
      </>
    ),
    how: (
      <>
        Its own EVM window, <H>allowed_targets = [Settlement]</H>
      </>
    ),
  },
  {
    who: "EbbSettlement",
    what: (
      <>
        Reads the maker's key from <H>pqcKeyStatus</H> at <H>0x…0a02</H>, checks the signature with <H>pqcVerify</H> at <H>0x…0a01</H>, works out the price owed
        from the signed curve, credits the maker and pays the solver.
      </>
    ),
    how: "No owner, no admin, no upgrades",
  },
];

const WHY: { title: string; body: ReactNode }[] = [
  {
    title: "Every exit needs a post-quantum signature",
    body: (
      <>
        A fill inside the signed curve, a withdrawal, a cancel and an epoch bump are each checked on chain by <H>pqcVerify</H> against the key <H>pqcKeyStatus</H>{" "}
        reports in that block. A stolen ECDSA key can deposit more, and nothing else.
      </>
    ),
  },
  {
    title: "Classical intents break on QoreChain anyway",
    body: (
      <>
        Since v3.2.8, <H>ecrecover</H> of a signature from a PQC-registered account only succeeds while that signer's own window admits the verifying contract.
        EIP-712 intents would force every maker to keep a window open. ML-DSA intents need none.
      </>
    ),
  },
  {
    title: "The price falls until someone fills it",
    body: "The order starts above the market and decays to your floor. Solvers compete on when to fill, so you get the first price a solver will pay, never less than the floor.",
  },
  {
    title: "Verify once, fill many times",
    body: (
      <>
        The first fill verifies the 4,627-byte signature and caches <H>keccak256(pubkey)</H>. Later partial fills skip the verify, about 90k gas. Rotating your key
        breaks the cache; raising your epoch cancels everything for good.
      </>
    ),
  },
  {
    title: "Nothing to replay",
    body: "Every message binds chain id 9800, the settlement address and qorechain-diana, and each action has its own header line. An order is identified by its hash, never by its signature bytes.",
  },
  {
    title: "No secret touches the page",
    body: "QoreX shows the whole message and signs it with your registered ML-DSA-87 key. The page never sees the key.",
  },
];

export function AboutScreen() {
  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-14">
      <section aria-labelledby="flow-h">
        <h1 id="flow-h" className="title text-[38px]">
          How an order moves
        </h1>
        <p className="mt-2 max-w-[68ch] text-[15.5px] leading-relaxed text-ink-2">
          You sign once. Solvers do the rest from their own contract-scoped windows. The settlement contract checks your post-quantum signature itself and trusts
          nobody in between.
        </p>

        <table className="ledger mt-7 w-full border-collapse text-[14.5px]">
          <thead>
            <tr className="border-b border-ink">
              <th scope="col" className="w-12">
                Step
              </th>
              <th scope="col" className="w-[150px]">
                Who
              </th>
              <th scope="col">What happens</th>
              <th scope="col" className="hidden w-[300px] md:table-cell">
                Signed or paid with
              </th>
            </tr>
          </thead>
          <tbody>
            {STEPS.map((s, i) => (
              <tr key={i} className="border-b border-rule align-top">
                <td className="fig py-3 text-[22px] leading-none text-ink">{i + 1}</td>
                <td className="py-3 pr-4 font-bold text-ink">{s.who}</td>
                <td className="py-3 pr-6 leading-relaxed text-ink">
                  {s.what}
                  <p className="mt-1 text-[13px] text-ink-2 md:hidden">{s.how}</p>
                </td>
                <td className="hidden py-3 text-[13.5px] leading-relaxed text-ink-2 md:table-cell">{s.how}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-4 max-w-[90ch] text-[14px] leading-relaxed text-ink-2">
          Afterwards, one signature <span className="font-semibold text-ink">cancels</span> any set of your orders, and anyone can relay it. One signature raises your
          epoch to <span className="font-semibold text-ink">cancel all</span>. A <span className="font-semibold text-ink">withdrawal</span> is a signed message the
          relay submits for you.
        </p>
      </section>

      <section aria-labelledby="key-h">
        <h2 id="key-h" className="title border-b border-ink pb-2 text-[28px]">
          Key to the plot
        </h2>
        <p className="mt-3 max-w-[80ch] text-[14.5px] leading-relaxed text-ink-2">
          Every order on Trade and in the order book is drawn the same way. This one sells qETH from 3,500 down to a floor of 3,350 qUSD over two minutes; a
          solver fills it at +1m 12s, when the curve meets the AMM at 3,410.
        </p>
        <div className="mt-5 grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
          <TideChart
            start={3500}
            floor={3350}
            startTime={0}
            endTime={120}
            deadline={240}
            nowMs={72_000}
            market={3410}
            fills={[{ t: 72, price: 3410 }]}
            unit="qUSD"
            axisLabel="qUSD per qETH"
            nowLabel="filled at +1m 12s"
            height={300}
          />
          <dl className="space-y-3 text-[14px]">
            {KEY.map((k) => (
              <div key={k.term} className="grid grid-cols-[44px_1fr] items-start gap-3 border-b border-rule pb-3">
                <dt className="pt-0.5">
                  <svg viewBox="0 0 44 18" className="h-[18px] w-[44px]" role="img" aria-label={k.term}>
                    {k.mark}
                  </svg>
                </dt>
                <dd>
                  <span className="font-bold text-ink">{k.term}.</span> <span className="text-ink-2">{k.body}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section aria-labelledby="why-h">
        <h2 id="why-h" className="title border-b border-ink pb-2 text-[28px]">
          Why sign intents with ML-DSA-87
        </h2>
        <div className="grid gap-x-12 md:grid-cols-2">
          {WHY.map((w) => (
            <article key={w.title} className="border-b border-rule py-5">
              <h3 className="text-[16px] font-bold text-ink">{w.title}</h3>
              <p className="mt-1.5 max-w-[62ch] text-[14.5px] leading-relaxed text-ink-2">{w.body}</p>
            </article>
          ))}
        </div>
        <div className="mt-8 border-l-[4px] border-ochre pl-4">
          <h3 className="text-[16px] font-bold text-ink">What it doesn't protect</h3>
          <p className="mt-1.5 max-w-[90ch] text-[14.5px] leading-relaxed text-ink-2">
            Tokens still sitting in your EOA are exposed to a stolen ECDSA key. The relay can go down. Solvers fill at the moment that suits them, bounded by your
            floor. The test tokens and the AMM exist only for this demo.
          </p>
        </div>
      </section>
    </div>
  );
}

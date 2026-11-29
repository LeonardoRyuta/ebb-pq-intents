import type { ReactNode } from "react";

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
